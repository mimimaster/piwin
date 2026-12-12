/**
 * Capture the real checkout, not the user's staging area. This intentionally
 * does not run git add, clean filters, fsmonitor or other checkout hooks on
 * live bytes. Only policy-approved departures from HEAD become new objects.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, mkdtemp, open, readlink, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

import { runGitCommand } from '../git-command-runner.js';
import { gitExecOptions } from '../git-process-options.js';
import { assertSafeRef } from '../path-safety.js';
import { DEFAULT_TURN_CHANGE_MAX_OBJECT_BYTES } from './object-store.js';
import { canonicalizeForContainment } from './path-policy.js';

const MAX_OUTPUT = 64 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
const MAX_PATHS = 20_000;
const MAX_INSPECTED_BYTES = 1024 * 1024 * 1024;
const MAX_NEW_BYTES = 128 * 1024 * 1024;
const SAFE_GIT_FLAGS = ['-c', 'core.fsmonitor=false', '-c', 'core.splitIndex=false'];
const READ_ENV = {
  GIT_INDEX_FILE: undefined,
  GIT_OPTIONAL_LOCKS: '0',
} as const;

type Entry = { mode: string; oid: string };
type Fingerprint = string | null;
type CaptureState = {
  root: string;
  fingerprints: Map<string, Fingerprint>;
  inspected: number;
  newBytes: number;
};

export type WorkspaceSnapshotInput = {
  worktreePath: string;
  /** When supplied, reject branch drift instead of silently taking a new tip. */
  parentHeadCommit?: string;
  /** Reuse a historical baseline when capturing a child that made local commits. */
  treeBaseCommit?: string;
  /** Literal repo-relative scopes for apply preparation, not Git pathspecs. */
  paths?: readonly string[];
  signal?: AbortSignal;
};

export type WorkspaceSnapshotTree = {
  tree: string;
  parentHeadCommit: string;
};

/**
 * The selected base supplies unchanged/out-of-scope entries only. The alternate
 * index also enumerates untracked entries: a newly staged file is still subject
 * to ignore rules, even when the user force-added it. Already tracked paths
 * stay tracked regardless of ignore rules.
 */
export async function writeWorkspaceSnapshotTree(
  input: WorkspaceSnapshotInput,
): Promise<WorkspaceSnapshotTree> {
  input.signal?.throwIfAborted();
  const root = await realpath(input.worktreePath);
  const worktreeRoot = await readGit(root, ['rev-parse', '--show-toplevel']);
  if ((await realpath(worktreeRoot.trim())) !== root) {
    throw new Error('workspace snapshot requires the checkout root');
  }
  const parentHeadCommit = assertSafeRef(
    (await readGit(root, ['rev-parse', '--verify', 'HEAD'])).trim(),
  );
  if (
    input.parentHeadCommit !== undefined &&
    assertSafeRef(input.parentHeadCommit) !== parentHeadCommit
  ) {
    throw new Error('workspace HEAD changed before snapshot capture');
  }
  const scopes = input.paths?.map(assertSnapshotPath);
  if (scopes && scopes.length > MAX_PATHS) {
    throw new Error('workspace snapshot exceeds the scope limit');
  }
  if (scopes?.some(isSensitivePath)) {
    throw new Error('workspace snapshot scope includes a sensitive path');
  }
  const inScope = (path: string): boolean =>
    scopes === undefined ||
    scopes.some(
      (scope) => path === scope || path.startsWith(scope + '/') || scope.startsWith(path + '/'),
    );
  await checkRealIndex(root, inScope);
  const treeBase =
    input.treeBaseCommit === undefined
      ? parentHeadCommit
      : assertSafeRef(
          (
            await readGit(root, [
              'rev-parse',
              '--verify',
              '--end-of-options',
              `${assertSafeRef(input.treeBaseCommit)}^{commit}`,
            ])
          ).trim(),
        );

  const indexDirectory = await mkdtemp(join(tmpdir(), 'piwin-workspace-index-'));
  const env = { ...READ_ENV, GIT_INDEX_FILE: join(indexDirectory, 'index') };
  try {
    await readGit(root, ['read-tree', treeBase], env);
    const entries = parseStage(await readGit(root, ['ls-files', '--stage', '-z'], env));
    const listUntracked = () =>
      readGit(root, ['ls-files', '--others', '--exclude-standard', '-z'], env);
    const untracked = visibleUntracked(await listUntracked(), inScope);
    const paths = [...new Set([...[...entries.keys()].filter(inScope), ...untracked])].sort();
    if (paths.length > MAX_PATHS) {
      throw new Error('workspace snapshot exceeds the file count limit');
    }

    const state: CaptureState = { root, fingerprints: new Map(), inspected: 0, newBytes: 0 };
    for (const scope of scopes ?? []) {
      if (
        !entries.has(scope) &&
        !untracked.has(scope) &&
        !paths.some((path) => path.startsWith(scope + '/')) &&
        (await observePath(state, scope)) !== undefined
      ) {
        throw new Error(`workspace snapshot target is ignored or unsupported: ${scope}`);
      }
    }
    const objectFormat = parentHeadCommit.length === 64 ? 'sha256' : 'sha1';
    const indexRecords: string[] = [];
    const regularChanges: string[] = [];
    const blobs: { file: string; oid: string }[] = [];
    for (const candidate of paths) {
      input.signal?.throwIfAborted();
      const path = assertSnapshotPath(candidate);
      const baseline = entries.get(path);
      if (baseline?.mode === '160000') {
        throw new Error(`workspace snapshot does not capture a submodule: ${path}`);
      }
      const live = await readLivePath(state, path, baseline);
      if (live === undefined) {
        if (baseline === undefined) continue;
        if (isSensitivePath(path))
          throw new Error(`workspace snapshot has a changed sensitive path: ${path}`);
        indexRecords.push(`0 ${'0'.repeat(parentHeadCommit.length)}\t${path}\0`);
        continue;
      }
      const oid = createHash(objectFormat)
        .update(`blob ${live.bytes.byteLength}\0`)
        .update(live.bytes)
        .digest('hex');
      if (baseline?.oid === oid && baseline.mode === live.mode) continue;
      if (isSensitivePath(path))
        throw new Error(`workspace snapshot has a changed sensitive path: ${path}`);
      if (live.mode !== '120000') regularChanges.push(path);
      state.newBytes += live.bytes.byteLength;
      if (state.newBytes > MAX_NEW_BYTES) {
        throw new Error('workspace snapshot exceeds the new content limit');
      }
      if (baseline?.oid !== oid) {
        const file = join(indexDirectory, `blob-${blobs.length}`);
        await writeFile(file, live.bytes, { mode: 0o600, flag: 'wx' });
        blobs.push({ file, oid });
      }
      indexRecords.push(`${live.mode} ${oid}\t${path}\0`);
    }
    // A child checkout could transform these raw bytes and falsely report the
    // parent edits as its own. Fail closed rather than substituting HEAD.
    await ensureCheckoutKeepsChangedBytes(root, regularChanges, env);
    // Re-enumerate against the original index before adding new entries.
    const currentUntracked = visibleUntracked(await listUntracked(), inScope);
    if (
      untracked.size !== currentUntracked.size ||
      [...untracked].some((path) => !currentUntracked.has(path))
    ) {
      throw new Error('workspace paths changed during snapshot capture');
    }
    for (const [absolute, before] of state.fingerprints) {
      input.signal?.throwIfAborted();
      if (fingerprint(await statPath(absolute)) !== before) {
        throw new Error(`workspace changed during snapshot capture: ${relative(root, absolute)}`);
      }
    }
    await checkRealIndex(root, inScope);
    if ((await readGit(root, ['rev-parse', '--verify', 'HEAD'])).trim() !== parentHeadCommit) {
      throw new Error('workspace HEAD changed during snapshot capture');
    }
    for (let offset = 0; offset < blobs.length; offset += 50) {
      input.signal?.throwIfAborted();
      const batch = blobs.slice(offset, offset + 50);
      const stored = (
        await readGit(
          root,
          ['hash-object', '-w', '--no-filters', '--', ...batch.map((b) => b.file)],
          env,
        )
      )
        .trim()
        .split('\n');
      if (stored.length !== batch.length || batch.some((blob, i) => stored[i] !== blob.oid)) {
        throw new Error('workspace snapshot blob identity mismatch');
      }
    }
    if (indexRecords.length > 0) {
      await writeGit(root, ['update-index', '-z', '--index-info'], indexRecords.join(''), env);
    }
    const tree = assertSafeRef((await readGit(root, ['write-tree'], env)).trim());
    input.signal?.throwIfAborted();
    return { tree, parentHeadCommit };
  } finally {
    await rm(indexDirectory, { recursive: true, force: true });
  }
}

async function checkRealIndex(root: string, inScope: (path: string) => boolean): Promise<void> {
  if (await readGit(root, ['ls-files', '--unmerged', '-z'])) {
    throw new Error('workspace snapshot cannot capture unresolved index conflicts');
  }
  const indexFlags = await readGit(root, ['ls-files', '-t', '-z']);
  if (nulFields(indexFlags).some((row) => row.startsWith('S ') && inScope(row.slice(2)))) {
    throw new Error('workspace snapshot cannot capture sparse checkout paths');
  }
}

function visibleUntracked(output: string, inScope: (path: string) => boolean): Set<string> {
  return new Set(
    nulFields(output).filter((path) => inScope(path.replace(/\/$/, '')) && !isSensitivePath(path)),
  );
}

function parseStage(output: string): Map<string, Entry> {
  const entries = new Map<string, Entry>();
  for (const row of nulFields(output)) {
    const match = /^(\d{6}) ([0-9a-f]{40}|[0-9a-f]{64}) 0\t([\s\S]+)$/.exec(row);
    if (!match?.[1] || !match[2] || !match[3]) {
      throw new Error('workspace snapshot read an unsupported Git index entry');
    }
    entries.set(match[3], { mode: match[1], oid: match[2] });
  }
  return entries;
}

function nulFields(output: string): string[] {
  return output.split('\0').filter(Boolean);
}

function assertSnapshotPath(path: string): string {
  if (
    !path ||
    isAbsolute(path) ||
    /^[a-z]:/i.test(path) ||
    /[\\\0\uFFFD]/u.test(path) ||
    path
      .split('/')
      .some(
        (part) =>
          !part ||
          part === '.' ||
          part === '..' ||
          /^\.git[ .]*$/i.test(part) ||
          (process.platform === 'win32' && /[<>:"|?*]/.test(part)),
      )
  ) {
    throw new Error(
      `workspace snapshot has an unsafe or unsupported path: ${JSON.stringify(path)}`,
    );
  }
  return path;
}

function isSensitivePath(path: string): boolean {
  // Match bundled Host secret-file guards plus credential directories. New
  // sensitive files never reach object storage even if not in .gitignore.
  return path
    .split('/')
    .some(
      (part) =>
        /^\.(?:ssh|aws|gnupg|piwin)$/i.test(part) ||
        /^\.(?:env(?:\..*)?|envrc|npmrc|pypirc|netrc)$/i.test(part) ||
        /(?:credentials\.json|service[-_]?account.*\.json|\.(?:pem|key|p12|pfx)|id_rsa|id_ed25519|id_ecdsa)$/i.test(
          part,
        ) ||
        /^secrets?\..+$/i.test(part),
    );
}

async function readLivePath(
  state: CaptureState,
  path: string,
  baseline: Entry | undefined,
): Promise<{ bytes: Buffer; mode: string } | undefined> {
  const meta = await observePath(state, path);
  if (meta === undefined) return undefined;
  const absolute = join(state.root, path);
  if (meta.isSymbolicLink()) {
    const link = await readlink(absolute, { encoding: 'buffer' });
    const value = link.toString('utf8');
    const target = resolve(absolute, '..', value);
    const lexical = relative(state.root, target);
    const canonical = relative(state.root, await canonicalizeForContainment(target));
    if (
      value.includes('\uFFFD') ||
      isAbsolute(value) ||
      /^[a-z]:/i.test(value) ||
      escapesRoot(lexical) ||
      escapesRoot(canonical) ||
      isSensitivePath(lexical.split(sep).join('/')) ||
      isSensitivePath(canonical.split(sep).join('/'))
    ) {
      throw new Error(`workspace snapshot symlink escapes the permitted tree: ${path}`);
    }
    return { bytes: link, mode: '120000' };
  }
  if (!meta.isFile() || meta.size > BigInt(DEFAULT_TURN_CHANGE_MAX_OBJECT_BYTES)) {
    throw new Error(`workspace snapshot file is unsupported or exceeds the size limit: ${path}`);
  }
  const size = Number(meta.size);
  state.inspected += size;
  if (state.inspected > MAX_INSPECTED_BYTES) {
    throw new Error('workspace snapshot exceeds the inspection byte limit');
  }
  const mode =
    process.platform === 'win32' && baseline?.mode === '100755'
      ? '100755'
      : (meta.mode & 0o100n) !== 0n
        ? '100755'
        : '100644';
  const handle = await open(
    absolute,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const before = fingerprint(meta);
    if (fingerprint(await handle.stat({ bigint: true })) !== before) {
      throw new Error(`workspace changed during snapshot capture: ${path}`);
    }
    const bytes = Buffer.alloc(size);
    for (let offset = 0; offset < size;) {
      const { bytesRead } = await handle.read(bytes, offset, size - offset, offset);
      if (bytesRead === 0) throw new Error(`workspace changed during snapshot capture: ${path}`);
      offset += bytesRead;
    }
    if (fingerprint(await handle.stat({ bigint: true })) !== before) {
      throw new Error(`workspace changed during snapshot capture: ${path}`);
    }
    return { bytes, mode };
  } finally {
    await handle.close();
  }
}

async function observePath(state: CaptureState, path: string): Promise<BigIntStats | undefined> {
  const parts = path.split('/');
  let absolute = state.root;
  for (const [index, part] of parts.entries()) {
    absolute = join(absolute, part);
    const isLast = index === parts.length - 1;
    if (!isLast && state.fingerprints.has(absolute)) {
      if (state.fingerprints.get(absolute) === null) return undefined;
      // Recheck the canonical parents below before reading file contents.
      continue;
    }
    const meta = await statPath(absolute);
    const value = fingerprint(meta);
    if (state.fingerprints.has(absolute) && state.fingerprints.get(absolute) !== value) {
      throw new Error(`workspace changed during snapshot capture: ${path}`);
    }
    state.fingerprints.set(absolute, value);
    if (meta === undefined) return undefined;
    if (isLast) {
      const parent = resolve(absolute, '..');
      if ((await realpath(parent)) !== parent) {
        throw new Error(`workspace snapshot will not follow a directory symlink: ${path}`);
      }
      return meta;
    }
    if (!meta.isDirectory()) {
      throw new Error(`workspace snapshot will not follow a non-directory parent: ${path}`);
    }
  }
  return undefined;
}

function escapesRoot(path: string): boolean {
  return path === '..' || path.startsWith('..' + sep) || isAbsolute(path);
}

async function statPath(absolute: string): Promise<BigIntStats | undefined> {
  try {
    return await lstat(absolute, { bigint: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function fingerprint(meta: BigIntStats | undefined): Fingerprint {
  return meta === undefined
    ? null
    : [meta.dev, meta.ino, meta.mode, meta.size, meta.mtimeNs, meta.ctimeNs].join(':');
}

async function ensureCheckoutKeepsChangedBytes(
  root: string,
  paths: string[],
  env: Readonly<Record<string, string | undefined>>,
): Promise<void> {
  if (paths.length === 0) return;
  const config = await runGitCommand({
    cwd: root,
    args: ['config', '--get', 'core.autocrlf'],
    allowedExitCodes: [1],
    env,
  });
  if (/^(?:true|input|yes|on|1)$/i.test(config.stdout.trim())) {
    throw new Error('workspace snapshot cannot reproduce changed bytes with core.autocrlf enabled');
  }
  const attributes = nulFields(
    await writeGit(
      root,
      ['check-attr', '-z', '--stdin', 'filter', 'text', 'eol', 'ident', 'working-tree-encoding'],
      paths.join('\0') + '\0',
      env,
    ),
  );
  for (let index = 0; index < attributes.length; index += 3) {
    const attr = attributes[index + 1];
    const value = attributes[index + 2];
    if (value !== 'unspecified' && value !== 'unset') {
      throw new Error(
        `workspace snapshot cannot reproduce changed bytes with ${attr} filter: ${attributes[index]}`,
      );
    }
  }
}

async function readGit(
  cwd: string,
  args: string[],
  env: Readonly<Record<string, string | undefined>> = READ_ENV,
): Promise<string> {
  return (
    await runGitCommand({
      cwd,
      args: [...SAFE_GIT_FLAGS, ...args],
      env,
      timeoutMs: TIMEOUT_MS,
      maxBufferBytes: MAX_OUTPUT,
    })
  ).stdout;
}

function writeGit(
  cwd: string,
  args: string[],
  input: string | Uint8Array,
  env: Readonly<Record<string, string | undefined>>,
): Promise<string> {
  return new Promise((resolveOutput, reject) => {
    let inputError: Error | undefined;
    const child = execFile(
      'git',
      [...SAFE_GIT_FLAGS, ...args],
      gitExecOptions({ cwd, env, timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT }),
      (error, stdout) => {
        const failure = error ?? inputError;
        if (failure) reject(failure);
        else resolveOutput(stdout);
      },
    );
    child.stdin?.on('error', (error) => {
      inputError = error;
    });
    child.stdin?.end(input);
  });
}
