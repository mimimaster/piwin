import { describe, expect, it, vi } from 'vitest';
import type { SessionHandle, SessionIndexRecord } from '@piwin/contracts';
import { createProductShellSession } from '../product-shell-session.js';
import { compactTranscriptSnapshot, handleCompactionCommand } from './compaction-live.js';
import { createPromptContext, createSilentSessionHandle } from './session-live-test-context.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fixture() {
  const session = {
    ...createSilentSessionHandle(),
    compact: vi.fn(async () => ({ ok: true, summary: 'native summary' })),
    abortCompaction: vi.fn(),
  };
  const { context } = createPromptContext(session);
  const sessionId = session.id;
  context.recordCompactionBoundary = vi.fn(async () => undefined);
  context.releaseSessionBody = vi.fn();
  const compact = () =>
    handleCompactionCommand({ type: 'session/compact', sessionId }, 'a', context);
  // Host command contexts are reconstructed for each request; the registry is shared.
  const abort = () =>
    handleCompactionCommand({ type: 'session/compact-abort', sessionId }, 'b', { ...context });
  return { session, context, compact, abort };
}

describe('live compaction cancellation', () => {
  it('remembers a cold abort before the session exists and permits a subsequent compact', async () => {
    const { session, context, compact, abort } = fixture();
    context.sessions.clear();
    const wake = deferred<SessionHandle>();
    context.ensureLiveSession = () => wake.promise;
    const task = compact();
    expect(await abort()).toMatchObject({ success: true });
    wake.resolve(session);
    expect(await task).toMatchObject({ success: false, error: 'Compaction cancelled' });
    expect(session.compact).not.toHaveBeenCalled();
    expect(context.recordCompactionBoundary).not.toHaveBeenCalled();
    expect(context.releaseSessionBody).toHaveBeenCalledOnce();
    expect(context.compactionOperations.size).toBe(0);
    expect(await compact()).toMatchObject({ success: true, data: { ok: true } });
    expect(session.compact).toHaveBeenCalledOnce();
  });

  it('does not start compact if cancellation arrives during the cold seed rebuild', async () => {
    const { session, context, compact, abort } = fixture();
    const rebuilding = deferred<void>();
    const replacement = deferred<SessionHandle>();
    context.needsProductHistoryInjection = () => true;
    context.withTranscriptStore = async (_id, fn) =>
      fn({
        buildHistoryWindow: async () => [
          { role: 'user', text: 'hello' },
          { role: 'assistant', text: 'greetings' },
        ],
      } as never);
    context.reactivateWithSeedMessages = () => {
      rebuilding.resolve();
      return replacement.promise;
    };
    const task = compact();
    await rebuilding.promise;
    await abort();
    replacement.resolve(session);
    expect(await task).toMatchObject({ success: false, error: 'Compaction cancelled' });
    expect(session.compact).not.toHaveBeenCalled();
    expect(context.recordCompactionBoundary).not.toHaveBeenCalled();
    expect(session.abortCompaction).not.toHaveBeenCalled();
  });

  it('does not let a concurrent export claim the live abort target or erase a committed result', async () => {
    const { session, context, compact, abort } = fixture();
    const started = deferred<void>();
    const committed = deferred<{ ok: boolean; summary: string }>();
    session.compact.mockImplementation(() => {
      started.resolve();
      return committed.promise;
    });
    const task = compact();
    await started.promise;
    const exportAttempt = await handleCompactionCommand(
      { type: 'session/compact-export', sessionId: session.id },
      'c',
      context,
    );
    expect(exportAttempt).toMatchObject({
      success: false,
      error: expect.stringMatching(/compaction-active/),
    });
    await abort();
    expect(session.abortCompaction).toHaveBeenCalledOnce();
    committed.resolve({ ok: true, summary: 'native result already committed' });
    expect(await task).toMatchObject({ success: true, data: { ok: true } });
    expect(context.recordCompactionBoundary).toHaveBeenCalledOnce();
  });

  it('does not send a snapshot abort to the live source during snapshot preparation', async () => {
    const { session, context, compact, abort } = fixture();
    const history = deferred<never[]>();
    context.withTranscriptStore = async (_id, fn) =>
      fn({
        buildHistoryWindow: () => history.promise,
      } as never);
    const snapshot = compactTranscriptSnapshot(context, { id: session.id } as SessionIndexRecord);
    expect(await compact()).toMatchObject({ success: false, error: 'session-busy: body-job' });
    await abort();
    history.resolve([]);
    expect(await snapshot).toMatchObject({ ok: false, message: 'Compaction cancelled' });
    expect(session.abortCompaction).not.toHaveBeenCalled();
    expect(context.compactionOperations.size).toBe(0);
  });

  it('cancels inside a lazy product shell without poisoning the next request', async () => {
    const { session } = fixture();
    const wake = deferred<SessionHandle>();
    const shell = createProductShellSession({
      sessionId: session.id,
      projectPath: '',
      createLiveSession: () => wake.promise,
    });
    const first = shell.compact!();
    shell.abortCompaction!();
    wake.resolve(session);
    expect(await first).toMatchObject({ ok: false, message: 'Compaction cancelled' });
    expect(session.compact).not.toHaveBeenCalled();
    expect(await shell.compact!()).toMatchObject({ ok: true });
  });
});
