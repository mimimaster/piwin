import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { runGitCommand } from './git-command-runner.js';
import { isWorktreeBaseClean } from './worktree-integration.js';
import {
  createWorktree,
  isWorktreeUsable,
  pruneOrphanedBranches,
  removeWorktree,
  resetWorktreeToBase,
  subagentWorktreeBranch,
} from './worktree.js';

const temporaryRepositories: string[] = [];

async function runGit(repositoryPath: string, args: string[]): Promise<string> {
  const result = await runGitCommand({ cwd: repositoryPath, args });
  return result.stdout.trim();
}

async function createRepository(): Promise<string> {
  const repositoryPath = await mkdtemp(join(tmpdir(), 'piwin-worktree-'));
  temporaryRepositories.push(repositoryPath);
  await runGit(repositoryPath, ['init', '-b', 'main']);
  await runGit(repositoryPath, ['config', 'user.email', 'piwin-test@example.com']);
  await runGit(repositoryPath, ['config', 'user.name', 'piwin test']);
  await writeFile(join(repositoryPath, 'README.md'), 'base\n');
  await runGit(repositoryPath, ['add', '--all']);
  await runGit(repositoryPath, ['commit', '-m', 'base']);
  return repositoryPath;
}

describe('subagent worktrees', () => {
  afterEach(async () => {
    await Promise.all(
      temporaryRepositories
        .splice(0)
        .map((repositoryPath) => rm(repositoryPath, { recursive: true, force: true })),
    );
  });

  it('does not treat Piwin internal worktrees as dirty-base user changes', async () => {
    const projectPath = await createRepository();
    await createWorktree({ projectPath, name: 'clean-check' });

    expect(await isWorktreeBaseClean(projectPath)).toBe(true);
  });

  it('refuses a base ref that git would read as an option', async () => {
    const projectPath = await createRepository();
    await expect(
      createWorktree({ projectPath, name: 'unsafe-base', baseRef: '--output=/tmp/unsafe' }),
    ).rejects.toThrow('ref has invalid characters');
    const safe = await createWorktree({ projectPath, name: 'safe-base', baseRef: 'HEAD' });
    expect(safe.worktreePath).toContain('safe-base');
  });

  it('uses product storage and deletes the generated branch during forced cleanup', async () => {
    const projectPath = await createRepository();
    const storageRoot = await mkdtemp(join(tmpdir(), 'piwin-worktree-storage-'));
    temporaryRepositories.push(storageRoot);
    const worktree = await createWorktree({
      projectPath,
      name: 'cleanup',
      storageRoot,
    });
    await writeFile(join(worktree.worktreePath, 'new.txt'), 'new\n');

    await removeWorktree({
      projectPath,
      worktreePath: worktree.worktreePath,
      worktreeBranch: worktree.branch,
      force: true,
    });

    await expect(access(worktree.worktreePath)).rejects.toThrow();
    const branchCheck = await runGitCommand({
      cwd: projectPath,
      args: ['rev-parse', '--verify', worktree.branch],
      allowFailure: true,
    });
    expect(branchCheck.exitCode).not.toBe(0);
    expect(worktree.worktreePath.startsWith(storageRoot)).toBe(true);
    expect(await isWorktreeBaseClean(projectPath)).toBe(true);
  });
});

describe('subagent worktree branch naming', () => {
  afterEach(async () => {
    await Promise.all(
      temporaryRepositories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
    );
  });

  it('names a branch the way createWorktree does, sanitising the name', async () => {
    expect(subagentWorktreeBranch('slot-0')).toBe('piwin/subagent/slot-0');
    expect(subagentWorktreeBranch(' Child Task/1 ')).toBe('piwin/subagent/child-task-1');

    const projectPath = await createRepository();
    const created = await createWorktree({ projectPath, name: ' Child Task/1 ' });
    expect(created.branch).toBe(subagentWorktreeBranch(' Child Task/1 '));
  });

  it('resetting a reused slot onto its own branch leaves no second branch behind', async () => {
    const projectPath = await createRepository();
    const storageRoot = await mkdtemp(join(tmpdir(), 'piwin-worktree-storage-'));
    temporaryRepositories.push(storageRoot);
    const base = await runGit(projectPath, ['rev-parse', 'HEAD']);
    const slot = await createWorktree({ projectPath, name: 'slot-0', baseRef: base, storageRoot });

    await writeFile(join(slot.worktreePath, 'task-output.txt'), 'x\n');
    await resetWorktreeToBase({
      worktreePath: slot.worktreePath,
      baseCommit: base,
      worktreeBranch: subagentWorktreeBranch('slot-0'),
    });

    expect(await runGit(slot.worktreePath, ['branch', '--show-current'])).toBe(slot.branch);
    const generated = await runGit(projectPath, [
      'for-each-ref',
      '--format=%(refname:short)',
      'refs/heads/piwin/subagent',
    ]);
    expect(generated.split('\n')).toEqual([slot.branch]);
  });
});

describe('writer slot safety', () => {
  afterEach(async () => {
    await Promise.all(
      temporaryRepositories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
    );
  });

  it('does not move a user branch checked out by the previous task', async () => {
    const projectPath = await createRepository();
    const base = await runGit(projectPath, ['rev-parse', 'HEAD']);
    const slot = await createWorktree({ projectPath, name: 'slot-0', baseRef: base });
    await runGit(slot.worktreePath, ['checkout', '-b', 'user-authored']);
    await writeFile(join(slot.worktreePath, 'new.txt'), 'user-owned branch\n');
    await runGit(slot.worktreePath, ['add', 'new.txt']);
    await runGit(slot.worktreePath, ['commit', '-m', 'user-authored change']);
    const userHead = await runGit(slot.worktreePath, ['rev-parse', 'HEAD']);

    await resetWorktreeToBase({
      worktreePath: slot.worktreePath,
      baseCommit: base,
      worktreeBranch: slot.branch,
    });

    expect(await runGit(projectPath, ['rev-parse', 'user-authored'])).toBe(userHead);
    expect(await runGit(projectPath, ['rev-parse', 'HEAD'])).toBe(base);
    expect(await runGit(slot.worktreePath, ['rev-parse', 'HEAD'])).toBe(base);
    expect(await runGit(slot.worktreePath, ['branch', '--show-current'])).toBe(slot.branch);
  });

  it('never treats a plain directory inside another repository as a checkout to reset', async () => {
    // A slot whose `.git` file vanished, sitting inside some enclosing repo.
    const enclosing = await createRepository();
    const orphanSlot = join(enclosing, 'worktrees', 'slot-0');
    await mkdir(orphanSlot, { recursive: true });
    await writeFile(join(enclosing, 'README.md'), 'uncommitted user work\n');
    const base = await runGit(enclosing, ['rev-parse', 'HEAD']);

    expect(await isWorktreeUsable(enclosing)).toBe(true);
    expect(await isWorktreeUsable(orphanSlot)).toBe(false);
    await expect(
      resetWorktreeToBase({ worktreePath: orphanSlot, baseCommit: base }),
    ).rejects.toThrow(/not its own git checkout/);
    // The enclosing repository's work is untouched.
    expect(await readFile(join(enclosing, 'README.md'), 'utf8')).toBe('uncommitted user work\n');
  });
});

describe('pruneOrphanedBranches', () => {
  afterEach(async () => {
    await Promise.all(
      temporaryRepositories
        .splice(0)
        .map((repositoryPath) => rm(repositoryPath, { recursive: true, force: true })),
    );
  });

  async function branches(repositoryPath: string): Promise<string[]> {
    return (
      await runGit(repositoryPath, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])
    )
      .split('\n')
      .sort();
  }

  it('drops unreferenced generated branches and keeps checked-out, kept and foreign ones', async () => {
    const repositoryPath = await createRepository();
    const storageRoot = await mkdtemp(join(tmpdir(), 'piwin-worktree-prune-'));
    temporaryRepositories.push(storageRoot);
    const slot = await createWorktree({ projectPath: repositoryPath, name: 'slot-0', storageRoot });
    // What an older reset left behind: a differently named branch the slot was moved off.
    await runGit(repositoryPath, ['branch', 'piwin/subagent/slot-slot-0']);
    await runGit(repositoryPath, ['branch', 'piwin/subagent/slot-9']);
    await runGit(repositoryPath, ['branch', 'piwin/subagent/task-1']);
    await runGit(repositoryPath, ['branch', 'feat/mine']);

    const removed = await pruneOrphanedBranches({
      projectPath: repositoryPath,
      prefix: 'piwin/subagent/slot-',
      keep: ['piwin/subagent/slot-9'],
    });

    expect(removed).toEqual(['piwin/subagent/slot-slot-0']);
    expect(await branches(repositoryPath)).toEqual(
      ['feat/mine', 'main', slot.branch, 'piwin/subagent/slot-9', 'piwin/subagent/task-1'].sort(),
    );
  });

  it('does nothing outside a repository', async () => {
    const notARepository = await mkdtemp(join(tmpdir(), 'piwin-worktree-prune-none-'));
    temporaryRepositories.push(notARepository);

    await expect(
      pruneOrphanedBranches({ projectPath: notARepository, prefix: 'piwin/subagent/slot-' }),
    ).resolves.toEqual([]);
  });
});
