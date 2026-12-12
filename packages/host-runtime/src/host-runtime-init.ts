/**
 * Extracted from HostRuntime. Behavior is unchanged; HostRuntime remains
 * the composition root and calls these functions with a kernel view of `this`.
 */

import { randomUUID } from 'node:crypto';
import { releaseBrowserRun } from './host-browser-sessions.js';
import { join } from 'node:path';
import { totalmem } from 'node:os';
import {
  deriveMemoryHighWaterMiB,
  formatError,
  LEGACY_LOCAL_SINK_ID,
  normalizeSessionRuntimeRetentionConfig,
  DEFAULT_MAX_CONCURRENT_RUNS,
  createDefaultSubagentConfig,
  type ExtensionUiRequest,
  type ExtensionUiSurfaceUpdate,
} from '@piwin/contracts';
import { createExtensionRevisionStore } from '@piwin/extensions';
import { createMcpLifecycleManager } from '@piwin/mcp';
import { createFileRecordStore, createJobRegistry, type JobRegistryEvent } from '@piwin/process';
import { listProjects } from '@piwin/project';

import { getSessionRecord } from '@piwin/session';
import { composeExternalAgentBackend } from './grok/grok-compose.js';
import { ensureLoginShellPath } from './login-shell-path.js';
import { createSessionTranscriptStoreRegistry } from './session-transcript-store-registry.js';
import { ProductAgentHost } from './product-agent-host.js';
import { composeMockFileChanges } from './mock-file-changes.js';
import { createMockSubagentOrchestrator } from './mock-subagent.js';
import { loadPiwinConfig } from './config-store.js';
import {
  applyPiwinPlaywrightBrowsersPath,
  getPiwinGeneralWorkspacePath,
  getPiwinProjectsPath,
  getPiwinRoot,
  getPiwinSessionIndexPath,
} from './paths.js';
import { loadModelCatalogFromDisk } from './model-catalog-store.js';
import { listTrustedProjectRoots, trustedWorktreeRoots } from './trusted-project-roots.js';
import { isGeneralWorkspacePath } from './general-workspace.js';
import { ensureHostPiAgentDir } from './import-legacy-pi-auth.js';
import { ensureBundledExtensionsInstalled } from './ensure-bundled-extensions.js';
import { fail } from './response-helpers.js';
import { RunRegistry } from './run-registry.js';
import { handleSessionLiveCommand } from './commands/session-live-commands.js';
import { QueuedTurnController } from './queued-turn-controller.js';
import {
  SessionRuntimeController,
  type LoadedExtensionRef,
} from './sessions/session-runtime-controller.js';
import { createSessionRuntimeResidencyController } from './sessions/session-runtime-residency-controller.js';
import { createImmediateSafetyPredicate } from './sessions/immediate-safety-gate.js';
import { SessionRuntimeReplacementEngine } from './session-runtime-replacement.js';
import { createSessionHostToolExecutionPort } from './tools/session-host-tool-port.js';
import {
  openTurnChangeRuntime,
  recoverTurnChangeRuntimeAtStartup,
} from './turn-changes/runtime-wiring.js';
import { createSubagentResultService } from './subagent-result-service.js';
import { descriptorsFromTools } from './tools/build-session-host-tools.js';
import { toolFamilyIndex } from './tools/tool-family-index.js';
import { SubagentOrchestrator } from './subagent-orchestrator.js';
import { createRuntimeResourceCoordinator } from './runtime-resource-coordinator.js';
import { acquirePiwinRootLease } from './piwin-root-lease.js';
import { openLocalAuthUrl } from './open-local-auth-url.js';
import { SubscriptionAuthService } from './subscription-auth-service.js';
import { cancelRunsForSubscriptionProvider } from './cancel-subscription-runs.js';
import { applySettingsRuntimeImpact } from './apply-settings-runtime-impact.js';
import { rewritePersistedChannelRefs } from './rewrite-persisted-channel-refs.js';
import { isSubscriptionAccountUsable } from './resolve-chat-model.js';
import { composeHostLive } from './voice/compose-host-live.js';

import type { HostRuntimeKernel } from './host-runtime-kernel.js';
import { HealthSummaryService } from './health-summary-service.js';
import type { HostRuntimeOptions } from './host-runtime-types.js';
import { createSessionContextCoordinator } from './session-context-coordinator.js';
import { recordFinalizedUsageToLedger } from './host-runtime-usage-ledger.js';
import { notifyForegroundSessionTurnTerminal } from './host-runtime-services.js';
import { createDoccardsIngestionRegistry } from './commands/doccards-job-commands.js';
import { publishKnowledgeBasesChanged } from './commands/knowledge-base-commands.js';
import { recoverKnowledgeBaseRegistry } from './knowledge-base-registry.js';
import { getNotesRoot } from '@piwin/notes';
import { mkdir } from 'node:fs/promises';

export function initializeHostRuntime(deps: HostRuntimeKernel, options: HostRuntimeOptions): void {
  const rootOwnershipEnabled = options.rootOwnership?.enabled ?? process.env.NODE_ENV !== 'test';
  let leaseCompromiseHandler: (error: Error) => void = () => undefined;
  const rootLease = rootOwnershipEnabled
    ? acquirePiwinRootLease({
        rootDir: getPiwinRoot(options.piwinRoot),
        ownerKind: options.rootOwnership?.ownerKind ?? 'cli-command',
        ...(options.rootOwnership?.hostInstanceId
          ? { hostInstanceId: options.rootOwnership.hostInstanceId }
          : {}),
        onCompromised: (error) => leaseCompromiseHandler(error),
      })
    : null;
  deps.rootLease = rootLease;
  deps.hostInstanceId =
    rootLease?.owner.hostInstanceId ?? options.rootOwnership?.hostInstanceId ?? randomUUID();
  if (rootLease) {
    options = { ...options, piwinRoot: rootLease.canonicalRootDir };
  }

  try {
    const healthSummaries = new HealthSummaryService({
      piwinRoot: getPiwinRoot(options.piwinRoot),
      loadConfig: () => loadPiwinConfig(options.piwinRoot),
      runCommand: (command) => deps.handleCommand(command),
      onError: (error) =>
        deps.push({ type: 'host/log', level: 'warn', message: `health summaries: ${error.message}` }),
    });
    deps.healthSummaries = healthSummaries;
    // With summaries stored, the health tool can answer while no phone is connected.
    if (options.clientToolExecution !== undefined) {
      options = {
        ...options,
        clientToolExecution: healthSummaries.wrapExecutionPort(options.clientToolExecution),
      };
    }
    healthSummaries.start();
    deps.options = options;
    applyPiwinPlaywrightBrowsersPath(getPiwinRoot(options.piwinRoot));
    // A packaged Host is launched by the OS, not by a login shell, so the
    // user's version-managed node/pnpm are not on PATH and every `spawn pnpm`
    // fails. Warm the merge before anything can spawn a child; the lookup is
    // memoized and never throws, so it cannot delay or fail startup.
    void ensureLoginShellPath().then((resolved) => {
      if (resolved.source === 'login-shell') {
        deps.push({
          type: 'host/log',
          level: 'info',
          message: `toolchain PATH extended from the login shell (+${String(resolved.addedEntryCount)} entries)`,
        });
        return;
      }
      if (resolved.source === 'unavailable') {
        deps.push({
          type: 'host/log',
          level: 'warn',
          message: `login shell PATH unavailable: ${resolved.reason ?? 'unknown reason'}`,
        });
      }
    });
    if (process.env.NODE_ENV !== 'test' || typeof options.piwinRoot === 'string') {
      loadModelCatalogFromDisk(getPiwinRoot(options.piwinRoot));
    }
    deps.doccardsIngestion = createDoccardsIngestionRegistry({
      onTerminal: () => {
        void publishKnowledgeBasesChanged({
          getNotesServices: () => deps.getNotesServices(),
          getCardStore: () => deps.getCardStore(),
          getFolderRag: () => deps.getFolderRag(),
          loadConfig: () => loadPiwinConfig(deps.options.piwinRoot),
          push: (message) => deps.push(message),
          ingestionJobs: deps.doccardsIngestion,
          ...(deps.options.piwinRoot !== undefined ? { piwinRoot: deps.options.piwinRoot } : {}),
        });
      },
    });
    void recoverKnowledgeBaseRegistry(deps.options.piwinRoot).catch((error: unknown) => {
      deps.push({
        type: 'host/log',
        level: 'warn',
        message: `knowledge base recovery failed: ${formatError(error)}`,
      });
    });
    void (async () => {
      const notesRoot = getNotesRoot(getPiwinRoot(deps.options.piwinRoot));
      await mkdir(notesRoot, { recursive: true });
      const rag = await deps.getFolderRag();
      if (!(await rag.isIndexed(notesRoot))) {
        await rag.indexFolder(notesRoot);
      }
    })().catch((error: unknown) => {
      deps.push({
        type: 'host/log',
        level: 'warn',
        message: `notes knowledge backfill failed: ${formatError(error)}`,
      });
    });
    deps.extensionRevisionStore = createExtensionRevisionStore(getPiwinRoot(options.piwinRoot));
    deps.transcriptStores = createSessionTranscriptStoreRegistry({
      rootDir: getPiwinRoot(options.piwinRoot),
      onDiagnostic: (message) =>
        deps.push({ type: 'host/log', level: 'info', message: `[transcript] ${message}` }),
    });
    deps.sessionContextCoordinator = createSessionContextCoordinator({
      now: () => Date.now(),
      nowIso: () => new Date().toISOString(),
      getStore: (sessionId) => {
        const projectPath = deps.sessionProjects.get(sessionId) ?? '';
        return deps.transcriptStores.get(sessionId, projectPath);
      },
      push: (message) => deps.push(message),
      recordFinalizedUsage: (sessionId, measurement) =>
        recordFinalizedUsageToLedger(deps, sessionId, measurement),
      log: (level, message) => {
        deps.push({ type: 'host/log', level, message });
      },
      getBoundGenerationId: (sessionId) => deps.runtimeController.getStatus(sessionId).generationId,
    });
    if (options.onPush) {
      deps.pushSinks.set(LEGACY_LOCAL_SINK_ID, {
        id: LEGACY_LOCAL_SINK_ID,
        push: options.onPush,
      });
    }
    let bundledExtensionsReady: Promise<unknown> | undefined;
    const prepareExtensions = () => bundledExtensionsReady ??= options.mock === true
      ? Promise.resolve()
      : ensureBundledExtensionsInstalled(getPiwinRoot(options.piwinRoot));
    deps.subscriptionAuth = new SubscriptionAuthService({
      ...(options.piwinRoot !== undefined ? { piwinRoot: options.piwinRoot } : {}),
      ...(options.mock === true ? { allowPublicModelNetwork: false } : {}),
      openAuthUrl: openLocalAuthUrl,
    }, {
      prepareExtensions,
    });
    deps.subscriptionAuth.bindPush((message) => deps.push(message));
    if (options.mock !== true) {
      deps.subscriptionStartup = ensureHostPiAgentDir(options.piwinRoot)
        .then(async () => {
          if (deps.hostClosing) return;
          await prepareExtensions();
          if (deps.hostClosing) return;
          deps.subscriptionAuth?.startWatch();
          await deps.subscriptionAuth?.ensureLoggedInProviders();
        })
        .catch((error: unknown) => {
          if (deps.hostClosing) return;
          deps.push({
            type: 'host/log',
            level: 'warn',
            message: `[auth] failed to seed subscription providers: ${formatError(error)}`,
          });
        });
    }
    const extensionRecovery = deps
      .recoverInterruptedExtensionDeployments()
      .catch((error: unknown) => {
        deps.push({
          type: 'host/log',
          level: 'error',
          message: `extension deployment startup recovery failed: ${formatError(error)}`,
        });
        throw error;
      });
    // Consumers await this promise lazily (first extension command); keep a
    // terminal handler so a failure is never reported as an unhandled
    // rejection when no extension command arrives.
    void extensionRecovery.catch(() => undefined);
    deps.extensionDeploymentStartupRecovery = extensionRecovery;
    deps.runRegistry = new RunRegistry({
      onRunUpdated: (run) => deps.push({ type: 'run/updated', run }),
      onRunTerminal: (run) => {
        deps.sessionHostToolPort?.releaseRun(run.sessionId, run.runId);
        deps.healthToolRunBudget.release(run.runId);
        releaseBrowserRun(deps, run.sessionId, run.runId);
        deps.push({ type: 'run/terminal', run });
        notifyForegroundSessionTurnTerminal(deps, run);
        deps.queuedTurnController.notifyRunTerminal(run);
        deps.liveCallCoordinator?.notifyBoundSessionTurnEnded({
          sessionId: run.sessionId,
          runId: run.runId,
          kind: run.kind,
          status: run.status,
          assistantText: deps.runAssistantReply.get(run.runId) ?? '',
        });
        deps.runAssistantReply.delete(run.runId);
        deps.toolLoopProgress.release(run.runId);
        deps.runIdleLoopMonitor.release(run.runId);
      },
    });
    deps.queuedTurnController = new QueuedTurnController({
      notifyUserInput: (input) => deps.liveCallCoordinator?.notifyBoundSessionUserInput(input),
      getTranscriptStore: (sessionId) => deps.getTranscriptStore(sessionId),
      hasSession: async (sessionId) => {
        if (deps.sessions.has(sessionId)) return true;
        const record = await getSessionRecord(
          getPiwinSessionIndexPath(getPiwinRoot(deps.options.piwinRoot)),
          sessionId,
        );
        return record !== undefined;
      },
      getForegroundRun: (sessionId) => deps.runRegistry.getForegroundRun(sessionId),
      getRun: (runId) => deps.runRegistry.get(runId),
      requestCancelRun: (sessionId, runId) => {
        const active = deps.runRegistry.getForegroundRun(sessionId);
        if (!active || active.runId !== runId) return undefined;
        return deps.runRegistry.requestCancel(runId, 'replace-run');
      },
      updateRunPhase: (runId, phase, detail) => {
        deps.runRegistry.updatePhase(runId, phase, detail);
      },
      settlePendingPermissions: (sessionId) => {
        for (const [requestId, pending] of deps.pendingPermissions.entries()) {
          if (pending.sessionId === sessionId) {
            pending.resolve('deny');
            deps.pendingPermissions.delete(requestId);
          }
        }
        deps.backendUserInputPending?.cancelSession(sessionId);
      },
      settlePendingExtensionUi: (sessionId) => deps.settlePendingExtensionUiForSession(sessionId),
      validatePromptAttachments: (input) => deps.validatePromptAttachments(input),
      isNativeCliWriterBlocked: (sessionId) => {
        if (deps.agentCliService !== undefined) {
          return deps.agentCliService.isDesktopWriterBlocked(sessionId);
        }
        return deps.agentCliOwnership?.isDesktopWriterBlocked(sessionId) === true;
      },
      admitPrompt: (command) =>
        handleSessionLiveCommand(command, command.id, deps.buildSessionLiveContext()).then(
          (response) => {
            const data = (response?.success ? response.data : undefined) as
              { runId?: unknown } | undefined;
            if (
              response?.success &&
              typeof data?.runId === 'string' &&
              command.input.source === 'voice-delegation' &&
              command.input.voiceCallId &&
              command.input.clientMessageId
            ) {
              deps.liveCallCoordinator?.bindQueuedDelegationRun({
                callId: command.input.voiceCallId,
                sessionId: command.sessionId,
                messageId: command.input.clientMessageId,
                runId: data.runId,
              });
            }
            return response ?? fail(command.id, 'session/prompt', 'queued prompt was not handled');
          },
        ),
      push: (message) => deps.push(message),
    });
    deps.runtimeController = new SessionRuntimeController({
      isRunInFlight: (sessionId) => {
        const generationId = deps.runtimeController.getStatus(sessionId).generationId;
        return deps.runRegistry
          .list({
            status: ['queued', 'running', 'cancelling'],
          })
          .some(
            (run) =>
              run.sessionId === sessionId ||
              (generationId !== undefined && run.runtimeGenerationId === generationId),
          );
      },
      onChanged: (status) => deps.push({ type: 'session/runtime-updated', status }),
    });
    // ADR 0040 §2/§5/§6: the residency state machine decides when a runtime
    // may be created or must be suspended. HostRuntime owns the real cleanup
    // transaction (`suspendSessionRuntime`) and the blocker predicate that
    // keeps active/cancelling/permission/UI/compaction/replacement runtimes
    // resident. §3/§8: the adaptive RSS high water (25% of system memory,
    // clamped 512–2048 MiB) powers admission eviction; worker samples are
    // cached and marked incomplete when missing/stale.
    deps.runtimeRetention = normalizeSessionRuntimeRetentionConfig(undefined);
    deps.runtimeMemoryHighWaterMiB = deriveMemoryHighWaterMiB(totalmem() / 1024 / 1024);
    deps.runtimeResourceCoordinator = createRuntimeResourceCoordinator({
      configuredMaxConcurrentRuns: DEFAULT_MAX_CONCURRENT_RUNS,
      subagentMaxConcurrency: createDefaultSubagentConfig().maxConcurrency,
    });
    deps.residencyController = createSessionRuntimeResidencyController({
      retention: {
        ...deps.runtimeRetention,
        memoryHighWaterMiB: deps.runtimeMemoryHighWaterMiB,
      },
      resolveMaxResidentRuntimes: () => {
        return (
          deps.runtimeResourceCoordinator?.getStatus().configuredMaxConcurrentRuns ??
          DEFAULT_MAX_CONCURRENT_RUNS
        );
      },
      isRuntimeProtected: (sessionId) => deps.isSessionRuntimeProtected(sessionId),
      onResidencyChanged: (entry) => {
        deps.runtimeController.setResidency(
          entry.sessionId,
          entry.state,
          entry.state === 'suspending' && entry.lastEvictionReason !== undefined
            ? { lastEvictionReason: entry.lastEvictionReason }
            : undefined,
        );
      },
      suspendRuntime: (input) => {
        return deps.suspendSessionRuntime(input.sessionId, input.runtimeGenerationId, input.reason);
      },
      onSweep: () => {
        // Keep runtime lease heartbeats fresh for every resident session so a
        // long-idle runtime never looks abandoned to a foreign Host (2-minute
        // stale window vs. 30s sweep).
        for (const sessionId of deps.runtimeLeaseStartedAt.keys()) {
          void deps.heartbeatRuntimeLease(sessionId).catch(() => undefined);
        }
      },
      sampleMemory: () => {
        const hostRssMiB = Math.max(1, Math.round(process.memoryUsage().rss / 1024 / 1024));
        const worker = deps.workerRssSample;
        if (!worker || worker.rssMiB <= 0) {
          return { hostRssMiB, sampleCompleteness: worker?.completeness ?? 'missing' };
        }
        return {
          hostRssMiB,
          workerRssMiB: worker.rssMiB,
          sampleCompleteness: worker.completeness,
        };
      },
    });
    deps.runtimeReplacementEngine = new SessionRuntimeReplacementEngine({
      controller: deps.runtimeController,
      getActiveGenerationId: (sessionId) =>
        deps.runtimeController.getStatus(sessionId).generationId,
      getRunIds: (_sessionId, generationId, delegationRunId) => {
        const parentRunId = delegationRunId === undefined
          ? undefined
          : deps.runRegistry.get(delegationRunId)?.parentRunId;
        return deps.runRegistry
          .list({ status: ['queued', 'running', 'cancelling'] })
          .filter((run) => run.runtimeGenerationId === generationId &&
            // A plan coordinator awaits this foreground prompt; it does not
            // own old backend activity and cannot be joined by its own child.
            !(run.kind === 'plan-execution' && run.runId === parentRunId))
          .map((run) => run.runId);
      },
      waitForRuns: async (runIds) => {
        await Promise.all(runIds.map((runId) => deps.runRegistry.join(runId)));
      },
      compileCandidate: (sessionId, generationId, settingsRevision, excludeSeedMessageId, delegationRunId) => {
        const compile = () => deps.compileRuntimeCandidate(
          sessionId, generationId, settingsRevision, excludeSeedMessageId,
        );
        return delegationRunId === undefined
          ? deps.runExecutionContext.exit(compile)
          : deps.runExecutionContext.run(delegationRunId, compile);
      },
      disposeGeneration: (sessionId, generationId) =>
        deps.disposeRuntimeGeneration(sessionId, generationId),
      createGeneration: (sessionId, candidate) =>
        deps.createRuntimeGeneration(sessionId, candidate),
      onPublished: (sessionId, candidate) => {
        deps.sessionRuntimeDelegationModes.set(sessionId, candidate.delegationMode ?? 'auto');
      },
      rollbackGeneration: (sessionId, generationId) =>
        deps.rollbackRuntimeGeneration(sessionId, generationId),
      abortGeneration: (sessionId, generationId) =>
        deps.abortRuntimeGeneration(sessionId, generationId),
      onCleanupError: ({ sessionId, generationId, error }) => {
        deps.push({
          type: 'host/log',
          level: 'error',
          message: `runtime replacement cleanup failed for ${sessionId}/${generationId}: ${formatError(error)}`,
        });
      },
    });
    // Single process owner for Desktop UI lifecycle + SDK session tools.
    const rootDir = getPiwinRoot(options.piwinRoot);
    const mcpManager = createMcpLifecycleManager(rootDir);
    deps.mcpManager = mcpManager;
    // CE-JOB: unified job controller — sole authority for non-interactive
    // OS child processes (ADR 0030 Phase B). No legacy compatibility layer.
    // ADR 0030: durable JobRecord persistence for host-start reconciliation.
    const jobRecordStore = createFileRecordStore(join(rootDir, 'jobs', 'records.json'));
    const jobController = createJobRegistry({
      recordStore: jobRecordStore,
      // Admission policy is derived from the persisted settings on every
      // start, so a settings tighten (maxProcesses / enabled) applies to new
      // Jobs immediately without killing already-running Jobs (ADR 0030 B1).
      getJobPolicy: async () => {
        try {
          const config = await loadPiwinConfig(deps.options.piwinRoot);
          const processConfig = config.process;
          const maxActiveJobs =
            typeof processConfig?.maxProcesses === 'number' && processConfig.maxProcesses > 0
              ? processConfig.maxProcesses
              : 8;
          return {
            enabled: processConfig?.enabled !== false,
            maxActiveJobs,
          };
        } catch {
          // Unreadable settings must not silently block or permit Jobs; keep
          // the safe default (enabled with the registry default capacity).
          return { enabled: true, maxActiveJobs: 8 };
        }
      },
      getTrustedProjectRoots: async () => {
        try {
          const roots = await listTrustedProjectRoots(deps.options.piwinRoot);
          // A dispatched worktree child is allowed to run in its own copy.
          // The directory is not a trusted project, and the grant ends with the child.
          return [
            ...roots,
            ...trustedWorktreeRoots([...deps.subagentSessionContexts.values()], roots),
          ];
        } catch (error) {
          const detail = formatError(error);
          deps.push({
            type: 'host/log',
            level: 'warn',
            message: `trusted project roots read failed (jobs): ${detail}`,
          });
          // The built-in No Repo workspace stays trusted even when the project
          // store is unreadable; nothing else is granted by this fallback.
          return [getPiwinGeneralWorkspacePath(getPiwinRoot(deps.options.piwinRoot))];
        }
      },
      onEvent: (event: JobRegistryEvent) => deps.emitJobEvent(event),
    });
    deps.jobController = jobController;

    const commonHostOptions = {
      mode: options.mode,
      ...(options.piwinRoot ? { piwinRoot: options.piwinRoot } : {}),
      onGenerationCreated: (
        sessionId: string,
        generationId: string,
        settingsRevision: string,
        extensionSetRevision?: string,
      ) =>
        deps.runtimeController.attachGeneration(
          sessionId,
          generationId,
          settingsRevision,
          extensionSetRevision,
        ),
      onGenerationCompiled: (
        sessionId: string,
        generationId: string,
        extensions: readonly LoadedExtensionRef[],
      ) => deps.runtimeController.recordLoadedExtensions(sessionId, generationId, extensions),
      onGenerationDetached: async (sessionId: string) => {
        // Cancel only this generation's pending native inputs before forgetting it.
        // A replacement generation's later inputs must not be swept by cancelSession.
        const detachedGenerationId = deps.runtimeController.getStatus(sessionId).generationId;
        if (detachedGenerationId !== undefined) {
          deps.backendUserInputPending?.cancelGeneration(sessionId, detachedGenerationId);
        }
        deps.runtimeController.detachGeneration(sessionId);
        deps.sessionHostToolPort?.clearSession(sessionId);
        await deps.releaseGenerationToolSurfaces(sessionId);
      },
      getMcpConfig: async (sessionId: string, runtimeGenerationId: string) =>
        deps.getGenerationMcpConfig(sessionId, runtimeGenerationId),
      getMcpCapabilityBrief: async (sessionId: string, runtimeGenerationId: string) =>
        deps.getGenerationMcpCapabilityBrief(sessionId, runtimeGenerationId),
      getPermissionRulesRevision: (sessionId: string, runtimeGenerationId: string) =>
        deps.generationPermissionRuleRevisions.get(`${sessionId}\u0000${runtimeGenerationId}`),
      restrictToolSurface: (
        sessionId: string,
        runtimeGenerationId: string,
        toolNames: readonly string[],
        toolboxTargetNames: readonly string[],
        mcpCatalogEnabled: boolean,
      ) => {
        if (
          !deps.sessionHostToolPort?.restrictGeneration(
            sessionId,
            runtimeGenerationId,
            toolNames,
            toolboxTargetNames,
            mcpCatalogEnabled,
          )
        ) {
          throw new Error(
            `compiled Host tool surface is not registered: ${sessionId}/${runtimeGenerationId}`,
          );
        }
      },
      getCurrentRunId: () => deps.runExecutionContext.getStore(),
      // Stop settles these waits per session (settlePendingExtensionUiForSession),
      // so the backend's own AbortSignal is not needed here.
      requestExtensionUi: (input: ExtensionUiRequest & { sessionId: string }) =>
        deps.requestExtensionUi(input),
      publishExtensionUi: (sessionId: string, update: ExtensionUiSurfaceUpdate) =>
        deps.extensionUiSurfaces.apply(sessionId, update),
      resetExtensionUi: (sessionId: string) => deps.extensionUiSurfaces.reset(sessionId),
      ...(options.testFixture !== undefined ? { testFixture: options.testFixture } : {}),
      getSubscriptionCompileContext: async () => {
        const accounts = (await deps.subscriptionAuth?.chatResolveInput()) ?? { accounts: [] };
        return {
          usableSubscriptionProviderIds: accounts.accounts
            .filter((account) => isSubscriptionAccountUsable(account))
            .map((account) => account.providerId),
          subscriptionAccounts: accounts,
        };
      },
    };
    if (options.mock === true) {
      deps.sessionHostToolPort = null;
      deps.host = new ProductAgentHost({
        ...commonHostOptions,
        mock: true,
        ...(options.mockFileChanges === true ? composeMockFileChanges(deps, options) : {}),
      });
      // Lifecycle stand-in: same commands, no worker processes or worktrees.
      // The field's type is the production class; only the methods the command
      // path calls are implemented, so the cast stays at this one boundary.
      if (options.mockSubagents === true) {
        deps.subagentOrchestrator = createMockSubagentOrchestrator({
          ...(options.piwinRoot !== undefined ? { piwinRoot: options.piwinRoot } : {}),
          push: (message) => deps.push(message),
        }) as unknown as SubagentOrchestrator;
      }
    } else {
      deps.turnChangeRuntime = openTurnChangeRuntime({
        hostInstanceId: deps.hostInstanceId,
        ...(options.piwinRoot !== undefined ? { piwinRoot: options.piwinRoot } : {}),
        push: (message) => deps.push(message),
        retention: {
          onError: (error) => {
            deps.push({
              type: 'host/log',
              level: 'warn',
              message: `turn-change retention sweep failed: ${formatError(error)}`,
            });
          },
        },
      });
      void recoverTurnChangeRuntimeAtStartup(deps.turnChangeRuntime)
        .then((recovery) => {
          if (recovery.operations.length > 0) {
            deps.push({
              type: 'host/log',
              level: 'warn',
              message: `turn-change startup recovery: ${recovery.operations
                .map((operation) => `${operation.operationId}=${operation.status}`)
                .join(', ')}`,
            });
          }
        })
        .catch((error: unknown) => {
          deps.push({
            type: 'host/log',
            level: 'error',
            message: `turn-change startup recovery failed: ${formatError(error)}`,
          });
        });
      deps.subagentResultService = createSubagentResultService({
        changeStore: deps.turnChangeRuntime.store,
        objectStore: deps.turnChangeRuntime.objectStore,
        operationStore: deps.turnChangeRuntime.store,
      });
      deps.sessionHostToolPort = createSessionHostToolExecutionPort({
        isSessionKnown: (sessionId) =>
          deps.runtimeController.hasActiveGeneration(sessionId) ||
          deps.sessions.has(sessionId) ||
          deps.subagentSessionContexts.has(sessionId),
        capture: deps.turnChangeRuntime.capture,
        tracker: deps.turnChangeRuntime.tracker,
        getRuntimeGenerationId: (sessionId) =>
          deps.subagentSessionContexts.get(sessionId)?.runtimeGenerationId ??
          deps.runtimeController.getStatus(sessionId).generationId,
        isRunAdmitted: (runId, sessionId, runtimeGenerationId) => {
          const run = deps.runRegistry.get(runId);
          const admitted =
            run?.status === 'running' &&
            run.sessionId === sessionId &&
            run.runtimeGenerationId === runtimeGenerationId;
          if (!admitted) {
            // CE run-admission diagnostics: log WHY a tool frame was rejected.
            // The model sees only "run is not admitted for tool execution", so
            // the exact failure reason must be captured host-side.
            const denialKey = `${sessionId}\u0000${runId}`;
            const count = (deps.runAdmissionDenials.get(denialKey) ?? 0) + 1;
            deps.runAdmissionDenials.set(denialKey, count);
            const foreground = deps.runRegistry.getForegroundRun(sessionId);
            const activeGeneration = deps.runtimeController.getStatus(sessionId).generationId;
            let why: string;
            if (!run) {
              why = 'run-missing';
            } else if (run.status !== 'running') {
              why = `status=${run.status}`;
            } else if (run.sessionId !== sessionId) {
              why = `session-mismatch run=${run.sessionId} frame=${sessionId}`;
            } else {
              why = `generation-mismatch run=${run.runtimeGenerationId} frame=${runtimeGenerationId}`;
            }
            // First denial per (runId, sessionId) logs in full; repeats are
            // sampled at 1/10 to avoid flooding the host log during loops.
            if (count === 1 || count % 10 === 0) {
              deps.push({
                type: 'host/log',
                level: 'warn',
                message:
                  `run admission denied (x${count}): runId=${runId} sessionId=${sessionId} ` +
                  `why=${why} frameGen=${runtimeGenerationId} ` +
                  `activeGen=${activeGeneration} foregroundRun=${foreground?.runId ?? '-'} ` +
                  `foregroundStatus=${foreground?.status ?? '-'}`,
              });
            }
          }
          return admitted;
        },
        // Repair spec WP2: the live safety predicate reads only exact
        // capability-restriction domains on every tool call. A Web source
        // switch still makes the runtime stale, but does not disable all Web
        // tools while the replacement generation is being prepared.
        isToolDisabled: createImmediateSafetyPredicate({
          getPendingDomains: (sessionId) => {
            const safetySessionId =
              deps.subagentSessionContexts.get(sessionId)?.parentSessionId ?? sessionId;
            return deps.runtimeController.getImmediateTighteningDomains(safetySessionId);
          },
          getPendingRestrictions: (sessionId) => {
            const safetySessionId =
              deps.subagentSessionContexts.get(sessionId)?.parentSessionId ?? sessionId;
            return deps.runtimeController.getImmediateRestrictions(safetySessionId);
          },
        }),
      });
      deps.agentWorkerSupervisor = deps.createAgentWorkerSupervisor();
      deps.host = new ProductAgentHost({
        ...commonHostOptions,
        mock: false,
        hostToolExecution: deps.sessionHostToolPort,
        buildToolDescriptors: async (
          sessionId,
          runtimeGenerationId,
          model,
          mode = 'active',
          projectPath,
          conversationSession,
        ) => {
          const tools = await deps.buildSessionHostToolsForSession(
            sessionId,
            runtimeGenerationId,
            model,
            mode,
            projectPath,
            conversationSession,
          );
          return descriptorsFromTools(tools);
        },
        buildToolFamilyIndex: async (
          sessionId,
          runtimeGenerationId,
          model,
          mode = 'active',
          projectPath,
          conversationSession,
        ) => {
          const tools = await deps.buildSessionHostToolsForSession(
            sessionId,
            runtimeGenerationId,
            model,
            mode,
            projectPath,
            conversationSession,
          );
          return toolFamilyIndex(tools);
        },
        // Resolve trust from the project store so untrusted projects
        // cannot compile write/process/bash/delegate capabilities.
        trustResolver: async (projectPath: string) => {
          try {
            if (isGeneralWorkspacePath(projectPath, deps.options.piwinRoot)) {
              return true;
            }
            const rootDir = getPiwinRoot(deps.options.piwinRoot);
            const projects = await listProjects(getPiwinProjectsPath(rootDir));
            const record = projects.find((p) => p.path === projectPath);
            return record?.trust === 'trusted';
          } catch {
            return false;
          }
        },
        workerSupervisor: deps.agentWorkerSupervisor,
      });

      // ADR 0030 Phase D-3: compose the production SubagentOrchestrator.
      // Only non-mock mode gets real worker processes, workspace services,
      // and integration coordinators. Mock mode leaves the orchestrator null
      // and batch IPC returns a normalized not-ready response.
      deps.composeSubagentOrchestrator();
    }
    composeHostLive(deps);
    composeExternalAgentBackend(deps, options);
    deps.subscriptionAuth?.bindCancelRuns((providerId) =>
      cancelRunsForSubscriptionProvider(deps, providerId),
    );
    deps.subscriptionAuth?.bindSettingsApplied((result) =>
      applySettingsRuntimeImpact(deps, result),
    );
    deps.subscriptionAuth?.bindRelocatePersist((fromProviderId, toProviderId) =>
      rewritePersistedChannelRefs({
        ...(options.piwinRoot !== undefined ? { piwinRoot: options.piwinRoot } : {}),
        fromProviderId,
        toProviderId,
        sessionModels: deps.sessionModels,
      }),
    );
    leaseCompromiseHandler = (error) => {
      deps.ready = false;
      deps.hostClosing = true;
      deps.push({
        type: 'host/log',
        level: 'error',
        message: `piwin root ownership was compromised: ${error.message}`,
      });
      void deps.dispose().catch(() => undefined);
    };
  } catch (error) {
    try {
      rootLease?.release();
    } catch (releaseError) {
      throw new AggregateError(
        [error, releaseError],
        'HostRuntime initialization failed and root ownership could not be released cleanly',
      );
    }
    throw error;
  }
}
