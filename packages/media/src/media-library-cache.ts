/**
 * Per-session in-memory cache for Media Library vault listings.
 *
 * Each session directory entry is validated against its directory `mtimeMs`
 * and explicitly invalidated on in-process writes/deletes so `media/list`
 * avoids rescanning unchanged session folders on every page, filter, or reopen.
 */
import { resolve } from 'node:path';
import type { MediaLibraryItem } from '@piwin/contracts';

const MAX_CACHED_ROOTS = 16;

type CachedSessionScan = {
  dirMtimeMs: number;
  items: readonly MediaLibraryItem[];
};

const rootCaches = new Map<string, Map<string, CachedSessionScan>>();

function getOrCreateRootCache(mediaRoot: string): Map<string, CachedSessionScan> {
  const key = resolve(mediaRoot);
  const existing = rootCaches.get(key);
  if (existing) {
    // Refresh insertion order for simple LRU eviction across roots.
    rootCaches.delete(key);
    rootCaches.set(key, existing);
    return existing;
  }
  if (rootCaches.size >= MAX_CACHED_ROOTS) {
    const oldestKey = rootCaches.keys().next().value;
    if (oldestKey !== undefined) {
      rootCaches.delete(oldestKey);
    }
  }
  const created = new Map<string, CachedSessionScan>();
  rootCaches.set(key, created);
  return created;
}

export function getCachedSessionItems(
  mediaRoot: string,
  sessionId: string,
  dirMtimeMs: number,
): readonly MediaLibraryItem[] | undefined {
  const cache = rootCaches.get(resolve(mediaRoot));
  const entry = cache?.get(sessionId);
  if (!entry || entry.dirMtimeMs !== dirMtimeMs) {
    return undefined;
  }
  return entry.items;
}

export function setCachedSessionItems(
  mediaRoot: string,
  sessionId: string,
  dirMtimeMs: number,
  items: readonly MediaLibraryItem[],
): void {
  const cache = getOrCreateRootCache(mediaRoot);
  cache.set(sessionId, { dirMtimeMs, items });
}

export function pruneCachedSessions(
  mediaRoot: string,
  activeSessionIds: ReadonlySet<string>,
): void {
  const cache = rootCaches.get(resolve(mediaRoot));
  if (!cache) return;
  for (const sessionId of cache.keys()) {
    if (!activeSessionIds.has(sessionId)) {
      cache.delete(sessionId);
    }
  }
}

export function invalidateMediaLibraryCache(mediaRoot: string, sessionId?: string): void {
  const key = resolve(mediaRoot);
  if (sessionId === undefined) {
    rootCaches.delete(key);
    return;
  }
  rootCaches.get(key)?.delete(sessionId);
}
