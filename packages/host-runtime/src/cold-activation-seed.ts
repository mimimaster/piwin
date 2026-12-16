/** Reconstruct Pi's summary, retained messages, and subsequent product history. */
import { createHash } from 'node:crypto';
import type {
  CreateSessionOptions,
  SessionCompactionRecord,
  SessionTranscriptMessage,
} from '@piwin/contracts';
import {
  buildReplaySeedMessages,
  type ReplaySeedSourceRow,
  type SessionTranscriptStore,
} from '@piwin/session';

const COLD_ACTIVATION_TAIL_LIMIT = 100;
const LEGACY_TURN_LIMIT = 12;

export async function buildColdActivationSeedOptions(
  store: SessionTranscriptStore,
  excludeMessageId?: string,
): Promise<CreateSessionOptions | undefined> {
  const compaction = await store.readLatestCompaction();
  const rows: ReplaySeedSourceRow[] = [];
  if (compaction?.anchorMessageId != null) {
    const { retained, tail } = await readCompactedPath(store, compaction, excludeMessageId);
    rows.push(...retained);
    await appendWindow(store, rows, tail);
  } else {
    const tail = await store.listTail(COLD_ACTIVATION_TAIL_LIMIT);
    const first = tail[0];
    let owner: SessionTranscriptMessage | undefined;
    if (first && first.role !== 'user') {
      for await (const message of store.iterateActivePath()) {
        if (message.id === first.id) break;
        if (message.role === 'user' && message.text.trim() && message.id !== excludeMessageId)
          owner = message;
      }
    }
    await appendWindow(store, rows, {
      messages: tail.filter((message) => message.id !== excludeMessageId),
      owner,
    });
  }

  const { seedMessages, nativeRowCount } = buildReplaySeedMessages(rows);
  if (nativeRowCount === 0 && compaction === undefined) return undefined;
  return {
    ...(seedMessages.length > 0 ? { seedMessages } : {}),
    seedMode: 'replay',
    ...(compaction
      ? {
          compactionSeed: {
            summary: compaction.summary,
            ...(compaction.tokensBefore !== undefined
              ? { tokensBefore: compaction.tokensBefore }
              : {}),
          },
        }
      : {}),
  };
}

type Window = {
  messages: SessionTranscriptMessage[];
  /** Last user dropped from *this* window, never a user from a sibling branch. */
  owner: SessionTranscriptMessage | undefined;
};

function append(window: Window, message: SessionTranscriptMessage, limit: number): void {
  window.messages.push(message);
  if (window.messages.length > limit) {
    const dropped = window.messages.shift();
    if (dropped?.role === 'user' && dropped.text.trim()) window.owner = dropped;
  }
}

async function appendWindow(
  store: SessionTranscriptStore,
  rows: ReplaySeedSourceRow[],
  window: Window,
): Promise<void> {
  if (window.owner && window.messages.length && window.messages[0]?.role !== 'user') {
    rows.push({ message: window.owner, native: [] });
  }
  for (const message of window.messages) {
    rows.push({ message, native: await store.readNativeEntries(message.id) });
  }
}

async function readCompactedPath(
  store: SessionTranscriptStore,
  compaction: SessionCompactionRecord,
  excludeMessageId?: string,
): Promise<{ retained: ReplaySeedSourceRow[]; tail: Window }> {
  const before: Window = { messages: [], owner: undefined };
  const tail: Window = { messages: [], owner: undefined };
  let after = false;
  for await (const message of store.iterateActivePath()) {
    const anchor = message.id === compaction.anchorMessageId;
    if (message.id !== excludeMessageId) {
      // Pi can compact the previous turn before accepting the user row that
      // the Host has already recorded. That row belongs after the checkpoint.
      const pending =
        anchor &&
        message.role === 'user' &&
        compaction.retainedRowKeys !== undefined &&
        compaction.retainedRowKeys.at(-1) !== 'u';
      if (after || pending) append(tail, message, COLD_ACTIVATION_TAIL_LIMIT);
      else if (message.role === 'assistant' || message.role === 'user') {
        append(before, message, COLD_ACTIVATION_TAIL_LIMIT);
      }
    }
    if (anchor) after = true;
  }
  if (!after) return { retained: [], tail };
  // If the post-compaction tail already filled the replay window, preserve
  // its owning user first. An older summary cannot stand in for that user.
  const room = COLD_ACTIVATION_TAIL_LIMIT - tail.messages.length;
  if (
    room === 0 &&
    !tail.owner &&
    tail.messages[0]?.role !== 'user' &&
    (compaction.retainedRowKeys === undefined || compaction.retainedRowKeys.includes('u'))
  ) {
    // A single tool loop can straddle the checkpoint itself as well.
    tail.owner =
      [...before.messages].reverse().find((row) => row.role === 'user' && row.text.trim()) ??
      before.owner;
  }
  const retained =
    room > 0 ? await resolveRetainedRows(store, before, compaction.retainedRowKeys, room) : [];
  return { retained, tail };
}

async function resolveRetainedRows(
  store: SessionTranscriptStore,
  before: Window,
  keys: string[] | undefined,
  room: number,
): Promise<ReplaySeedSourceRow[]> {
  if (keys?.length === 0) return [];
  // Look only at the active suffix ending at the exact recorded leaf. Compare
  // newest-first, so repeated identical messages cannot select an earlier turn.
  // Tool results live on their issuing assistant row and stay atomic.
  if (keys) {
    const expected = keys.slice(-room);
    const suffix = before.messages.slice(-expected.length);
    const matched: ReplaySeedSourceRow[] = [];
    for (let i = suffix.length - 1; i >= 0; i -= 1) {
      const message = suffix[i];
      if (!message) break;
      const native = await store.readNativeEntries(message.id);
      const key =
        message.role === 'user'
          ? 'u'
          : native[0]?.payload
            ? createHash('sha256').update(native[0].payload).digest('hex')
            : undefined;
      if (key !== expected[i]) break;
      matched.unshift({ message, native });
    }
    if (matched.length === expected.length) {
      if (keys.length > room && matched[0]?.message.role !== 'user') {
        const owner =
          before.messages
            .slice(0, -room)
            .reverse()
            .find((row) => row.role === 'user') ?? before.owner;
        if (owner && keys.slice(0, -room).includes('u'))
          matched.unshift({ message: owner, native: [] });
      }
      return matched;
    }
  }
  // Legacy/corrupt metadata: native ids cannot be compared with product ids.
  // Prefer a little overlap to silently losing the last instruction and its
  // tools. Do not replay all prior turns or claim an exact historical cut.
  const recent = before.messages.slice(-Math.min(room, LEGACY_TURN_LIMIT));
  const user =
    [...before.messages].reverse().find((message) => message.role === 'user') ?? before.owner;
  const start = user ? recent.indexOf(user) : -1;
  const retained: ReplaySeedSourceRow[] = [];
  await appendWindow(store, retained, {
    messages: start >= 0 ? recent.slice(start) : recent,
    owner: start < 0 ? user : undefined,
  });
  return retained;
}
