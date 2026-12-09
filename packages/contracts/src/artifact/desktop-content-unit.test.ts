import { describe, expect, it } from 'vitest';
import {
  CONTENT_UNIT_CHECKPOINT_VERSION,
  canTransitionContentUnit,
  isContentUnitProtected,
  isStaleContentUnitCallback,
  isValidContentUnitBounds,
  type ContentUnitCheckpoint,
} from './desktop-content-unit.js';

describe('desktop-content-unit contract helpers', () => {
  it('enforces legal lifecycle transitions', () => {
    expect(canTransitionContentUnit('visible', 'paused')).toBe(true);
    expect(canTransitionContentUnit('paused', 'releasing')).toBe(true);
    expect(canTransitionContentUnit('releasing', 'released')).toBe(true);
    expect(canTransitionContentUnit('released', 'restoring')).toBe(true);
    expect(canTransitionContentUnit('restoring', 'visible')).toBe(true);
    // Released units must enter restoring before becoming visible again.
    expect(canTransitionContentUnit('released', 'visible')).toBe(false);
    expect(canTransitionContentUnit('paused', 'restoring')).toBe(false);
  });

  it('treats any non-empty protection list as protected', () => {
    expect(isContentUnitProtected([])).toBe(false);
    expect(isContentUnitProtected(['ime-composing'])).toBe(true);
    expect(isContentUnitProtected(['draft-unpersistable', 'visible'])).toBe(true);
  });

  it('filters stale callbacks by generation, host instance, and session id', () => {
    expect(
      isStaleContentUnitCallback({
        expectedGeneration: 3,
        callbackGeneration: 3,
        expectedHostInstanceId: 'host-a',
        callbackHostInstanceId: 'host-a',
        expectedSessionId: 'sess-1',
        callbackSessionId: 'sess-1',
      }),
    ).toBe(false);

    expect(
      isStaleContentUnitCallback({
        expectedGeneration: 3,
        callbackGeneration: 2,
      }),
    ).toBe(true);

    expect(
      isStaleContentUnitCallback({
        expectedGeneration: 3,
        callbackGeneration: 3,
        expectedHostInstanceId: 'host-b',
        callbackHostInstanceId: 'host-a',
      }),
    ).toBe(true);

    expect(
      isStaleContentUnitCallback({
        expectedGeneration: 3,
        callbackGeneration: 3,
        expectedSessionId: 'sess-2',
        callbackSessionId: 'sess-1',
      }),
    ).toBe(true);
  });

  it('validates logical bounds and checkpoint version shape', () => {
    expect(isValidContentUnitBounds({ x: 0, y: 120, width: 960, height: 640 })).toBe(true);
    expect(isValidContentUnitBounds({ x: 0, y: 0, width: 0, height: 500 })).toBe(false);
    expect(isValidContentUnitBounds({ x: Number.NaN, y: 0, width: 500, height: 500 })).toBe(false);

    const checkpoint: ContentUnitCheckpoint = {
      version: CONTENT_UNIT_CHECKPOINT_VERSION,
      checkpointId: 'cp-1',
      unitId: 'transcript-main',
      kind: 'transcript',
      hostInstanceId: 'host-1',
      partitionId: 'host-1',
      sessionId: 'sess-1',
      readingAnchor: { followTail: false, messageId: 'm-42', offsetPx: 120 },
      subscriptionRevision: 7,
      subscriptionFenceSeq: 128,
      draftsDurable: true,
      committedAtMs: 1_700_000_000_000,
    };
    expect(checkpoint.version).toBe(1);
  });
});
