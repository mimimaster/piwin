/**
 * CE-SUB-ORCH: workspace service for subagent isolation.
 *
 * Allocates workspace leases (readonly or worktree) for the orchestrator.
 * Readonly tasks use the parent working directory directly. Worktree tasks
 * apply the explicit dirty-base consent policy and run in a checkout.
 *
 * Worktree leases are exclusive per parent project path: a second acquire
 * for the same repo waits until the previous lease is released. Because writes
 * are already single-threaded per project, the checkout itself is shared
 * rather than per task: production deployments supply a writer-slot pool and
 * every task reuses one slot, reset in place. Callers without a storage root
 * (standalone use, tests) keep the one-worktree-per-task behavior.
 */

import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type {
  SubagentTaskSpec,
  SubagentWorkspaceLease,
  SubagentWorktreeDependencySetup,
} from '@piwin/contracts';
import {
  captureWorkspaceSnapshot,
  checkoutWorktreeTree,
  createWorktree,
  deleteResultSnapshotRef,
  isWorktreeBaseClean,
  removeWorktree,
  resetWorktreeToBase,
  runGitCommand,
  writeWorkspaceSnapshotTree,
} from '@piwin/git';

import type { SubagentBaseCheckout } from './subagent-base-checkout.js';
import type { WriterSlotPool } from './subagent-writer-slots.js';

export type SubagentWorkspaceServiceOptions = {
  /** Parent project path (used as the worktree base). */
  projectPath: string;
  /** Resolve the parent project for each task's parent session. */
  resolveProjectPath?: (task: SubagentTaskSpec) => string | Promise<string>;
  /**
   * Another linked worktree of the project to base the child on and apply its
   * result to (the lead's feature-branch checkout). `undefined` keeps the
   * project root. Throws when an explicit request cannot be honoured.
   */
  resolveBaseCheckout?: (
    task: SubagentTaskSpec,
    projectPath: string,
  ) => Promise<SubagentBaseCheckout | undefined>;
  /** Explicit policy for a dirty git base. */
  dirtyBasePolicy: 'ask' | 'bypass' | (() => Promise<'ask' | 'bypass'>);
  /** One-run permission flow for the `ask` policy. */
  requestDirtyBasePermission?: (
    task: SubagentTaskSpec,
    projectPath: string,
  ) => Promise<'allow' | 'deny'>;
  /** Whether parallel writes are enabled. */
  parallelWritePolicy: 'worktree-only' | 'disabled';
  /** New writer admissions capture disk content; false rolls back only new tasks. */
  workspaceBaseline?: boolean;
  /** Product-owned root for isolated worktree checkouts. */
  worktreeStorageRoot?: string;
  /**
   * Shared per-project writer slot. When present (together with a storage
   * root) every worktree task reuses one reset-in-place checkout instead of
   * creating one per task.
   */
  writerSlotPool?: WriterSlotPool;
  /** Install dependencies into a new worktree before the child starts. */
  prepareWorktreeDependencies?: (input: {
    worktreePath: string;
    parentRepoPath: string;
    previousFingerprint?: string | undefined;
    signal?: AbortSignal;
  }) => Promise<SubagentWorktreeDependencySetup>;
};

type ProjectWriteWaiter = {
  resolve: () => void;
  reject: (error: Error) => void;
  onAbort?: () => void;
  signal?: AbortSignal;
};

type ProjectWriteLock = {
  held: boolean;
  waiters: ProjectWriteWaiter[];
};

export function createSubagentWorkspaceService(options: SubagentWorkspaceServiceOptions): {
  acquire(
    task: SubagentTaskSpec,
    acquireOptions?: { signal?: AbortSignal },
  ): Promise<SubagentWorkspaceLease>;
  release(lease: SubagentWorkspaceLease, options?: { resultFrozen?: boolean }): Promise<void>;
} {
  const { projectPath, parallelWritePolicy } = options;
  const projectLocks = new Map<string, ProjectWriteLock>();
  const leaseUnlocks = new WeakMap<object, () => void>();

  function acquireProjectWriteLock(key: string, signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(new Error('aborted'));
    let lock = projectLocks.get(key);
    if (!lock) {
      lock = { held: false, waiters: [] };
      projectLocks.set(key, lock);
    }

    const grant = (): (() => void) => {
      lock.held = true;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        lock.held = false;
        const next = lock.waiters.shift();
        if (next) {
          if (next.signal && next.onAbort) {
            next.signal.removeEventListener('abort', next.onAbort);
          }
          next.resolve();
          return;
        }
        if (!lock.held && lock.waiters.length === 0) {
          projectLocks.delete(key);
        }
      };
    };

    if (!lock.held && lock.waiters.length === 0) {
      return Promise.resolve(grant());
    }
    return new Promise<() => void>((resolveLock, rejectLock) => {
      const waiter: ProjectWriteWaiter = {
        resolve: () => resolveLock(grant()),
        reject: rejectLock,
      };
      const onAbort = (): void => {
        const index = lock.waiters.indexOf(waiter);
        if (index >= 0) {
          lock.waiters.splice(index, 1);
        }
        rejectLock(new Error('aborted'));
      };
      waiter.onAbort = onAbort;
      if (signal) waiter.signal = signal;
      lock.waiters.push(waiter);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  async function holdWorktreeLock(
    taskProjectPath: string,
    lease: Extract<SubagentWorkspaceLease, { mode: 'worktree' }>,
    signal?: AbortSignal,
  ): Promise<Extract<SubagentWorkspaceLease, { mode: 'worktree' }>> {
    const unlock = await acquireProjectWriteLock(resolve(taskProjectPath), signal);
    const held = { ...lease };
    leaseUnlocks.set(held, unlock);
    return held;
  }

  /**
   * Slots need both a pool and a storage root; without either there is nothing
   * shared to reuse and the service keeps one checkout per task.
   */
  const slotContext =
    options.writerSlotPool !== undefined && options.worktreeStorageRoot !== undefined
      ? { pool: options.writerSlotPool, storageRoot: options.worktreeStorageRoot }
      : undefined;

  async function prepareDependencies(input: {
    worktreePath: string;
    parentRepoPath: string;
    projectPath: string;
    slotId?: string | undefined;
    baseCommit: string;
    previousFingerprint?: string | undefined;
    signal?: AbortSignal;
  }): Promise<SubagentWorktreeDependencySetup | undefined> {
    const setup = await options.prepareWorktreeDependencies?.({
      worktreePath: input.worktreePath,
      parentRepoPath: input.parentRepoPath,
      ...(input.previousFingerprint !== undefined
        ? { previousFingerprint: input.previousFingerprint }
        : {}),
      ...(input.signal ? { signal: input.signal } : {}),
    });
    // Record the fingerprint even when nothing was installed, so a later task
    // can tell "already correct" from "never attempted".
    if (slotContext && input.slotId !== undefined) {
      await slotContext.pool.recordDependencyFingerprint({
        projectPath: input.projectPath,
        storageRoot: slotContext.storageRoot,
        slotId: input.slotId,
        fingerprint: setup?.fingerprint,
        baseCommit: input.baseCommit,
      });
    }
    return setup;
  }

  /**
   * Acquire the shared slot for a continuation, restoring the child's own last
   * state. The slot may have been reset for another task since, so the frozen
   * tree is checked back out on top of the predecessor's own base commit.
   */
  async function acquireSlotForContinuation(input: {
    slot: { pool: WriterSlotPool; storageRoot: string };
    task: SubagentTaskSpec;
    previousLease: Extract<SubagentWorkspaceLease, { mode: 'worktree' }>;
    taskProjectPath: string;
    signal?: AbortSignal;
  }): Promise<SubagentWorkspaceLease> {
    const restore = input.task.continuationRestore;
    if (restore === undefined || restore.baseCommit !== input.previousLease.baseCommit) {
      // The shared slot has been reset for other tasks since this child ran;
      // without its frozen tree the continuation would resume in a clean (or a
      // stranger's) checkout and silently lose the child's own work.
      throw new Error(
        'subagent result snapshot is unavailable; start a new isolated task to continue',
      );
    }
    // Take the project write lock *before* touching the slot: acquiring resets
    // the checkout, and another writer may be running in it right now.
    const unlock = await acquireProjectWriteLock(resolve(input.taskProjectPath), input.signal);
    let acquired: Awaited<ReturnType<WriterSlotPool['acquire']>> | undefined;
    try {
      acquired = await input.slot.pool.acquire({
        projectPath: input.taskProjectPath,
        storageRoot: input.slot.storageRoot,
        baseCommit: restore.baseCommit,
        ...(input.previousLease.parentHeadCommit !== undefined
          ? { parentHeadCommit: input.previousLease.parentHeadCommit }
          : {}),
        ...(input.previousLease.slotId !== undefined ? { slotId: input.previousLease.slotId } : {}),
      });
      input.signal?.throwIfAborted();
      await checkoutWorktreeTree({ worktreePath: acquired.worktreePath, tree: restore.tree });
      const dependencySetup = await prepareDependencies({
        worktreePath: acquired.worktreePath,
        parentRepoPath: input.taskProjectPath,
        projectPath: input.taskProjectPath,
        slotId: acquired.slotId,
        baseCommit: restore.baseCommit,
        ...(acquired.previousDependencyFingerprint !== undefined
          ? { previousFingerprint: acquired.previousDependencyFingerprint }
          : {}),
        ...(input.signal ? { signal: input.signal } : {}),
      });
      input.signal?.throwIfAborted();
      const { dependencySetup: _previousSetup, ...previousLease } = input.previousLease;
      const lease: SubagentWorkspaceLease = {
        ...previousLease,
        cwd: acquired.worktreePath,
        parentRepoPath: input.taskProjectPath,
        worktreePath: acquired.worktreePath,
        worktreeBranch: acquired.worktreeBranch,
        baseCommit: restore.baseCommit,
        slotId: acquired.slotId,
        ...(dependencySetup ? { dependencySetup } : {}),
      };
      leaseUnlocks.set(lease, unlock);
      return lease;
    } catch (error) {
      if (acquired) {
        // The inherited candidate has a durable frozen ref; there was no new
        // worker execution in the slot before admission failed.
        await input.slot.pool
          .release({
            projectPath: input.taskProjectPath,
            storageRoot: input.slot.storageRoot,
            slotId: acquired.slotId,
          })
          .catch(() => undefined);
      }
      unlock();
      throw error;
    }
  }

  type WorkspaceSnapshot = Awaited<ReturnType<typeof captureWorkspaceSnapshot>>;

  async function captureBaseline(
    task: SubagentTaskSpec,
    baseRoot: string,
    signal: AbortSignal | undefined,
  ): Promise<WorkspaceSnapshot & { snapshotId: string }> {
    const snapshotId = 'workspace-snapshot-' + task.id + '-' + randomUUID();
    const snapshot = await captureWorkspaceSnapshot({
      worktreePath: baseRoot,
      snapshotId,
      ...(signal ? { signal } : {}),
    });
    return { ...snapshot, snapshotId };
  }

  async function releaseBaseline(
    projectPath: string,
    snapshot: (WorkspaceSnapshot & { snapshotId: string }) | undefined,
  ): Promise<void> {
    if (snapshot?.ref) {
      await deleteResultSnapshotRef({ repoPath: projectPath, resultId: snapshot.snapshotId });
    }
  }

  async function removePrivateCopy(
    projectPath: string,
    copy: Awaited<ReturnType<typeof createWorktree>> | undefined,
  ): Promise<void> {
    if (copy) {
      await removeWorktree({
        projectPath,
        worktreePath: copy.worktreePath,
        worktreeBranch: copy.branch,
        force: true,
      }).catch(() => undefined);
    }
  }

  /**
   * Detached tester: a private worktree whose base is the parent workspace as
   * it is right now (uncommitted and untracked files included). It never
   * applies, so it takes neither the project write lock nor a writer slot and
   * cannot hold up the next writer. The user's index is never touched: the
   * tree is written through a temporary index.
   */
  async function acquireSnapshotWorktree(
    task: SubagentTaskSpec,
    taskProjectPath: string,
    signal: AbortSignal | undefined,
  ): Promise<SubagentWorkspaceLease> {
    // The tester checks the lead's work, so it snapshots the lead's checkout.
    const snapshotRoot =
      (await options.resolveBaseCheckout?.(task, taskProjectPath))?.targetPath ?? taskProjectPath;
    const snapshot = await captureBaseline(task, snapshotRoot, signal);
    let worktree: Awaited<ReturnType<typeof createWorktree>> | undefined;
    try {
      signal?.throwIfAborted();
      worktree = await createWorktree({
        projectPath: taskProjectPath,
        name: 'tester-' + task.id + '-' + Date.now().toString(36),
        baseRef: snapshot.commit,
        ...(options.worktreeStorageRoot ? { storageRoot: options.worktreeStorageRoot } : {}),
      });
      const dependencySetup = await prepareDependencies({
        worktreePath: worktree.worktreePath,
        parentRepoPath: taskProjectPath,
        projectPath: taskProjectPath,
        baseCommit: snapshot.commit,
        ...(signal ? { signal } : {}),
      });
      signal?.throwIfAborted();
      // Once the checkout exists, its branch pins the captured commit.
      await releaseBaseline(taskProjectPath, snapshot);
      return {
        mode: 'worktree',
        cwd: worktree.worktreePath,
        parentRepoPath: taskProjectPath,
        worktreePath: worktree.worktreePath,
        worktreeBranch: worktree.branch,
        baseCommit: snapshot.commit,
        ...(dependencySetup ? { dependencySetup } : {}),
      };
    } catch (error) {
      await removePrivateCopy(taskProjectPath, worktree);
      await releaseBaseline(taskProjectPath, snapshot);
      throw error;
    }
  }

  async function captureWriterBaseline(input: {
    task: SubagentTaskSpec;
    baseRoot: string;
    dirtyConsentPreviouslyGranted: boolean;
    dirtyBasePolicy: 'ask' | 'bypass';
    signal: AbortSignal | undefined;
  }): Promise<WorkspaceSnapshot & { snapshotId: string }> {
    const { task, baseRoot, signal } = input;
    let snapshot = await captureBaseline(task, baseRoot, signal);
    if (
      input.dirtyBasePolicy === 'ask' &&
      !input.dirtyConsentPreviouslyGranted &&
      snapshot.commit !== snapshot.parentHeadCommit
    ) {
      // The checkout became dirty between the fast consent check and capture.
      // Discard the unadmitted snapshot and ask before creating any child copy.
      await releaseBaseline(baseRoot, snapshot);
      const decision = await options.requestDirtyBasePermission?.(task, baseRoot);
      if (decision !== 'allow')
        throw new Error('dirty-base-denied: workspace changed during admission');
      snapshot = await captureBaseline(task, baseRoot, signal);
    }
    return snapshot;
  }

  async function acquire(
    task: SubagentTaskSpec,
    acquireOptions: { signal?: AbortSignal } = {},
  ): Promise<SubagentWorkspaceLease> {
    if (task.continuationWorkspaceLease) {
      const existing = task.continuationWorkspaceLease;
      if (existing.mode !== 'worktree') {
        return existing;
      }
      const continuationProjectPath = existing.parentRepoPath;
      // A continuation that inherits a slot must restore before it runs; the
      // copy it inherits has been reset since the child last wrote to it.
      if (existing.slotId !== undefined) {
        if (!slotContext)
          throw new Error('shared writer slot is unavailable; cannot safely continue');
        return acquireSlotForContinuation({
          slot: slotContext,
          task,
          previousLease: existing,
          taskProjectPath: continuationProjectPath,
          ...(acquireOptions.signal ? { signal: acquireOptions.signal } : {}),
        });
      }
      const held = await holdWorktreeLock(continuationProjectPath, existing, acquireOptions.signal);
      if (existing.parentHeadCommit === undefined) return held;
      const restore = task.continuationRestore;
      try {
        if (!restore || restore.baseCommit !== existing.baseCommit) {
          throw new Error(
            'subagent result snapshot is unavailable or does not match its starting workspace',
          );
        }
        acquireOptions.signal?.throwIfAborted();
        const current = await writeWorkspaceSnapshotTree({
          worktreePath: existing.worktreePath,
          treeBaseCommit: existing.baseCommit,
          ...(acquireOptions.signal ? { signal: acquireOptions.signal } : {}),
        });
        if (current.tree !== restore.tree) {
          throw new Error('retained subagent checkout has changes beyond the frozen candidate');
        }
        await resetWorktreeToBase({
          worktreePath: existing.worktreePath,
          baseCommit: existing.baseCommit,
          worktreeBranch: existing.worktreeBranch,
        });
        await checkoutWorktreeTree({ worktreePath: existing.worktreePath, tree: restore.tree });
        const dependencySetup = await prepareDependencies({
          worktreePath: existing.worktreePath,
          parentRepoPath: continuationProjectPath,
          projectPath: continuationProjectPath,
          baseCommit: existing.baseCommit,
          ...(acquireOptions.signal ? { signal: acquireOptions.signal } : {}),
        });
        acquireOptions.signal?.throwIfAborted();
        const { dependencySetup: _previousSetup, ...restoredLease } = held;
        const lease = { ...restoredLease, ...(dependencySetup ? { dependencySetup } : {}) };
        const unlock = leaseUnlocks.get(held);
        if (unlock) {
          leaseUnlocks.delete(held);
          leaseUnlocks.set(lease, unlock);
        }
        return lease;
      } catch (error) {
        await release(held);
        throw error;
      }
    }

    const taskProjectPath = (await options.resolveProjectPath?.(task)) ?? projectPath;
    const mode = task.isolationOverride ?? 'readonly';

    if (mode === 'readonly') {
      return {
        mode: 'readonly',
        cwd: taskProjectPath,
        parentRepoPath: taskProjectPath,
      };
    }

    // Worktree mode.
    if (parallelWritePolicy === 'disabled') {
      throw new Error('parallel writes are disabled in Settings');
    }

    if (task.workspaceSnapshot) {
      return acquireSnapshotWorktree(task, taskProjectPath, acquireOptions.signal);
    }

    const unlock = await acquireProjectWriteLock(resolve(taskProjectPath), acquireOptions.signal);
    let snapshot: (WorkspaceSnapshot & { snapshotId: string }) | undefined;
    let freshPrivateCopy: Awaited<ReturnType<typeof createWorktree>> | undefined;
    let slotId: string | undefined;
    try {
      // The lock and the slot stay keyed by the project; only the base commit,
      // the dirty-base check and the apply target follow the lead's checkout.
      const baseCheckout = await options.resolveBaseCheckout?.(task, taskProjectPath);
      const baseRoot = baseCheckout?.targetPath ?? taskProjectPath;
      const targetFields = baseCheckout ? { targetPath: baseCheckout.targetPath } : {};
      const baseIsClean = await isWorktreeBaseClean(baseRoot);
      const dirtyBasePolicy =
        typeof options.dirtyBasePolicy === 'function'
          ? await options.dirtyBasePolicy()
          : options.dirtyBasePolicy;
      let dirtyConsentPreviouslyGranted = false;
      if (!baseIsClean && dirtyBasePolicy === 'ask') {
        const decision = await options.requestDirtyBasePermission?.(task, baseRoot);
        if (decision !== 'allow') {
          throw new Error('dirty-base-denied: authorize the current workspace before continuing');
        }
        dirtyConsentPreviouslyGranted = true;
      }
      acquireOptions.signal?.throwIfAborted();
      if (options.workspaceBaseline === true) {
        snapshot = await captureWriterBaseline({
          task,
          baseRoot,
          dirtyConsentPreviouslyGranted,
          dirtyBasePolicy,
          signal: acquireOptions.signal,
        });
      }
      const baseCommit =
        snapshot?.commit ??
        (await runGitCommand({ cwd: baseRoot, args: ['rev-parse', 'HEAD'] })).stdout.trim();
      const baselineFields = snapshot ? { parentHeadCommit: snapshot.parentHeadCommit } : {};
      acquireOptions.signal?.throwIfAborted();
      if (!baseCommit) {
        throw new Error('could not determine the parent repository HEAD commit');
      }

      if (slotContext) {
        const acquired = await slotContext.pool.acquire({
          projectPath: taskProjectPath,
          storageRoot: slotContext.storageRoot,
          baseCommit,
          ...baselineFields,
        });
        slotId = acquired.slotId;
        acquireOptions.signal?.throwIfAborted();
        const dependencySetup = await prepareDependencies({
          worktreePath: acquired.worktreePath,
          parentRepoPath: taskProjectPath,
          projectPath: taskProjectPath,
          slotId: acquired.slotId,
          baseCommit,
          ...(acquired.previousDependencyFingerprint !== undefined
            ? { previousFingerprint: acquired.previousDependencyFingerprint }
            : {}),
          ...(acquireOptions.signal ? { signal: acquireOptions.signal } : {}),
        });
        const lease: SubagentWorkspaceLease = {
          mode: 'worktree',
          cwd: acquired.worktreePath,
          parentRepoPath: taskProjectPath,
          worktreePath: acquired.worktreePath,
          worktreeBranch: acquired.worktreeBranch,
          baseCommit,
          slotId: acquired.slotId,
          ...baselineFields,
          ...targetFields,
          ...(dependencySetup ? { dependencySetup } : {}),
        };
        await releaseBaseline(taskProjectPath, snapshot);
        snapshot = undefined;
        acquireOptions.signal?.throwIfAborted();
        leaseUnlocks.set(lease, unlock);
        return lease;
      }

      const worktree = await createWorktree({
        projectPath: taskProjectPath,
        name: `subagent-${task.id}-${Date.now().toString(36)}`,
        baseRef: baseCommit,
        ...(options.worktreeStorageRoot ? { storageRoot: options.worktreeStorageRoot } : {}),
      });
      freshPrivateCopy = worktree;
      acquireOptions.signal?.throwIfAborted();

      const dependencySetup = await prepareDependencies({
        worktreePath: worktree.worktreePath,
        parentRepoPath: taskProjectPath,
        projectPath: taskProjectPath,
        baseCommit,
        ...(acquireOptions.signal ? { signal: acquireOptions.signal } : {}),
      });

      const lease: SubagentWorkspaceLease = {
        mode: 'worktree',
        cwd: worktree.worktreePath,
        parentRepoPath: taskProjectPath,
        worktreePath: worktree.worktreePath,
        worktreeBranch: worktree.branch,
        baseCommit,
        ...baselineFields,
        ...targetFields,
        ...(dependencySetup ? { dependencySetup } : {}),
      };
      await releaseBaseline(taskProjectPath, snapshot);
      snapshot = undefined;
      acquireOptions.signal?.throwIfAborted();
      leaseUnlocks.set(lease, unlock);
      return lease;
    } catch (error) {
      if (slotId && slotContext) {
        await slotContext.pool
          .release({
            projectPath: taskProjectPath,
            storageRoot: slotContext.storageRoot,
            slotId,
          })
          .catch(() => undefined);
      }
      await removePrivateCopy(taskProjectPath, freshPrivateCopy);
      // The ref protects S0 only until the branch pins it, or until
      // admission fails. A frozen result subsequently retains S0 itself.
      try {
        await releaseBaseline(taskProjectPath, snapshot);
      } finally {
        unlock();
      }
      throw error;
    }
  }

  async function release(
    lease: SubagentWorkspaceLease,
    releaseOptions: { resultFrozen?: boolean } = {},
  ): Promise<void> {
    const unlock = leaseUnlocks.get(lease);
    if (!unlock) return; // Detached tester, read-only, or a repeated release.
    leaseUnlocks.delete(lease);
    try {
      // On cancellation or freeze failure keep a still-leased record. The
      // next acquisition preserves its unfrozen work before recycling it.
      if (
        lease.mode === 'worktree' &&
        lease.slotId !== undefined &&
        slotContext &&
        (releaseOptions.resultFrozen !== false || lease.parentHeadCommit === undefined)
      ) {
        await slotContext.pool
          .release({
            projectPath: lease.parentRepoPath,
            storageRoot: slotContext.storageRoot,
            slotId: lease.slotId,
          })
          .catch(() => undefined);
      }
    } finally {
      unlock();
    }
  }

  return { acquire, release };
}
