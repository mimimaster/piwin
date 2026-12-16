import { describe, expect, it } from 'vitest';
import type { NativeContextEntry, SessionTranscriptMessage } from '@piwin/contracts';
import { buildReplaySeedMessages } from './build-replay-seed.js';

function row(
  id: string,
  role: SessionTranscriptMessage['role'],
  text: string,
  natives: string[] = [],
  truncateLast = false,
) {
  const message: SessionTranscriptMessage = {
    id,
    role,
    text,
    createdAt: new Date(1_700_000_000_000).toISOString(),
    status: 'done',
  };
  const native: NativeContextEntry[] = natives.map((payload, index) => ({
    format: 'pi-message-v1',
    payload,
    byteLength: payload.length,
    ...(truncateLast && index === natives.length - 1 ? { truncated: true as const } : {}),
  }));
  return { message, native };
}

describe('buildReplaySeedMessages', () => {
  it('emits native seeds when entries fit budget', () => {
    const { seedMessages, nativeRowCount } = buildReplaySeedMessages([
      row('u1', 'user', 'question'),
      row('a1', 'assistant', 'answer', ['{"role":"assistant"}', '{"role":"toolResult"}']),
    ]);
    expect(nativeRowCount).toBe(1);
    expect(seedMessages).toHaveLength(2);
    expect(seedMessages[0]?.role).toBe('user');
    expect(seedMessages[0]?.native).toBeUndefined();
    expect(seedMessages[1]?.native).toHaveLength(2);
  });

  it('falls back to text for rows with truncated entries', () => {
    const { seedMessages, nativeRowCount } = buildReplaySeedMessages([
      row('a1', 'assistant', 'answer', ['{}'], true),
    ]);
    expect(nativeRowCount).toBe(0);
    expect(seedMessages[0]?.native).toBeUndefined();
    expect(seedMessages[0]?.text).toBe('answer');
  });

  it('replays recent visible text and its owner when a native group cannot fit', () => {
    const oversized = row('a1', 'assistant', 'visible answer', ['x'.repeat(45), 'y'.repeat(45)]);
    const { seedMessages, nativeRowCount } = buildReplaySeedMessages(
      [row('u1', 'user', 'keep this constraint'), oversized],
      { maxChars: 64 },
    );
    expect(seedMessages.map(({ text }) => text)).toEqual([
      'keep this constraint',
      'visible answer',
    ]);
    expect(seedMessages.every((seed) => seed.native === undefined)).toBe(true);
    expect(nativeRowCount).toBe(0);
  });

  it('degrades a group that cannot fit the remainder without evicting newer native context', () => {
    const { seedMessages, nativeRowCount } = buildReplaySeedMessages(
      [
        row('u1', 'user', 'question'),
        row('a1', 'assistant', 'first step', ['x'.repeat(55)]),
        row('a2', 'assistant', 'last step', ['y'.repeat(30)]),
      ],
      { maxChars: 64 },
    );
    expect(seedMessages.map(({ text }) => text)).toEqual(['question', 'first step', 'last step']);
    expect(seedMessages[1]?.native).toBeUndefined();
    expect(seedMessages[2]?.native?.[0]?.payload).toBe('y'.repeat(30));
    expect(nativeRowCount).toBe(1);
  });

  it('keeps bounded tool transcript evidence without replaying a partial native group', () => {
    const oversized = row('a1', 'assistant', '', ['x'.repeat(150), 'y'.repeat(150)]);
    oversized.message.tools = [
      {
        toolCallId: 'tool-1',
        toolName: 'read',
        status: 'done',
        output: 'TOOL_FACT: found the configuration. ' + 'x'.repeat(300),
      },
    ];
    const { seedMessages, nativeRowCount } = buildReplaySeedMessages(
      [row('u1', 'user', 'inspect the configuration'), oversized],
      { maxChars: 100 },
    );
    expect(seedMessages[0]?.text).toBe('inspect the configuration');
    expect(seedMessages[1]?.text).toContain('TOOL_FACT: found the configuration.');
    expect(seedMessages[1]?.text).toHaveLength(99);
    expect(nativeRowCount).toBe(0);
  });

  it('retains the user instruction when an oversized tool-only row has no transcript excerpt', () => {
    const { seedMessages } = buildReplaySeedMessages(
      [row('u1', 'user', 'keep this constraint'), row('a1', 'assistant', '', ['x'.repeat(200)])],
      { maxChars: 60 },
    );
    expect(seedMessages.map(({ text }) => text)).toEqual(['keep this constraint']);
  });

  it('drops oldest whole turns beyond budget, keeps newest', () => {
    const big = 'x'.repeat(300);
    const { seedMessages } = buildReplaySeedMessages(
      [
        row('u1', 'user', big),
        row('a1', 'assistant', big),
        row('u2', 'user', 'latest'),
        row('a2', 'assistant', 'reply'),
      ],
      { maxChars: 20 },
    );
    expect(seedMessages.map((seed) => seed.text)).toEqual(['latest', 'reply']);
  });

  it('keeps the owning user row when the budget would start on its answer', () => {
    const big = 'x'.repeat(300);
    const { seedMessages } = buildReplaySeedMessages(
      [row('u1', 'user', 'question'), row('a1', 'assistant', big), row('u2', 'user', 'latest')],
      { maxChars: 310 },
    );
    expect(seedMessages.map((seed) => seed.text)).toEqual(['question', big, 'latest']);
  });

  it('re-attaches the owning user row when the budget cuts inside a tool loop', () => {
    const step = '{"role":"assistant","pad":"' + 'x'.repeat(200) + '"}';
    const { seedMessages } = buildReplaySeedMessages(
      [
        row('u1', 'user', 'fix the usage page'),
        row('a1', 'assistant', '', [step]),
        row('a2', 'assistant', '', [step]),
        row('a3', 'assistant', '', [step]),
      ],
      { maxChars: step.length * 2 },
    );
    expect(seedMessages).toHaveLength(3);
    expect(seedMessages[0]).toMatchObject({ role: 'user', text: 'fix the usage page' });
    expect(seedMessages[0]?.native).toBeUndefined();
    expect(seedMessages.slice(1).every((seed) => seed.native !== undefined)).toBe(true);
  });

  it('does not add an anchor when the window already opens on a user row', () => {
    const { seedMessages } = buildReplaySeedMessages([
      row('u1', 'user', 'first'),
      row('a1', 'assistant', 'answer', ['{"role":"assistant"}']),
    ]);
    expect(seedMessages.map((seed) => seed.text)).toEqual(['first', 'answer']);
  });

  it('maps system rows to user seeds and skips empty rows', () => {
    const { seedMessages } = buildReplaySeedMessages([
      row('s1', 'system', 'system context'),
      row('e1', 'assistant', '   '),
      row('u1', 'user', 'hello'),
    ]);
    expect(seedMessages).toHaveLength(2);
    expect(seedMessages[0]?.role).toBe('user');
    expect(seedMessages[0]?.text).toBe('system context');
  });

  it('returns empty for empty input', () => {
    expect(buildReplaySeedMessages([]).seedMessages).toEqual([]);
  });
});
