/**
 * Build full-fidelity replay seeds from transcript rows plus native context
 * copies (spec: session-conversation-tree §4.4).
 *
 * Budget fills newest-to-oldest. A row is atomic: either all of its native
 * entries are usable (present, none truncated, within budget) and it seeds
 * natively, or the whole row falls back to bounded text. Rows beyond the
 * budget are dropped, mirroring the bounded text-injection path, except that
 * the window is re-anchored to the user row owning its first turn.
 */

import type {
  NativeContextEntry,
  SessionSeedMessage,
  SessionTranscriptMessage,
} from '@piwin/contracts';

export const DEFAULT_REPLAY_SEED_MAX_CHARS = 400_000;
const MAX_TEXT_CHARS_PER_MESSAGE = 4_000;

export type ReplaySeedSourceRow = {
  message: SessionTranscriptMessage;
  native: NativeContextEntry[];
};

export function buildReplaySeedMessages(
  rows: readonly ReplaySeedSourceRow[],
  options: { maxChars?: number } = {},
): { seedMessages: SessionSeedMessage[]; nativeRowCount: number } {
  const maxChars = options.maxChars ?? DEFAULT_REPLAY_SEED_MAX_CHARS;
  const selected: SessionSeedMessage[] = [];
  let usedChars = 0;
  let nativeRowCount = 0;
  let firstSelectedIndex = rows.length;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const source = rows[index];
    if (source === undefined) continue;
    let seed = buildRowSeed(source);
    if (seed === undefined) continue;
    let cost = seedChars(seed);
    const remaining = maxChars - usedChars;
    if (seed.native !== undefined && cost > remaining) {
      // A single tool group can exceed the entire replay budget. Do not cut
      // off the turn (including its user instruction) just because its raw
      // native copy is too large, or replay a partial call/result group.
      seed = buildOversizedNativeFallback(source.message, seed, remaining - 1);
      if (seed === undefined) continue;
      cost = seedChars(seed);
    }
    if (cost > remaining) break;
    usedChars += cost;
    if (seed.native !== undefined) nativeRowCount += 1;
    selected.unshift(seed);
    firstSelectedIndex = index;
  }
  const anchor = findTurnAnchor(rows, selected, firstSelectedIndex);
  if (anchor !== undefined) selected.unshift(anchor);
  return { seedMessages: selected, nativeRowCount };
}

/**
 * Invariant: a replayed context never opens mid-turn. When the budget cut
 * lands inside a tool loop, the window would start with an assistant /
 * toolResult message and lose the user request that owns it. Providers that
 * require a leading user message (Kiro strips every leading non-user entry)
 * then send the model no history at all, and it loops asking what the task
 * is. Re-attach the nearest dropped user row as a bounded text seed; this may
 * exceed `maxChars` by at most one text-capped message.
 */
function findTurnAnchor(
  rows: readonly ReplaySeedSourceRow[],
  selected: readonly SessionSeedMessage[],
  firstSelectedIndex: number,
): SessionSeedMessage | undefined {
  const first = selected[0];
  if (first === undefined || first.role === 'user') return undefined;
  for (let index = firstSelectedIndex - 1; index >= 0; index -= 1) {
    const message = rows[index]?.message;
    if (message?.role !== 'user') continue;
    const text = message.text.slice(0, MAX_TEXT_CHARS_PER_MESSAGE);
    if (text.trim().length === 0) continue;
    return { role: 'user', text, timestamp: Date.parse(message.createdAt) || Date.now() };
  }
  return undefined;
}

function buildRowSeed(source: ReplaySeedSourceRow): SessionSeedMessage | undefined {
  const { message, native } = source;
  const role = message.role === 'assistant' ? 'assistant' : 'user';
  const text = message.text.slice(0, MAX_TEXT_CHARS_PER_MESSAGE);
  const timestamp = Date.parse(message.createdAt) || Date.now();
  const usableNative = native.length > 0 && native.every((entry) => entry.truncated !== true);
  if (usableNative) {
    return { role, text, timestamp, native: [...native] };
  }
  if (text.trim().length === 0) return undefined;
  return { role, text, timestamp };
}

function buildOversizedNativeFallback(
  message: SessionTranscriptMessage,
  seed: SessionSeedMessage,
  availableChars: number,
): SessionSeedMessage | undefined {
  const limit = Math.min(MAX_TEXT_CHARS_PER_MESSAGE, availableChars);
  if (limit <= 0) return undefined;
  // Use only the visible transcript rather than cutting arbitrary native
  // JSON or tunneling omitted tool arguments into the model-facing text.
  let text = seed.text.trim().slice(0, limit);
  for (const tool of message.tools ?? []) {
    if (text.length >= limit) break;
    const label = `Tool ${tool.toolName} (${tool.status}) replay excerpt:\n`;
    const prefix = text.length > 0 ? '\n\n' + label : label;
    text += prefix.slice(0, limit - text.length);
    text += tool.output.slice(0, limit - text.length);
  }
  if (text.trim().length === 0) return undefined;
  return { role: seed.role, text, timestamp: seed.timestamp };
}

function seedChars(seed: SessionSeedMessage): number {
  if (seed.native !== undefined) {
    let total = 0;
    for (const entry of seed.native) total += entry.payload.length;
    return total;
  }
  return seed.text.length + 1;
}
