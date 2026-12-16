/**
 * Extracted from HostRuntime. Behavior is unchanged; HostRuntime remains
 * the composition root and calls these functions with a kernel view of `this`.
 */

import { recordFinalizedUsageToLedger } from './host-runtime-usage-ledger.js';
import {
  sanitizeAgentFailure,
  formatError,
  isRunTerminal,
  type AgentEvent,
  type JobController,
} from '@piwin/contracts';
import { AgentWorkerSupervisor, PIWIN_PI_AGENT_DIR_ENV } from '@piwin/agent-host';
import { guardWorkerAcquire } from './worker-pool-policy.js';
import { createMcpLifecycleManager, type McpLifecycleManager } from '@piwin/mcp';
import { type JobRegistryEvent } from '@piwin/process';
import { type PetStateStore } from './pet-state-store.js';

import { finalizeRunTranscriptArtifacts } from './transcript-stream-settler.js';
import { loadPiwinConfig } from './config-store.js';
import { getPiwinPiAgentDir, getPiwinRoot } from './paths.js';

import type { HostRuntimeKernel } from './host-runtime-kernel.js';
import { getBundledModuleEntrySync } from './modules/bundled-module-loader.js';
import { isSubagentInvocationEvent } from './subagent-invocation-activity.js';

export async function getNotesServices(deps: HostRuntimeKernel): Promise<{
  store: import('@piwin/notes').NoteStore;
}> {
  const entry = await deps.moduleLoader.loadEntry('knowledge');
  if (!entry?.getNotesServices) {
    throw new Error('Optional module "knowledge" is not active.');
  }
  return entry.getNotesServices(deps);
}

export async function getCardStore(
  deps: HostRuntimeKernel,
): Promise<import('@piwin/flashcards').CardStore> {
  const entry = await deps.moduleLoader.loadEntry('study');
  if (!entry?.getCardStore) {
    throw new Error('Optional module "study" is not active.');
  }
  return entry.getCardStore(deps);
}

export async function getStudyService(
  deps: HostRuntimeKernel,
): Promise<import('@piwin/flashcards').StudyService> {
  const entry = await deps.moduleLoader.loadEntry('study');
  if (!entry?.getStudyService) {
    throw new Error('Optional module "study" is not active.');
  }
  return entry.getStudyService(deps);
}

export async function getFolderRag(
  deps: HostRuntimeKernel,
): Promise<import('@piwin/doc-rag').FolderRag> {
  const entry = await deps.moduleLoader.loadEntry('knowledge');
  if (!entry?.getFolderRag) {
    throw new Error('Optional module "knowledge" is not active.');
  }
  return entry.getFolderRag(deps);
}

export function isForegroundSessionTurn(
  run: import('@piwin/contracts').ExecutionRunRecord,
): boolean {
  return run.kind === 'session-turn';
}

export function notifyForegroundSessionTurnTerminal(
  deps: HostRuntimeKernel,
  run: import('@piwin/contracts').ExecutionRunRecord,
): void {
  if (!isForegroundSessionTurn(run)) {
    return;
  }
  if (run.status !== 'completed' && run.status !== 'cancelled' && run.status !== 'failed') {
    return;
  }
  const automationEntry = deps.moduleLoader
    ? deps.moduleLoader.getEntrySync('automation')
    : !deps.featureModules || deps.featureModules.isEffective('automation')
      ? getBundledModuleEntrySync('automation')
      : null;
  automationEntry?.onForegroundTurnTerminal?.(deps, run);
  const outcome = run.status;
  void deps.sessionContextCoordinator
    ?.noteRunTerminal({ sessionId: run.sessionId, runId: run.runId, outcome })
    .catch((error: unknown) => {
      deps.push({
        type: 'host/log',
        level: 'warn',
        message: `session context run terminal failed: ${formatError(error)}`,
      });
    });
}

/**
 * Maps normalized AgentEvent → CE-HOOK events and runs matching hooks.
 * Failures are logged only; they never fail the original agent turn.
 */
export function hookEventForAgentEvent(
  event: AgentEvent,
): import('@piwin/contracts').HookEventName | null {
  if (event.type === 'session/started') return 'agent_start';
  if (event.type === 'session/ended') return 'agent_end';
  if (event.type === 'message/start' && event.role === 'user') return 'turn_start';
  if (event.type === 'tool/end') return 'tool_execution_end';
  return null;
}

export async function dispatchHooksForAgentEvent(
  deps: HostRuntimeKernel,
  sessionId: string,
  event: AgentEvent,
): Promise<void> {
  const entry = await deps.moduleLoader.loadEntry('automation');
  await entry?.dispatchHooksForAgentEvent?.(deps, sessionId, event);
}

export async function runCronJob(
  deps: HostRuntimeKernel,
  job: import('@piwin/contracts').CronJob,
): Promise<{
  ok: boolean;
  message?: string;
}> {
  const entry = await deps.moduleLoader.loadEntry('automation');
  if (!entry?.runCronJob) {
    return { ok: false, message: 'Optional module "automation" is not active.' };
  }
  return entry.runCronJob(deps, job);
}

export function createAgentWorkerSupervisor(deps: HostRuntimeKernel): AgentWorkerSupervisor {
  const piRuntimeAgentDir = getPiwinPiAgentDir(deps.options.piwinRoot);
  return guardWorkerAcquire(
    new AgentWorkerSupervisor({
    settings: { maxActiveWorkers: deps.supervisorMax },
    worker: {
      env: { [PIWIN_PI_AGENT_DIR_ENV]: piRuntimeAgentDir },
      ...(deps.options.agentWorkerScript
        ? { workerScript: deps.options.agentWorkerScript }
        : {}),
    },
    onEvent: (sessionId, event) => {
      const childContext = deps.subagentSessionContexts.get(sessionId);
      if (!childContext) return;
      deps.push({
        type: 'subagent/stream',
        parentSessionId: childContext.parentSessionId,
        childSessionId: sessionId,
        event,
      });
      // One call folds activity and the Host-owned tool/token counters.
      if (childContext.invocationId && isSubagentInvocationEvent(event)) {
        void deps.subagentOrchestrator
          ?.recordInvocationEvent(childContext.invocationId, event)
          .catch((error: unknown) => {
            deps.push({
              type: 'host/log',
              level: 'warn',
              message: `subagent invocation activity persistence failed: ${formatError(error)}`,
            });
          });
      }
      // Worker children bypass the session event router, so their finalized
      // model calls must reach the usage ledger here (dedup by measurementId).
      if (event.type === 'usage/finalized') {
        void recordFinalizedUsageToLedger(deps, sessionId, event.measurement);
      }
      const recorder = deps.transcriptRecorders.get(sessionId);
      if (recorder) {
        void recorder.recordEvent(event).catch((error: unknown) => {
          deps.push({
            type: 'host/log',
            level: 'warn',
            message: `subagent transcript event failed: ${formatError(error)}`,
          });
        });
      }
    },
    onWorkerExit: ({ sessionId, runtimeGenerationId, code }) => {
      const affectedRuns = deps.runRegistry
        .list({
          status: ['queued', 'running', 'cancelling'],
        })
        .filter(
          (run) => run.sessionId === sessionId && run.runtimeGenerationId === runtimeGenerationId,
        );
      for (const run of affectedRuns) {
        void deps.cleanupAfterWorkerCrash(
          run.runId,
          `worker exited unexpectedly (code ${code ?? 'unknown'})`,
        );
      }
    },
    onToolCall: (frame, signal) => {
      const runId = frame.context.runId;
      if (!runId) {
        return Promise.resolve({
          ok: false,
          code: 'tool-not-available' as const,
          message: 'worker tool call has no active Run identity',
        });
      }
      return deps.runExecutionContext.run(
        runId,
        () =>
          deps.sessionHostToolPort?.execute(
            {
              sessionId: frame.context.sessionId,
              runtimeGenerationId: frame.context.runtimeGenerationId,
              runId,
              ...(frame.context.toolCallId ? { toolCallId: frame.context.toolCallId } : {}),
              toolName: frame.toolName,
              arguments: (frame.args ?? {}) as Record<string, unknown>,
            },
            signal,
          ) ??
          Promise.resolve({
            ok: false,
            code: 'tool-not-available' as const,
            message: 'host tool port not available',
          }),
      );
    },
  }),
    deps,
  );
}

/**
 * Give the normal async owner one turn to observe the worker rejection. If
 * it does not, perform the same job/correlator/transcript cleanup as the
 * regular Run termination path before forcing a failed terminal state.
 */
export async function cleanupAfterWorkerCrash(
  deps: HostRuntimeKernel,
  runId: string,
  message: string,
): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const run = deps.runRegistry.get(runId);
  if (!run || isRunTerminal(run.status)) return;
  const rootRunId = run.rootRunId;
  if (deps.workerCrashCleanupRoots.has(rootRunId)) return;
  deps.workerCrashCleanupRoots.add(rootRunId);
  try {
    const subtree = deps.runRegistry.list({ rootRunId });
    const activeSiblingRuns = subtree.filter(
      (candidate) =>
        candidate.runId !== runId &&
        candidate.runId !== rootRunId &&
        !isRunTerminal(candidate.status),
    );
    // Close admission for the complete tree, not only the crashed leaf.
    // This prevents sibling tasks from continuing after one worker has died.
    deps.runRegistry.cancelRun(rootRunId);
    await Promise.all(activeSiblingRuns.map((candidate) => deps.runRegistry.join(candidate.runId)));

    for (const candidate of subtree) {
      if (deps.jobController) {
        await deps.jobController.stopByRun(candidate.runId, 'failed').catch(() => undefined);
      }
      deps.runEventCorrelator.markRunTerminal(candidate.sessionId, candidate.runId);
      const recorder = deps.transcriptRecorders.get(candidate.sessionId);
      if (recorder) {
        await recorder.flush().catch(() => undefined);
      }
    }

    // The crashed worker has no normal owner left to acknowledge its abort.
    // Terminalize that leaf after siblings have joined so SC-09 remains true;
    // the batch/foreground owner can then finish the root Run normally.
    if (deps.runRegistry.isActive(runId)) {
      const crashed = deps.runRegistry.get(runId);
      if (crashed) {
        try {
          await deps.withTranscriptStore(crashed.sessionId, (store) =>
            finalizeRunTranscriptArtifacts(store, {
              runId,
              outcome: 'failed',
              interventionReason: 'worker-crash',
              terminalMessage: message,
              failure: sanitizeAgentFailure({
                code: 'backend-worker-crash',
                origin: 'runtime',
                message,
                retriable: true,
              }),
            }),
          );
        } catch (error) {
          deps.push({
            type: 'host/log',
            level: 'warn',
            message: `run transcript finalization failed for ${runId}: ${formatError(error)}`,
          });
        }
      }
      deps.runRegistry.terminate(runId, 'failed', 'worker-crash', message);
    }
  } finally {
    deps.workerCrashCleanupRoots.delete(rootRunId);
  }
}

export function getJobController(deps: HostRuntimeKernel): JobController {
  if (!deps.jobController) {
    throw new Error('Job controller is not available');
  }
  return deps.jobController;
}

export function emitJobEvent(deps: HostRuntimeKernel, event: JobRegistryEvent): void {
  deps.push(event);
}

export async function stopProcessesForSession(
  deps: HostRuntimeKernel,
  sessionId: string,
): Promise<void> {
  if (!deps.jobController) {
    return;
  }
  const cleanup = await deps.jobController.stopBySession(sessionId, 'session-closed');
  if (cleanup.failedJobIds.length > 0) {
    // Cleanup failure must reach the lifecycle boundary; the caller decides
    // whether the session transition fails or degrades (ADR 0030 B4).
    throw new Error(
      `session job cleanup failed for ${sessionId}: ${cleanup.failedJobIds.join(', ')}`,
    );
  }
}

export function getMcpManager(deps: HostRuntimeKernel): McpLifecycleManager {
  if (deps.hostClosing) {
    throw new Error('host-closing');
  }
  if (!deps.mcpManager) {
    deps.mcpManager = createMcpLifecycleManager(getPiwinRoot(deps.options.piwinRoot));
  }
  return deps.mcpManager;
}

export function isRpcWorkerMode(deps: HostRuntimeKernel): boolean {
  // RPC mode always means a piwin-owned worker process (ADR 0030 Phase E).
  // The worker backend supports extensions, prompts, and compaction.
  // Stock Pi RPC is not a product path.
  return deps.host.mode === 'rpc';
}

export async function ensurePetStateStore(deps: HostRuntimeKernel): Promise<PetStateStore> {
  const entry = await deps.moduleLoader.loadEntry('personalization');
  if (!entry?.ensurePetStateStore) {
    throw new Error('Optional module "personalization" is not active.');
  }
  return entry.ensurePetStateStore(deps);
}
