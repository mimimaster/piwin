import { describe, expect, it } from 'vitest';
import { chatUiReducer, createInitialChatUiState, type ChatUiAction } from './chat-reducer.js';

describe('project trust confirmation', () => {
  const cases: { action: ChatUiAction; path: string | null; trusted: boolean }[] = [
    {
      action: { type: 'project/set', path: '/project', trusted: true },
      path: '/project',
      trusted: true,
    },
    {
      action: { type: 'project/set', path: '/project', trusted: false },
      path: '/project',
      trusted: false,
    },
    {
      action: { type: 'project/set', path: '/project', trusted: true, keepActiveSession: true },
      path: '/project',
      trusted: true,
    },
    {
      action: { type: 'project/set', path: '/project', trusted: false, keepActiveSession: true },
      path: '/project',
      trusted: false,
    },
    { action: { type: 'project/clear' }, path: null, trusted: false },
    { action: { type: 'project/clear', keepActiveSession: true }, path: null, trusted: false },
    { action: { type: 'project/trusted' }, path: '/cached', trusted: true },
  ];

  it.each(cases)('settles a pending cached project after $action', ({ action, path, trusted }) => {
    const state = {
      ...createInitialChatUiState(),
      projectPath: '/cached',
      projectTrustPending: true,
    };
    const updated = chatUiReducer(state, action);
    expect(updated).toMatchObject({
      projectPath: path,
      projectTrusted: trusted,
      projectTrustPending: false,
    });
  });
});

describe('project/scope transitions clear active telemetry', () => {
  function stateWithActiveTelemetry() {
    let state = chatUiReducer(createInitialChatUiState(), {
      type: 'context-telemetry/capability',
      supported: true,
    });
    state = chatUiReducer(state, { type: 'session/set', sessionId: 'session-1' });
    state = chatUiReducer(state, {
      type: 'context-telemetry/snapshot',
      source: 'live',
      snapshot: {
        sessionId: 'session-1',
        revision: 1,
        contextVersion: 1,
        contextBoundary: { activeLeafMessageId: 'm1' },
        phase: 'idle',
        occupancy: {
          kind: 'known',
          tokensUsed: 330_000,
          tokensLimit: 400_000,
          quality: 'measured',
          coverage: 'complete',
          basis: 'provider-usage',
          sampledAt: '2026-12-10T00:00:00.000Z',
        },
        responseEvidence: {
          currentRunHasResponse: false,
          historyHasDisplayableResponse: true,
        },
        updatedAt: '2026-12-10T00:00:00.000Z',
      },
    });
    state = chatUiReducer(state, {
      type: 'context-telemetry/last-request',
      sessionId: 'session-1',
      usage: {
        measurementId: 'meas-1',
        sessionId: 'session-1',
        messageId: 'm1',
        promptTokens: 330_000,
        completionTokens: 500,
        totalTokens: 330_500,
        durationMs: 8130,
        firstTokenMs: 3410,
        recordedAt: '2026-12-10T00:00:00.000Z',
      },
    });
    return {
      ...state,
      contextUsage: {
        sessionId: 'session-1',
        tokensUsed: 330_000,
        tokensLimit: 400_000,
        updatedAt: '2026-12-10T00:00:00.000Z',
        source: 'assistant-usage' as const,
      },
    };
  }

  it.each<ChatUiAction>([
    { type: 'project/set', path: '/other-project', trusted: true },
    { type: 'project/clear' },
    { type: 'scope/set', scope: { kind: 'project', projectPath: '/other-project' } },
  ])('clears contextTelemetry and contextUsage on $type', (action) => {
    const next = chatUiReducer(stateWithActiveTelemetry(), action);
    expect(next.contextUsage).toBeNull();
    expect(next.contextTelemetry.selectedSessionId).toBeNull();
    expect(next.contextTelemetry.displayed).toBeNull();
    expect(next.contextTelemetry.lastRequestUsage).toBeNull();
  });

  it('keeps contextTelemetry when keepActiveSession is true', () => {
    const next = chatUiReducer(stateWithActiveTelemetry(), {
      type: 'project/set',
      path: '/project',
      trusted: true,
      keepActiveSession: true,
    });
    expect(next.contextTelemetry.selectedSessionId).toBe('session-1');
    expect(next.contextTelemetry.displayed).not.toBeNull();
  });
});
