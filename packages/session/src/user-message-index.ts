import { Buffer } from 'node:buffer';
import { collectSpanTurnMarks, type UserMessageTurnMarks } from './transcript-store-turn-marks.js';
import {
  SESSION_USER_MESSAGE_INDEX_MAX_BYTES,
  SESSION_USER_MESSAGE_INDEX_MAX_TICKS,
  SESSION_USER_MESSAGE_INDEX_MIN_TICKS,
  SESSION_USER_MESSAGE_PREVIEW_CHARS,
  SESSION_USER_MESSAGE_TURN_MARKS,
  type SessionUserMessageAnchor,
  type SessionUserMessageTurnMark,
  type SessionUserMessageIndexData,
  type SessionUserMessageIndexQuery,
} from '@piwin/contracts';

export type UserMessageIndexRow = {
  messageId: string;
  createdAt: string;
  ordinal: number;
  spanStartOrdinal: number;
  spanEndOrdinal: number;
  preview: string;
  marks?: readonly SessionUserMessageTurnMark[];
};

export function validateUserMessageIndexQuery(
  query: SessionUserMessageIndexQuery,
  sessionId: string,
): void {
  if (query.sessionId !== sessionId) {
    throw new RangeError('User-message index session does not match the opened transcript store');
  }
  if (
    !Number.isSafeInteger(query.maximumTicks) ||
    query.maximumTicks < SESSION_USER_MESSAGE_INDEX_MIN_TICKS ||
    query.maximumTicks > SESSION_USER_MESSAGE_INDEX_MAX_TICKS
  ) {
    throw new RangeError(
      `User-message index tick limit must be between ${SESSION_USER_MESSAGE_INDEX_MIN_TICKS} and ${SESSION_USER_MESSAGE_INDEX_MAX_TICKS}`,
    );
  }
  const { startOrdinal, endOrdinal } = query;
  const hasStart = startOrdinal !== undefined;
  const hasEnd = endOrdinal !== undefined;
  if (hasStart !== hasEnd) {
    throw new RangeError('User-message index startOrdinal and endOrdinal must be provided together');
  }
  if (startOrdinal !== undefined && endOrdinal !== undefined) {
    if (
      !Number.isSafeInteger(startOrdinal) ||
      startOrdinal < 0 ||
      !Number.isSafeInteger(endOrdinal) ||
      endOrdinal < startOrdinal
    ) {
      throw new RangeError('User-message index ordinal range is invalid');
    }
  }
}

export function createUserMessageIndexData(input: {
  sessionId: string;
  revision: string;
  totalUserMessages: number;
  /**
   * Number of user messages expected inside the requested scope (equals
   * `totalUserMessages` for full-session queries, or the in-range row count
   * for ordinal-range queries).
   */
  scopedUserMessages?: number;
  maximumTicks: number;
  rows: readonly UserMessageIndexRow[];
  /** Marked turns by ordinal; each anchor carries the union over its span. */
  turnMarks?: UserMessageTurnMarks;
}): SessionUserMessageIndexData {
  const turnMarks = input.turnMarks;
  const anchors = input.rows.map((row) =>
    rowToAnchor({
      ...row,
      preview: normalizePreview(row.preview),
      ...(turnMarks
        ? { marks: collectSpanTurnMarks(turnMarks, row.spanStartOrdinal, row.spanEndOrdinal) }
        : {}),
    }),
  );
  const fitted = fitAnchorsToByteBudget(anchors, input.maximumTicks);
  const expectedAnchors = input.scopedUserMessages ?? input.totalUserMessages;
  return {
    sessionId: input.sessionId,
    revision: input.revision,
    totalUserMessages: input.totalUserMessages,
    mode: expectedAnchors > anchors.length ? 'sampled' : fitted.mode,
    anchors: fitted.anchors,
    anchorBytes: serializedAnchorBytes(fitted.anchors),
  };
}

function normalizePreview(value: string): string {
  const normalized = value.replace(/\s+/gu, ' ').trim();
  if (normalized.length <= SESSION_USER_MESSAGE_PREVIEW_CHARS) {
    return normalized;
  }
  return `${normalized.slice(0, SESSION_USER_MESSAGE_PREVIEW_CHARS - 1)}…`;
}

function fitAnchorsToByteBudget(
  anchors: SessionUserMessageAnchor[],
  maximumTicks: number,
): { anchors: SessionUserMessageAnchor[]; mode: 'exact' | 'sampled' } {
  if (serializedAnchorBytes(anchors) <= SESSION_USER_MESSAGE_INDEX_MAX_BYTES) {
    return { anchors, mode: 'exact' };
  }

  let current = anchors.map((anchor) => ({
    ...anchor,
    preview: normalizePreview(anchor.preview.slice(0, 64)),
  }));
  if (serializedAnchorBytes(current) <= SESSION_USER_MESSAGE_INDEX_MAX_BYTES) {
    return { anchors: current, mode: 'sampled' };
  }

  let targetCount = Math.max(
    1,
    Math.min(
      maximumTicks,
      Math.max(SESSION_USER_MESSAGE_INDEX_MIN_TICKS, Math.floor(current.length / 2)),
    ),
  );
  for (let attempt = 0; attempt < 16; attempt += 1) {
    current = sampleAnchors(current, targetCount);
    if (serializedAnchorBytes(current) <= SESSION_USER_MESSAGE_INDEX_MAX_BYTES) {
      return { anchors: current, mode: 'sampled' };
    }
    if (current.length <= 1) {
      break;
    }
    targetCount = Math.max(1, Math.floor(current.length / 2));
  }
  while (
    current.length > 0 &&
    serializedAnchorBytes(current) > SESSION_USER_MESSAGE_INDEX_MAX_BYTES
  ) {
    current = current.slice(0, current.length - 1);
  }
  return { anchors: current, mode: 'sampled' };
}

export function sampleUserMessageIndexRows(
  rows: readonly UserMessageIndexRow[],
  maximumTicks: number,
): UserMessageIndexRow[] {
  if (rows.length <= maximumTicks) {
    return [...rows];
  }
  const sampled: UserMessageIndexRow[] = [];
  for (let index = 0; index < maximumTicks; index += 1) {
    const bucketStart = Math.floor((index * rows.length) / maximumTicks);
    const bucketEnd = Math.max(
      bucketStart + 1,
      Math.floor(((index + 1) * rows.length) / maximumTicks),
    );
    const representativeIndex = Math.min(rows.length - 1, bucketStart);
    const representative = rows[representativeIndex];
    if (!representative) continue;
    const marks = unionRowMarks(rows.slice(bucketStart, bucketEnd));
    sampled.push({
      messageId: representative.messageId,
      createdAt: representative.createdAt,
      ordinal: representative.ordinal,
      preview: representative.preview,
      spanStartOrdinal: rows[bucketStart]?.spanStartOrdinal ?? representative.spanStartOrdinal,
      spanEndOrdinal: rows[bucketEnd - 1]?.spanEndOrdinal ?? representative.spanEndOrdinal,
      ...(marks.length > 0 ? { marks } : {}),
    });
  }
  return sampled;
}

function sampleAnchors(
  anchors: readonly SessionUserMessageAnchor[],
  maximumTicks: number,
): SessionUserMessageAnchor[] {
  return sampleUserMessageIndexRows(anchors, maximumTicks).map(rowToAnchor);
}

function rowToAnchor(row: UserMessageIndexRow): SessionUserMessageAnchor {
  return {
    messageId: row.messageId,
    ordinal: row.ordinal,
    createdAt: row.createdAt,
    preview: row.preview,
    spanStartOrdinal: row.spanStartOrdinal,
    spanEndOrdinal: row.spanEndOrdinal,
    ...(row.marks && row.marks.length > 0 ? { marks: [...row.marks] } : {}),
  };
}

function unionRowMarks(rows: readonly UserMessageIndexRow[]): SessionUserMessageTurnMark[] {
  const found = new Set<SessionUserMessageTurnMark>();
  for (const row of rows) for (const mark of row.marks ?? []) found.add(mark);
  return SESSION_USER_MESSAGE_TURN_MARKS.filter((mark) => found.has(mark));
}

function serializedAnchorBytes(anchors: readonly SessionUserMessageAnchor[]): number {
  return Buffer.byteLength(JSON.stringify(anchors), 'utf8');
}
