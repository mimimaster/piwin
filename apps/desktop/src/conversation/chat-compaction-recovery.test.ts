import { describe, expect, it } from 'vitest';
import {
  makeContextSnapshot,
  makeKnownOccupancy,
  makeLastRequest,
} from '../context/context-telemetry-test-fixtures';
import { selectContextRingView } from '../context/context-telemetry-selector';
import { chatUiReducer, createInitialChatUiState, type ChatUiState } from './chat-reducer';
import { makeRun } from './chat-reducer-test-harness';

const snapshot = makeContextSnapshot({
  sessionId: 's1',
  revision: 5,
  contextVersion: 3,
  phase: 'streaming',
  responseEvidence: { currentRunHasResponse: true, historyHasDisplayableResponse: true },
  occupancy: makeKnownOccupancy({ tokensUsed: 355000, tokensLimit: 400000 }),
});
const end = {
  type: 'compaction/end',
  operationId: 'op',
  reason: 'threshold',
  runId: 'r',
  ok: true,
  tokensBefore: 387000,
  tokensAfter: 65000,
} as const;
const updated = {
  ...snapshot,
  revision: 7,
  contextVersion: 4,
  phase: 'idle' as const,
  contextBoundary: { activeLeafMessageId: 'a', compactionBoundary: 'compact:387000:65000' },
  occupancy: makeKnownOccupancy({ tokensUsed: 65000, tokensLimit: 400000, quality: 'estimated' }),
};
function live(): ChatUiState {
  let state = chatUiReducer(createInitialChatUiState(), { type: 'session/set', sessionId: 's1' });
  state = chatUiReducer(state, { type: 'context-telemetry/capability', supported: true });
  state = chatUiReducer(state, { type: 'context-telemetry/snapshot', snapshot });
  state = chatUiReducer(state, {
    type: 'context-telemetry/last-request',
    sessionId: 's1',
    usage: makeLastRequest({ sessionId: 's1', cacheReadTokens: 281000 }),
  });
  state = chatUiReducer(state, { type: 'run/updated', run: makeRun('r', { revision: 4 }) });
  state = chatUiReducer(state, {
    type: 'event',
    sessionId: 's1',
    event: { type: 'message/start', role: 'assistant', messageId: 'a', runId: 'r' },
  });
  state = chatUiReducer(state, {
    type: 'event',
    sessionId: 's1',
    event: {
      type: 'tool/start',
      toolCallId: 'shell-1',
      toolName: 'bash',
      runId: 'r',
      responseMessageId: 'a',
    },
  });
  return chatUiReducer(state, {
    type: 'event',
    sessionId: 's1',
    event: { type: 'compaction/start', operationId: 'op', runId: 'r', reason: 'threshold' },
  });
}
const ring = (state: ChatUiState) =>
  selectContextRingView({
    telemetry: state.contextTelemetry,
    locale: 'zh-CN',
    compacting: state.compacting,
    selectedModelContextWindow: 400000,
  });
const finish = (state: ChatUiState) =>
  chatUiReducer(state, { type: 'event', sessionId: 's1', event: end });

describe('compaction, telemetry and tool terminal delivery are independent', () => {
  it('hides pre-boundary fill, not a running tool, until a new Host measurement', () => {
    let state = finish(live());
    expect(state.compactionActivity?.phase).toBe('succeeded');
    expect(state.messages[0]?.tools[0]?.status).toBe('running');
    expect(ring(state)).toMatchObject({
      visible: true,
      numericHidden: true,
      phase: 'compacted-pending',
    });
    expect(ring(state).tokensUsed).toBeUndefined();
    expect(ring(state).lastRequest?.cacheReadTokens).toBe(281000);
    state = chatUiReducer(state, {
      type: 'context-telemetry/snapshot',
      snapshot: { ...snapshot, revision: 6, phase: 'compacting' },
    });
    expect(ring(state).compacting).toBe(false);
    expect(ring(state).tokensUsed).toBeUndefined();
    state = chatUiReducer(state, { type: 'context-telemetry/snapshot', snapshot: updated });
    expect(ring(state)).toMatchObject({ tokensUsed: 65000, percentText: 16, quality: 'estimated' });
    const after = chatUiReducer(state, { type: 'context-telemetry/snapshot', snapshot });
    expect(ring(after).tokensUsed).toBe(65000);
  });

  it('does not overwrite or hide a measured post-boundary value received before the event', () => {
    const state = chatUiReducer(live(), {
      type: 'context-telemetry/snapshot',
      snapshot: {
        ...updated,
        occupancy: makeKnownOccupancy({ tokensUsed: 355000, tokensLimit: 400000 }),
      },
    });
    expect(ring(finish(state))).toMatchObject({
      tokensUsed: 355000,
      percentText: 89,
      quality: 'measured',
    });
  });

  it('keeps the wait on warm return but not in an unrelated session', () => {
    let state = chatUiReducer(finish(live()), { type: 'session/set', sessionId: 's2' });
    expect(state.contextTelemetry.compactionGap).toBeUndefined();
    state = chatUiReducer(state, { type: 'session/set', sessionId: 's1' });
    expect(ring(state).tokensUsed).toBeUndefined();
    expect(ring(state).phase).toBe('compacted-pending');
  });

  it('does not mask occupancy for failed, cancelled, no-op, or stale operations', () => {
    for (const fields of [
      { ok: false },
      { aborted: true, ok: false },
      { noOp: true },
      { operationId: 'old' },
    ]) {
      const state = chatUiReducer(live(), {
        type: 'event',
        sessionId: 's1',
        event: { ...end, ...fields },
      });
      expect(state.contextTelemetry.compactionGap).toBeUndefined();
      expect(ring(state).tokensUsed).toBe(355000);
    }
  });

  it('only closes the matching dangling shell card; a late result remains authoritative', () => {
    let state = finish(live());
    const message = state.messages[0]!;
    const bash = message.tools[0]!;
    state = {
      ...state,
      messages: [
        {
          ...message,
          tools: [
            { ...bash, output: 'partial output' },
            { ...bash, runId: 'other' },
            { ...bash, toolName: 'read' },
            { ...bash, status: 'done' },
          ],
        },
      ],
    };
    const done = makeRun('r', { status: 'completed', revision: 5 });
    const stale = chatUiReducer(state, { type: 'run/terminal', run: { ...done, revision: 3 } });
    expect(stale.messages[0]?.tools[0]?.status).toBe('running');
    state = chatUiReducer(state, { type: 'run/terminal', run: done });
    expect(state.messages[0]?.tools.map((tool) => tool.status)).toEqual([
      'error',
      'running',
      'running',
      'done',
    ]);
    expect(state.messages[0]?.tools[0]).toMatchObject({
      missingResult: 'unconfirmed',
      output: 'partial output',
    });
    state = chatUiReducer(state, {
      type: 'event',
      sessionId: 's1',
      event: {
        type: 'tool/end',
        toolCallId: 'shell-1',
        responseMessageId: 'a',
        runId: 'r',
        isError: false,
      },
    });
    expect(state.messages[0]?.tools[0]?.status).toBe('done');
    expect(state.messages[0]?.tools[0]?.missingResult).toBeUndefined();
  });

  it('distinguishes interrupted turns from a missing result on a completed turn', () => {
    const state = chatUiReducer(finish(live()), {
      type: 'run/terminal',
      run: makeRun('r', { status: 'cancelled', revision: 5 }),
    });
    expect(state.messages[0]?.tools[0]?.missingResult).toBe('interrupted');
  });
});
