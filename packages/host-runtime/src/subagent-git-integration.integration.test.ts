import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

import type { SubagentTaskResult, SubagentWorkspaceLease } from '@piwin/contracts';
import {
  createWorktree,
  integrateSnapshotChanges,
  integrateWorktreeChanges,
  isWorktreeBaseClean,
  openTurnChangeStore,
  removeWorktree,
  runGitCommand,
} from '@piwin/git';
import {
  createGitWorktreeIntegrationAdapter,
  createSubagentIntegrationCoordinator,
} from './subagent-integration-coordinator.js';

import { freezeSubagentChildResult } from './subagent-result-freeze.js';
import { createSubagentWorkspaceService } from './subagent-workspace-service.js';
import { createWriterSlotPool } from './subagent-writer-slots.js';

const temporaryRoots: string[] = [];

async function runGit(repositoryPath: string, args: string[]): Promise<string> {
  const result = await runGitCommand({ cwd: repositoryPath, args });
  return result.stdout.trim();
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

it('applies an uncommitted new file, cleans its worktree, and removes its branch', async () => {
  const projectPath = await mkdtemp(join(tmpdir(), 'piwin-host-git-integration-'));
  const storageRoot = await mkdtemp(join(tmpdir(), 'piwin-host-worktrees-'));
  temporaryRoots.push(projectPath, storageRoot);
  await runGit(projectPath, ['init', '-b', 'main']);
  await runGit(projectPath, ['config', 'user.email', 'piwin-test@example.com']);
  await runGit(projectPath, ['config', 'user.name', 'piwin test']);
  await writeFile(join(projectPath, 'README.md'), 'base\n');
  await runGit(projectPath, ['add', '--all']);
  await runGit(projectPath, ['commit', '-m', 'base']);
  const baseCommit = await runGit(projectPath, ['rev-parse', 'HEAD']);
  const worktree = await createWorktree({
    projectPath,
    name: 'uncommitted-new-file',
    baseRef: baseCommit,
    storageRoot,
  });
  await writeFile(join(worktree.worktreePath, 'game.js'), 'console.log("snake");\n');

  const lease: SubagentWorkspaceLease = {
    mode: 'worktree',
    cwd: worktree.worktreePath,
    parentRepoPath: projectPath,
    worktreePath: worktree.worktreePath,
    worktreeBranch: worktree.branch,
    baseCommit,
  };
  const taskResult: SubagentTaskResult = {
    runId: 'run-1',
    taskId: 'task-1',
    childSessionId: 'child-1',
    executionStatus: 'completed',
    summaryStatus: 'merged',
    integrationStatus: 'pending',
    allowedOutputPaths: ['game.js'],
    resultRef: { resultId: 'result-1', revision: 1 },
  };
  const coordinator = createSubagentIntegrationCoordinator({
    integrateWorktree: createGitWorktreeIntegrationAdapter(
      integrateWorktreeChanges,
      integrateSnapshotChanges,
    ),
    isBaseClean: isWorktreeBaseClean,
    removeWorktree: async (worktreePath, parentRepoPath, worktreeBranch) => {
      await removeWorktree({
        projectPath: parentRepoPath,
        worktreePath,
        force: true,
        ...(worktreeBranch ? { worktreeBranch } : {}),
      });
    },
  });

  const result = await coordinator.integrate(taskResult, lease);

  expect(result.integrationStatus).toBe('applied');
  expect(result.error).toBeUndefined();
  expect(result.changedFiles).toEqual(['game.js']);
  await expect(readFile(join(projectPath, 'game.js'), 'utf8')).resolves.toBe(
    'console.log("snake");\n',
  );
  await expect(readFile(join(worktree.worktreePath, 'game.js'), 'utf8')).rejects.toThrow();
  const branchCheck = await runGitCommand({
    cwd: projectPath,
    args: ['rev-parse', '--verify', worktree.branch],
    allowFailure: true,
  });
  expect(branchCheck.exitCode).not.toBe(0);
  expect(await runGit(projectPath, ['diff', '--cached', '--name-only'])).toBe('');
});

it('applies a candidate into the lead worktree it was based on, not the project root', async () => {
  const projectPath = await mkdtemp(join(tmpdir(), 'piwin-host-target-'));
  const storageRoot = await mkdtemp(join(tmpdir(), 'piwin-host-target-worktrees-'));
  temporaryRoots.push(projectPath, storageRoot);
  await runGit(projectPath, ['init', '-b', 'main']);
  await runGit(projectPath, ['config', 'user.email', 'piwin-test@example.com']);
  await runGit(projectPath, ['config', 'user.name', 'piwin test']);
  await writeFile(join(projectPath, 'README.md'), 'base\n');
  await runGit(projectPath, ['add', '--all']);
  await runGit(projectPath, ['commit', '-m', 'base']);
  // The lead works on a feature branch in its own linked worktree.
  const featurePath = join(storageRoot, 'lead-feature');
  await runGit(projectPath, ['worktree', 'add', '-b', 'feat/lead', featurePath]);
  await writeFile(join(featurePath, 'lead.txt'), 'lead work\n');
  await runGit(featurePath, ['add', '--all']);
  await runGit(featurePath, ['commit', '-m', 'lead work']);
  const featureHead = await runGit(featurePath, ['rev-parse', 'HEAD']);

  const copy = await createWorktree({
    projectPath,
    name: 'slot-0',
    baseRef: featureHead,
    storageRoot,
  });
  await writeFile(join(copy.worktreePath, 'child.txt'), 'child work\n');

  const lease: SubagentWorkspaceLease = {
    mode: 'worktree',
    cwd: copy.worktreePath,
    parentRepoPath: projectPath,
    targetPath: featurePath,
    worktreePath: copy.worktreePath,
    worktreeBranch: copy.branch,
    baseCommit: featureHead,
  };
  const coordinator = createSubagentIntegrationCoordinator({
    integrateWorktree: createGitWorktreeIntegrationAdapter(
      integrateWorktreeChanges,
      integrateSnapshotChanges,
    ),
    isBaseClean: isWorktreeBaseClean,
    removeWorktree: async (worktreePath, parentRepoPath, worktreeBranch) => {
      await removeWorktree({
        projectPath: parentRepoPath,
        worktreePath,
        force: true,
        ...(worktreeBranch ? { worktreeBranch } : {}),
      });
    },
  });

  const result = await coordinator.integrate(
    {
      runId: 'run-1',
      taskId: 'task-1',
      childSessionId: 'child-1',
      executionStatus: 'completed',
      summaryStatus: 'merged',
      integrationStatus: 'pending',
      allowedOutputPaths: ['child.txt'],
      resultRef: { resultId: 'result-target', revision: 1 },
    },
    lease,
  );

  expect(result.integrationStatus).toBe('applied');
  await expect(readFile(join(featurePath, 'child.txt'), 'utf8')).resolves.toBe('child work\n');
  await expect(readFile(join(projectPath, 'child.txt'), 'utf8')).rejects.toThrow();
  await expect(readFile(join(projectPath, 'lead.txt'), 'utf8')).rejects.toThrow();
});

it.each([false, true])(
  'isolates the live workspace and delivers only the writer delta (pooled=%s)',
  async (pooled) => {
    const projectPath = await mkdtemp(join(tmpdir(), 'piwin-host-live-parent-'));
    const storageRoot = await mkdtemp(join(tmpdir(), 'piwin-host-live-copies-'));
    temporaryRoots.push(projectPath, storageRoot);
    await runGit(projectPath, ['init', '-b', 'main']);
    await runGit(projectPath, ['config', 'user.email', 'piwin-test@example.com']);
    await runGit(projectPath, ['config', 'user.name', 'piwin test']);
    const base =
      'user original\n\nunchanged 1\nunchanged 2\nunchanged 3\nunchanged 4\nunchanged 5\nunchanged 6\n\nchild original\n';
    await writeFile(join(projectPath, 'shared.txt'), base);
    await runGit(projectPath, ['add', '--all']);
    await runGit(projectPath, ['commit', '-m', 'base']);
    const head = await runGit(projectPath, ['rev-parse', 'HEAD']);
    await writeFile(join(projectPath, 'shared.txt'), base.replace('user original', 'user staged'));
    await runGit(projectPath, ['add', 'shared.txt']);
    const indexTree = await runGit(projectPath, ['write-tree']);
    const worktreeBytes = base.replace('user original', 'user draft');
    await writeFile(join(projectPath, 'shared.txt'), worktreeBytes);
    await mkdir(join(projectPath, 'packages', 'plugin-sdk'), { recursive: true });
    await writeFile(join(projectPath, 'packages/plugin-sdk/index.ts'), 'export const sdk = 1;\n');

    const service = createSubagentWorkspaceService({
      projectPath,
      workspaceBaseline: true,
      dirtyBasePolicy: 'bypass',
      parallelWritePolicy: 'worktree-only',
      worktreeStorageRoot: storageRoot,
      ...(pooled ? { writerSlotPool: createWriterSlotPool() } : {}),
    });
    function acquire(id: string) {
      return service.acquire({
        id,
        parentSessionId: 'parent',
        task: id,
        isolationOverride: 'worktree',
      });
    }
    const lease = await acquire('first');
    if (lease.mode !== 'worktree') throw new Error('expected a writer checkout');
    // Before the change, HEAD is the child base: it cannot read the SDK path or
    // the final, partially-staged file, and wrongly reports the task blocked.
    await expect(
      readFile(join(lease.worktreePath, 'packages/plugin-sdk/index.ts'), 'utf8'),
    ).resolves.toBe('export const sdk = 1;\n');
    await expect(readFile(join(lease.worktreePath, 'shared.txt'), 'utf8')).resolves.toBe(
      worktreeBytes,
    );
    expect(lease.baseCommit).not.toBe(head);
    expect(await runGit(projectPath, ['rev-parse', 'HEAD'])).toBe(head);
    expect(await runGit(projectPath, ['write-tree'])).toBe(indexTree);
    expect(await runGit(projectPath, ['for-each-ref', 'refs/piwin/results/'])).toBe('');

    await writeFile(
      join(lease.worktreePath, 'shared.txt'),
      worktreeBytes.replace('child original', 'child revised'),
    );
    const storeRoot = join(storageRoot, 'turn-changes');
    let store = openTurnChangeStore({ rootDir: storeRoot });
    const baseResult: SubagentTaskResult = {
      runId: 'run',
      taskId: 'first',
      childSessionId: 'child',
      executionStatus: 'completed',
      summaryStatus: 'merged',
      integrationStatus: 'pending',
      allowedOutputPaths: ['shared.txt'],
    };
    const candidate = await freezeSubagentChildResult({ store, result: baseResult, lease });
    const gitSnapshot = candidate.gitSnapshot;
    if (!gitSnapshot || !candidate.childChanges) throw new Error('expected frozen candidate');
    const candidateDiff = store.getChangeVersion(
      candidate.childChanges.changeSetId,
      candidate.childChanges.revision,
    );
    expect(candidateDiff?.files.map((file) => file.relativePath)).toEqual(['shared.txt']);
    // A later edit to a different part of the same file must survive integration.
    const laterUserEdit = worktreeBytes.replace('user draft', 'later user edit');
    await writeFile(join(projectPath, 'shared.txt'), laterUserEdit);
    let gitIntegrationCalls = 0;
    const adapter = createGitWorktreeIntegrationAdapter(
      integrateWorktreeChanges,
      integrateSnapshotChanges,
    );
    const createCoordinator = () =>
      createSubagentIntegrationCoordinator({
        applyReservation: store,
        integrateWorktree: async (input) => {
          gitIntegrationCalls++;
          return adapter(input);
        },
        isBaseClean: isWorktreeBaseClean,
        removeWorktree: async (worktreePath, parentRepoPath, worktreeBranch) => {
          await removeWorktree({
            projectPath: parentRepoPath,
            worktreePath,
            force: true,
            ...(worktreeBranch ? { worktreeBranch } : {}),
          });
        },
      });
    const coordinator = createCoordinator();
    const applied = await coordinator.integrate(candidate, lease);
    expect(applied).toMatchObject({ integrationStatus: 'applied', changedFiles: ['shared.txt'] });
    await service.release(lease, { resultFrozen: true });
    const merged = laterUserEdit.replace('child original', 'child revised');
    await expect(readFile(join(projectPath, 'shared.txt'), 'utf8')).resolves.toBe(merged);
    expect(await runGit(projectPath, ['rev-parse', 'HEAD'])).toBe(head);
    expect(await runGit(projectPath, ['write-tree'])).toBe(indexTree);

    // Reopen the store to exercise persisted apply idempotence on Host restart.
    store.close();
    store = openTurnChangeStore({ rootDir: storeRoot });
    const restartedCoordinator = createCoordinator();
    await expect(restartedCoordinator.integrate(candidate, lease)).resolves.toMatchObject({
      integrationStatus: 'applied',
    });
    expect(gitIntegrationCalls).toBe(1);

    const second = await acquire('second');
    if (second.mode !== 'worktree') throw new Error('expected a writer checkout');
    expect(second.baseCommit).not.toBe(lease.baseCommit);
    await expect(readFile(join(second.worktreePath, 'shared.txt'), 'utf8')).resolves.toBe(merged);
    expect(await runGit(projectPath, ['rev-parse', `${gitSnapshot.commit}^`])).toBe(
      lease.baseCommit,
    );
    await writeFile(
      join(second.worktreePath, 'shared.txt'),
      merged.replace('child revised', 'candidate edit'),
    );
    await writeFile(
      join(second.worktreePath, 'candidate.txt'),
      'must not appear if prepare conflicts',
    );
    const secondResult = await freezeSubagentChildResult({
      lease: second,
      store,
      result: {
        ...baseResult,
        runId: 'second-run',
        taskId: 'second',
        allowedOutputPaths: ['shared.txt', 'candidate.txt'],
      },
    });
    const secondFrozen = secondResult.gitSnapshot;
    if (!secondFrozen) throw new Error('expected second frozen candidate');
    await service.release(second, { resultFrozen: true });

    // Continuation follows its persisted lease even when new admissions are
    // rolled back to HEAD. It resumes the exact S0 with its own frozen S1.
    const resumedService = createSubagentWorkspaceService({
      projectPath,
      workspaceBaseline: false,
      dirtyBasePolicy: 'bypass',
      parallelWritePolicy: 'worktree-only',
      worktreeStorageRoot: storageRoot,
      ...(pooled ? { writerSlotPool: createWriterSlotPool() } : {}),
    });
    const continuation = {
      id: 'resume',
      parentSessionId: 'parent',
      task: 'resume old candidate',
      isolationOverride: 'worktree' as const,
      continuationWorkspaceLease: second,
      continuationRestore: { baseCommit: second.baseCommit, tree: secondFrozen.tree },
    };
    if (!pooled) {
      const unrecorded = join(second.worktreePath, 'manual-notes.txt');
      await writeFile(unrecorded, 'preserve unrecorded private work');
      await expect(resumedService.acquire(continuation)).rejects.toThrow(
        'changes beyond the frozen candidate',
      );
      await expect(readFile(unrecorded, 'utf8')).resolves.toBe('preserve unrecorded private work');
      await rm(unrecorded);
    }
    const resumed = await resumedService.acquire(continuation);
    if (resumed.mode !== 'worktree') throw new Error('expected a continued writer checkout');
    expect(resumed.baseCommit).toBe(second.baseCommit);
    expect(resumed.parentHeadCommit).toBe(head);
    await expect(readFile(join(resumed.worktreePath, 'candidate.txt'), 'utf8')).resolves.toBe(
      'must not appear if prepare conflicts',
    );

    const conflictingUserEdit = merged.replace('child revised', 'user edit on the same line');
    await writeFile(join(projectPath, 'shared.txt'), conflictingUserEdit);
    await expect(restartedCoordinator.integrate(secondResult, resumed)).resolves.toMatchObject({
      integrationStatus: 'conflict',
    });
    await expect(readFile(join(projectPath, 'shared.txt'), 'utf8')).resolves.toBe(
      conflictingUserEdit,
    );
    await expect(readFile(join(projectPath, 'candidate.txt'), 'utf8')).rejects.toThrow();
    expect(await runGit(projectPath, ['rev-parse', 'HEAD'])).toBe(head);
    expect(await runGit(projectPath, ['write-tree'])).toBe(indexTree);
    expect(await runGit(projectPath, ['rev-parse', secondFrozen.ref])).toBe(secondFrozen.commit);
    await resumedService.release(resumed, { resultFrozen: true });

    if (pooled) {
      const cancelled = await acquire('cancelled');
      if (cancelled.mode !== 'worktree') throw new Error('expected a writer checkout');
      await writeFile(
        join(cancelled.worktreePath, 'unfinished.txt'),
        'recover this interrupted edit',
      );
      await service.release(cancelled, { resultFrozen: false });
      // The previously reopened Host pool must pin interrupted unreviewed work
      // before resetting that slot for another task.
      const recycled = await resumedService.acquire({
        id: 'recycle',
        parentSessionId: 'parent',
        task: 'next independent task',
        isolationOverride: 'worktree',
      });
      const recoveryRef = await runGit(projectPath, [
        'for-each-ref',
        '--format=%(refname)',
        'refs/piwin/results/recovered-*',
      ]);
      expect(recoveryRef).toMatch(/^refs\/piwin\/results\/recovered-slot-0-/);
      expect(await runGit(projectPath, ['show', recoveryRef + ':unfinished.txt'])).toBe(
        'recover this interrupted edit',
      );
      expect(await runGit(projectPath, ['rev-parse', recoveryRef + '^'])).toBe(
        cancelled.baseCommit,
      );
      await expect(readFile(join(recycled.cwd, 'unfinished.txt'), 'utf8')).rejects.toThrow();
      await resumedService.release(recycled);
    }
    store.close();
  },
  20_000,
);
