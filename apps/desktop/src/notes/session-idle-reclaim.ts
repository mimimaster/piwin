/**
 * Event-driven, single-timer coordinator for foreground session idle
 * reclamation in WebContent.
 *
 * - 5-minute window: warm session snapshots, idle (unleased) media blob URLs,
 *   and idle artifact data URLs.
 * - 10-minute window: unaccessed compute caches (syntax highlight tokens,
 *   Mermaid SVGs, historical tool outputs) — aligned with Host's 10-min TTL.
 *
 * Zero polling: a single `setTimeout` is armed only when at least one cache
 * holds an expirable entry, targeting the earliest deadline. When session or
 * media entries are actually evicted (or a hidden pane cold-parks), a native
 * `purge_webview_memory` call is scheduled in an idle frame (60s cooldown) so
 * WebKit releases decoded bitmaps and memory cache even while the window stays
 * visible in the foreground.
 */
import { scheduleIdleTask } from '../automation/schedule-idle-task.js';
import {
  ARTIFACT_MEDIA_IDLE_TTL_MS,
  nextIdleArtifactMediaExpiryMs,
  sweepExpiredArtifactMediaDataUrls,
} from '../artifact/artifact-session-media-cache.js';
import {
  MERMAID_CACHE_IDLE_TTL_MS,
  nextMermaidDiagramExpiryMs,
  sweepExpiredMermaidDiagrams,
} from '../markdown/mermaid-diagram-cache.js';
import {
  IDLE_MEDIA_PREVIEW_TTL_MS,
  nextIdleMediaPreviewExpiryMs,
  sweepExpiredIdleMediaPreviewUrls,
} from '../media/media-preview-url-cache.js';
import {
  WARM_SNAPSHOT_MAX_AGE_MS,
  nextWarmSessionExpiryMs,
  sweepExpiredWarmSessionCaches,
} from '../session/session-warm-cache.js';
import {
  globalHighlightCache,
  HIGHLIGHT_CACHE_IDLE_TTL_MS,
} from '../syntax/highlight-cache.js';
import {
  TOOL_OUTPUT_CACHE_IDLE_TTL_MS,
  toolOutputCache,
} from '../tool-cards/tool-output-cache.js';
import { subscribeIdleCacheActivity } from './idle-cache-activity.js';
import { requestNativeWebviewMemoryPurge } from './memory-pressure.js';

export const SESSION_IDLE_TTL_MS = Math.min(
  WARM_SNAPSHOT_MAX_AGE_MS,
  IDLE_MEDIA_PREVIEW_TTL_MS,
  ARTIFACT_MEDIA_IDLE_TTL_MS,
);
export const COMPUTE_IDLE_TTL_MS = Math.min(
  HIGHLIGHT_CACHE_IDLE_TTL_MS,
  MERMAID_CACHE_IDLE_TTL_MS,
  TOOL_OUTPUT_CACHE_IDLE_TTL_MS,
);
export const SESSION_RECLAIM_PURGE_COOLDOWN_MS = 60 * 1000;

export type SessionIdleSweepResult = {
  sessionOrMediaEvicted: number;
  computeEvicted: number;
};

export type SessionIdleReclaimDeps = {
  now?: () => number;
  purgeNative?: () => Promise<void>;
  scheduleIdle?: (task: () => void) => () => void;
  sessionIdleTtlMs?: number;
  computeIdleTtlMs?: number;
  purgeCooldownMs?: number;
};

type ActiveController = {
  requestPurgeIfCooledDown: () => void;
  uninstall: () => void;
};

let activeController: ActiveController | null = null;
let fallbackLastPurgeAtMs = Number.NEGATIVE_INFINITY;
let fallbackCancelIdlePurge: (() => void) | null = null;

export function runSessionIdleSweep(
  now: number = Date.now(),
  options: { sessionIdleTtlMs?: number; computeIdleTtlMs?: number } = {},
): SessionIdleSweepResult {
  const sessionTtl = options.sessionIdleTtlMs ?? SESSION_IDLE_TTL_MS;
  const computeTtl = options.computeIdleTtlMs ?? COMPUTE_IDLE_TTL_MS;

  const sessionOrMediaEvicted =
    sweepExpiredWarmSessionCaches(now, sessionTtl) +
    sweepExpiredIdleMediaPreviewUrls(now, sessionTtl) +
    sweepExpiredArtifactMediaDataUrls(now, sessionTtl);

  const computeEvicted =
    globalHighlightCache.sweepExpired(now, computeTtl) +
    sweepExpiredMermaidDiagrams(now, computeTtl) +
    toolOutputCache.sweepExpired(now, computeTtl);

  return { sessionOrMediaEvicted, computeEvicted };
}

export function nextSessionIdleDeadlineMs(
  options: { sessionIdleTtlMs?: number; computeIdleTtlMs?: number } = {},
): number | null {
  const sessionTtl = options.sessionIdleTtlMs ?? SESSION_IDLE_TTL_MS;
  const computeTtl = options.computeIdleTtlMs ?? COMPUTE_IDLE_TTL_MS;
  const candidates = [
    nextWarmSessionExpiryMs(sessionTtl),
    nextIdleMediaPreviewExpiryMs(sessionTtl),
    nextIdleArtifactMediaExpiryMs(sessionTtl),
    globalHighlightCache.nextExpiryMs(computeTtl),
    nextMermaidDiagramExpiryMs(computeTtl),
    toolOutputCache.nextExpiryMs(computeTtl),
  ];
  let earliest: number | null = null;
  for (const candidate of candidates) {
    if (candidate === null) continue;
    if (earliest === null || candidate < earliest) {
      earliest = candidate;
    }
  }
  return earliest;
}

/**
 * Notify the idle reclaim coordinator that a hidden pane cold-parked its
 * transcript state so a cooled-down native WebView memory purge can follow.
 */
export function notifySessionColdParked(): void {
  if (activeController !== null) {
    activeController.requestPurgeIfCooledDown();
    return;
  }
  const now = Date.now();
  if (now - fallbackLastPurgeAtMs < SESSION_RECLAIM_PURGE_COOLDOWN_MS) return;
  if (fallbackCancelIdlePurge !== null) return;
  let ranSynchronously = false;
  const cancel = scheduleIdleTask(() => {
    ranSynchronously = true;
    fallbackCancelIdlePurge = null;
    fallbackLastPurgeAtMs = Date.now();
    void requestNativeWebviewMemoryPurge();
  });
  if (!ranSynchronously) {
    fallbackCancelIdlePurge = cancel;
  }
}

export function installSessionIdleReclaim(deps: SessionIdleReclaimDeps = {}): () => void {
  if (activeController !== null) {
    return activeController.uninstall;
  }
  const now = deps.now ?? (() => Date.now());
  const purgeNative = deps.purgeNative ?? requestNativeWebviewMemoryPurge;
  const scheduleIdle = deps.scheduleIdle ?? scheduleIdleTask;
  const sessionIdleTtlMs = deps.sessionIdleTtlMs ?? SESSION_IDLE_TTL_MS;
  const computeIdleTtlMs = deps.computeIdleTtlMs ?? COMPUTE_IDLE_TTL_MS;
  const purgeCooldownMs = deps.purgeCooldownMs ?? SESSION_RECLAIM_PURGE_COOLDOWN_MS;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let armedDeadlineMs: number | null = null;
  let cancelIdlePurge: (() => void) | null = null;
  let lastPurgeAtMs = Number.NEGATIVE_INFINITY;
  let disposed = false;

  const clearArmedTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    armedDeadlineMs = null;
  };

  const requestPurgeIfCooledDown = (): void => {
    if (disposed || cancelIdlePurge !== null) return;
    if (now() - lastPurgeAtMs < purgeCooldownMs) return;
    let ranSynchronously = false;
    const cancel = scheduleIdle(() => {
      ranSynchronously = true;
      cancelIdlePurge = null;
      if (disposed) return;
      if (now() - lastPurgeAtMs < purgeCooldownMs) return;
      lastPurgeAtMs = now();
      void purgeNative();
    });
    if (!ranSynchronously) {
      cancelIdlePurge = cancel;
    }
  };

  const armNextTimer = (): void => {
    if (disposed) return;
    const earliest = nextSessionIdleDeadlineMs({ sessionIdleTtlMs, computeIdleTtlMs });
    if (earliest === null) {
      clearArmedTimer();
      return;
    }
    if (timer !== null && armedDeadlineMs !== null && armedDeadlineMs <= earliest) {
      return;
    }
    clearArmedTimer();
    armedDeadlineMs = earliest;
    const delayMs = Math.max(0, earliest - now());
    timer = setTimeout(() => {
      timer = null;
      armedDeadlineMs = null;
      if (disposed) return;
      const result = runSessionIdleSweep(now(), { sessionIdleTtlMs, computeIdleTtlMs });
      if (result.sessionOrMediaEvicted > 0) {
        requestPurgeIfCooledDown();
      }
      armNextTimer();
    }, delayMs);
  };

  let microtaskScheduled = false;
  const unsubscribe = subscribeIdleCacheActivity(() => {
    armNextTimer();
    // Reducers compute the next WarmSessionCache value before committing it to
    // the registered handle ref, so re-check once after the synchronous turn.
    if (!microtaskScheduled) {
      microtaskScheduled = true;
      queueMicrotask(() => {
        microtaskScheduled = false;
        armNextTimer();
      });
    }
  });

  const uninstall = (): void => {
    if (disposed) return;
    disposed = true;
    unsubscribe();
    clearArmedTimer();
    cancelIdlePurge?.();
    cancelIdlePurge = null;
    if (activeController?.uninstall === uninstall) {
      activeController = null;
    }
  };

  activeController = { requestPurgeIfCooledDown, uninstall };
  armNextTimer();
  return uninstall;
}

export function resetSessionIdleReclaimForTests(): void {
  activeController?.uninstall();
  activeController = null;
  fallbackCancelIdlePurge?.();
  fallbackCancelIdlePurge = null;
  fallbackLastPurgeAtMs = Number.NEGATIVE_INFINITY;
}
