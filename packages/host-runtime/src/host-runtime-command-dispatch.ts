/**
 * Extracted from HostRuntime. Behavior is unchanged; HostRuntime remains
 * the composition root and calls these functions with a kernel view of `this`.
 */

import { randomUUID } from 'node:crypto';
import type {
  HostCommand,
  HostResponse,
  SettingsApplyResult,
} from '@piwin/contracts';
import { formatError } from '@piwin/contracts';

import { fail, ok } from './response-helpers.js';
import { handleHostCreateEntry } from './commands/host-create-entry.js';
import { handleHostListDir } from './commands/host-list-dir.js';
import { handleSystemPromptCommand } from './commands/system-prompt-commands.js';
import { detectSystemProxy, readMacosSystemProxy } from './network-proxy/macos-system-proxy.js';
import { projectActivitySummary } from './activity-summary.js';
import { dispatchDomainCommands } from './commands/domain-command-dispatch.js';
import { inventoryKindsChangedBy, pushInventoryUpdated } from './marketplace/inventory-reader.js';
import { handleSessionLiveCommand } from './commands/session-live-commands.js';
import { handleWalkthroughCancel } from './commands/walkthrough-commands.js';
import { handleRunIdleLoopDismiss } from './commands/run-idle-loop-commands.js';
import { handleModuleCommand } from './commands/module-commands.js';

import type { HostRuntimeKernel } from './host-runtime-kernel.js';
import { applySettingsRuntimeImpact } from './apply-settings-runtime-impact.js';
import {
  EXTENSION_REGISTRY_MUTATING_COMMANDS,
  TRANSCRIPT_STORE_LEASED_COMMANDS,
} from './host-runtime-types.js';
import { PiwinRootLeaseCompromisedError } from './piwin-root-lease.js';
import { handleHostTerminalCommand } from './terminal/host-terminal-registry.js';
import { handleEmbeddedTuiCommand } from './tui/embedded-tui-service.js';

const ROOT_LEASE_UNAVAILABLE_ERROR =
  'This Host lost its data directory lock. Restart the Host.';

export async function handleCommand(
  deps: HostRuntimeKernel,
  command: HostCommand,
): Promise<HostResponse> {
  try {
    deps.rootLease?.assertHeld();
  } catch (error) {
    return fail(
      typeof command.id === 'string' ? command.id : undefined,
      command.type,
      error instanceof PiwinRootLeaseCompromisedError
        ? ROOT_LEASE_UNAVAILABLE_ERROR
        : `piwin root ownership unavailable: ${formatError(error)}`,
      { code: 'piwin-root-lease-compromised', retryable: false },
    );
  }
  if (TRANSCRIPT_STORE_LEASED_COMMANDS.has(command.type)) {
    return deps.transcriptStores.withCommandLease(
      () => deps.handleCommandWithTranscriptLease(command),
      (sessionId) => deps.sessions.has(sessionId) || deps.transcriptRecorders.has(sessionId),
    );
  }
  return deps.handleCommandWithTranscriptLease(command);
}

export async function handleCommandWithTranscriptLease(
  deps: HostRuntimeKernel,
  command: HostCommand,
): Promise<HostResponse> {
  const requestId = typeof command.id === 'string' ? command.id : undefined;
  try {
    // Heartbeat and status must not wait on journal recovery. A 3s remote
    // host/status or 10s ping timeout otherwise paints the shell as offline
    // while Host is still walking ~/.piwin on first boot.
    if (command.type !== 'host/ping' && command.type !== 'host/status') {
      await deps.ensureRuntimeRetentionLoaded();
      await deps.ensureColdStorageRecovered();
    }
    // Verify installed runtimes before advertising readiness or dispatching their commands.
    // walkthrough/cancel remains the independent control-channel path below.
    if (command.type !== 'walkthrough/cancel' && command.type !== 'host/ping') {
      await deps.moduleLoader.ensureLoaded();
    }
    const moduleResponse = await handleModuleCommand(deps, command, requestId);
    if (moduleResponse !== null) {
      const inventoryKinds = inventoryKindsChangedBy(command.type);
      if (inventoryKinds && moduleResponse.type === 'response' && moduleResponse.success) {
        void pushInventoryUpdated(await deps.buildDomainContext(), inventoryKinds);
      }
      return moduleResponse;
    }
    // ADR 0106: gate optional official module commands before any side effects.
    const moduleAccess = deps.featureModules.checkCommandAccess(command.type);
    if (!moduleAccess.allowed) {
      if (!moduleAccess.installed) {
        return fail(
          requestId,
          command.type,
          `Optional module "${moduleAccess.moduleId}" is not installed on this Host.`,
          {
            code: 'module-not-installed',
            data: {
              moduleId: moduleAccess.moduleId,
              command: command.type,
            },
          },
        );
      }
      return fail(
        requestId,
        command.type,
        `Optional module "${moduleAccess.moduleId}" is currently unavailable (${moduleAccess.reasons.join(', ')}).`,
        {
          code: 'module-unavailable',
          data: {
            moduleId: moduleAccess.moduleId,
            command: command.type,
            reasons: moduleAccess.reasons,
            restartRequired: moduleAccess.restartRequired,
          },
        },
      );
    }
    // §8.1: walkthrough/cancel is a control-channel request that must bypass
    // the normal long-task dispatch chain and abort the in-flight generation
    // immediately. Handle it before buildDomainCommands so it is never queued
    // behind a slow domain handler or a live session operation.
    if (command.type === 'walkthrough/cancel') {
      return handleWalkthroughCancel(
        command,
        requestId,
        deps.buildWalkthroughContext(),
        deps.walkthroughRegistry,
      );
    }
    if (EXTENSION_REGISTRY_MUTATING_COMMANDS.has(command.type)) {
      const recoveryFailure = await deps.blockUntilExtensionRecoverySettled(
        requestId,
        command.type,
      );
      if (recoveryFailure) {
        return recoveryFailure;
      }
    }
    if (command.type === 'extensions/apply') {
      const deploymentId = command.deploymentId ?? randomUUID();
      const existing = deps.extensionDeploymentPromisesById.get(deploymentId);
      if (existing) return existing;
      const operation = deps.executeExtensionApply({ ...command, deploymentId }, requestId);
      deps.extensionDeploymentPromisesById.set(deploymentId, operation);
      try {
        const result = await operation;
        if (result.type === 'response' && result.success) {
          await deps.moduleLoader
            .getEntrySync('agent-backends')
            ?.reconcileExternalAgentBackends?.(deps);
        }
        return result;
      } finally {
        if (deps.extensionDeploymentPromisesById.get(deploymentId) === operation) {
          deps.extensionDeploymentPromisesById.delete(deploymentId);
        }
      }
    }
    const terminal = await handleHostTerminalCommand(deps, command, requestId);
    if (terminal !== null) return terminal;
    const embeddedTui = await handleEmbeddedTuiCommand(deps, command, requestId);
    if (embeddedTui !== null) return embeddedTui;
    const ctx = await deps.buildDomainContext();
    for (const entry of deps.moduleLoader.getEffectiveEntriesSync()) {
      if (!entry.handleEarlyCommand) continue;
      const early = await entry.handleEarlyCommand(deps, command, requestId);
      if (early !== null) {
        const inventoryKinds = inventoryKindsChangedBy(command.type);
        if (inventoryKinds && early.success) {
          void pushInventoryUpdated(ctx, inventoryKinds);
        }
        return early;
      }
    }
    const queuedTurn = await deps.queuedTurnController.handleCommand(command, requestId);
    if (queuedTurn) {
      return queuedTurn;
    }
    if (command.type === 'run/idle-loop-dismiss') {
      return handleRunIdleLoopDismiss(deps, command, requestId);
    }
    const domain = await dispatchDomainCommands(command, requestId, ctx);
    if (domain) {
      if (
        domain.type === 'response' &&
        domain.success &&
        (command.type === 'extensions/set_enabled' ||
          command.type === 'extensions/uninstall' ||
          command.type === 'extensions/install')
      ) {
        await deps.moduleLoader
          .getEntrySync('agent-backends')
          ?.reconcileExternalAgentBackends?.(deps);
      }
      const inventoryKinds = inventoryKindsChangedBy(command.type);
      if (inventoryKinds && domain.type === 'response' && domain.success) {
        // Off the response path: the push re-scans resources, and it never throws.
        void pushInventoryUpdated(ctx, inventoryKinds);
      }
      // Spec §12.3/12.4: when Settings change, mark the affected live
      // sessions stale and keep safety gates tight without aborting the
      // current run. Only runtime-stale domains are recorded.
      if (command.type === 'settings/apply' && domain.type === 'response' && domain.success) {
        const data = domain.data as SettingsApplyResult | null | undefined;
        if (data && Array.isArray(data.changedDomains)) {
          applySettingsRuntimeImpact(deps, data);
        }
      }
      return domain;
    }
    const sessionLive = await handleSessionLiveCommand(
      command,
      requestId,
      deps.buildSessionLiveContext(),
    );
    if (sessionLive) {
      return sessionLive;
    }
    const systemPrompt = await handleSystemPromptCommand(
      command,
      requestId,
      deps.options.piwinRoot,
    );
    if (systemPrompt) {
      return systemPrompt;
    }
    switch (command.type) {
      case 'host/ping':
        return ok(requestId, 'host/ping', { pong: true });
      case 'host/status':
        return ok(requestId, 'host/status', deps.getStatus());
      case 'host/shell-environment': {
        const { findGitBash } = await import('./tools/windows-bash-shell.js');
        return ok(requestId, 'host/shell-environment', {
          platform: process.platform,
          gitBashInstalled: process.platform === 'win32' && findGitBash(deps.options.piwinRoot) !== undefined,
        });
      }
      case 'network/detect-system-proxy':
        return ok(
          requestId,
          'network/detect-system-proxy',
          detectSystemProxy(process.platform, readMacosSystemProxy),
        );
      case 'host/create-entry':
        return handleHostCreateEntry(command, requestId);
      case 'host/list-dir':
        return handleHostListDir(command, requestId);
      case 'activity/summary':
        return ok(
          requestId,
          'activity/summary',
          projectActivitySummary({
            runs: deps.listForegroundRuns(),
            pendingPermissions: deps.listPendingPermissionRequests(),
            ...(command.maxItems === undefined ? {} : { maxItems: command.maxItems }),
          }),
        );
      case 'host/runtime-resources': {
        // Query-only aggregate metrics (ADR 0040 §8). Await the bounded
        // worker sample so a first query/Refresh click does not return the
        // previous cache and require a second poll for truthful diagnostics.
        await deps.refreshWorkerRssSample();
        return ok(requestId, 'host/runtime-resources', deps.getRuntimeResources());
      }

      case 'desktop/report-memory-observability': {
        deps.desktopMemoryReports.recordSnapshot(
          command.snapshot,
          command.capturedAtMs,
          command.frontend,
        );
        deps.push({ type: 'desktop/memory-observability', snapshot: command.snapshot });
        return ok(requestId, 'desktop/report-memory-observability', { stored: true });
      }
      case 'desktop/memory-diagnostics':
        return ok(
          requestId,
          'desktop/memory-diagnostics',
          deps.desktopMemoryReports.diagnostics(),
        );

      default:
        return fail(requestId, 'unknown', 'Unhandled command');
    }
  } catch (error) {
    const message = formatError(error);
    return fail(requestId, command.type, message);
  }
}
