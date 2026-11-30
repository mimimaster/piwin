/**
 * Leased cache for object URLs of vault media read back through the Host.
 *
 * A blob URL pins its bytes (an original image, or a whole generated video)
 * until it is revoked, so the cache may only keep what is on screen plus a
 * small idle tail. Consumers acquire a lease per read and hand the URL back
 * when they unmount; a URL nobody leases stays warm for scroll-back and is
 * revoked once it falls out of the idle tail.
 */
import type { CacheBudget } from '../notes/cache-budget.js';
import { registerDisposableCache } from '../notes/cache-budget.js';
import { notifyIdleCacheActivity } from '../notes/idle-cache-activity.js';
import { desktopMetrics } from '../run-activity/diagnostic-metrics.js';

export const MAX_IDLE_MEDIA_PREVIEW_URLS = 6;
/** Maximum combined byte size of unleased idle blob URLs kept warm. */
export const MAX_IDLE_MEDIA_PREVIEW_BYTES = 16 * 1024 * 1024;
/** Idle blob URLs older than 5 minutes are revoked proactively. */
export const IDLE_MEDIA_PREVIEW_TTL_MS = 5 * 60 * 1000;

export type MediaPreviewLoadResult = string | { url: string; byteLength?: number } | null;

type LeasedUrl = {
  url: string;
  leases: number;
  bytes: number;
  idleSinceMs?: number;
};

/** Insertion order doubles as idle recency: a released entry moves to the end. */
const entriesByKey = new Map<string, LeasedUrl>();
const keysByUrl = new Map<string, string>();
const inflightByKey = new Map<string, Promise<string | null>>();

/** Idle tail caps — the governor shrinks them to 0 under reclaim/critical. */
let maxIdleUrls = MAX_IDLE_MEDIA_PREVIEW_URLS;
let maxIdleBytes = MAX_IDLE_MEDIA_PREVIEW_BYTES;

function revokeEntry(key: string): void {
  const entry = entriesByKey.get(key);
  if (entry === undefined) return;
  entriesByKey.delete(key);
  keysByUrl.delete(entry.url);
  URL.revokeObjectURL(entry.url);
}

function revokeIdleOverflow(): void {
  const idleKeys: string[] = [];
  let idleBytes = 0;
  for (const [key, entry] of entriesByKey) {
    if (entry.leases !== 0) continue;
    // Oversized single idle blobs (e.g. >16 MiB videos) revoke immediately
    // without evicting unrelated small thumbnails first.
    if (entry.bytes > maxIdleBytes) {
      revokeEntry(key);
      continue;
    }
    idleKeys.push(key);
    idleBytes += entry.bytes;
  }
  let remainingCount = idleKeys.length;
  for (const key of idleKeys) {
    if (remainingCount <= maxIdleUrls && idleBytes <= maxIdleBytes) break;
    const entry = entriesByKey.get(key);
    if (entry === undefined) continue;
    idleBytes -= entry.bytes;
    remainingCount -= 1;
    revokeEntry(key);
  }
}

/**
 * Revoke every URL nobody is leasing right now (reclaim/critical: zero idle
 * tail). Leased URLs are untouched — blob bytes stay pinned while on screen.
 * Returns how many idle URLs were revoked.
 */
export function revokeAllIdleMediaPreviewUrls(): number {
  let revoked = 0;
  for (const [key, entry] of [...entriesByKey]) {
    if (entry.leases === 0) {
      revokeEntry(key);
      revoked += 1;
    }
  }
  return revoked;
}

/**
 * Governor-driven trim. `budget.maxEntries` / `budget.maxBytes` bound the IDLE
 * tail (not total entries): leased URLs are non-disposable and never revoked.
 * `evictAll` and a zero cap both collapse the idle tail immediately.
 */
export function applyMediaPreviewUrlBudget(budget: CacheBudget): void {
  if (budget.evictAll) {
    maxIdleUrls = 0;
    maxIdleBytes = 0;
  } else {
    if (budget.maxEntries !== undefined) {
      maxIdleUrls = Math.max(0, budget.maxEntries);
    }
    if (budget.maxBytes !== undefined) {
      maxIdleBytes = Math.max(0, budget.maxBytes);
    } else if (budget.maxEntries !== undefined && budget.maxEntries > 0 && maxIdleBytes === 0) {
      maxIdleBytes = MAX_IDLE_MEDIA_PREVIEW_BYTES;
    }
  }
  revokeIdleOverflow();
}

function normalizeLoadedMedia(
  loaded: MediaPreviewLoadResult,
): { url: string; bytes: number } | null {
  if (loaded === null) return null;
  if (typeof loaded === 'string') return { url: loaded, bytes: 0 };
  const byteLength =
    typeof loaded.byteLength === 'number' && Number.isFinite(loaded.byteLength) && loaded.byteLength > 0
      ? loaded.byteLength
      : 0;
  return { url: loaded.url, bytes: byteLength };
}

/**
 * Lease the object URL for `key`, loading it once however many callers ask
 * concurrently. Every non-null result must be returned through
 * `releaseMediaPreviewUrl`.
 */
export async function acquireMediaPreviewUrl(
  key: string,
  load: () => Promise<MediaPreviewLoadResult>,
): Promise<string | null> {
  if (!entriesByKey.has(key)) {
    let pending = inflightByKey.get(key);
    if (pending === undefined) {
      pending = load()
        .then((loaded) => {
          const normalized = normalizeLoadedMedia(loaded);
          if (normalized !== null) {
            entriesByKey.set(key, { url: normalized.url, leases: 0, bytes: normalized.bytes });
            keysByUrl.set(normalized.url, key);
          }
          return normalized?.url ?? null;
        })
        .finally(() => {
          inflightByKey.delete(key);
        });
      inflightByKey.set(key, pending);
    }
    if ((await pending) === null) {
      return null;
    }
  }
  const entry = entriesByKey.get(key);
  if (entry === undefined) {
    // Revoked between load and lease; the caller treats it as a miss.
    return null;
  }
  entry.leases += 1;
  delete entry.idleSinceMs;
  return entry.url;
}

/** Hand a leased URL back. URLs this cache did not issue are ignored. */
export function releaseMediaPreviewUrl(url: string | null | undefined): void {
  if (!url) return;
  const key = keysByUrl.get(url);
  if (key === undefined) return;
  const entry = entriesByKey.get(key);
  if (entry === undefined || entry.leases === 0) return;
  entry.leases -= 1;
  if (entry.leases > 0) return;
  entry.idleSinceMs = Date.now();
  entriesByKey.delete(key);
  entriesByKey.set(key, entry);
  revokeIdleOverflow();
  if (entriesByKey.has(key)) {
    notifyIdleCacheActivity();
  }
}

/** Earliest expiry timestamp among idle (unleased) media URLs, or null. */
export function nextIdleMediaPreviewExpiryMs(
  ttlMs: number = IDLE_MEDIA_PREVIEW_TTL_MS,
): number | null {
  let earliest: number | null = null;
  for (const entry of entriesByKey.values()) {
    if (entry.leases !== 0 || entry.idleSinceMs === undefined) continue;
    const expiry = ttlMs <= 0 ? 0 : entry.idleSinceMs + ttlMs;
    if (earliest === null || expiry < earliest) {
      earliest = expiry;
    }
  }
  return earliest;
}

/** Revoke idle (unleased) media URLs that have been idle for at least `ttlMs`. */
export function sweepExpiredIdleMediaPreviewUrls(
  now: number = Date.now(),
  ttlMs: number = IDLE_MEDIA_PREVIEW_TTL_MS,
): number {
  let revoked = 0;
  for (const [key, entry] of [...entriesByKey]) {
    if (entry.leases !== 0 || entry.idleSinceMs === undefined) continue;
    if (now - entry.idleSinceMs >= ttlMs) {
      revokeEntry(key);
      revoked += 1;
    }
  }
  return revoked;
}

export function resetMediaPreviewUrlCacheForTests(): void {
  entriesByKey.clear();
  keysByUrl.clear();
  inflightByKey.clear();
  maxIdleUrls = MAX_IDLE_MEDIA_PREVIEW_URLS;
  maxIdleBytes = MAX_IDLE_MEDIA_PREVIEW_BYTES;
}

/**
 * Observability counters: total/leased/idle entries, tracked blob bytes, plus in-flight loads.
 */
export function getMediaPreviewUrlCacheStats(): {
  entries: number;
  leased: number;
  idle: number;
  inflight: number;
  bytes: number;
} {
  let leased = 0;
  let bytes = 0;
  for (const entry of entriesByKey.values()) {
    bytes += entry.bytes;
    if (entry.leases > 0) {
      leased += 1;
    }
  }
  return {
    entries: entriesByKey.size,
    leased,
    idle: entriesByKey.size - leased,
    inflight: inflightByKey.size,
    bytes,
  };
}

desktopMetrics.registerCacheProvider('mediaPreviewUrls', () => {
  const stats = getMediaPreviewUrlCacheStats();
  return {
    entries: stats.entries,
    bytes: stats.bytes,
  };
});

registerDisposableCache({
  name: 'mediaPreviewUrls',
  applyBudget: applyMediaPreviewUrlBudget,
});
