// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  EVENT_CONTENT_UNIT_TERMINATED,
  createContentUnitClient,
} from './content-unit-client.js';
import { buildContentUnitCheckpoint } from './content-unit-checkpoint.js';
import type { ContentUnitTerminationNotice } from '@piwin/contracts';

describe('createContentUnitClient', () => {
  it('commits checkpoint locally before notifying native authority and passes release params', async () => {
    const invoke = vi.fn(async (cmd: string) => {
      if (cmd === 'content_unit_commit_checkpoint') {
        return { unitId: 'transcript-main', generation: 1, committedCheckpointId: 'cp-1' };
      }
      if (cmd === 'content_unit_release') {
        return {
          unitId: 'transcript-main',
          generation: 1,
          outcome: 'retired',
          oldProcessExited: true,
          wkCloseInvoked: true,
          processCacheCleared: true,
          protectionReasons: [],
          requestedAtMs: 100,
        };
      }
      return {};
    });

    const client = createContentUnitClient({
      invoke: invoke as unknown as Parameters<typeof createContentUnitClient>[0] extends {
        invoke?: infer F;
      }
        ? NonNullable<F>
        : never,
    });
    const cp = buildContentUnitCheckpoint({
      checkpointId: 'cp-1',
      unitId: 'transcript-main',
      kind: 'transcript',
      hostInstanceId: 'host-1',
      partitionId: 'host-1',
      sessionId: 'sess-1',
      readingAnchor: { followTail: false, messageId: 'm-1', offsetPx: 64 },
      draftsDurable: true,
    });

    await client.commitCheckpoint(cp);
    expect(invoke).toHaveBeenCalledWith('content_unit_commit_checkpoint', {
      checkpointId: 'cp-1',
    });

    const receipt = await client.release({ generation: 1, checkpointId: 'cp-1', manual: true });
    expect(receipt.outcome).toBe('retired');
    expect(invoke).toHaveBeenCalledWith('content_unit_release', {
      generation: 1,
      checkpointId: 'cp-1',
      manual: true,
    });
  });

  it('rejects invalid bounds before touching native commands', async () => {
    const invoke = vi.fn();
    const client = createContentUnitClient({
      invoke: invoke as unknown as Parameters<typeof createContentUnitClient>[0] extends {
        invoke?: infer F;
      }
        ? NonNullable<F>
        : never,
    });
    await expect(
      client.setBounds({ x: 0, y: 0, width: 0, height: 400 }),
    ).rejects.toThrow('invalid content unit bounds');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('subscribes to native WebContent termination notices', async () => {
    let emitted: ((payload: ContentUnitTerminationNotice) => void) | undefined;
    const client = createContentUnitClient({
      invoke: vi.fn(),
      listen: async <T,>(event: string, handler: (payload: T) => void) => {
        expect(event).toBe(EVENT_CONTENT_UNIT_TERMINATED);
        emitted = handler as unknown as (payload: ContentUnitTerminationNotice) => void;
        return () => {};
      },
    });
    const seen: ContentUnitTerminationNotice[] = [];
    await client.onTerminated((notice) => seen.push(notice));
    emitted?.({
      unitId: 'transcript-main',
      generation: 2,
      webviewLabel: 'content-transcript-main-gen-2',
      pid: 4242,
      startClock: '999',
      detectedAtMs: 1234,
      reason: 'webcontent-terminated',
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.generation).toBe(2);
  });
});
