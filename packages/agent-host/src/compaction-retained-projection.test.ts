import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { mapPiCompactionResult, withPiCompactionReplay } from './pi-compaction-result.js';
import { createPiSessionEventMapper } from './event-map.js';

describe('Pi compaction projection evidence', () => {
  it('maps both return and event from a real Pi manager without leaking the prompt or tool output', () => {
    const manager = SessionManager.inMemory();
    const assistant = {
      role: 'assistant',
      content: [{ type: 'toolCall', name: 'read', id: 'call', arguments: {} }],
      timestamp: 3,
    };
    const append = (m: unknown) =>
      manager.appendMessage(m as Parameters<typeof manager.appendMessage>[0]);
    append({ role: 'user', content: 'summarized', timestamp: 1 });
    const firstKeptEntryId = append({ role: 'user', content: 'PRIVATE_INSTRUCTION', timestamp: 2 });
    append(assistant);
    append({
      role: 'toolResult',
      toolName: 'read',
      toolCallId: 'call',
      isError: false,
      content: [{ type: 'text', text: 'PRIVATE_OUTPUT' }],
      timestamp: 4,
    });
    const result = { summary: 'early history', firstKeptEntryId, tokensBefore: 50_000 };
    manager.appendCompaction(result.summary, firstKeptEntryId, result.tokensBefore);
    const projection = manager.buildSessionContext();
    const raw = { type: 'compaction_end', reason: 'threshold', result };
    const mapped = createPiSessionEventMapper().map(withPiCompactionReplay(raw, projection));
    const manual = mapPiCompactionResult(result, projection);
    const expected = ['u', createHash('sha256').update(JSON.stringify(assistant)).digest('hex')];
    expect(manual.retainedRowKeys).toEqual(expected);
    expect(mapped).toContainEqual(
      expect.objectContaining({ type: 'compaction/end', retainedRowKeys: expected }),
    );
    expect(JSON.stringify([mapped, manual])).not.toContain('PRIVATE_');
  });
  it('distinguishes a known-empty tail from an unavailable projection', () => {
    const result = { summary: 's', tokensBefore: 100 };
    expect(
      mapPiCompactionResult(result, { messages: [{ role: 'compactionSummary', summary: 's' }] })
        .retainedRowKeys,
    ).toEqual([]);
    expect(
      mapPiCompactionResult(result, { messages: [{ role: 'compactionSummary', summary: 'other' }] })
        .retainedRowKeys,
    ).toBeUndefined();
  });
});
