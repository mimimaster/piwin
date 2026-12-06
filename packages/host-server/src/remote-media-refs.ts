import { readdir, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { HostCommand, HostPush, HostResponse, MediaAttachmentRef } from '@piwin/contracts';
import { isMediaThumbFileName } from '@piwin/contracts';

import { isRecord } from './remote-record-guard.js';

export const MAX_REMOTE_MEDIA_REFS = 2_048;
export const MAX_REMOTE_MEDIA_BASE64_CHARS = 950_000;

const SAFE_VAULT_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function setLruMediaPath(store: Map<string, string>, id: string, path: string): void {
  store.delete(id);
  store.set(id, path);
}

function isInsideRoot(root: string, candidate: string): boolean {
  return (
    candidate === root ||
    candidate.startsWith(`${root}/`) ||
    candidate.startsWith(`${root}\\`)
  );
}

async function locateVaultAssetOnDisk(
  piwinRoot: string,
  sessionId: string,
  assetId: string,
): Promise<string | undefined> {
  if (!SAFE_VAULT_SEGMENT.test(sessionId) || !SAFE_VAULT_SEGMENT.test(assetId)) {
    return undefined;
  }
  const mediaRoot = resolve(piwinRoot, 'media');
  const sessionDir = resolve(mediaRoot, sessionId);
  if (!isInsideRoot(mediaRoot, sessionDir)) {
    return undefined;
  }
  const entries = await readdir(sessionDir).catch(() => null);
  if (entries === null) {
    return undefined;
  }
  const match = entries.find(
    (name) =>
      name.startsWith(`${assetId}.`) &&
      !name.endsWith('.json') &&
      !isMediaThumbFileName(name),
  );
  if (match === undefined) {
    return undefined;
  }
  const candidate = resolve(sessionDir, match);
  if (!isInsideRoot(mediaRoot, candidate)) {
    return undefined;
  }
  try {
    const [realRoot, realCandidate] = await Promise.all([
      realpath(mediaRoot),
      realpath(candidate),
    ]);
    if (!isInsideRoot(realRoot, realCandidate)) {
      return undefined;
    }
    return realCandidate;
  } catch {
    return undefined;
  }
}

export async function resolveRemoteCommand(
  command: HostCommand,
  remoteMediaPaths: Map<string, string>,
  options?: { piwinRoot?: string },
): Promise<HostCommand> {
  if (
    command.type !== 'session/prompt' &&
    command.type !== 'session/queued-turn-submit' &&
    command.type !== 'session/queued-turn-edit' &&
    command.type !== 'session/replace-run' &&
    command.type !== 'run/intervention-submit' &&
    command.type !== 'run/intervention-edit'
  ) {
    return command;
  }
  if (command.input.attachments === undefined) return command;
  const sessionId = command.sessionId;
  const piwinRoot = options?.piwinRoot ?? join(homedir(), '.piwin');
  const attachments = await Promise.all(
    command.input.attachments.map(async (attachment) => {
      if (attachment.kind !== 'media' || !attachment.path.startsWith('remote-asset:')) {
        return attachment;
      }
      const assetId = attachment.path.slice('remote-asset:'.length);
      let absolutePath = remoteMediaPaths.get(assetId);
      if (absolutePath === undefined) {
        absolutePath = await locateVaultAssetOnDisk(piwinRoot, sessionId, assetId);
        if (absolutePath !== undefined) {
          setLruMediaPath(remoteMediaPaths, assetId, absolutePath);
          pruneRemoteMediaPaths(remoteMediaPaths);
        }
      }
      if (absolutePath === undefined) {
        throw new Error('Remote media asset is not available on this Host');
      }
      return { ...attachment, path: absolutePath } satisfies MediaAttachmentRef;
    }),
  );
  return { ...command, input: { ...command.input, attachments } };
}

/** Walk a push payload for `{ kind: 'media', id, path }` attachment refs. */
export function collectMediaRefs(
  value: unknown,
  visit: (id: string, path: string) => void,
  depth = 0,
): void {
  if (depth > 12 || value === null || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectMediaRefs(item, visit, depth + 1);
    }
    return;
  }
  const record = value as Record<string, unknown>;
  if (
    record.kind === 'media' &&
    typeof record.id === 'string' &&
    typeof record.path === 'string' &&
    record.id.length > 0 &&
    record.id.length <= 256 &&
    record.path.length > 0
  ) {
    visit(record.id, record.path);
  }
  for (const child of Object.values(record)) {
    if (child !== null && typeof child === 'object') {
      collectMediaRefs(child, visit, depth + 1);
    }
  }
}

function pruneRemoteMediaPaths(store: Map<string, string>): void {
  while (store.size > MAX_REMOTE_MEDIA_REFS) {
    const oldestId = store.keys().next().value;
    if (typeof oldestId !== 'string') {
      break;
    }
    store.delete(oldestId);
  }
}

/** Host-generated assets reach remote clients through pushes (ADR 0052). */
export function rememberRemoteMediaRefsFromPush(
  store: Map<string, string>,
  message: HostPush,
): void {
  collectMediaRefs(message, (id, path) => {
    if (!path.startsWith('remote-asset:')) {
      setLruMediaPath(store, id, path);
    }
  });
  pruneRemoteMediaPaths(store);
}

export function rememberRemoteMediaAsset(
  store: Map<string, string>,
  command: HostCommand,
  response: HostResponse,
): void {
  if (!response.success || !isRecord(response.data)) {
    return;
  }
  if (command.type === 'media/save' || command.type === 'media/save-finish') {
    const asset = isRecord(response.data.asset) ? response.data.asset : undefined;
    if (
      asset === undefined ||
      typeof asset.id !== 'string' ||
      typeof asset.absolutePath !== 'string' ||
      asset.id.length === 0 ||
      asset.absolutePath.length === 0
    ) {
      return;
    }
    setLruMediaPath(store, asset.id, asset.absolutePath);
    pruneRemoteMediaPaths(store);
    return;
  }
  if (
    command.type === 'session/resume' ||
    command.type === 'session/messages' ||
    command.type === 'session/transcript-page' ||
    command.type === 'session/transcript-window'
  ) {
    collectMediaRefs(response.data, (id, path) => {
      if (!path.startsWith('remote-asset:')) {
        setLruMediaPath(store, id, path);
      }
    });
    pruneRemoteMediaPaths(store);
    return;
  }
  if (command.type === 'media/list' && Array.isArray(response.data.items)) {
    for (const item of response.data.items) {
      const record = isRecord(item) ? item : undefined;
      if (
        record !== undefined &&
        typeof record.assetId === 'string' &&
        record.assetId.length > 0 &&
        typeof record.absolutePath === 'string' &&
        record.absolutePath.length > 0 &&
        !record.absolutePath.startsWith('remote-asset:')
      ) {
        setLruMediaPath(store, record.assetId, record.absolutePath);
      }
    }
    pruneRemoteMediaPaths(store);
  }
}
