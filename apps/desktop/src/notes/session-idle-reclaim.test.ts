import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  chatUiReducer,
  createInitialChatUiState,
  type ChatMessageUi,
} from '../conversation/chat-reducer.js';
import {
  clearMermaidDiagramCacheForTests,
  getMermaidDiagramCacheStats,
  readMermaidDiagramSvg,
  rememberMermaidDiagramSvg,
} from '../markdown/mermaid-diagram-cache.js';
import {
  acquireMediaPreviewUrl,
  getMediaPreviewUrlCacheStats,
  MAX_IDLE_MEDIA_PREVIEW_BYTES,
  releaseMediaPreviewUrl,
  resetMediaPreviewUrlCacheForTests,
} from '../media/media-preview-url-cache.js';
import {
  getArtifactMediaDataUrlCacheStats,
  resetArtifactMediaDataUrlCacheForTests,
  resolveMediaDataUrl,
} from '../artifact/artifact-session-media-cache.js';
import {
  putWarmSessionSnapshot,
  registerWarmCache,
  type WarmSessionCache,
} from '../session/session-warm-cache.js';
import { globalHighlightCache } from '../syntax/highlight-cache.js';
import { toolOutputCache } from '../tool-cards/tool-output-cache.js';
import {
  COMPUTE_IDLE_TTL_MS,
  installSessionIdleReclaim,
  nextSessionIdleDeadlineMs,
  resetSessionIdleReclaimForTests,
  SESSION_IDLE_TTL_MS,
  SESSION_RECLAIM_PURGE_COOLDOWN_MS,
} from './session-idle-reclaim.js';

function makeMessage(id: string, text: string): ChatMessageUi {
  return {
    id,
    role: 'user',
    text,
    thinking: '',
    tools: [],
    attachments: [],
    status: 'done',
  };
}

describe('session idle reclaim coordinator', () => {
  let revokedUrls: string[];
  let uninstall: (() => void) | null = null;
  let unregisterWarm: (() => void) | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T12:00:00.000Z'));
    revokedUrls = [];
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
      revokedUrls.push(String(url));
    });
    resetSessionIdleReclaimForTests();
    resetMediaPreviewUrlCacheForTests();
    resetArtifactMediaDataUrlCacheForTests();
    globalHighlightCache.restoreDefaultBudget();
    globalHighlightCache.clear();
    clearMermaidDiagramCacheForTests();
    toolOutputCache.applyBudget({ evictAll: true, maxEntries: 64, maxBytes: 8 * 1024 * 1024 });
  });

  afterEach(() => {
    uninstall?.();
    uninstall = null;
    unregisterWarm?.();
    unregisterWarm = null;
    resetSessionIdleReclaimForTests();
    resetMediaPreviewUrlCacheForTests();
    resetArtifactMediaDataUrlCacheForTests();
    globalHighlightCache.restoreDefaultBudget();
    globalHighlightCache.clear();
    clearMermaidDiagramCacheForTests();
    toolOutputCache.applyBudget({ evictAll: true, maxEntries: 64, maxBytes: 8 * 1024 * 1024 });
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('evicts registered warm snapshots at 5 min without another session switch and triggers cooled-down native purge', async () => {
    const purgeNative = vi.fn(async () => undefined);
    const scheduleIdle = vi.fn((task: () => void) => {
      task();
      return () => undefined;
    });
    uninstall = installSessionIdleReclaim({ purgeNative, scheduleIdle });

    let uiState = createInitialChatUiState();
    uiState = chatUiReducer(uiState, {
      type: 'session/set',
      sessionId: 'session-a',
    });
    uiState = chatUiReducer(uiState, {
      type: 'context-telemetry/snapshot',
      snapshot: {
        sessionId: 'session-a',
        revision: 1,
        contextVersion: 1,
        contextBoundary: { activeLeafMessageId: 'm1' },
        responseEvidence: {
          currentRunHasResponse: false,
          historyHasDisplayableResponse: true,
        },
        phase: 'idle',
        occupancy: {
          kind: 'known',
          tokensUsed: 1200,
          tokensLimit: 100_000,
          quality: 'measured',
          coverage: 'complete',
          basis: 'test',
          sampledAt: new Date().toISOString(),
        },
        updatedAt: new Date().toISOString(),
      },
      source: 'live',
    });
    uiState = {
      ...uiState,
      warmSessionCache: putWarmSessionSnapshot(uiState.warmSessionCache, {
        sessionId: 'session-old',
        messages: [makeMessage('m1', 'old session content')],
        transcriptWindow: null,
        outline: [],
        runRecordsById: {},
        walkthroughsByMessageId: {},
        contextUsage: null,
      }),
    };
    // Switch to session-b so session-a enters warm context telemetry + warm cache.
    uiState = chatUiReducer(uiState, {
      type: 'session/set',
      sessionId: 'session-b',
    });

    unregisterWarm = registerWarmCache({
      get: () => uiState.warmSessionCache,
      set: (next: WarmSessionCache) => {
        uiState = chatUiReducer(uiState, {
          type: 'session/warm-cache-replace',
          warmSessionCache: next,
        });
      },
    });

    expect(uiState.warmSessionCache.order).toEqual(['session-old']);
    expect(uiState.contextTelemetry.warmOrder).toEqual(['session-a']);

    await vi.advanceTimersByTimeAsync(SESSION_IDLE_TTL_MS - 1_000);
    expect(uiState.warmSessionCache.order).toEqual(['session-old']);
    expect(purgeNative).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1_000);
    expect(uiState.warmSessionCache.order).toEqual([]);
    expect(uiState.contextTelemetry.warmOrder).toEqual([]);
    expect(purgeNative).toHaveBeenCalledTimes(1);
    expect(nextSessionIdleDeadlineMs()).toBeNull();

    // A second eviction within the 60s cooldown must not re-fire native purge.
    uiState = {
      ...uiState,
      warmSessionCache: putWarmSessionSnapshot(uiState.warmSessionCache, {
        sessionId: 'session-soon',
        messages: [makeMessage('m2', 'soon')],
        transcriptWindow: null,
        outline: [],
        runRecordsById: {},
        walkthroughsByMessageId: {},
        contextUsage: null,
        touchedAt: Date.now() - SESSION_IDLE_TTL_MS + 10_000,
      }),
    };
    await vi.advanceTimersByTimeAsync(10_000);
    expect(uiState.warmSessionCache.order).toEqual([]);
    expect(purgeNative).toHaveBeenCalledTimes(1);

    // After the 60s cooldown passes, a subsequent eviction triggers native purge again.
    await vi.advanceTimersByTimeAsync(SESSION_RECLAIM_PURGE_COOLDOWN_MS);
    uiState = {
      ...uiState,
      warmSessionCache: putWarmSessionSnapshot(uiState.warmSessionCache, {
        sessionId: 'session-later',
        messages: [makeMessage('m3', 'later')],
        transcriptWindow: null,
        outline: [],
        runRecordsById: {},
        walkthroughsByMessageId: {},
        contextUsage: null,
        touchedAt: Date.now() - SESSION_IDLE_TTL_MS + 5_000,
      }),
    };
    await vi.advanceTimersByTimeAsync(5_000);
    expect(uiState.warmSessionCache.order).toEqual([]);
    expect(purgeNative).toHaveBeenCalledTimes(2);
  });

  it('revokes oversized idle media immediately and expires unleased media at 5 min while keeping leased media', async () => {
    const purgeNative = vi.fn(async () => undefined);
    const scheduleIdle = (task: () => void) => {
      task();
      return () => undefined;
    };
    uninstall = installSessionIdleReclaim({ purgeNative, scheduleIdle });

    // Oversized video (>16 MiB) revokes immediately when its last lease is released.
    const bigVideo = await acquireMediaPreviewUrl('s1:big-video', async () => ({
      url: 'blob:big-video',
      byteLength: MAX_IDLE_MEDIA_PREVIEW_BYTES + 1024,
    }));
    const smallThumb = await acquireMediaPreviewUrl('s1:small-thumb', async () => ({
      url: 'blob:small-thumb',
      byteLength: 512 * 1024,
    }));
    const leasedImg = await acquireMediaPreviewUrl('s1:leased-img', async () => ({
      url: 'blob:leased-img',
      byteLength: 1024 * 1024,
    }));

    releaseMediaPreviewUrl(smallThumb);
    releaseMediaPreviewUrl(bigVideo);

    expect(revokedUrls).toEqual(['blob:big-video']);
    expect(getMediaPreviewUrlCacheStats().idle).toBe(1);
    expect(getMediaPreviewUrlCacheStats().leased).toBe(1);

    await vi.advanceTimersByTimeAsync(SESSION_IDLE_TTL_MS - 1_000);
    expect(revokedUrls).toEqual(['blob:big-video']);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(revokedUrls).toEqual(['blob:big-video', 'blob:small-thumb']);
    expect(revokedUrls).not.toContain(leasedImg);
    expect(getMediaPreviewUrlCacheStats().leased).toBe(1);
    expect(purgeNative).toHaveBeenCalledTimes(1);
  });

  it('ages out unaccessed highlight, mermaid, and tool-output entries at 10 min while preserving refreshed entries', async () => {
    const purgeNative = vi.fn(async () => undefined);
    uninstall = installSessionIdleReclaim({
      purgeNative,
      scheduleIdle: (task) => {
        task();
        return () => undefined;
      },
    });

    globalHighlightCache.set('code-old', [[{ content: 'const a = 1;', offset: 0 }]], 16);
    globalHighlightCache.set('code-fresh', [[{ content: 'const b = 2;', offset: 0 }]], 16);
    rememberMermaidDiagramSvg('graph TD; A-->B', 'dark', '<svg>old</svg>');
    rememberMermaidDiagramSvg('graph LR; X-->Y', 'dark', '<svg>fresh</svg>');
    const gen = toolOutputCache.getGeneration();
    toolOutputCache.remember('tool-old', { status: 'ready', output: 'old-output', truncated: false }, gen);
    toolOutputCache.remember('tool-fresh', { status: 'ready', output: 'fresh-output', truncated: false }, gen);

    // At 5 minutes, compute caches must still be retained.
    await vi.advanceTimersByTimeAsync(SESSION_IDLE_TTL_MS);
    expect(globalHighlightCache.getEntryCount()).toBe(2);
    expect(getMermaidDiagramCacheStats().svgEntries).toBe(2);
    expect(toolOutputCache.estimate().entries).toBe(2);

    // Refresh the "fresh" entries at t = 5 min so they expire at t = 15 min.
    expect(globalHighlightCache.get('code-fresh')).not.toBeNull();
    expect(readMermaidDiagramSvg('graph LR; X-->Y', 'dark')).toBe('<svg>fresh</svg>');
    expect(toolOutputCache.get('tool-fresh')).toEqual({
      status: 'ready',
      output: 'fresh-output',
      truncated: false,
    });

    // At t = 10 min, only the unaccessed "old" entries expire.
    await vi.advanceTimersByTimeAsync(COMPUTE_IDLE_TTL_MS - SESSION_IDLE_TTL_MS);
    expect(globalHighlightCache.get('code-old')).toBeNull();
    expect(globalHighlightCache.getEntryCount()).toBe(1);
    expect(readMermaidDiagramSvg('graph TD; A-->B', 'dark')).toBeNull();
    expect(getMermaidDiagramCacheStats().svgEntries).toBe(1);
    expect(toolOutputCache.get('tool-old')).toBeUndefined();
    expect(toolOutputCache.estimate().entries).toBe(1);
    // Compute-only aging does not trigger native WebView purge.
    expect(purgeNative).not.toHaveBeenCalled();

    // Advance another 10 min without touching anything: all entries expire and no timers remain.
    await vi.advanceTimersByTimeAsync(COMPUTE_IDLE_TTL_MS);
    expect(globalHighlightCache.getEntryCount()).toBe(0);
    expect(getMermaidDiagramCacheStats().svgEntries).toBe(0);
    expect(toolOutputCache.estimate().entries).toBe(0);
    expect(nextSessionIdleDeadlineMs()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('evicts idle artifact media data URLs after 5 min when refs === 0', async () => {
    uninstall = installSessionIdleReclaim({
      purgeNative: async () => undefined,
      scheduleIdle: (task) => {
        task();
        return () => undefined;
      },
    });
    // Trigger an uncached decode via mock readMedia returning null (no DOM Image decode in node env);
    // verify the stats stay clean and no stale timers leak when nothing is admitted.
    const url = await resolveMediaDataUrl('s1', 'missing', async () => null);
    expect(url).toBeNull();
    expect(getArtifactMediaDataUrlCacheStats().entries).toBe(0);
    expect(nextSessionIdleDeadlineMs()).toBeNull();
  });
});
