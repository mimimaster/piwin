import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  truncate,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { runGitCommand } from '../git-command-runner.js';
import * as gitCommands from '../git-command-runner.js';
import { createWorktree, removeWorktree } from '../worktree.js';
import {
  captureWorkspaceSnapshot,
  checkoutWorktreeTree,
  commitResultSnapshot,
  deleteResultSnapshotRef,
  resultSnapshotRefName,
  writeWorkspaceSnapshotTree,
  writeWorktreeResultTree,
} from './git-snapshot.js';
import { integrateSnapshotChanges, integrateWorktreeChanges } from '../worktree-integration.js';

const roots: string[] = [];

async function git(cwd: string, args: string[]): Promise<string> {
  const result = await runGitCommand({ cwd, args });
  return result.stdout.trim();
}

async function createRepository(
  name: string,
): Promise<{ projectPath: string; storageRoot: string }> {
  const projectPath = await mkdtemp(join(tmpdir(), `piwin-snapshot-${name}-`));
  const storageRoot = await mkdtemp(join(tmpdir(), `piwin-snapshot-${name}-wt-`));
  roots.push(projectPath, storageRoot);
  await git(projectPath, ['init', '-b', 'main']);
  await git(projectPath, ['config', 'user.email', 'piwin-test@example.com']);
  await git(projectPath, ['config', 'user.name', 'piwin test']);
  await writeFile(join(projectPath, 'a.txt'), 'base-a\n');
  await writeFile(join(projectPath, 'old.txt'), 'remove me\n');
  await writeFile(join(projectPath, 'script.sh'), '#!/bin/sh\necho base\n');
  await git(projectPath, ['add', '--all']);
  await git(projectPath, ['commit', '-m', 'base']);
  return { projectPath, storageRoot };
}

/** Tree of a working directory, computed through a throwaway index. */
async function workingTreeOf(workspaceRoot: string): Promise<string> {
  const indexDirectory = await mkdtemp(join(tmpdir(), 'piwin-snapshot-probe-'));
  roots.push(indexDirectory);
  const env = { GIT_INDEX_FILE: join(indexDirectory, 'index') };
  await runGitCommand({ cwd: workspaceRoot, args: ['add', '--all', '--', '.'], env });
  const written = await runGitCommand({ cwd: workspaceRoot, args: ['write-tree'], env });
  return written.stdout.trim();
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('workspace snapshot for a detached worktree', () => {
  it('carries staged, unstaged and untracked work into a worktree and leaves the user index alone', async () => {
    const { projectPath, storageRoot } = await createRepository('dirty-parent');
    const head = await git(projectPath, ['rev-parse', 'HEAD']);
    await writeFile(join(projectPath, 'a.txt'), 'staged-a\n');
    await git(projectPath, ['add', 'a.txt']);
    await writeFile(join(projectPath, 'a.txt'), 'staged-a\nunstaged-a\n');
    await writeFile(join(projectPath, 'fresh.txt'), 'untracked\n');
    await rm(join(projectPath, 'old.txt'));
    const statusBefore = await git(projectPath, ['status', '--porcelain']);
    const indexBefore = await git(projectPath, ['ls-files', '--stage']);

    const { tree } = await writeWorktreeResultTree({ worktreePath: projectPath, baseCommit: head });
    const snapshot = await commitResultSnapshot({
      repoPath: projectPath,
      tree,
      baseCommit: head,
      resultId: 'workspace-snapshot-test',
    });
    const worktree = await createWorktree({
      projectPath,
      name: 'tester',
      baseRef: snapshot.commit,
      storageRoot,
    });
    await deleteResultSnapshotRef({ repoPath: projectPath, resultId: 'workspace-snapshot-test' });

    expect(await readFile(join(worktree.worktreePath, 'a.txt'), 'utf8')).toBe(
      'staged-a\nunstaged-a\n',
    );
    expect(await readFile(join(worktree.worktreePath, 'fresh.txt'), 'utf8')).toBe('untracked\n');
    await expect(readFile(join(worktree.worktreePath, 'old.txt'), 'utf8')).rejects.toThrow();
    // The user's own checkout: same status and same index as before the snapshot.
    expect(await git(projectPath, ['status', '--porcelain'])).toBe(statusBefore);
    expect(await git(projectPath, ['ls-files', '--stage'])).toBe(indexBefore);
    // Ref removed, yet the branch keeps the snapshot commit reachable.
    expect(await git(worktree.worktreePath, ['rev-parse', 'HEAD'])).toBe(snapshot.commit);
  });
});

describe('live workspace baseline snapshot', () => {
  it('captures final disk bytes on a private ref, without changing HEAD, index, or the checkout', async () => {
    const { projectPath } = await createRepository('live-dirty');
    const head = await git(projectPath, ['rev-parse', 'HEAD']);
    await writeFile(join(projectPath, 'a.txt'), 'staged-a\n');
    await git(projectPath, ['add', 'a.txt']);
    await writeFile(join(projectPath, 'a.txt'), 'staged-a\nunstaged-a\n');
    await rm(join(projectPath, 'old.txt'));
    await mkdir(join(projectPath, 'packages', 'sdk'), { recursive: true });
    await writeFile(join(projectPath, 'packages', 'sdk', 'index.ts'), 'export const sdk = 1;\n');
    await writeFile(join(projectPath, '.gitignore'), '*.ignored\n');
    await writeFile(join(projectPath, 'forced.ignored'), 'staged but outside snapshot policy\n');
    await git(projectPath, ['add', '-f', 'forced.ignored']);
    await writeFile(join(projectPath, '.env.local'), 'SYNTHETIC_KEY=not-a-secret\n');
    const secretOid = await git(projectPath, ['hash-object', '--no-filters', '.env.local']);
    const indexPath = await git(projectPath, [
      'rev-parse',
      '--path-format=absolute',
      '--git-path',
      'index',
    ]);
    const stagedTree = await git(projectPath, ['write-tree']);
    const indexBefore = await readFile(indexPath);

    const snapshot = await captureWorkspaceSnapshot({
      worktreePath: projectPath,
      snapshotId: 'live-dirty',
    });
    expect(snapshot.parentHeadCommit).toBe(head);
    expect(snapshot.commit).not.toBe(head);
    expect(snapshot.ref).toBe(resultSnapshotRefName('live-dirty'));
    expect(await git(projectPath, ['rev-parse', `${snapshot.commit}^`])).toBe(head);
    expect(await git(projectPath, ['rev-parse', `${snapshot.ref}^{tree}`])).toBe(snapshot.tree);
    expect(await git(projectPath, ['show', `${snapshot.tree}:a.txt`])).toBe('staged-a\nunstaged-a');
    expect(await git(projectPath, ['show', `${snapshot.tree}:packages/sdk/index.ts`])).toBe(
      'export const sdk = 1;',
    );
    const paths = (await git(projectPath, ['ls-tree', '-r', '--name-only', snapshot.tree])).split(
      '\n',
    );
    expect(paths).toEqual(['.gitignore', 'a.txt', 'packages/sdk/index.ts', 'script.sh']);
    await expect(git(projectPath, ['cat-file', '-e', secretOid])).rejects.toThrow();
    expect(await git(projectPath, ['rev-parse', 'HEAD'])).toBe(head);
    expect(await readFile(indexPath)).toEqual(indexBefore);
    expect(await git(projectPath, ['write-tree'])).toBe(stagedTree);
    expect(await readFile(join(projectPath, 'a.txt'), 'utf8')).toBe('staged-a\nunstaged-a\n');
    await expect(readFile(join(projectPath, 'old.txt'), 'utf8')).rejects.toThrow();
    await deleteResultSnapshotRef({ repoPath: projectPath, resultId: 'live-dirty' });
    expect(await git(projectPath, ['for-each-ref', 'refs/piwin'])).toBe('');
  });

  it('reuses a clean HEAD, rejects stale tips, and does not overwrite an existing anchor', async () => {
    const { projectPath } = await createRepository('live-clean');
    const head = await git(projectPath, ['rev-parse', 'HEAD']);
    const tree = await git(projectPath, ['rev-parse', 'HEAD^{tree}']);
    await expect(
      captureWorkspaceSnapshot({ worktreePath: projectPath, snapshotId: 'unused' }),
    ).resolves.toEqual({
      tree,
      commit: head,
      parentHeadCommit: head,
      ref: null,
    });
    await expect(
      writeWorkspaceSnapshotTree({
        worktreePath: projectPath,
        parentHeadCommit: '0'.repeat(head.length),
      }),
    ).rejects.toThrow('HEAD changed');
    await writeFile(join(projectPath, 'a.txt'), 'first edit\n');
    const first = await captureWorkspaceSnapshot({
      worktreePath: projectPath,
      snapshotId: 'collision',
    });
    await writeFile(join(projectPath, 'a.txt'), 'second edit\n');
    await expect(
      captureWorkspaceSnapshot({ worktreePath: projectPath, snapshotId: 'collision' }),
    ).rejects.toThrow();
    expect(await git(projectPath, ['rev-parse', resultSnapshotRefName('collision')])).toBe(
      first.commit,
    );
  });

  it('captures literal scopes and refuses ignored files that would otherwise appear missing', async () => {
    const { projectPath } = await createRepository('live-scoped');
    await writeFile(join(projectPath, '.gitignore'), 'private-output.txt\n');
    await writeFile(join(projectPath, 'private-output.txt'), 'do not overwrite\n');
    await writeFile(join(projectPath, 'a.txt'), 'unrelated change\n');
    await writeFile(join(projectPath, '[name].txt'), 'literal scoped path\n');
    const { tree } = await writeWorkspaceSnapshotTree({
      worktreePath: projectPath,
      paths: ['[name].txt'],
    });
    expect(await git(projectPath, ['show', `${tree}:[name].txt`])).toBe('literal scoped path');
    expect(await git(projectPath, ['show', `${tree}:a.txt`])).toBe('base-a');
    await expect(
      writeWorkspaceSnapshotTree({
        worktreePath: projectPath,
        paths: ['private-output.txt'],
      }),
    ).rejects.toThrow('ignored or unsupported');
    await expect(
      writeWorkspaceSnapshotTree({
        worktreePath: projectPath,
        paths: ['.git/config'],
      }),
    ).rejects.toThrow('unsafe');
  });

  it('includes committed child changes against its historic baseline but not policy-excluded additions', async () => {
    const { projectPath } = await createRepository('live-child');
    const baseCommit = await git(projectPath, ['rev-parse', 'HEAD']);
    await writeFile(join(projectPath, '.gitignore'), '*.ignored\n');
    await writeFile(join(projectPath, 'a.txt'), 'committed by child\n');
    await writeFile(join(projectPath, 'committed.ignored'), 'ignored even after child commit\n');
    await git(projectPath, ['add', '-f', 'committed.ignored']);
    await git(projectPath, ['add', 'a.txt', '.gitignore']);
    await git(projectPath, ['commit', '-m', 'child edit']);
    await writeFile(join(projectPath, 'old.txt'), 'unstaged by child\n');
    const { tree, parentHeadCommit } = await writeWorkspaceSnapshotTree({
      worktreePath: projectPath,
      treeBaseCommit: baseCommit,
    });
    expect(parentHeadCommit).not.toBe(baseCommit);
    expect(await git(projectPath, ['show', `${tree}:a.txt`])).toBe('committed by child');
    expect(await git(projectPath, ['show', `${tree}:old.txt`])).toBe('unstaged by child');
    expect(await git(projectPath, ['ls-tree', tree, 'committed.ignored'])).toBe('');
  });

  it('refuses unresolved conflicts and cancellation without leaking admission refs', async () => {
    const { projectPath } = await createRepository('live-conflict');
    await git(projectPath, ['switch', '-c', 'other']);
    await writeFile(join(projectPath, 'a.txt'), 'other branch\n');
    await git(projectPath, ['commit', '-am', 'other']);
    await git(projectPath, ['switch', 'main']);
    await writeFile(join(projectPath, 'a.txt'), 'main branch\n');
    await git(projectPath, ['commit', '-am', 'main edit']);
    await expect(git(projectPath, ['merge', 'other'])).rejects.toThrow();
    const indexBefore = await git(projectPath, ['ls-files', '--unmerged']);
    await expect(
      captureWorkspaceSnapshot({ worktreePath: projectPath, snapshotId: 'conflict' }),
    ).rejects.toThrow('unresolved');
    expect(await git(projectPath, ['ls-files', '--unmerged'])).toBe(indexBefore);
    await expect(
      captureWorkspaceSnapshot({
        worktreePath: projectPath,
        snapshotId: 'aborted',
        signal: AbortSignal.abort(new Error('fixture canceled')),
      }),
    ).rejects.toThrow('fixture canceled');
    expect(await git(projectPath, ['for-each-ref', 'refs/piwin'])).toBe('');
  });

  it('refuses external links and oversized content', async () => {
    const { projectPath, storageRoot } = await createRepository('live-unsafe');
    await writeFile(join(storageRoot, 'outside.txt'), 'outside worktree\n');
    const link = join(projectPath, 'link.txt');
    await symlink(join(storageRoot, 'outside.txt'), link);
    await expect(
      captureWorkspaceSnapshot({ worktreePath: projectPath, snapshotId: 'escape' }),
    ).rejects.toThrow('symlink');
    await rm(link);
    const oversized = join(projectPath, 'oversized.bin');
    await writeFile(oversized, '');
    await truncate(oversized, 20 * 1024 * 1024 + 1);
    await expect(
      captureWorkspaceSnapshot({ worktreePath: projectPath, snapshotId: 'oversized' }),
    ).rejects.toThrow('size limit');
    expect(await git(projectPath, ['for-each-ref', 'refs/piwin'])).toBe('');
  });

  it('does not write rejected raw bytes into the object database for filtered paths', async () => {
    const { projectPath } = await createRepository('live-filtered');
    await writeFile(join(projectPath, '.gitattributes'), '*.txt text eol=lf\n');
    await writeFile(join(projectPath, 'a.txt'), 'filtered live bytes\r\n');
    const oid = await git(projectPath, ['hash-object', '--no-filters', 'a.txt']);
    await expect(
      captureWorkspaceSnapshot({
        worktreePath: projectPath,
        snapshotId: 'filtered',
      }),
    ).rejects.toThrow('cannot reproduce changed bytes');
    await expect(git(projectPath, ['cat-file', '-e', oid])).rejects.toThrow();
    expect(await git(projectPath, ['for-each-ref', 'refs/piwin'])).toBe('');
  });

  it('fails closed and removes its alternate index when observed files change mid-capture', async () => {
    const { projectPath } = await createRepository('live-drift');
    const target = join(projectPath, 'a.txt');
    await writeFile(target, 'new contents\n');
    const runGit = runGitCommand;
    let scan = 0;
    let indexPath: string | undefined;
    const commands = vi.spyOn(gitCommands, 'runGitCommand').mockImplementation(async (options) => {
      const result = await runGit(options);
      if (options.cwd === projectPath && options.args.includes('--others') && ++scan === 2) {
        indexPath = options.env?.GIT_INDEX_FILE;
        await writeFile(target, 'changed after the initial read\n');
      }
      return result;
    });
    try {
      await expect(
        captureWorkspaceSnapshot({
          worktreePath: projectPath,
          snapshotId: 'drift',
        }),
      ).rejects.toThrow('changed during snapshot capture');
      expect(indexPath).toBeDefined();
      await expect(lstat(dirname(indexPath!))).rejects.toThrow();
      expect(await git(projectPath, ['for-each-ref', 'refs/piwin'])).toBe('');
    } finally {
      commands.mockRestore();
    }
  });
});

describe('git result snapshot', () => {
  it('records symlinks, exec bits and deletions in a git-native tree', async () => {
    const { projectPath, storageRoot } = await createRepository('fidelity');
    const baseCommit = await git(projectPath, ['rev-parse', 'HEAD']);
    const worktree = await createWorktree({
      projectPath,
      name: 'fidelity',
      baseRef: baseCommit,
      storageRoot,
    });

    await writeFile(join(worktree.worktreePath, 'a.txt'), 'child-a\n');
    await rm(join(worktree.worktreePath, 'old.txt'));
    await mkdir(join(worktree.worktreePath, 'bin'), { recursive: true });
    const executable = join(worktree.worktreePath, 'bin', 'run.sh');
    await writeFile(executable, '#!/bin/sh\necho child\n');
    await chmod(executable, 0o755);
    await symlink('a.txt', join(worktree.worktreePath, 'link.txt'));

    const { tree } = await writeWorktreeResultTree({
      worktreePath: worktree.worktreePath,
      baseCommit,
    });

    // The claim the CAS cannot make: the tree models non-regular entries exactly.
    const listing = await git(projectPath, ['ls-tree', '-r', tree]);
    expect(listing).toContain('100755 blob');
    expect(listing).toContain('bin/run.sh');
    expect(listing).toContain('120000 blob');
    expect(listing).toContain('link.txt');
    expect(listing).not.toContain('old.txt');

    const snapshot = await commitResultSnapshot({
      repoPath: projectPath,
      tree,
      baseCommit,
      resultId: 'result-fidelity',
    });
    expect(snapshot.ref).toBe(resultSnapshotRefName('result-fidelity'));
    expect(await git(projectPath, ['rev-parse', `${snapshot.ref}^{tree}`])).toBe(tree);
    // Reachability is the reason the ref exists: an amend or rebase of the
    // parent branch must not orphan the base this result was frozen against.
    expect(await git(projectPath, ['rev-parse', `${snapshot.ref}^`])).toBe(baseCommit);

    // Release the copy entirely; integration must still work.
    await removeWorktree({
      projectPath,
      worktreePath: worktree.worktreePath,
      worktreeBranch: worktree.branch,
      force: true,
    });

    const result = await integrateSnapshotChanges({
      projectPath,
      baseCommit,
      childTree: snapshot.tree,
    });
    expect(result.status).toBe('applied');
    expect(result.integratedFiles.sort()).toEqual(['a.txt', 'bin/run.sh', 'link.txt', 'old.txt']);

    await expect(readFile(join(projectPath, 'a.txt'), 'utf8')).resolves.toBe('child-a\n');
    await expect(readFile(join(projectPath, 'old.txt'), 'utf8')).rejects.toThrow();
    await expect(readFile(join(projectPath, 'bin', 'run.sh'), 'utf8')).resolves.toBe(
      '#!/bin/sh\necho child\n',
    );
  });

  it('restores a frozen tree exactly when it is checked back out', async () => {
    const { projectPath, storageRoot } = await createRepository('restore');
    const baseCommit = await git(projectPath, ['rev-parse', 'HEAD']);
    const worktree = await createWorktree({
      projectPath,
      name: 'restore',
      baseRef: baseCommit,
      storageRoot,
    });
    await writeFile(join(worktree.worktreePath, 'a.txt'), 'child-a\n');
    await mkdir(join(worktree.worktreePath, 'bin'), { recursive: true });
    await writeFile(join(worktree.worktreePath, 'bin', 'run.sh'), '#!/bin/sh\necho child\n');
    await chmod(join(worktree.worktreePath, 'bin', 'run.sh'), 0o755);
    await symlink('a.txt', join(worktree.worktreePath, 'link.txt'));
    const { tree } = await writeWorktreeResultTree({
      worktreePath: worktree.worktreePath,
      baseCommit,
    });

    // Simulate the next task taking the slot: back to base, leftovers gone.
    await writeFile(join(worktree.worktreePath, 'scratch.txt'), 'next task residue\n');
    await git(worktree.worktreePath, ['reset', '--hard', baseCommit]);
    await git(worktree.worktreePath, ['clean', '-ffdx']);
    await expect(readFile(join(worktree.worktreePath, 'a.txt'), 'utf8')).resolves.toBe('base-a\n');
    await expect(readFile(join(worktree.worktreePath, 'scratch.txt'), 'utf8')).rejects.toThrow();

    await checkoutWorktreeTree({ worktreePath: worktree.worktreePath, tree });

    await expect(readFile(join(worktree.worktreePath, 'a.txt'), 'utf8')).resolves.toBe('child-a\n');
    await expect(readFile(join(worktree.worktreePath, 'scratch.txt'), 'utf8')).rejects.toThrow();
    expect(await workingTreeOf(worktree.worktreePath)).toBe(tree);
    expect((await lstat(join(worktree.worktreePath, 'bin', 'run.sh'))).mode & 0o777).toBe(0o755);
    expect((await lstat(join(worktree.worktreePath, 'link.txt'))).isSymbolicLink()).toBe(true);
  });

  it('a frozen tree and the live copy produce the same parent result', async () => {
    const { projectPath, storageRoot } = await createRepository('parity');
    const baseCommit = await git(projectPath, ['rev-parse', 'HEAD']);
    const worktree = await createWorktree({
      projectPath,
      name: 'parity',
      baseRef: baseCommit,
      storageRoot,
    });
    await writeFile(join(worktree.worktreePath, 'a.txt'), 'child-a\n');
    await rm(join(worktree.worktreePath, 'old.txt'));
    await writeFile(join(worktree.worktreePath, 'new.txt'), 'child-new\n');

    const { tree } = await writeWorktreeResultTree({
      worktreePath: worktree.worktreePath,
      baseCommit,
    });

    const fromCopy = await integrateWorktreeChanges({
      projectPath,
      worktreePath: worktree.worktreePath,
      worktreeBranch: worktree.branch,
      baseCommit,
    });
    expect(fromCopy.status).toBe('applied');
    const copyTree = await workingTreeOf(projectPath);

    await git(projectPath, ['reset', '--hard', baseCommit]);
    await git(projectPath, ['clean', '-ffdx']);

    const fromTree = await integrateSnapshotChanges({ projectPath, baseCommit, childTree: tree });
    expect(fromTree.status).toBe('applied');
    const snapshotTree = await workingTreeOf(projectPath);

    expect(snapshotTree).toBe(copyTree);
    expect(fromTree.integratedFiles.sort()).toEqual(fromCopy.integratedFiles.sort());
  });

  it('rejects an unsafe base commit before reading anything', async () => {
    const { projectPath } = await createRepository('unsafe');
    await expect(
      integrateSnapshotChanges({
        projectPath,
        baseCommit: '--output=/tmp/unsafe',
        childTree: 'abc123',
      }),
    ).rejects.toThrow('ref has invalid characters');
  });
});
