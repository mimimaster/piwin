import { describe, expect, it } from 'vitest';
import type { HostCommand } from '@piwin/contracts';
import { isSafeRemoteCommand } from './remote-command-validation.js';

describe('remote session/user-message-index ordinal range validation', () => {
  it('accepts full-session queries and valid inclusive ordinal ranges', () => {
    expect(
      isSafeRemoteCommand({
        type: 'session/user-message-index',
        query: { sessionId: 'session-1', maximumTicks: 128 },
      }),
    ).toBe(true);
    expect(
      isSafeRemoteCommand({
        type: 'session/user-message-index',
        query: { sessionId: 'session-1', maximumTicks: 20, startOrdinal: 0, endOrdinal: 19 },
      }),
    ).toBe(true);
    expect(
      isSafeRemoteCommand({
        type: 'session/user-message-index',
        query: { sessionId: 'session-1', maximumTicks: 16, startOrdinal: 40, endOrdinal: 40 },
      }),
    ).toBe(true);
  });

  it('rejects partial, negative, non-integer, or inverted ordinal ranges', () => {
    const invalidQueries = [
      { sessionId: 'session-1', maximumTicks: 20, startOrdinal: 0 },
      { sessionId: 'session-1', maximumTicks: 20, endOrdinal: 19 },
      { sessionId: 'session-1', maximumTicks: 20, startOrdinal: -1, endOrdinal: 19 },
      { sessionId: 'session-1', maximumTicks: 20, startOrdinal: 20, endOrdinal: 10 },
      { sessionId: 'session-1', maximumTicks: 20, startOrdinal: 1.5, endOrdinal: 10 },
    ];
    for (const query of invalidQueries) {
      expect(
        isSafeRemoteCommand({
          type: 'session/user-message-index',
          query,
        } as unknown as HostCommand),
      ).toBe(false);
    }
  });
});
