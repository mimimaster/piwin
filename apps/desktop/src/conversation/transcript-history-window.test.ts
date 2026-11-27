import { describe, expect, it } from 'vitest';
import type { SessionTranscriptMessage } from '@piwin/contracts';
import { chatUiReducer, createInitialChatUiState, type ChatUiState } from './chat-reducer.js';
import {
  canLoadNewerTranscript,
  canLoadOlderTranscript,
  historyViewCaughtUpWithLive,
} from './transcript-history-window.js';
import {
  measureTranscriptCacheBytes,
  MAX_HISTORY_VIEW_MESSAGES,
  MAX_TRANSCRIPT_CACHE_BYTES,
  MAX_TRANSCRIPT_CACHE_MESSAGES,
} from './transcript-page-cache.js';

/** Long enough that walking it must evict at the history-view cap. */
const TOTAL = 1_500;

function messages(start: number, end: number, text = 'hello'): SessionTranscriptMessage[] {
  return Array.from({ length: end - start }, (_, index) => ({
    id: `m${start + index}`,
    role: 'user',
    text,
    status: 'done',
    createdAt: '2026-09-21',
    runId: `r${start + index}`,
  }));
}
function initial(): ChatUiState {
  const state = chatUiReducer(createInitialChatUiState(), { type: 'session/set', sessionId: 'long' });
  return chatUiReducer(state, {
    type: 'session/load-messages',
    sessionId: 'long',
    messages: messages(TOTAL - 50, TOTAL),
  });
}
function seek(state: ChatUiState, start: number, end: number, text = 'hello') {
  return chatUiReducer(state, {
    type: 'session/seek-messages',
    sessionId: 'long',
    epoch: state.userMessageIndexEpoch,
    messages: messages(start, end, text),
    window: {
      revision: 'r1',
      totalCount: TOTAL,
      startIndex: start,
      endIndex: end,
      messageBytes: 100,
      anchorMessageId: `m${start}`,
      anchorOffset: 0,
    },
  });
}
function page(
  state: ChatUiState,
  direction: 'older' | 'newer',
  start: number,
  end: number,
  text = 'hello',
  keepMessageId?: string,
) {
  const anchor = direction === 'older' ? end - 1 : start;
  return chatUiReducer(state, {
    type: 'session/page-history',
    sessionId: 'long',
    epoch: state.userMessageIndexEpoch,
    direction,
    messages: messages(start, end, text),
    window: {
      revision: 'r2',
      totalCount: TOTAL,
      startIndex: start,
      endIndex: end,
      messageBytes: 100,
      anchorMessageId: `m${anchor}`,
      anchorOffset: anchor - start,
    },
    ...(keepMessageId !== undefined ? { keepMessageId } : {}),
  });
}

describe('bounded bidirectional history', () => {
  it('walks the whole history in both directions while retaining at most the history cap', () => {
    let state = seek(initial(), TOTAL - 50, TOTAL);
    const liveTail = state.messages;
    const seen = new Set<string>();
    while (canLoadOlderTranscript(state)) {
      const start = state.historyView?.window.startIndex ?? 0;
      state = page(state, 'older', Math.max(0, start - 49), start + 1);
      for (const message of state.historyView?.messages ?? []) seen.add(message.id);
      expect(state.historyView?.messages.length).toBeLessThanOrEqual(MAX_HISTORY_VIEW_MESSAGES);
      expect(state.messages).toBe(liveTail);
    }
    expect(seen.size).toBe(TOTAL);
    expect(state.historyView?.messages[0]?.id).toBe('m0');
    while (canLoadNewerTranscript(state)) {
      const end = state.historyView?.window.endIndex ?? 0;
      state = page(state, 'newer', end - 1, Math.min(TOTAL, end + 49));
      expect(state.historyView?.messages.length).toBeLessThanOrEqual(MAX_HISTORY_VIEW_MESSAGES);
    }
    expect(state.historyView?.messages.at(-1)?.id).toBe(`m${TOTAL - 1}`);
    expect(Object.keys(state.historyView?.runRecordsById ?? {})).toHaveLength(
      MAX_HISTORY_VIEW_MESSAGES,
    );
    expect(state.messages).toBe(liveTail);
  });

  it('evicts the opposite edge at the byte limit and keeps navigation available', () => {
    const state = page(
      seek(initial(), 105, 140, 'x'.repeat(25_000)),
      'older',
      90,
      106,
      'x'.repeat(25_000),
    );
    expect(measureTranscriptCacheBytes(state.historyView?.messages ?? [])).toBeLessThanOrEqual(
      MAX_TRANSCRIPT_CACHE_BYTES,
    );
    expect(state.historyView?.messages[0]?.id).toBe('m90');
    expect(state.historyView?.messages.length).toBeLessThan(50);
    expect(canLoadOlderTranscript(state)).toBe(true);
    expect(canLoadNewerTranscript(state)).toBe(true);
  });

  it('never evicts the message on screen, even past the cap', () => {
    // The reader sits at the newest resident message while the rows between
    // it and the loading edge are a closed tool fold: the far edge is them.
    let state = seek(initial(), 1_000, 1_050);
    while ((state.historyView?.messages.length ?? 0) + 49 <= MAX_HISTORY_VIEW_MESSAGES) {
      const start = state.historyView?.window.startIndex ?? 0;
      state = page(state, 'older', start - 49, start + 1);
    }
    const start = state.historyView?.window.startIndex ?? 0;
    state = page(state, 'older', start - 49, start + 1, 'hello', 'm1049');
    expect(state.historyView?.messages.at(-1)?.id).toBe('m1049');
    expect(state.historyView?.messages[0]?.id).toBe(`m${start - 49}`);
  });

  it('rejects a late page after the reader seeks to another window', () => {
    const state = seek(initial(), 50, 100);
    expect(page(state, 'older', 151, 201)).toBe(state);
  });

  it('makes no state change when the Host returns only the boundary', () => {
    const state = seek(initial(), 50, 100);
    expect(page(state, 'older', 50, 51)).toBe(state);
  });
});

it('keeps older history reachable after a live session trims without a hydrated page cursor', () => {
  let state = chatUiReducer(createInitialChatUiState(), { type: 'session/set', sessionId: 'long' });
  state = chatUiReducer(state, {
    type: 'session/load-messages',
    sessionId: 'long',
    messages: messages(0, MAX_TRANSCRIPT_CACHE_MESSAGES),
  });
  const next = messages(MAX_TRANSCRIPT_CACHE_MESSAGES, MAX_TRANSCRIPT_CACHE_MESSAGES + 1)[0];
  if (!next) throw new Error('Missing message');
  state = chatUiReducer(state, { type: 'transcript/append', sessionId: 'long', message: next });
  expect(state.messages).toHaveLength(MAX_TRANSCRIPT_CACHE_MESSAGES);
  expect(canLoadOlderTranscript(state)).toBe(true);
});

describe('history view reaching the live tail', () => {
  /** A live tail whose newest row is a streaming reply Host has not persisted. */
  function withUnpersistedStreamingRow(state: ChatUiState): ChatUiState {
    const streaming = {
      ...state.messages[state.messages.length - 1],
      id: 'live-streaming',
      role: 'assistant' as const,
      status: 'streaming' as const,
    };
    return { ...state, messages: [...state.messages, streaming] } as ChatUiState;
  }

  it('is caught up once the view ends at the last row Host holds, even with live rows beyond it', () => {
    let state = withUnpersistedStreamingRow(seek(initial(), TOTAL - 50, TOTAL));
    expect(state.historyView?.messages.at(-1)?.id).toBe(`m${TOTAL - 1}`);
    // The trap: paging has nothing left to fetch, yet the last ids differ.
    expect(canLoadNewerTranscript(state)).toBe(true);
    expect(historyViewCaughtUpWithLive(state)).toBe(true);
    state = { ...state, historyView: null };
    expect(historyViewCaughtUpWithLive(state)).toBe(false);
  });

  it('is not caught up while Host still has newer rows than the view', () => {
    const state = withUnpersistedStreamingRow(seek(initial(), TOTAL - 120, TOTAL - 80));
    expect(historyViewCaughtUpWithLive(state)).toBe(false);
  });

  it('is not caught up when the view ends outside the resident live tail', () => {
    // endIndex has reached totalCount but the view's last row was never in the
    // live tail (a stale window): there is nothing resident to hand over to.
    const state = seek(initial(), TOTAL - 200, TOTAL - 100);
    const stale = {
      ...state,
      historyView: state.historyView && {
        ...state.historyView,
        window: { ...state.historyView.window, endIndex: TOTAL, totalCount: TOTAL },
      },
    } as ChatUiState;
    expect(historyViewCaughtUpWithLive(stale)).toBe(false);
  });
});

describe('history view turn ordinal', () => {
  /** Alternating user/assistant rows: ordinal of the first user row at or after `index`. */
  const ordinalAt = (index: number): number => Math.ceil(index / 2);
  function turns(start: number, end: number): SessionTranscriptMessage[] {
    return Array.from({ length: end - start }, (_, offset) => {
      const index = start + offset;
      return {
        id: `m${index}`,
        role: index % 2 === 0 ? 'user' : 'assistant',
        text: `row ${index}`,
        status: 'done',
        createdAt: '2026-09-21',
      };
    });
  }
  function windowAction(
    state: ChatUiState,
    type: 'seek' | 'older' | 'newer',
    start: number,
    end: number,
  ): ChatUiState {
    const anchor = type === 'older' ? end - 1 : start;
    const window = {
      revision: 'r1',
      totalCount: TOTAL,
      startIndex: start,
      endIndex: end,
      userOrdinalStart: ordinalAt(start),
      messageBytes: 100,
      anchorMessageId: `m${anchor}`,
      anchorOffset: anchor - start,
    };
    return type === 'seek'
      ? chatUiReducer(state, {
          type: 'session/seek-messages',
          sessionId: 'long',
          epoch: state.userMessageIndexEpoch,
          messages: turns(start, end),
          window,
        })
      : chatUiReducer(state, {
          type: 'session/page-history',
          sessionId: 'long',
          epoch: state.userMessageIndexEpoch,
          direction: type,
          messages: turns(start, end),
          window,
        });
  }

  it('tracks the first resident turn through seeks, paging and eviction', () => {
    let state = windowAction(initial(), 'seek', 401, 441);
    expect(state.historyView?.window.userOrdinalStart).toBe(ordinalAt(401));
    state = windowAction(state, 'older', 361, 402);
    expect(state.historyView?.window.startIndex).toBe(361);
    expect(state.historyView?.window.userOrdinalStart).toBe(ordinalAt(361));
    // Page newer past the cap so the start edge evicts.
    for (let step = 0; step < 40 && (state.historyView?.window.startIndex ?? 0) <= 361; step += 1) {
      const last = state.historyView?.messages.at(-1)?.id ?? '';
      const lastIndex = Number(last.slice(1));
      state = windowAction(state, 'newer', lastIndex, lastIndex + 41);
    }
    const window = state.historyView?.window;
    expect(window && window.startIndex > 361).toBe(true);
    expect(window?.userOrdinalStart).toBe(ordinalAt(window?.startIndex ?? -1));
  });
});
