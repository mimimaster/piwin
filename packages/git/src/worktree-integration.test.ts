import { mkdtemp, readFile, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runGitCommand } from './git-command-runner.js';
import { integrateSnapshotChanges, integrateWorktreeChanges } from './worktree-integration.js';

import { captureWorkspaceSnapshot, writeWorktreeResultTree } from './turn-changes/git-snapshot.js';

const temporaryRepositories: string[] = [];

async function runGit(repositoryPath: string, args: string[]): Promise<string> {
  const result = await runGitCommand({ cwd: repositoryPath, args });
  return result.stdout.trim();
}

async function createRepository(): Promise<string> {
  const repositoryPath = await mkdtemp(join(tmpdir(), 'piwin-worktree-integration-'));
  temporaryRepositories.push(repositoryPath);
  await runGit(repositoryPath, ['init', '-b', 'main']);
  await runGit(repositoryPath, ['config', 'user.email', 'piwin-test@example.com']);
  await runGit(repositoryPath, ['config', 'user.name', 'piwin test']);
  return repositoryPath;
}

async function commitAll(repositoryPath: string, message: string): Promise<string> {
  await runGit(repositoryPath, ['add', '--all']);
  await runGit(repositoryPath, ['commit', '-m', message]);
  return runGit(repositoryPath, ['rev-parse', 'HEAD']);
}

describe('integrateWorktreeChanges', () => {
  afterEach(async () => {
    await Promise.all(
      temporaryRepositories
        .splice(0)
        .map((repositoryPath) => rm(repositoryPath, { recursive: true, force: true })),
    );
  });

  it('uses the captured base and includes child working-tree changes', async () => {
    const projectPath = await createRepository();
    await writeFile(join(projectPath, 'first.txt'), 'base first\n');
    await writeFile(join(projectPath, 'second.txt'), 'base second\n');
    await writeFile(join(projectPath, 'third.txt'), 'base third\n');
    const baseCommit = await commitAll(projectPath, 'base');

    const worktreePath = join(projectPath, '.child-worktree');
    await runGit(projectPath, ['worktree', 'add', '-b', 'child', worktreePath, baseCommit]);

    await writeFile(join(worktreePath, 'first.txt'), 'child first\n');
    await commitAll(worktreePath, 'child first commit');
    await writeFile(join(worktreePath, 'second.txt'), 'child second\n');
    await commitAll(worktreePath, 'child second commit');
    await writeFile(join(worktreePath, 'third.txt'), 'child uncommitted\n');

    const result = await integrateWorktreeChanges({
      projectPath,
      worktreePath,
      worktreeBranch: 'child',
      baseCommit,
    });

    expect(result).toEqual({
      status: 'applied',
      integratedFiles: ['first.txt', 'second.txt', 'third.txt'],
      conflictedFiles: [],
      rejectedFiles: [],
    });
    await expect(readFile(join(projectPath, 'first.txt'), 'utf8')).resolves.toBe('child first\n');
    await expect(readFile(join(projectPath, 'second.txt'), 'utf8')).resolves.toBe('child second\n');
    await expect(readFile(join(projectPath, 'third.txt'), 'utf8')).resolves.toBe(
      'child uncommitted\n',
    );
  });

  it('integrates newly created child files', async () => {
    const projectPath = await createRepository();
    await writeFile(join(projectPath, 'README.md'), 'base\n');
    const baseCommit = await commitAll(projectPath, 'base');

    const worktreePath = join(projectPath, '.child-worktree');
    await runGit(projectPath, ['worktree', 'add', '-b', 'child', worktreePath, baseCommit]);
    await writeFile(join(worktreePath, 'game.js'), 'console.log("snake");\n');

    const result = await integrateWorktreeChanges({
      projectPath,
      worktreePath,
      worktreeBranch: 'child',
      baseCommit,
    });

    expect(result).toEqual({
      status: 'applied',
      integratedFiles: ['game.js'],
      conflictedFiles: [],
      rejectedFiles: [],
    });
    await expect(readFile(join(projectPath, 'game.js'), 'utf8')).resolves.toBe(
      'console.log("snake");\n',
    );
  });

  it('rejects disallowed files before applying the patch', async () => {
    const projectPath = await createRepository();
    await writeFile(join(projectPath, 'allowed.txt'), 'base allowed\n');
    await writeFile(join(projectPath, 'forbidden.txt'), 'base forbidden\n');
    const baseCommit = await commitAll(projectPath, 'base');

    const worktreePath = join(projectPath, '.child-worktree');
    await runGit(projectPath, ['worktree', 'add', '-b', 'child', worktreePath, baseCommit]);
    await writeFile(join(worktreePath, 'allowed.txt'), 'child allowed\n');
    await writeFile(join(worktreePath, 'forbidden.txt'), 'child forbidden\n');

    const result = await integrateWorktreeChanges({
      projectPath,
      worktreePath,
      worktreeBranch: 'child',
      baseCommit,
      allowedOutputPaths: ['allowed.txt'],
    });

    expect(result).toEqual({
      status: 'rejected',
      integratedFiles: [],
      conflictedFiles: [],
      rejectedFiles: ['forbidden.txt'],
      error: 'files outside allowedOutputPaths: forbidden.txt',
    });
    await expect(readFile(join(projectPath, 'allowed.txt'), 'utf8')).resolves.toBe(
      'base allowed\n',
    );
    await expect(readFile(join(projectPath, 'forbidden.txt'), 'utf8')).resolves.toBe(
      'base forbidden\n',
    );
  });

  it('preserves both the child index and the parent staging boundary', async () => {
    const projectPath = await createRepository();
    await writeFile(join(projectPath, 'user.txt'), 'base user\n');
    await writeFile(join(projectPath, 'tracked.txt'), 'base tracked\n');
    const baseCommit = await commitAll(projectPath, 'base');

    const worktreePath = join(projectPath, '.child-worktree');
    await runGit(projectPath, ['worktree', 'add', '-b', 'child', worktreePath, baseCommit]);
    await writeFile(join(projectPath, 'user.txt'), 'user staged\n');
    await runGit(projectPath, ['add', 'user.txt']);
    await writeFile(join(worktreePath, 'game.js'), 'console.log("snake");\n');
    await writeFile(join(worktreePath, 'tracked.txt'), 'child tracked\n');
    const childStatusBefore = await runGit(worktreePath, ['status', '--porcelain']);

    const result = await integrateWorktreeChanges({
      projectPath,
      worktreePath,
      worktreeBranch: 'child',
      baseCommit,
    });

    expect(result.status).toBe('applied');
    expect(await runGit(worktreePath, ['status', '--porcelain'])).toBe(childStatusBefore);
    const parentStatus = await runGit(projectPath, ['status', '--porcelain']);
    expect(parentStatus).toContain('?? game.js');
    expect(await runGit(projectPath, ['diff', '--cached', '--name-only'])).toBe('user.txt');
    expect(await runGit(projectPath, ['diff', '--name-only'])).toBe('tracked.txt');
  });

  it('validates both source and destination paths for renames', async () => {
    const projectPath = await createRepository();
    await writeFile(join(projectPath, 'source.txt'), 'base\n');
    const baseCommit = await commitAll(projectPath, 'base');

    const worktreePath = join(projectPath, '.child-worktree');
    await runGit(projectPath, ['worktree', 'add', '-b', 'child', worktreePath, baseCommit]);
    await runGit(worktreePath, ['mv', 'source.txt', 'allowed.txt']);

    const result = await integrateWorktreeChanges({
      projectPath,
      worktreePath,
      worktreeBranch: 'child',
      baseCommit,
      allowedOutputPaths: ['allowed.txt'],
    });

    expect(result.status).toBe('rejected');
    expect(result.rejectedFiles).toEqual(['source.txt']);
    await expect(readFile(join(projectPath, 'source.txt'), 'utf8')).resolves.toBe('base\n');
    await expect(readFile(join(projectPath, 'allowed.txt'), 'utf8')).rejects.toThrow();
  });

  it('keeps the parent untouched when three-way integration conflicts', async () => {
    const projectPath = await createRepository();
    await writeFile(join(projectPath, 'shared.txt'), 'base\n');
    const baseCommit = await commitAll(projectPath, 'base');

    const worktreePath = join(projectPath, '.child-worktree');
    await runGit(projectPath, ['worktree', 'add', '-b', 'child', worktreePath, baseCommit]);
    await writeFile(join(worktreePath, 'shared.txt'), 'child\n');
    await writeFile(join(projectPath, 'shared.txt'), 'parent\n');
    await commitAll(projectPath, 'parent divergence');

    const result = await integrateWorktreeChanges({
      projectPath,
      worktreePath,
      worktreeBranch: 'child',
      baseCommit,
    });

    expect(result.status).toBe('conflict');
    expect(result.error).toContain('shared.txt');
    await expect(readFile(join(projectPath, 'shared.txt'), 'utf8')).resolves.toBe('parent\n');
    expect(await runGit(projectPath, ['diff', '--name-only', '--diff-filter=U'])).toBe('');
  });

  it('writes only S0→S1 and merges a disjoint live edit without touching HEAD or partial staging', async () => {
    const projectPath = await createRepository();
    const path = join(projectPath, 'shared.txt');
    const original = 'header\n1\n2\n3\n4\n5\nbase ending\n';
    await writeFile(path, original);
    const head = await commitAll(projectPath, 'base');
    await writeFile(path, original.replace('header', 'staged header'));
    await runGit(projectPath, ['add', 'shared.txt']);
    await writeFile(path, original.replace('header', 'unstaged header'));
    await writeFile(join(projectPath, 'existing.ts'), 'parent draft');
    const index = await runGit(projectPath, ['write-tree']);
    const indexBytes = await readFile(join(projectPath, '.git', 'index'));
    const s0 = await captureWorkspaceSnapshot({
      worktreePath: projectPath,
      snapshotId: 'live-base',
    });
    const worktreePath = join(projectPath, '.child-worktree');
    await runGit(projectPath, ['worktree', 'add', '-b', 'child', worktreePath, s0.commit]);
    await expect(readFile(join(worktreePath, 'existing.ts'), 'utf8')).resolves.toBe('parent draft');
    await writeFile(
      join(worktreePath, 'shared.txt'),
      original.replace('header', 'unstaged header').replace('base ending', 'child ending'),
    );
    await writeFile(path, original.replace('header', 'later user header'));
    const { tree } = await writeWorktreeResultTree({ worktreePath, baseCommit: s0.commit });
    const integration = {
      projectPath,
      baseCommit: s0.commit,
      childTree: tree,
      liveWorkspace: true,
    };

    expect(await integrateSnapshotChanges(integration)).toMatchObject({
      status: 'applied',
      integratedFiles: ['shared.txt'],
    });
    await expect(readFile(path, 'utf8')).resolves.toBe(
      original.replace('header', 'later user header').replace('base ending', 'child ending'),
    );
    await expect(readFile(join(projectPath, 'existing.ts'), 'utf8')).resolves.toBe('parent draft');
    await expect(readFile(join(projectPath, '.git', 'index'))).resolves.toEqual(indexBytes);
    expect(await runGit(projectPath, ['write-tree'])).toBe(index);
    expect(await runGit(projectPath, ['rev-parse', 'HEAD'])).toBe(head);
    expect(await integrateSnapshotChanges(integration)).toMatchObject({
      status: 'applied',
      integratedFiles: [],
    });
  });

  it('rejects a late collision on an untracked file before writing another target', async () => {
    const projectPath = await createRepository();
    await writeFile(join(projectPath, 'tracked.txt'), 'base\n');
    const baseCommit = await commitAll(projectPath, 'base');
    const worktreePath = join(projectPath, '.child-worktree');
    await runGit(projectPath, ['worktree', 'add', '-b', 'child', worktreePath, baseCommit]);
    await writeFile(join(worktreePath, 'tracked.txt'), 'child\n');
    await writeFile(join(worktreePath, 'new.txt'), 'child new\n');
    await writeFile(join(projectPath, 'new.txt'), 'user new\n');
    const result = await integrateWorktreeChanges({
      projectPath,
      worktreePath,
      worktreeBranch: 'child',
      baseCommit,
      liveWorkspace: true,
    });
    expect(result.status).toBe('conflict');
    await expect(readFile(join(projectPath, 'tracked.txt'), 'utf8')).resolves.toBe('base\n');
    await expect(readFile(join(projectPath, 'new.txt'), 'utf8')).resolves.toBe('user new\n');
  });

  it('writes binary, deletion and both rename paths, and replay does not rewrite', async () => {
    const projectPath = await createRepository();
    const binaryBefore = Buffer.from([0, 0xff, 0x10]);
    const binaryAfter = Buffer.from([0, 0x81, 0x20]);
    await writeFile(join(projectPath, 'binary'), binaryBefore);
    await writeFile(join(projectPath, 'remove'), 'delete\n');
    await writeFile(join(projectPath, 'original'), 'rename\n');
    const baseCommit = await commitAll(projectPath, 'base');
    const worktreePath = join(projectPath, '.child-worktree');
    await runGit(projectPath, ['worktree', 'add', '-b', 'child', worktreePath, baseCommit]);
    await writeFile(join(worktreePath, 'binary'), binaryAfter);
    await unlink(join(worktreePath, 'remove'));
    await rename(join(worktreePath, 'original'), join(worktreePath, 'renamed'));
    const input = {
      projectPath,
      worktreePath,
      worktreeBranch: 'child',
      baseCommit,
      liveWorkspace: true,
    };
    expect(await integrateWorktreeChanges(input)).toMatchObject({
      status: 'applied',
      integratedFiles: ['binary', 'original', 'remove', 'renamed'],
    });
    await expect(readFile(join(projectPath, 'binary'))).resolves.toEqual(binaryAfter);
    await expect(readFile(join(projectPath, 'original'))).rejects.toThrow();
    await expect(readFile(join(projectPath, 'remove'))).rejects.toThrow();
    await expect(readFile(join(projectPath, 'renamed'), 'utf8')).resolves.toBe('rename\n');
    expect(await integrateWorktreeChanges(input)).toMatchObject({
      status: 'applied',
      integratedFiles: [],
    });
  });

  it.skipIf(process.platform === 'win32')(
    'validates every output before touching an earlier file when a symlink is unsupported',
    async () => {
      const projectPath = await createRepository();
      await writeFile(join(projectPath, 'a.txt'), 'base\n');
      await writeFile(join(projectPath, 'target.txt'), 'target\n');
      const baseCommit = await commitAll(projectPath, 'base');
      const worktreePath = join(projectPath, '.child-worktree');
      await runGit(projectPath, ['worktree', 'add', '-b', 'child', worktreePath, baseCommit]);
      await writeFile(join(worktreePath, 'a.txt'), 'child\n');
      await symlink('target.txt', join(worktreePath, 'z.txt'));
      const result = await integrateWorktreeChanges({
        projectPath,
        worktreePath,
        worktreeBranch: 'child',
        baseCommit,
        liveWorkspace: true,
      });
      expect(result).toMatchObject({ status: 'conflict', integratedFiles: [] });
      await expect(readFile(join(projectPath, 'a.txt'), 'utf8')).resolves.toBe('base\n');
      await expect(readFile(join(projectPath, 'z.txt'))).rejects.toThrow();
    },
  );

  it('round-trips paths containing tabs through the nul-delimited parser', async () => {
    const projectPath = await createRepository();
    await writeFile(join(projectPath, 'base.txt'), 'base\n');
    const baseCommit = await commitAll(projectPath, 'base');
    const unusualPath = 'tab\tname.txt';

    const worktreePath = join(projectPath, '.child-worktree');
    await runGit(projectPath, ['worktree', 'add', '-b', 'child', worktreePath, baseCommit]);
    await writeFile(join(worktreePath, unusualPath), 'content\n');

    const result = await integrateWorktreeChanges({
      projectPath,
      worktreePath,
      worktreeBranch: 'child',
      baseCommit,
      allowedOutputPaths: [unusualPath],
    });

    expect(result).toMatchObject({ status: 'applied', integratedFiles: [unusualPath] });
    await expect(readFile(join(projectPath, unusualPath), 'utf8')).resolves.toBe('content\n');
  });

  it('rejects an unsafe base ref before invoking git', async () => {
    await expect(
      integrateWorktreeChanges({
        projectPath: '/tmp/project',
        worktreePath: '/tmp/project/.child-worktree',
        worktreeBranch: 'child',
        baseCommit: '--output=/tmp/unsafe',
      }),
    ).rejects.toThrow('ref has invalid characters');
  });
});
