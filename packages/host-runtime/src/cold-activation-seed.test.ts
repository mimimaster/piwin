import { createHash } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openSessionTranscriptStore, type SessionTranscriptStore } from '@piwin/session';
import { buildColdActivationSeedOptions } from './cold-activation-seed.js';

async function openStore(label: string): Promise<SessionTranscriptStore> {
  const rootDir = await mkdtemp(join(tmpdir(), `piwin-cold-seed-${label}-`));
  return openSessionTranscriptStore({
    dbPath: join(rootDir, 'transcript.sqlite3'),
    sessionId: `session-${label}`,
    projectPath: '/project',
  });
}

async function appendRow(
  store: SessionTranscriptStore,
  id: string,
  role: 'user' | 'assistant',
  text: string,
): Promise<void> {
  const result = await store.appendMessage({
    id,
    runtimeGenerationId: 'gen-1',
    backendMessageId: `backend-${id}`,
    role,
    text,
    status: 'done',
    createdAt: new Date().toISOString(),
  });
  expect(result.ok).toBe(true);
}

describe('buildColdActivationSeedOptions', () => {
  it('returns replay seed options when native entries exist', async () => {
    const store = await openStore('native');
    await appendRow(store, 'u1', 'user', 'question');
    await appendRow(store, 'a1', 'assistant', 'answer');
    await store.appendNativeEntries('a1', [
      {
        ordinal: 0,
        entry: { format: 'pi-message-v1', payload: '{"role":"assistant"}', byteLength: 20 },
      },
    ]);

    const options = await buildColdActivationSeedOptions(store);
    expect(options).toBeDefined();
    expect(options?.seedMode).toBe('replay');
    expect(options?.seedMessages).toHaveLength(2);
    expect(options?.seedMessages?.[1]?.native).toHaveLength(1);
    store.close();
  });

  it('returns undefined when no row has native entries', async () => {
    const store = await openStore('text-only');
    await appendRow(store, 'u1', 'user', 'question');
    await appendRow(store, 'a1', 'assistant', 'answer');

    expect(await buildColdActivationSeedOptions(store)).toBeUndefined();
    store.close();
  });

  it('excludes the current prompt user row from the seed', async () => {
    const store = await openStore('exclude');
    await appendRow(store, 'a1', 'assistant', 'earlier answer');
    await store.appendNativeEntries('a1', [
      {
        ordinal: 0,
        entry: { format: 'pi-message-v1', payload: '{"role":"assistant"}', byteLength: 20 },
      },
    ]);
    await appendRow(store, 'user-current', 'user', 'the prompt being sent right now');

    const options = await buildColdActivationSeedOptions(store, 'user-current');
    expect(options?.seedMessages?.some((seed) => seed.text.includes('right now'))).toBe(false);
    store.close();
  });

  it('replays a durable compaction summary and only the active tail after its anchor', async () => {
    const store = await openStore('compacted');
    await appendRow(store, 'u1', 'user', 'old question');
    await appendRow(store, 'a1', 'assistant', 'old answer');
    await store.recordCompaction({
      compactionId: 'compact-1',
      retainedRowKeys: [],
      anchorMessageId: 'a1',
      summary: 'The earlier implementation is complete; keep the open follow-up.',
      tokensBefore: 90_000,
      tokensAfter: 4_000,
      createdAt: new Date().toISOString(),
    });
    await appendRow(store, 'u2', 'user', 'follow-up question');
    await appendRow(store, 'a2', 'assistant', 'follow-up answer');
    await store.appendNativeEntries('a2', [
      {
        ordinal: 0,
        entry: { format: 'pi-message-v1', payload: '{"role":"assistant"}', byteLength: 20 },
      },
    ]);

    const options = await buildColdActivationSeedOptions(store);
    expect(options?.compactionSeed).toEqual({
      summary: 'The earlier implementation is complete; keep the open follow-up.',
      tokensBefore: 90_000,
    });
    expect(options?.seedMessages?.map((seed) => seed.text)).toEqual([
      'follow-up question',
      'follow-up answer',
    ]);
    store.close();
  });

  it('anchors a tail window that opens mid tool loop to its owning user row', async () => {
    const store = await openStore('mid-turn-tail');
    await appendRow(store, 'u1', 'user', 'investigate the usage page');
    // One long tool loop: more assistant steps than the cold tail keeps.
    for (let step = 0; step < 120; step += 1) {
      const id = `a${step}`;
      await appendRow(store, id, 'assistant', '');
      await store.appendNativeEntries(id, [
        {
          ordinal: 0,
          entry: { format: 'pi-message-v1', payload: '{"role":"assistant"}', byteLength: 20 },
        },
      ]);
    }

    const options = await buildColdActivationSeedOptions(store);
    const seeds = options?.seedMessages ?? [];
    expect(seeds[0]).toMatchObject({ role: 'user', text: 'investigate the usage page' });
    expect(seeds[0]?.native).toBeUndefined();
    expect(seeds.slice(1).every((seed) => seed.native !== undefined)).toBe(true);
    store.close();
  });
});

describe('replay across the native compaction cut', () => {
  const call = JSON.stringify({
    role: 'assistant',
    content: [{ type: 'toolCall', id: 't1', name: 'read', arguments: {} }],
  });
  const result = JSON.stringify({
    role: 'toolResult',
    toolName: 'read',
    toolCallId: 't1',
    content: [{ type: 'text', text: 'TOOL_EVIDENCE_X' }],
    isError: false,
  });
  const done = JSON.stringify({ role: 'assistant', content: [{ type: 'text', text: 'done' }] });
  const key = (text: string) => createHash('sha256').update(text).digest('hex');
  async function native(store: SessionTranscriptStore, id: string, ...payloads: string[]) {
    await store.appendNativeEntries(
      id,
      payloads.map((payload, ordinal) => ({
        ordinal,
        entry: { format: 'pi-message-v1' as const, payload, byteLength: payload.length },
      })),
    );
  }
  const base = {
    summary: 'OLD_TASK_ONLY',
    compactionId: 'c1',
    anchorMessageId: 'a2',
    createdAt: new Date().toISOString(),
  };

  it('keeps the unsummarized active suffix and native tool pairs once, excluding a current prompt', async () => {
    const store = await openStore('retained-native');
    await appendRow(store, 'u1', 'user', 'already summarized');
    await appendRow(store, 'a1', 'assistant', 'done');
    await native(store, 'a1', done);
    await appendRow(store, 'u2', 'user', 'DO_NOT_MODIFY_X');
    await appendRow(store, 'step', 'assistant', '');
    await native(store, 'step', call, result);
    await appendRow(store, 'a2', 'assistant', 'done');
    await native(store, 'a2', done);
    await store.recordCompaction({
      ...base,
      firstKeptEntryId: 'native-not-product',
      retainedRowKeys: ['u', key(call), key(done)],
    });
    await appendRow(store, 'u3', 'user', 'follow up');
    await appendRow(store, 'a3', 'assistant', 'done');
    await native(store, 'a3', done);
    await appendRow(store, 'now', 'user', 'do not inject me');
    const options = await buildColdActivationSeedOptions(store, 'now');
    expect(options?.compactionSeed?.summary).toBe(base.summary);
    expect(options?.seedMessages?.map((seed) => seed.text)).toEqual([
      'DO_NOT_MODIFY_X',
      '',
      'done',
      'follow up',
      'done',
    ]);
    expect(options?.seedMessages?.[1]?.native?.map((e) => e.payload)).toEqual([call, result]);
    await store.rebaseActiveLeaf('a1');
    await appendRow(store, 'branch', 'user', 'other branch');
    const other = await buildColdActivationSeedOptions(store);
    expect(other?.compactionSeed).toBeUndefined();
    expect(other?.seedMessages?.map((seed) => seed.text)).toEqual([
      'already summarized',
      'done',
      'other branch',
    ]);
    store.close();
  });

  it('cold replays the user and visible answer when an atomic native group is oversized', async () => {
    const store = await openStore('compacted-oversized-group');
    try {
      await appendRow(store, 'old', 'user', 'already summarized');
      await appendRow(store, 'u2', 'user', 'DO_NOT_MODIFY_X');
      await appendRow(store, 'a2', 'assistant', 'VISIBLE_AFTER_SUMMARY');
      const hugeResult = (id: string) =>
        JSON.stringify({
          role: 'toolResult',
          toolCallId: id,
          toolName: 'read',
          content: [{ type: 'text', text: 'x'.repeat(205_000) }],
          isError: false,
        });
      const twoCalls = JSON.stringify({
        role: 'assistant',
        content: ['t1', 't2'].map((id) => ({ type: 'toolCall', id, name: 'read', arguments: {} })),
      });
      await native(store, 'a2', twoCalls, hugeResult('t1'), hugeResult('t2'));
      await store.recordCompaction({ ...base, retainedRowKeys: ['u', key(twoCalls)] });

      const options = await buildColdActivationSeedOptions(store);
      expect(options?.compactionSeed?.summary).toBe(base.summary);
      expect(options?.seedMessages?.map((seed) => seed.text)).toEqual([
        'DO_NOT_MODIFY_X',
        'VISIBLE_AFTER_SUMMARY',
      ]);
      expect(options?.seedMessages?.every((seed) => seed.native === undefined)).toBe(true);
    } finally {
      store.close();
    }
  });

  it('retains the owner of a post-compaction long tool loop, not the user before it', async () => {
    const store = await openStore('compacted-owner');
    await appendRow(store, 'u2', 'user', 'not the current request');
    await appendRow(store, 'a2', 'assistant', 'done');
    await store.recordCompaction({ ...base, retainedRowKeys: [] });
    await appendRow(store, 'u3', 'user', 'NEW_TASK_X');
    for (let i = 0; i < 120; i++) await appendRow(store, 'step' + i, 'assistant', 'progress' + i);
    const seeds = (await buildColdActivationSeedOptions(store))?.seedMessages;
    expect(seeds).toHaveLength(101);
    expect(seeds?.[0]?.text).toBe('NEW_TASK_X');
    expect(seeds?.[1]?.text).toBe('progress20');
    store.close();
  });

  it('keeps the retained owner even when a tool loop straddles the boundary and fills the window', async () => {
    const store = await openStore('straddling-owner');
    await appendRow(store, 'u2', 'user', 'kept across both windows');
    await appendRow(store, 'a2', 'assistant', 'done');
    await native(store, 'a2', done);
    await store.recordCompaction({ ...base, retainedRowKeys: ['u', key(done)] });
    for (let i = 0; i < 100; i++) await appendRow(store, 'step' + i, 'assistant', 'progress' + i);
    const seeds = (await buildColdActivationSeedOptions(store))?.seedMessages;
    expect(seeds?.[0]?.text).toBe('kept across both windows');
    expect(seeds).toHaveLength(101);
    store.close();
  });

  it('recovers only the active last turn when legacy or unmatchable keys lack a usable cut', async () => {
    const store = await openStore('compacted-legacy');
    await appendRow(store, 'u1', 'user', 'should not reappear');
    await appendRow(store, 'a1', 'assistant', 'old');
    await appendRow(store, 'u2', 'user', 'active last turn');
    await appendRow(store, 'a2', 'assistant', '');
    await native(store, 'a2', call, result);
    for (const retainedRowKeys of [undefined, ['u', 'b'.repeat(64)]]) {
      await store.recordCompaction({ ...base, ...(retainedRowKeys ? { retainedRowKeys } : {}) });
      const seeds = (await buildColdActivationSeedOptions(store))?.seedMessages;
      expect(seeds?.map((seed) => seed.text)).toEqual(['active last turn', '']);
      expect(seeds?.[1]?.native?.map((entry) => entry.payload)).toEqual([call, result]);
    }
    store.close();
  });

  it('does not lose or duplicate the user leaf recorded before pre-run auto-compaction', async () => {
    const store = await openStore('compacted-pre-run');
    await appendRow(store, 'u2', 'user', 'kept');
    await appendRow(store, 'a2', 'assistant', 'done');
    await native(store, 'a2', done);
    await appendRow(store, 'u3', 'user', 'pending');
    await store.recordCompaction({
      ...base,
      anchorMessageId: 'u3',
      retainedRowKeys: ['u', key(done)],
    });
    expect(
      (await buildColdActivationSeedOptions(store, 'u3'))?.seedMessages?.map((s) => s.text),
    ).toEqual(['kept', 'done']);
    expect((await buildColdActivationSeedOptions(store))?.seedMessages?.map((s) => s.text)).toEqual(
      ['kept', 'done', 'pending'],
    );
    store.close();
  });
});
