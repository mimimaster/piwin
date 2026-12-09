import {
  SESSION_USER_MESSAGE_INDEX_MAX_TICKS,
  SESSION_USER_MESSAGE_INDEX_MIN_TICKS,
  SESSION_USER_MESSAGE_PREVIEW_CHARS,
  type SessionTranscriptMessage,
  type SessionUserMessageAnchor,
  type SessionUserMessageIndexData,
  type SessionUserMessageIndexQuery,
} from '@piwin/contracts';

/** Browser-only equivalent of the Host's user-message index query. */
export function createMockSessionUserMessageIndex(
  messages: readonly SessionTranscriptMessage[],
  query: SessionUserMessageIndexQuery,
): SessionUserMessageIndexData {
  if (
    !Number.isSafeInteger(query.maximumTicks) ||
    query.maximumTicks < SESSION_USER_MESSAGE_INDEX_MIN_TICKS ||
    query.maximumTicks > SESSION_USER_MESSAGE_INDEX_MAX_TICKS
  ) {
    throw new Error('Mock user-message index tick limit is invalid');
  }
  const { startOrdinal, endOrdinal } = query;
  if ((startOrdinal === undefined) !== (endOrdinal === undefined)) {
    throw new Error('Mock user-message index ordinal range is incomplete');
  }
  if (
    startOrdinal !== undefined &&
    endOrdinal !== undefined &&
    (!Number.isSafeInteger(startOrdinal) ||
      startOrdinal < 0 ||
      !Number.isSafeInteger(endOrdinal) ||
      endOrdinal < startOrdinal)
  ) {
    throw new Error('Mock user-message index ordinal range is invalid');
  }
  const userMessages = messages.filter(
    (message) => message.role === 'user' && message.text.trim().length > 0,
  );
  const scopedStart = startOrdinal ?? 0;
  const scopedEnd =
    endOrdinal !== undefined ? Math.min(userMessages.length - 1, endOrdinal) : userMessages.length - 1;
  const scopedEntries =
    scopedStart > scopedEnd
      ? []
      : userMessages
          .slice(scopedStart, scopedEnd + 1)
          .map((message, offset) => ({ message, ordinal: scopedStart + offset }));
  const anchors =
    scopedEntries.length <= query.maximumTicks
      ? scopedEntries.map(({ message, ordinal }) => createAnchor(message, ordinal, ordinal, ordinal))
      : sampleScopedAnchors(scopedEntries, query.maximumTicks);
  return {
    sessionId: query.sessionId,
    revision: mockUserMessageRevision(userMessages),
    totalUserMessages: userMessages.length,
    mode: scopedEntries.length <= query.maximumTicks ? 'exact' : 'sampled',
    anchors,
    anchorBytes: new TextEncoder().encode(JSON.stringify(anchors)).byteLength,
  };
}

function sampleScopedAnchors(
  entries: ReadonlyArray<{ message: SessionTranscriptMessage; ordinal: number }>,
  maximumTicks: number,
): SessionUserMessageAnchor[] {
  const anchors: SessionUserMessageAnchor[] = [];
  for (let index = 0; index < maximumTicks; index += 1) {
    const startIdx = Math.floor((index * entries.length) / maximumTicks);
    const endIdx = Math.max(startIdx, Math.floor(((index + 1) * entries.length) / maximumTicks) - 1);
    const representative = entries[startIdx];
    const endEntry = entries[endIdx];
    if (!representative || !endEntry) continue;
    anchors.push(
      createAnchor(
        representative.message,
        representative.ordinal,
        representative.ordinal,
        endEntry.ordinal,
      ),
    );
  }
  return anchors;
}

function createAnchor(
  message: SessionTranscriptMessage,
  ordinal: number,
  spanStartOrdinal: number,
  spanEndOrdinal: number,
): SessionUserMessageAnchor {
  return {
    messageId: message.id,
    ordinal,
    createdAt: message.createdAt,
    preview: normalizePreview(message.text),
    spanStartOrdinal,
    spanEndOrdinal,
  };
}

function normalizePreview(text: string): string {
  const normalized = text.replace(/\s+/gu, ' ').trim();
  return normalized.length <= SESSION_USER_MESSAGE_PREVIEW_CHARS
    ? normalized
    : `${normalized.slice(0, SESSION_USER_MESSAGE_PREVIEW_CHARS - 1)}…`;
}

function mockUserMessageRevision(messages: readonly SessionTranscriptMessage[]): string {
  const value = JSON.stringify(
    messages.map((message) => [message.id, message.text, message.createdAt]),
  );
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
