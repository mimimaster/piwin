import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { openSessionTranscriptStore, type SessionTranscriptStore } from './transcript-store.js';

async function openStore(label: string): Promise<SessionTranscriptStore> {
  const root = await mkdtemp(join(tmpdir(), `piwin-compaction-store-${label}-`));
  return openSessionTranscriptStore({
    dbPath: join(root, 'transcript.sqlite3'),
    sessionId: `session-${label}`,
    projectPath: '/project',
  });
}

async function appendMessage(
  store: SessionTranscriptStore,
  id: string,
  role: 'user' | 'assistant',
): Promise<void> {
  const result = await store.appendMessage({
    id,
    runtimeGenerationId: 'generation-1',
    backendMessageId: `backend-${id}`,
    role,
    text: id,
    status: 'done',
    createdAt: `2026-09-01T00:00:0${id.length}.000Z`,
  });
  expect(result.ok).toBe(true);
}

describe('transcript compaction boundaries', () => {
  it('upgrades the old table in place, retaining summaries and distinguishing an empty tail', async () => {
    const root = await mkdtemp(join(tmpdir(), 'piwin-compact-migration-'));
    const dbPath = join(root, 'transcript.sqlite3');
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`CREATE TABLE session_compaction(
      compaction_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, anchor_message_id TEXT,
      first_kept_entry_id TEXT, summary TEXT NOT NULL, tokens_before INTEGER, tokens_after INTEGER,
      runtime_generation_id TEXT, created_at TEXT NOT NULL);
      INSERT INTO session_compaction(compaction_id, session_id, summary, created_at)
      VALUES ('c-old', 'legacy', 'old', '2026-01-01T00:00:00.000Z');`);
    legacy.close();
    const opts = { dbPath, sessionId: 'legacy', projectPath: '/project' };
    const store = await openSessionTranscriptStore(opts);
    const old = await store.readLatestCompaction();
    expect(old?.summary).toBe('old');
    expect(old?.retainedRowKeys).toBeUndefined();
    await store.recordCompaction({
      compactionId: 'c-new',
      summary: 'new',
      anchorMessageId: null,
      retainedRowKeys: [],
      createdAt: '2026-01-02T00:00:00.000Z',
    });
    store.close();
    const reopened = await openSessionTranscriptStore(opts);
    expect((await reopened.readLatestCompaction())?.retainedRowKeys).toEqual([]);
    reopened.close();
  });

  it('stores and reads the newest boundary on the active path', async () => {
    const store = await openStore('roundtrip');
    await appendMessage(store, 'u1', 'user');
    await appendMessage(store, 'a1', 'assistant');
    await store.recordCompaction({
      compactionId: 'compact-1',
      anchorMessageId: 'a1',
      summary: 'Keep the selected implementation and its tests.',
      firstKeptEntryId: 'pi-entry-4',
      tokensBefore: 90_000,
      tokensAfter: 4_000,
      runtimeGenerationId: 'generation-1',
      createdAt: '2026-09-01T00:01:00.000Z',
    });

    await expect(store.readLatestCompaction()).resolves.toMatchObject({
      compactionId: 'compact-1',
      sessionId: 'session-roundtrip',
      anchorMessageId: 'a1',
      summary: 'Keep the selected implementation and its tests.',
      firstKeptEntryId: 'pi-entry-4',
      tokensBefore: 90_000,
      tokensAfter: 4_000,
    });
    store.close();
  });

  it('does not return a boundary whose anchor is on an abandoned branch', async () => {
    const store = await openStore('active-path');
    await appendMessage(store, 'u1', 'user');
    await appendMessage(store, 'a1', 'assistant');
    await appendMessage(store, 'u2', 'user');
    await store.recordCompaction({
      compactionId: 'compact-abandoned',
      anchorMessageId: 'u2',
      summary: 'abandoned summary',
      createdAt: '2026-09-01T00:02:00.000Z',
    });
    await store.rebaseActiveLeaf('a1');
    await appendMessage(store, 'u2-alt', 'user');

    await expect(store.readLatestCompaction()).resolves.toBeUndefined();
    store.close();
  });

  it('bounds historical reads to the selected message on the active path', async () => {
    const store = await openStore('historical-cut');
    try {
      await appendMessage(store, 'before', 'assistant');
      await appendMessage(store, 'old', 'assistant');
      await appendMessage(store, 'abandoned', 'assistant');
      await store.rebaseActiveLeaf('old');
      await appendMessage(store, 'selected', 'assistant');
      await appendMessage(store, 'new', 'assistant');

      // The sibling anchor has a sequence less than the selected message,
      // but it is not an ancestor. A newer unanchored record likewise cannot
      // prove that its summary is safe to replay into the historical prefix.
      for (const [anchorMessageId, id, minute] of [
        ['old', 'c-old', '01'],
        ['new', 'c-new', '02'],
        ['abandoned', 'c-abandoned', '03'],
        [null, 'c-unanchored', '04'],
      ] as const) {
        await store.recordCompaction({
          compactionId: id,
          anchorMessageId,
          summary: id,
          createdAt: `2026-09-01T00:${minute}:00.000Z`,
        });
      }

      await expect(store.readLatestCompaction()).resolves.toMatchObject({
        compactionId: 'c-unanchored',
      });
      await expect(store.readLatestCompaction('before')).resolves.toBeUndefined();
      await expect(store.readLatestCompaction('old')).resolves.toMatchObject({
        compactionId: 'c-old',
      });
      await expect(store.readLatestCompaction('selected')).resolves.toMatchObject({
        compactionId: 'c-old',
      });
      await expect(store.readLatestCompaction('new')).resolves.toMatchObject({
        compactionId: 'c-new',
      });
      await expect(store.readLatestCompaction('abandoned')).resolves.toBeUndefined();
      await expect(store.readLatestCompaction('missing')).resolves.toBeUndefined();
    } finally {
      store.close();
    }
  });

  it('deduplicates the explicit command and recorder observing one result', async () => {
    const store = await openStore('dedupe');
    await appendMessage(store, 'a1', 'assistant');
    const input = {
      anchorMessageId: 'a1',
      summary: 'same summary',
      tokensBefore: 10,
      tokensAfter: 3,
      createdAt: '2026-09-01T00:03:00.000Z',
    };
    await store.recordCompaction({ compactionId: 'explicit', ...input });
    await store.recordCompaction({ compactionId: 'event', ...input });

    await expect(store.readLatestCompaction()).resolves.toMatchObject({
      compactionId: 'explicit',
    });
    store.close();
  });

  it('merges optional evidence when the command and recorder disagree on fields', async () => {
    const store = await openStore('dedupe-partial');
    await appendMessage(store, 'a1', 'assistant');
    await store.recordCompaction({
      compactionId: 'explicit-partial',
      anchorMessageId: 'a1',
      summary: 'same summary',
      tokensBefore: 10,
      createdAt: '2026-09-01T00:03:00.000Z',
    });
    await store.recordCompaction({
      compactionId: 'event-partial',
      anchorMessageId: 'a1',
      summary: 'same summary',
      firstKeptEntryId: 'entry-3',
      retainedRowKeys: ['u', 'a'.repeat(64)],
      tokensAfter: 3,
      runtimeGenerationId: 'generation-1',
      createdAt: '2026-09-01T00:03:00.001Z',
    });

    await expect(store.readLatestCompaction()).resolves.toMatchObject({
      compactionId: 'explicit-partial',
      firstKeptEntryId: 'entry-3',
      retainedRowKeys: ['u', 'a'.repeat(64)],
      tokensBefore: 10,
      tokensAfter: 3,
      runtimeGenerationId: 'generation-1',
    });
    store.close();
  });
});
