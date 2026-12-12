/**
 * Extracted from HostRuntime. Behavior is unchanged; HostRuntime remains
 * the composition root and calls these functions with a kernel view of `this`.
 */

import { join } from 'node:path';
import { WorkerTaskRunner } from '@piwin/agent-host';
import {
  formatError,
  DEFAULT_MAX_CONCURRENT_RUNS,
  createDefaultSubagentConfig,
  resolveActiveCompactionDelegation,
} from '@piwin/contracts';
import { createSubagentWorkerAdmission } from './subagent-worker-admission.js';
import {
  removeWorktree,
  integrateWorktreeChanges,
  integrateSnapshotChanges,
  isWorktreeBaseClean,
} from '@piwin/git';

import {
  createSessionRecord,
  getSessionRecord,
  upsertSessionRecord,
  listChildSessions,
  createSubagentRunStore,
} from '@piwin/session';
import { loadPiwinConfig } from './config-store.js';
import { createSecretResolver } from './secret-resolver.js';
import { findEnabledProvider, resolveDefaultModelRef } from './provider-helpers.js';
import { SubagentModelPreflightError, subagentModelPreflightsFor, unavailableSubagentModel } from './subagent-model-preflight.js';
import { getPiwinGeneralWorkspacePath, getPiwinRoot, getPiwinSessionIndexPath } from './paths.js';
import { indexRecordToSummary } from './session-summary-map.js';
import { SubagentOrchestrator } from './subagent-orchestrator.js';
import { freezeSubagentChildResult } from './subagent-result-freeze.js';
import {
  recoverSubagentApplyOperations,
  projectSubagentApplyReservations,
} from './subagent-apply-reconcile.js';
import {
  enrichSubagentTaskResult,
  hydrateSubagentResultService,
  projectSubagentResultSummary,
} from './subagent-result-projection.js';
import type { SubagentTaskPreflightContext } from './subagent-orchestrator.js';
import { resolveSubagentChildPrompt } from './subagent-lifecycle-service.js';
import { resolveSubagentBaseCheckout } from './subagent-base-checkout.js';
import {
  SUBAGENT_RESULT_EXPIRY_MS,
  expireStaleSubagentResults,
  readSnapshotCommitTimeMs,
} from './subagent-result-expiry.js';
import { createSubagentWorkspaceService } from './subagent-workspace-service.js';
import { createSubagentWorktreeGcController } from './subagent-worktree-gc.js';
import { createWriterSlotPool } from './subagent-writer-slots.js';
import { prepareWorktreeDependencies } from './subagent-worktree-dependencies.js';
import { resolveSubagentParentLocation } from './subagent-parent-scope.js';
import {
  buildPersistedSubagentRepair,
  isPersistedSubagentStateCurrent,
  selectPersistedSubagentChild,
  subagentSessionStatusForResult,
  terminalizePersistedInvocation,
} from './subagent-reconciliation.js';
import {
  createSubagentIntegrationCoordinator,
  createGitWorktreeIntegrationAdapter,
} from './subagent-integration-coordinator.js';
import { createRuntimeResourceCoordinator } from './runtime-resource-coordinator.js';
import type {
  SubagentRuntimeSnapshot,
  SubagentTaskSpec,
  SubagentTaskResult,
  SubagentWorkspaceLease,
} from '@piwin/contracts';

import type { HostRuntimeKernel } from './host-runtime-kernel.js';

/**
 * ADR 0030 Phase D-3: compose the production SubagentOrchestrator with
 * real worker processes, workspace services, and integration coordinators.
 *
 * Called only in non-mock mode from the constructor. All components are
 * nullable so mock mode and dispose() can safely skip them.
 */
export function composeSubagentOrchestrator(deps: HostRuntimeKernel): void {
  // Reuse the foreground supervisor. It is the sole worker process
  // authority for both foreground RPC sessions and subagent tasks.
  if (!deps.agentWorkerSupervisor) {
    deps.agentWorkerSupervisor = deps.createAgentWorkerSupervisor();
  }

  // Create the worker task runner — adapter from SubagentTaskRunner to
  // the worker supervisor.
  const taskRunner = new WorkerTaskRunner({
    supervisor: deps.agentWorkerSupervisor,
    admission: createSubagentWorkerAdmission(deps),
  });

  // Create the workspace service. Use a general-scope path as the default
  // project path; project-scoped sessions will override via the task spec's
  // parentSessionId → sessionProjects lookup in prepareTask.
  const rootDir = getPiwinRoot(deps.options.piwinRoot);
  const runStore = createSubagentRunStore({ runsDir: join(rootDir, 'subagent-runs') });
  const defaultProjectPath = getPiwinGeneralWorkspacePath(rootDir);
  // Writes are already serialized per project, so one reused checkout is all
  // the isolation a write task needs. One slot per project replaces a fresh
  // worktree (and a fresh dependency install) per task.
  const writerSlotPool = createWriterSlotPool();
  const workspaceBaseline = process.env.PIWIN_SUBAGENT_BASELINE === 'workspace';
  deps.subagentWorkspaceService = createSubagentWorkspaceService({
    projectPath: defaultProjectPath,
    worktreeStorageRoot: join(rootDir, 'worktrees'),
    writerSlotPool,
    workspaceBaseline,
    resolveProjectPath: async (task) => {
      const parentRecord = await getSessionRecord(
        getPiwinSessionIndexPath(rootDir),
        task.parentSessionId,
      );
      if (!parentRecord) {
        throw new Error(`subagent parent session not found: ${task.parentSessionId}`);
      }
      return resolveSubagentParentLocation(
        parentRecord,
        task.isolationOverride ?? 'readonly',
        defaultProjectPath,
      ).workspacePath;
    },
    resolveBaseCheckout: async (task, projectPath) => {
      const parentRecord = await getSessionRecord(
        getPiwinSessionIndexPath(rootDir),
        task.parentSessionId,
      );
      return resolveSubagentBaseCheckout({
        projectPath,
        ...(task.baseBranch ? { baseBranch: task.baseBranch } : {}),
        ...(parentRecord?.workingDirectory
          ? { workingDirectory: parentRecord.workingDirectory }
          : {}),
      });
    },
    dirtyBasePolicy: async () => {
      const config = await loadPiwinConfig(deps.options.piwinRoot);
      return config.subagents?.dirtyBasePolicy ?? 'ask';
    },
    parallelWritePolicy: 'worktree-only',
    prepareWorktreeDependencies: (input) => prepareWorktreeDependencies(input),
    requestDirtyBasePermission: async (task, projectPath) => {
      const activeRunId = deps.runRegistry.getForegroundRun(task.parentSessionId)?.runId;
      const signal = activeRunId ? deps.runRegistry.getSignal(activeRunId) : undefined;
      const decision = await deps.requestPermission({
        sessionId: task.parentSessionId,
        projectPath,
        action: 'subagent:dirty-base',
        detail: workspaceBaseline
          ? 'Allow this writer to copy the current checkout, including allowed uncommitted files, into its isolated worktree for this run?'
          : `Parallel write task ${task.id} wants to start from a dirty repository. Continue for this run?`,
        defaultDecision: 'deny',
        ...(signal ? { signal } : {}),
      });
      return decision === 'allow' ? 'allow' : 'deny';
    },
  });

  // Create the integration coordinator with git functions from @piwin/git.
  const integrationAdapter = createGitWorktreeIntegrationAdapter(
    integrateWorktreeChanges,
    integrateSnapshotChanges,
  );
  deps.subagentIntegrationCoordinator = createSubagentIntegrationCoordinator({
    integrateWorktree: integrationAdapter,
    isBaseClean: isWorktreeBaseClean,
    ...(deps.turnChangeRuntime
      ? {
          workspaceWriteGate: deps.turnChangeRuntime.gate,
          applyReservation: deps.turnChangeRuntime.store,
        }
      : {}),
    removeWorktree: async (
      worktreePath: string,
      parentRepoPath: string,
      worktreeBranch?: string,
    ) => {
      await removeWorktree({
        projectPath: parentRepoPath,
        worktreePath,
        force: true,
        ...(worktreeBranch ? { worktreeBranch } : {}),
      });
    },
  });

  // Create the runtime resource coordinator from product execution config,
  // never from Worker Supervisor capacity.
  if (!deps.runtimeResourceCoordinator) {
    deps.runtimeResourceCoordinator = createRuntimeResourceCoordinator({
      configuredMaxConcurrentRuns: DEFAULT_MAX_CONCURRENT_RUNS,
      subagentMaxConcurrency: createDefaultSubagentConfig().maxConcurrency,
      processIsolation: deps.agentWorkerSupervisor.getStatus().processIsolation,
      residentRuntimeLimit: deps.residencyController.getMaxResidentRuntimes(),
    });
  }

  // Create the orchestrator with a dynamic generation ID getter.
  deps.subagentOrchestrator = new SubagentOrchestrator({
    taskRunner,
    workspaceService: deps.subagentWorkspaceService,
    prepareTask: (input) => deps.prepareSubagentTask(input),
    preflightTask: (input) => deps.preflightSubagentTask(input.task),
    integrationCoordinator: deps.subagentIntegrationCoordinator,
    ...(deps.turnChangeRuntime
      ? {
          freezeChildResult: ({ result, lease }) => {
            const runtime = deps.turnChangeRuntime;
            if (!runtime) {
              return Promise.resolve(result);
            }
            return freezeSubagentChildResult({
              store: runtime.store,
              result,
              lease,
            });
          },
        }
      : {}),
    resourceCoordinator: deps.runtimeResourceCoordinator,
    runRegistry: deps.runRegistry,
    runStore,
    push: (message) => {
      deps.push(message);
    },
    onTaskResult: async ({ parentSessionId, result }) => {
      await deps.persistSubagentTaskResult(parentSessionId, result);
    },
    getRuntimeGenerationId: (parentSessionId) => {
      const genId = deps.runtimeController.getStatus(parentSessionId).generationId;
      if (!genId) {
        throw new Error(
          `subagent runtime generation unavailable for parent session ${parentSessionId}`,
        );
      }
      return genId;
    },
    registerTaskSession: async (input) => {
      deps.subagentSessionContexts.set(input.childSessionId, {
        parentSessionId: input.parentSessionId,
        runtimeGenerationId: input.runtimeGenerationId,
        workingDirectory: input.workingDirectory,
        parentRepoPath: input.workspaceLease.parentRepoPath,
        ...(input.workspaceLease.mode === 'worktree'
          ? { worktreePath: input.workspaceLease.worktreePath }
          : {}),
        ...(input.task.invocationId ? { invocationId: input.task.invocationId } : {}),
        ...(input.task.reviewTarget
          ? {
              reviewScope: {
                result: { ...input.task.reviewTarget.result },
                changes: { ...input.task.reviewTarget.changes },
              },
            }
          : {}),
      });
      await deps.persistSubagentSessionStart(input).catch((error: unknown) => {
        deps.push({
          type: 'host/log',
          level: 'warn',
          message: `subagent session registration failed: ${formatError(error)}`,
        });
      });
      if (input.task.model) {
        deps.sessionModels.set(input.childSessionId, input.task.model);
      }
      if (input.task.thinkingLevel) {
        deps.sessionThinkingLevels.set(input.childSessionId, input.task.thinkingLevel);
      }
      await deps.ensureTranscriptRecorder(
        input.childSessionId,
        input.workspaceLease.parentRepoPath,
        input.runtimeGenerationId,
      );
    },
    recordTaskPrompt: async ({ childSessionId, task, workspaceLease }) => {
      const recorder = deps.transcriptRecorders.get(childSessionId);
      if (!recorder) return;
      await recorder.recordUserPrompt({
        text: resolveSubagentChildPrompt(task, workspaceLease),
        ...(task.model ? { model: task.model } : {}),
        ...(task.thinkingLevel ? { thinkingLevel: task.thinkingLevel } : {}),
      });
    },
    unregisterTaskSession: async (childSessionId) => {
      const recorder = deps.transcriptRecorders.get(childSessionId);
      if (recorder) {
        try {
          await recorder.flush();
        } catch (error) {
          deps.push({
            type: 'host/log',
            level: 'warn',
            message: `subagent transcript flush failed: ${formatError(error)}`,
          });
        } finally {
          recorder.dispose();
          deps.transcriptRecorders.delete(childSessionId);
        }
      }
      deps.sessionModels.delete(childSessionId);
      deps.sessionThinkingLevels.delete(childSessionId);
      deps.subagentSessionContexts.delete(childSessionId);
      deps.sessionHostToolPort?.clearSession(childSessionId);
      await deps.releaseGenerationToolSurfaces(childSessionId);
    },
  });
  deps.subagentRunStore = runStore;
  // Startup reconciliation is ownership-fenced (the constructor holds the
  // root lease) and awaited by new subagent admission before any batch can
  // race ahead of recovered state.
  deps.subagentStartupRecovery = deps
    .reconcilePersistedSubagentSessions(runStore)
    .catch((error: unknown) => {
      deps.push({
        type: 'host/log',
        level: 'error',
        message: `subagent startup reconciliation failed: ${formatError(error)}`,
      });
    });

  deps.subagentWorktreeGc = createSubagentWorktreeGcController({
    storageRoot: join(rootDir, 'worktrees'),
    listManifests: () => runStore.listManifests(),
    isRunActive: (runId) => deps.runRegistry.isActive(runId),
    listPausedBatchRunIds: async () => {
      const paused = new Set<string>();
      const manifests = await runStore.listManifests();
      const parentIds = [...new Set(manifests.map((manifest) => manifest.parentSessionId))];
      for (const parentSessionId of parentIds) {
        try {
          const checkpoint = await deps.withTranscriptStore(parentSessionId, (store) =>
            store.getActivePauseCheckpoint(),
          );
          for (const runId of checkpoint?.interruptedSubagentRunIds ?? []) {
            paused.add(runId);
          }
        } catch (error) {
          // Deleted parents have no checkpoint. Anything else must fail closed
          // so GC cannot drop a pause-referenced copy.
          if (error instanceof Error && error.message.startsWith('Unknown session')) {
            continue;
          }
          throw error;
        }
      }
      return paused;
    },
    whenReady: () => deps.subagentStartupRecovery ?? Promise.resolve(),
    removeWorktree: async (input) => {
      await removeWorktree({
        projectPath: input.parentRepoPath,
        worktreePath: input.worktreePath,
        force: true,
        ...(input.worktreeBranch ? { worktreeBranch: input.worktreeBranch } : {}),
      });
    },
  });
  void (deps.subagentStartupRecovery ?? Promise.resolve()).finally(() => {
    // Settle long-undecided results first so the GC below sees them as
    // finished rather than as pending integration.
    void expireStaleSubagentResults({
      listManifests: () => runStore.listManifests(),
      isRunActive: (runId) => deps.runRegistry.isActive(runId),
      readSnapshotTimeMs: readSnapshotCommitTimeMs,
      discard: async (entry) => {
        await deps.discardSubagentResult(entry);
      },
      warn: (message) => {
        deps.push({ type: 'host/log', level: 'warn', message });
      },
    })
      .then((expired) => {
        if (expired.discarded === 0) return;
        deps.push({
          type: 'host/log',
          level: 'info',
          message: `settled ${String(expired.discarded)} undecided subagent result(s) older than ${String(
            SUBAGENT_RESULT_EXPIRY_MS / 86_400_000,
          )} days`,
        });
      })
      .catch((error: unknown) => {
        deps.push({
          type: 'host/log',
          level: 'warn',
          message: `subagent result expiry failed: ${formatError(error)}`,
        });
      })
      .then(() => deps.subagentWorktreeGc?.reclaim({ mode: 'auto' }))
      .then((result) => {
        if (!result) return;
        if (result.removedCount === 0) return;
        deps.push({
          type: 'host/log',
          level: 'info',
          message: `reclaimed ${String(result.removedCount)} leftover subagent worktree(s)`,
        });
      })
      .catch((error: unknown) => {
        deps.push({
          type: 'host/log',
          level: 'warn',
          message: `subagent worktree gc failed: ${formatError(error)}`,
        });
      });
  });
}

export function whenSubagentStartupRecoveryReady(deps: HostRuntimeKernel): Promise<void> {
  return deps.subagentStartupRecovery ?? Promise.resolve();
}

export async function persistSubagentSessionStart(
  deps: HostRuntimeKernel,
  input: {
    childSessionId: string;
    parentSessionId: string;
    batchRunId: string;
    runtimeGenerationId: string;
    workingDirectory: string;
    task: SubagentTaskSpec;
    workspaceLease: SubagentWorkspaceLease;
  },
): Promise<void> {
  const rootDir = getPiwinRoot(deps.options.piwinRoot);
  const indexPath = getPiwinSessionIndexPath(rootDir);
  const parentRecord = await getSessionRecord(indexPath, input.parentSessionId);
  const projectPath = parentRecord?.projectPath ?? input.workspaceLease.parentRepoPath;
  const scope = parentRecord?.scope ?? {
    kind: 'project' as const,
    projectPath: input.workspaceLease.parentRepoPath,
  };
  const runtimeSnapshot: SubagentRuntimeSnapshot = {
    ...(input.task.profileId ? { profileId: input.task.profileId } : {}),
    ...(input.task.model ? { model: input.task.model } : {}),
    ...(input.task.thinkingLevel ? { thinkingLevel: input.task.thinkingLevel } : {}),
    ...(input.task.capabilities ? { capabilities: [...input.task.capabilities] } : {}),
    ...(input.task.skillIds ? { skillIds: [...input.task.skillIds] } : {}),
    isolation: input.workspaceLease.mode,
    workingDirectory: input.workingDirectory,
  };
  const lifecycle = {
    executionStatus: 'running' as const,
    summaryStatus: 'not-requested' as const,
    integrationStatus:
      input.workspaceLease.mode === 'worktree' ? ('pending' as const) : ('not-requested' as const),
  };
  const current = await getSessionRecord(indexPath, input.childSessionId);
  const record =
    current ??
    createSessionRecord({
      id: input.childSessionId,
      projectPath,
      scope,
      workingDirectory: input.workingDirectory,
      name: input.task.sessionName ?? `subagent-${input.task.id}`,
      parentSessionId: input.parentSessionId,
      depth: (parentRecord?.depth ?? 0) + 1,
      kind: 'subagent',
      subagentStatus: 'running',
      task: input.task.task,
      ...(input.task.invocationId ? { subagentInvocationId: input.task.invocationId } : {}),
      subagentTaskId: input.task.id,
      ...(input.task.parentRunId ? { subagentParentRunId: input.task.parentRunId } : {}),
      subagentBatchRunId: input.batchRunId,
      ...(input.task.parentToolCallId
        ? { subagentParentToolCallId: input.task.parentToolCallId }
        : {}),
      subagentMode: input.workspaceLease.mode,
      subagentApplyPolicy: input.task.applyPolicy ?? 'none',
      ...(input.task.allowedOutputPaths
        ? { subagentAllowedOutputPaths: [...input.task.allowedOutputPaths] }
        : {}),
      subagentRetainWorktree: input.task.retainWorktree === true,
      ...(input.task.role ? { subagentRole: input.task.role } : {}),
      ...(input.workspaceLease.mode === 'worktree'
        ? {
            worktreePath: input.workspaceLease.worktreePath,
            worktreeBranch: input.workspaceLease.worktreeBranch,
          }
        : {}),
      subagentRuntime: runtimeSnapshot,
      subagentLifecycle: lifecycle,
    });

  if (current) {
    if (current.subagentBatchRunId !== input.batchRunId || current.subagentTaskId !== input.task.id) {
      // A reused sidekick session is a new report, even when the session id is the same.
      delete current.summaryPreview;
      delete current.mergeMessageId;
      delete current.mergedAt;
    }
    current.parentSessionId = input.parentSessionId;
    current.depth = (parentRecord?.depth ?? 0) + 1;
    current.kind = 'subagent';
    current.scope = current.scope ?? scope;
    current.workingDirectory = input.workingDirectory;
    if (!current.name) current.name = input.task.sessionName ?? `subagent-${input.task.id}`;
    current.subagentStatus = 'running';
    current.task = input.task.task;
    if (input.task.invocationId) current.subagentInvocationId = input.task.invocationId;
    current.subagentTaskId = input.task.id;
    if (input.task.parentRunId) current.subagentParentRunId = input.task.parentRunId;
    current.subagentBatchRunId = input.batchRunId;
    if (input.task.parentToolCallId) {
      current.subagentParentToolCallId = input.task.parentToolCallId;
    }
    current.subagentMode = input.workspaceLease.mode;
    current.subagentApplyPolicy = input.task.applyPolicy ?? 'none';
    if (input.task.allowedOutputPaths) {
      current.subagentAllowedOutputPaths = [...input.task.allowedOutputPaths];
    }
    current.subagentRetainWorktree = input.task.retainWorktree === true;
    if (input.task.role) current.subagentRole = input.task.role;
    if (input.workspaceLease.mode === 'worktree') {
      current.worktreePath = input.workspaceLease.worktreePath;
      current.worktreeBranch = input.workspaceLease.worktreeBranch;
    }
    current.subagentRuntime = runtimeSnapshot;
    current.subagentLifecycle = lifecycle;
  }
  record.updatedAt = new Date().toISOString();
  await upsertSessionRecord(indexPath, record);
  deps.push({
    type: 'subagent/updated',
    parentSessionId: input.parentSessionId,
    child: indexRecordToSummary(record),
  });
}

/** Only what the projection reads, so a caller can pass a narrow stand-in. */
export type SubagentTaskResultProjectionDeps = Pick<
  HostRuntimeKernel,
  'options' | 'push' | 'subagentResultService' | 'subagentRunStore'
>;

export async function persistSubagentTaskResult(
  deps: SubagentTaskResultProjectionDeps,
  parentSessionId: string,
  result: SubagentTaskResult,
): Promise<void> {
  const childSessionId = result.childSessionId;
  if (!childSessionId) return;
  const rootDir = getPiwinRoot(deps.options.piwinRoot);
  const indexPath = getPiwinSessionIndexPath(rootDir);
  const record = await getSessionRecord(indexPath, childSessionId);
  if (!record) return;
  const ownsCurrentChild = ownsChildResult(record, result);
  const manifest = result.resultRef
    ? await deps.subagentRunStore?.loadManifest(result.runId)
    : undefined;
  const persistedResult = manifest?.results[result.taskId];
  const reportAlreadyCollected = (ownsCurrentChild && !!record.mergeMessageId)
    || persistedResult?.summaryStatus === 'merged';
  const projectedResult = reportAlreadyCollected
    ? { ...result, summaryStatus: 'merged' as const }
    : result;
  if (ownsCurrentChild) {
    record.updatedAt = new Date().toISOString();
    record.subagentStatus = subagentSessionStatusForResult(projectedResult);
    if (result.summaryPreview) record.summaryPreview = result.summaryPreview;
    if (result.worktreePath) record.worktreePath = result.worktreePath;
    record.subagentLifecycle = {
      executionStatus: projectedResult.executionStatus,
      ...(result.taskOutcome ? { taskOutcome: result.taskOutcome } : {}),
      summaryStatus: projectedResult.summaryStatus,
      integrationStatus: projectedResult.integrationStatus,
    };
    await upsertSessionRecord(indexPath, record);
  }
  if (result.resultRef && deps.subagentResultService) {
    const task = manifest?.tasks.find((candidate) => candidate.id === result.taskId);
    const summary = projectSubagentResultSummary({
      parentSessionId,
      result: projectedResult,
      task,
      lease: manifest?.leases[result.taskId],
    });
    if (summary) {
      deps.subagentResultService.register(
        summary,
        result.worktreePath ? { worktreePath: result.worktreePath } : undefined,
      );
      if (deps.subagentRunStore) {
        await deps.subagentRunStore.recordResult(
          result.runId,
          result.taskId,
          enrichSubagentTaskResult(projectedResult, summary, task),
        );
      }
    }
  }
  if (ownsCurrentChild) {
    deps.push({
      type: 'subagent/updated',
      parentSessionId,
      child: indexRecordToSummary(record),
    });
  }
}

function ownsChildResult(
  record: { subagentBatchRunId?: string; subagentTaskId?: string },
  result: Pick<SubagentTaskResult, 'runId' | 'taskId'>,
): boolean {
  return (record.subagentBatchRunId === undefined || record.subagentBatchRunId === result.runId)
    && (record.subagentTaskId === undefined || record.subagentTaskId === result.taskId);
}

/**
 * Repair active-looking child shells from durable batch manifests after a
 * Host restart. Exact child ids win; legacy records without linkage are
 * matched only when parent + task text identifies one unique child.
 */
export async function reconcilePersistedSubagentSessions(
  deps: HostRuntimeKernel,
  runStore: ReturnType<typeof createSubagentRunStore>,
): Promise<void> {
  const manifests = await runStore.listManifests();
  const rootDir = getPiwinRoot(deps.options.piwinRoot);
  const indexPath = getPiwinSessionIndexPath(rootDir);
  if (deps.turnChangeRuntime) {
    await recoverSubagentApplyOperations(deps.turnChangeRuntime);
  }

  for (const manifest of manifests) {
    const children = await listChildSessions(indexPath, manifest.parentSessionId);
    const claimedChildIds = new Set<string>();

    for (const task of manifest.tasks) {
      const storedResult = manifest.results[task.id];
      const child = selectPersistedSubagentChild(task, storedResult, children, claimedChildIds);
      if (!child) continue;
      claimedChildIds.add(child.id);

      const repair = buildPersistedSubagentRepair(manifest, task, storedResult, child);
      if (!repair) continue;
      const invocation = Object.values(manifest.invocations).find(
        (candidate) => candidate.taskId === task.id,
      );
      if (isPersistedSubagentStateCurrent({ repair, storedResult, child, invocation })) continue;
      if (repair.recordResult) {
        await runStore.recordResult(manifest.runId, task.id, repair.result);
      }
      if (invocation) {
        await runStore.recordInvocation(
          manifest.runId,
          terminalizePersistedInvocation(invocation, repair.result, new Date().toISOString()),
        );
      }
      await deps.persistSubagentTaskResult(manifest.parentSessionId, repair.result);
    }

    if (manifest.status === 'running') {
      await runStore.setStatus(manifest.runId, 'failed');
    }
  }

  if (deps.subagentResultService) {
    hydrateSubagentResultService(deps.subagentResultService, await runStore.listManifests());
    if (deps.turnChangeRuntime) {
      projectSubagentApplyReservations(deps.subagentResultService, deps.turnChangeRuntime.store);
    }
  }
}

export async function persistSubagentMerge(
  deps: HostRuntimeKernel,
  parentSessionId: string,
  childSessionId: string,
  result: SubagentTaskResult,
  messageId: string,
): Promise<boolean> {
  const rootDir = getPiwinRoot(deps.options.piwinRoot);
  const indexPath = getPiwinSessionIndexPath(rootDir);
  const record = await getSessionRecord(indexPath, childSessionId);
  if (!record || record.parentSessionId !== parentSessionId || !result.summaryPreview?.trim()) return false;
  const ownsCurrentChild = ownsChildResult(record, result);
  const historicalReport = ownsCurrentChild ? undefined
    : (await deps.subagentRunStore?.loadManifest(result.runId))?.results[result.taskId];
  await deps.subagentRunStore?.markSummaryReported(result.runId, result.taskId);
  const storedSummary = result.resultRef && deps.subagentResultService?.get(result.resultRef.resultId);
  if (storedSummary && storedSummary.summaryStatus !== 'merged' && storedSummary.revision === result.resultRef?.revision) {
    deps.subagentResultService?.register({ ...storedSummary, summaryStatus: 'merged' });
  }
  if (!ownsCurrentChild) return historicalReport?.summaryStatus === 'merged';
  if (record.mergeMessageId) return true;
  record.updatedAt = new Date().toISOString();
  record.mergedAt = new Date().toISOString();
  record.mergeMessageId = messageId;
  record.subagentLifecycle = {
    ...record.subagentLifecycle,
    executionStatus: record.subagentLifecycle?.executionStatus ?? result.executionStatus,
    ...(result.taskOutcome ? { taskOutcome: result.taskOutcome } : {}),
    summaryStatus: 'merged',
    integrationStatus: record.subagentLifecycle?.integrationStatus ?? result.integrationStatus,
  };
  await upsertSessionRecord(indexPath, record);
  deps.push({
    type: 'subagent/updated',
    parentSessionId,
    child: indexRecordToSummary(record),
  });
  return false;
}

/**
 * Freeze the effective provider and its credential before the orchestrator
 * allocates a child identity. Task compilation consumes this same in-memory
 * snapshot and never performs a second keychain read.
 */
export async function preflightSubagentTask(
  deps: HostRuntimeKernel,
  task: SubagentTaskSpec,
): Promise<SubagentTaskPreflightContext> {
  let config: import('@piwin/contracts').PiwinConfig;
  try {
    config = await loadPiwinConfig(deps.options.piwinRoot);
  } catch {
    throw new SubagentModelPreflightError(
      'subagent-model-unavailable',
      'Subagent provider configuration could not be loaded; check the model configuration before retrying.',
      'parent-or-default',
    );
  }

  const accounts = (await deps.subscriptionAuth?.chatResolveInput()) ?? { accounts: [] };
  const parentRunId = task.parentRunId ?? deps.runExecutionContext.getStore();
  const scheme = parentRunId ? deps.runOrchestrationSchemes.get(parentRunId) : undefined;
  const member = scheme?.members.find((candidate) => candidate.role === task.role);
  const route = member ? 'role-bound' : 'parent-or-default';
  const resolved = task.model
    ? subagentModelPreflightsFor(deps.options).lookup({
        parentRunId,
        route,
        config,
        accounts,
        ref: task.model,
      })
    : undefined;
  if (task.model && !resolved) throw unavailableSubagentModel(task.model, route);
  const model = resolved?.ref ?? resolveDefaultModelRef(config, accounts);
  const resolvedProviderSecrets: Array<{
    providerId: string;
    apiKeyRef: string;
    value: string;
  }> = [];
  if (!model) {
    await maybeCaptureCompactionDelegationSecret(config, resolvedProviderSecrets);
    return { config, resolvedProviderSecrets };
  }
  if (resolved?.source === 'subscription' || model.source === 'subscription') {
    await maybeCaptureCompactionDelegationSecret(config, resolvedProviderSecrets);
    return { config, effectiveModel: model, resolvedProviderSecrets };
  }
  const provider = findEnabledProvider(config, model.providerId);
  if (!provider) {
    throw unavailableSubagentModel(model, route);
  }

  try {
    if (provider.apiKeyEnv?.trim()) {
      const value = process.env[provider.apiKeyEnv.trim()];
      if (!value) {
        throw new Error(`environment variable ${provider.apiKeyEnv.trim()} is unset`);
      }
    } else if (provider.apiKeyRef?.trim()) {
      const value = await createSecretResolver().resolveProviderSecret(provider);
      if (!value.trim()) {
        throw new Error('resolved provider credential is empty');
      }
      resolvedProviderSecrets.push({
        providerId: provider.id,
        apiKeyRef: provider.apiKeyRef.trim(),
        value,
      });
    }
  } catch {
    throw new SubagentModelPreflightError(
      'subagent-credentials-unavailable',
      `Subagent credentials for provider "${provider.id}" are unavailable; configure its credentials before retrying.`,
      route,
      member?.fallback,
    );
  }
  await maybeCaptureCompactionDelegationSecret(config, resolvedProviderSecrets);
  return { config, effectiveModel: model, resolvedProviderSecrets };
}

async function maybeCaptureCompactionDelegationSecret(
  config: NonNullable<SubagentTaskPreflightContext['config']>,
  resolvedProviderSecrets: Array<{ providerId: string; apiKeyRef: string; value: string }>,
): Promise<void> {
  const delegation = resolveActiveCompactionDelegation(config.compaction);
  if (!delegation) {
    return;
  }
  const provider = findEnabledProvider(config, delegation.model.providerId);
  const apiKeyRef = provider?.apiKeyRef?.trim();
  if (!provider || provider.source === 'subscription' || !apiKeyRef) {
    return;
  }
  if (
    resolvedProviderSecrets.some(
      (entry) => entry.providerId === provider.id && entry.apiKeyRef === apiKeyRef,
    )
  ) {
    return;
  }
  try {
    const value = await createSecretResolver().resolveProviderSecret(provider);
    if (value.trim()) {
      resolvedProviderSecrets.push({
        providerId: provider.id,
        apiKeyRef,
        value,
      });
    }
  } catch {
    // Missing optional secondary secret surfaces only if the child actually compacts.
  }
}
