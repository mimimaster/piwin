import { describe, expect, it } from 'vitest';
import {
  buildContentUnitCheckpoint,
  evaluateContentUnitProtection,
  loadContentUnitCheckpoint,
  saveContentUnitCheckpoint,
} from './content-unit-checkpoint.js';
import { MAX_PERSISTED_COMPOSER_TEXT_CHARS } from '../composer/composer-draft-persistence.js';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

const EMPTY_DRAFTS = {
  drafts: [],
  draftSnapshots: new Map(),
  sessionSnapshots: new Map(),
};

describe('content-unit-checkpoint', () => {
  it('flags IME, over-limit drafts, and pending attachments as protection reasons', () => {
    const overLimit = 'x'.repeat(MAX_PERSISTED_COMPOSER_TEXT_CHARS + 50);
    const reasons = evaluateContentUnitProtection({
      visible: true,
      focused: false,
      activeInput: false,
      imeComposing: true,
      draftWriting: false,
      draftState: {
        drafts: [],
        draftSnapshots: new Map(),
        sessionSnapshots: new Map([
          [
            'sess-1',
            {
              text: overLimit,
              contextRefs: [],
              attachments: [
                {
                  id: 'att-1',
                  attachment: {
                    kind: 'media',
                    mediaId: 'm1',
                    name: 'shot.png',
                    mimeType: 'image/png',
                    byteSize: 1200,
                  },
                } as never,
              ],
            },
          ],
        ]),
      },
      activeRunConfirmation: false,
      recording: false,
      activePty: false,
      restoring: false,
    });
    expect(reasons).toContain('visible');
    expect(reasons).toContain('ime-composing');
    expect(reasons).toContain('draft-unpersistable');
    expect(reasons).toContain('attachment-unrecoverable');
  });

  it('produces empty protection list when hidden, idle, and drafts are durable', () => {
    const reasons = evaluateContentUnitProtection({
      visible: false,
      focused: false,
      activeInput: false,
      imeComposing: false,
      draftWriting: false,
      draftState: EMPTY_DRAFTS,
      activeRunConfirmation: false,
      recording: false,
      activePty: false,
      restoring: false,
    });
    expect(reasons).toEqual([]);
  });

  it('round-trips versioned checkpoints and reading anchors per host partition', () => {
    const storage = createMemoryStorage();
    const cp = buildContentUnitCheckpoint({
      checkpointId: 'cp-42',
      unitId: 'transcript-main',
      kind: 'transcript',
      hostInstanceId: 'host-abc',
      partitionId: 'host-abc',
      sessionId: 'sess-7',
      readingAnchor: { followTail: false, messageId: 'msg-9', offsetPx: 148 },
      subscriptionRevision: 4,
      subscriptionFenceSeq: 88,
      draftsDurable: true,
      committedAtMs: 1_700_000_000_000,
    });
    expect(saveContentUnitCheckpoint(cp, storage)).toBe(true);
    const loaded = loadContentUnitCheckpoint('host-abc', 'transcript-main', storage);
    expect(loaded).toEqual(cp);
    // Different partition must never cross-restore another host's checkpoint.
    expect(loadContentUnitCheckpoint('host-other', 'transcript-main', storage)).toBeNull();
  });
});
