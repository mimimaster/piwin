import { describe, expect, it, vi } from 'vitest';
import { compact, serializeConversation } from '@earendil-works/pi-coding-agent';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import {
  runBudgetedDelegatedCompaction,
  type BudgetedDelegatedCompactionInput,
} from './compaction-delegation-budget.js';

const budget = Math.floor((6_000 - Math.floor(0.8 * 1_024) - 2_048) * 0.85);
const estimate = (message: unknown) => Math.ceil(Buffer.byteLength(JSON.stringify(message)) / 3);

function fixture(preparation: Record<string, unknown>) {
  const compactFn = vi.fn(async (p: unknown) => ({ summary: 'small summary', preparation: p }));
  const input: BudgetedDelegatedCompactionInput = {
    requestModel: {
      id: 'small',
      name: 'small',
      api: 'openai-completions',
      baseUrl: 'https://provider.invalid',
      reasoning: false,
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 6_000,
      maxTokens: 1_024,
    },
    compactFn,
    preparation: { settings: { reserveTokens: 1_024 }, ...preparation },
    customInstructions: undefined,
    apiKey: undefined,
    headers: undefined,
    env: undefined,
    signal: undefined,
    retrySettings: undefined,
    streamFn: undefined,
  };
  return { input, compactFn };
}

describe('delegated compaction request bounds', () => {
  it.each(['history', 'split prefix'])(
    'clips oversized write arguments as non-executable text in %s',
    async (kind) => {
      const content = '你好世界'.repeat(10_000);
      const message = {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'not-visible' },
          { type: 'toolCall', name: 'write', id: 't', arguments: { path: 'a.ts', content } },
        ],
      };
      const original = structuredClone(message);
      const { input, compactFn } = fixture({
        messagesToSummarize: kind === 'history' ? [message] : [],
        turnPrefixMessages: kind === 'history' ? [] : [message],
        isSplitTurn: kind !== 'history',
      });
      await runBudgetedDelegatedCompaction(input);
      const prepared = compactFn.mock.calls[0]![0] as {
        messagesToSummarize: unknown[];
        turnPrefixMessages: unknown[];
      };
      const projected = [...prepared.messagesToSummarize, ...prepared.turnPrefixMessages];
      expect(projected).toHaveLength(1);
      expect(estimate(projected[0])).toBeLessThanOrEqual(budget);
      expect(projected[0]).toMatchObject({ role: 'assistant', content: [{ type: 'text' }] });
      const wire = serializeConversation(projected as never);
      expect(wire).toContain('[Tool call: write]');
      expect(wire).toContain('a.ts');
      expect(wire).toContain('truncated');
      expect(wire).not.toContain('not-visible');
      expect(Buffer.byteLength(wire)).toBeLessThanOrEqual(budget * 3);
      expect(message).toEqual(original);
    },
  );

  it('accounts for previous summary, custom instructions, escaped text, and the truncation marker', async () => {
    const { input, compactFn } = fixture({
      previousSummary: 'x'.repeat(4_500),
      messagesToSummarize: [{ role: 'user', content: '"\n😀'.repeat(20_000) }],
    });
    input.customInstructions = 'y'.repeat(300);
    await runBudgetedDelegatedCompaction(input);
    const prepared = compactFn.mock.calls[0]![0] as { messagesToSummarize: unknown[] };
    expect(estimate(prepared.messagesToSummarize[0]) + 1_500).toBeLessThanOrEqual(budget - 85);
    expect(JSON.stringify(prepared)).not.toMatch(/\\ud[89ab][0-9a-f]{2}/i);
  });

  it('fails before sending when even the previous summary and minimum envelope cannot fit', async () => {
    const { input, compactFn } = fixture({
      previousSummary: 'a'.repeat((budget - 1) * 3),
      messagesToSummarize: [{ role: 'user', content: 'hello' }],
    });
    await expect(runBudgetedDelegatedCompaction(input)).rejects.toThrow(/context/);
    expect(compactFn).not.toHaveBeenCalled();
  });

  it('rejects an oversized final SDK prompt before forwarding to the transport', async () => {
    const { input } = fixture({ messagesToSummarize: [{ role: 'user', content: 'hello' }] });
    const send = vi.fn();
    input.streamFn = send;
    input.compactFn = async (...args) =>
      args[7]!(args[1], { messages: [{ content: 'x'.repeat(30_000) }] });
    await expect(runBudgetedDelegatedCompaction(input)).rejects.toThrow(/Serialized prompt/);
    expect(send).not.toHaveBeenCalled();
  });
});

const originalGoal = 'ORIGINAL_REQUEST_DO_NOT_EDIT_X';

function longPrefix() {
  return [
    { role: 'user', content: [{ type: 'text', text: originalGoal }], timestamp: 1 },
    ...Array.from({ length: 6 }, (_, index) => ({
      role: 'assistant',
      content: [
        { type: 'text', text: `STEP_${index}_MARKER ${'x'.repeat(2_500)}` },
        { type: 'thinking', thinking: 'NOT_VISIBLE_REASONING' },
      ],
      timestamp: 2 + index,
    })),
  ];
}

describe('delegated compaction of a long split turn', () => {
  it('includes every prefix row and carries the user goal into the final native Pi checkpoint', async () => {
    const { input } = fixture({
      firstKeptEntryId: 'keep-this-pi-entry',
      tokensBefore: 42_000,
      messagesToSummarize: [],
      previousSummary: 'Existing prior-turn checkpoint',
      turnPrefixMessages: longPrefix(),
      isSplitTurn: true,
      fileOps: {
        read: new Set(['inspected.ts']),
        edited: new Set(['edited.ts']),
        written: new Set(),
      },
    });
    input.compactFn = compact as unknown as typeof input.compactFn;
    const prompts: string[] = [];
    input.streamFn = (_model, context) => {
      const prompt = JSON.stringify(context);
      prompts.push(prompt);
      const answer = prompt.includes(originalGoal) ? `Checkpoint: ${originalGoal}` : 'Missing goal';
      const stream = createAssistantMessageEventStream();
      stream.push({
        type: 'done',
        reason: 'stop',
        message: {
          role: 'assistant',
          api: 'openai-completions',
          provider: 'openai',
          model: 'small',
          content: [{ type: 'text', text: answer }],
          usage: {
            input: 11,
            output: 2,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 13,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: 'stop',
          timestamp: 7,
        },
      });
      return stream;
    };

    const result = await runBudgetedDelegatedCompaction(input);
    expect(prompts.length).toBeGreaterThan(2);
    expect(prompts[0]).toContain(originalGoal);
    expect(prompts.at(-1)).toContain(`Checkpoint: ${originalGoal}`);
    expect(prompts.at(-1)).toContain('Original Request');
    expect(prompts.join('')).not.toContain('NOT_VISIBLE_REASONING');
    for (let index = 0; index < 6; index += 1) {
      const marker = `STEP_${index}_MARKER`;
      expect(prompts.filter((prompt) => prompt.includes(marker))).toHaveLength(1);
    }
    expect(result).toMatchObject({
      summary: expect.stringContaining(
        `Turn Context (split turn):**\n\nCheckpoint: ${originalGoal}`,
      ),
      firstKeptEntryId: 'keep-this-pi-entry',
      tokensBefore: 42_000,
      details: { readFiles: ['inspected.ts'], modifiedFiles: ['edited.ts'] },
      usage: { input: 11 * prompts.length, output: 2 * prompts.length },
    });
    expect((result as { summary: string }).summary).toContain('Existing prior-turn checkpoint');
  });

  it('refuses instead of clipping a user instruction that cannot fit', async () => {
    const { input, compactFn } = fixture({
      firstKeptEntryId: 'keep',
      messagesToSummarize: [],
      turnPrefixMessages: [
        { role: 'user', content: [{ type: 'text', text: originalGoal.repeat(2_000) }] },
      ],
      isSplitTurn: true,
    });
    await expect(runBudgetedDelegatedCompaction(input)).rejects.toThrow(
      /Turn prefix message cannot fit/,
    );
    expect(compactFn).not.toHaveBeenCalled();
  });

  it('does not submit the original cut after a blank intermediate summary', async () => {
    const { input, compactFn } = fixture({
      firstKeptEntryId: 'keep',
      messagesToSummarize: [],
      turnPrefixMessages: longPrefix(),
      isSplitTurn: true,
    });
    compactFn.mockImplementationOnce(async (preparation) => ({ summary: '  ', preparation }));
    await expect(runBudgetedDelegatedCompaction(input)).rejects.toThrow(
      /turn prefix batch did not produce/,
    );
    expect(compactFn).toHaveBeenCalledTimes(1);
  });

  it('refuses an unusable final result even when the delegate reports no usage', async () => {
    const { input, compactFn } = fixture({
      firstKeptEntryId: 'keep',
      messagesToSummarize: [],
      turnPrefixMessages: longPrefix(),
      isSplitTurn: true,
    });
    compactFn.mockImplementation(async (preparation) => ({
      summary: (preparation as { isSplitTurn: boolean }).isSplitTurn ? '' : 'Valid checkpoint',
      preparation,
    }));
    await expect(runBudgetedDelegatedCompaction(input)).rejects.toThrow(
      /Final delegated compaction did not produce/,
    );
    expect(compactFn.mock.calls.length).toBeGreaterThan(1);
  });

  it('stops after an aborted intermediate checkpoint', async () => {
    const { input, compactFn } = fixture({
      firstKeptEntryId: 'keep',
      messagesToSummarize: [],
      turnPrefixMessages: longPrefix(),
      isSplitTurn: true,
    });
    const abort = new AbortController();
    input.signal = abort.signal;
    compactFn.mockImplementationOnce(async (preparation) => {
      abort.abort();
      return { summary: 'must not commit', preparation };
    });
    await expect(runBudgetedDelegatedCompaction(input)).resolves.toBeUndefined();
    expect(compactFn).toHaveBeenCalledTimes(1);
  });
});
