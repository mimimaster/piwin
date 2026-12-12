/**
 * Apply a prepared beforeTree→afterTree delta through the bounded writer.
 * Does not git apply/checkout/reset the parent worktree.
 */
import { createHash } from 'node:crypto';
import { lstat, open, realpath } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { constants } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { gitExecOptions } from '../git-process-options.js';
import { runGitCommand } from '../git-command-runner.js';
import { deleteTurnChangeFile, writeTurnChangeFile } from './file-writer.js';
import { DEFAULT_TURN_CHANGE_MAX_OBJECT_BYTES } from './object-store.js';
import { assertWritableTurnChangeFile, canonicalizeForContainment } from './path-policy.js';
import type { TurnChangeObjectStore } from './object-store.js';

const execFileAsync = promisify(execFile);
const MAX_BLOB_BYTES = 20 * 1024 * 1024;

export async function applyTreeDiffToWorkspace(input: {
  workspaceRoot: string;
  beforeTree: string;
  afterTree: string;
  store: TurnChangeObjectStore;
  checkLiveBytes?: boolean;
}): Promise<{ written: string[] }> {
  if (input.checkLiveBytes) return applyCheckedTreeDiff(input);
  const listed = await runGitCommand({
    cwd: input.workspaceRoot,
    args: ['diff', '--name-status', '-z', input.beforeTree, input.afterTree, '--'],
  });
  const written: string[] = [];
  const records = listed.stdout.split('\0').filter((part) => part.length > 0);
  let index = 0;
  while (index < records.length) {
    const status = records[index];
    const path = records[index + 1];
    index += 2;
    if (!status || !path) continue;
    const relativePath = path.replace(/\\/g, '/');
    if (status.startsWith('D')) {
      await deleteTurnChangeFile({
        workspaceRoot: input.workspaceRoot,
        relativePath,
        store: input.store,
      });
      written.push(relativePath);
      continue;
    }
    const bytes = await catTreePath(input.workspaceRoot, input.afterTree, relativePath);
    await writeTurnChangeFile({
      workspaceRoot: input.workspaceRoot,
      relativePath,
      bytes,
      store: input.store,
    });
    written.push(relativePath);
  }
  return { written };
}

async function catTreePath(
  workspaceRoot: string,
  tree: string,
  relativePath: string,
): Promise<Uint8Array> {
  const spec = `${tree}:${relativePath}`;
  const { stdout } = await execFileAsync('git', ['cat-file', 'blob', spec], {
    ...gitExecOptions({
      cwd: workspaceRoot,
      maxBuffer: MAX_BLOB_BYTES,
      timeout: 15_000,
    }),
    encoding: 'buffer' as const,
  });
  return new Uint8Array(stdout);
}

type TreeDeltaInput = Parameters<typeof applyTreeDiffToWorkspace>[0];
type LiveFile = { sha: string; executable: boolean };
type PreparedWrite = { path: string; before: LiveFile | null; after: LiveFile | null };

async function applyCheckedTreeDiff(input: TreeDeltaInput): Promise<{ written: string[] }> {
  const { workspaceRoot, beforeTree, afterTree, store } = input;
  const listed = await runGitCommand({
    cwd: workspaceRoot,
    args: ['diff', '--raw', '--no-renames', '--no-abbrev', '-z', beforeTree, afterTree, '--'],
  });
  const fields = listed.stdout.split('\0');
  const pending: PreparedWrite[] = [];
  for (let i = 0; i < fields.length - 1; i += 2) {
    const match = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) [ADMT]$/.exec(fields[i] ?? '');
    const path = fields[i + 1];
    if (!match || !path) throw new Error('unsupported tree delta');
    const before = await inspectBlob(beforeTree, path, match[1], false);
    const after = await inspectBlob(afterTree, path, match[2], true);
    pending.push({ path, before, after });
  }

  // Validate ALL targets before the first mutation, then recheck each at write time.
  for (const entry of pending) await checkTarget(workspaceRoot, entry);
  const written: string[] = [];
  for (const entry of pending) {
    const args = {
      workspaceRoot,
      relativePath: entry.path,
      store,
      beforeMutation: () => checkTarget(workspaceRoot, entry),
    };
    if (entry.after) {
      await writeTurnChangeFile({
        ...args,
        bytes: await store.get(entry.after.sha),
        executable: entry.after.executable,
      });
    } else {
      await deleteTurnChangeFile(args);
    }
    written.push(entry.path);
  }
  return { written };

  async function inspectBlob(
    tree: string,
    path: string,
    mode: string | undefined,
    save: boolean,
  ): Promise<LiveFile | null> {
    if (mode === '000000') return null;
    if (mode !== '100644' && mode !== '100755')
      throw new Error(`unsupported file mode for ${path}`);
    const bytes = await catTreePath(workspaceRoot, tree, path);
    const sha = save ? (await store.put(bytes)).sha256 : hashBytes(bytes);
    return { sha, executable: mode === '100755' };
  }
}

async function checkTarget(workspaceRoot: string, entry: PreparedWrite): Promise<void> {
  const target = await assertWritableTurnChangeFile({ workspaceRoot, relativePath: entry.path });
  const changed = (): Error => new Error(`parent file changed during integration: ${entry.path}`);
  const root = await realpath(workspaceRoot);
  if (
    (await canonicalizeForContainment(dirname(target.absolutePath))) !==
    dirname(resolve(root, target.relativePath))
  )
    throw changed();
  if (target.kind === 'missing') {
    if (entry.before) throw changed();
    return;
  }
  if (!entry.before) throw changed();
  const fd = await open(
    target.absolutePath,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const before = await fd.stat();
    if (!before.isFile() || before.size > DEFAULT_TURN_CHANGE_MAX_OBJECT_BYTES) throw changed();
    const content = Buffer.alloc(before.size + 1);
    let read = 0;
    while (read < content.length) {
      const { bytesRead } = await fd.read(content, read, content.length - read, read);
      if (bytesRead === 0) break;
      read += bytesRead;
    }
    const after = await fd.stat();
    const stillAtPath = await lstat(target.absolutePath);
    if (stillAtPath.dev !== after.dev || stillAtPath.ino !== after.ino || !stillAtPath.isFile())
      throw changed();
    const exeChanged =
      process.platform !== 'win32' && Boolean(after.mode & 0o100) !== entry.before.executable;
    if (
      read !== before.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs ||
      exeChanged ||
      hashBytes(content.subarray(0, read)) !== entry.before.sha
    )
      throw changed();
  } finally {
    await fd.close();
  }
}

function hashBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}
