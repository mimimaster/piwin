// @vitest-environment happy-dom
import { act, useReducer, useState, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  chatUiReducer,
  createInitialChatUiState,
  type ChatMessageUi,
} from '../conversation/chat-reducer.js';
import {
  sessionRenderResourceKey,
  sessionRenderResources,
} from '../session/session-render-resources.js';
import {
  installSessionIdleReclaim,
  resetSessionIdleReclaimForTests,
} from '../notes/session-idle-reclaim.js';
import {
  HIDDEN_PANE_COLD_PARK_MS,
  useHiddenPaneColdPark,
} from './use-hidden-pane-cold-park.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function makeMessage(id: string, text: string): ChatMessageUi {
  return {
    id,
    role: 'assistant',
    text,
    thinking: '',
    tools: [],
    attachments: [],
    status: 'done',
  };
}

function PaneHarness(props: {
  sessionId: string;
  hostKey: string;
  busy?: boolean;
  onRestore: () => void;
}): ReactElement {
  const [state, dispatch] = useReducer(chatUiReducer, props.sessionId, (sessionId) => {
    let init = chatUiReducer(createInitialChatUiState(), {
      type: 'session/set',
      sessionId,
    });
    init = {
      ...init,
      messages: [makeMessage('m1', 'heavy transcript body')],
      runRecordsById: {
        r1: {
          runId: 'r1',
          phaseHistory: [],
          startedAt: 1,
          endedAt: 2,
        },
      },
      streaming: props.busy === true,
    };
    return init;
  });
  const [draft] = useState('unsent user draft text');

  useHiddenPaneColdPark({
    hostKey: props.hostKey,
    sessionId: props.sessionId,
    hasResidentPayload:
      state.messages.length > 0 || Object.keys(state.runRecordsById).length > 0,
    isBusy: props.busy === true || state.streaming || state.activeRunId !== null,
    dispatch,
    onRestoreNeeded: props.onRestore,
  });

  return (
    <div
      data-testid="pane-harness"
      data-message-count={state.messages.length}
      data-run-count={Object.keys(state.runRecordsById).length}
      data-draft={draft}
    />
  );
}

describe('useHiddenPaneColdPark', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let uninstallReclaim: (() => void) | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    sessionRenderResources.reset();
    resetSessionIdleReclaimForTests();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    uninstallReclaim?.();
    uninstallReclaim = null;
    sessionRenderResources.reset();
    resetSessionIdleReclaimForTests();
    vi.useRealTimers();
  });

  it('cold-parks hidden pane transcript at 5 min while preserving composer draft, and restores on visibility', async () => {
    const purgeNative = vi.fn(async () => undefined);
    uninstallReclaim = installSessionIdleReclaim({
      purgeNative,
      scheduleIdle: (task) => {
        task();
        return () => undefined;
      },
    });
    const onRestore = vi.fn();
    const hostKey = 'local';
    const sessionKey = sessionRenderResourceKey(hostKey, 'sess-hidden');

    sessionRenderResources.setVisible([sessionKey]);
    await act(async () => {
      root.render(
        <PaneHarness sessionId="sess-hidden" hostKey={hostKey} onRestore={onRestore} />,
      );
    });

    const node = container.querySelector('[data-testid="pane-harness"]');
    expect(node?.getAttribute('data-message-count')).toBe('1');
    expect(node?.getAttribute('data-run-count')).toBe('1');
    expect(node?.getAttribute('data-draft')).toBe('unsent user draft text');

    // Switch away so the pane becomes hidden.
    await act(async () => {
      sessionRenderResources.setVisible([sessionRenderResourceKey(hostKey, 'sess-other')]);
    });

    // At 4 minutes, messages remain warm.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4 * 60 * 1000);
    });
    expect(node?.getAttribute('data-message-count')).toBe('1');
    expect(purgeNative).not.toHaveBeenCalled();

    // At 5 minutes, heavy transcript state is cold-parked, draft survives, and purge fires.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HIDDEN_PANE_COLD_PARK_MS - 4 * 60 * 1000);
    });
    expect(node?.getAttribute('data-message-count')).toBe('0');
    expect(node?.getAttribute('data-run-count')).toBe('0');
    expect(node?.getAttribute('data-draft')).toBe('unsent user draft text');
    expect(purgeNative).toHaveBeenCalledTimes(1);
    expect(onRestore).not.toHaveBeenCalled();

    // Returning to the pane triggers restore without losing the draft.
    await act(async () => {
      sessionRenderResources.setVisible([sessionKey]);
    });
    expect(onRestore).toHaveBeenCalledTimes(1);
    expect(node?.getAttribute('data-draft')).toBe('unsent user draft text');
  });

  it('does not cold-park a hidden pane while it is busy streaming', async () => {
    const onRestore = vi.fn();
    const hostKey = 'local';

    sessionRenderResources.setVisible([sessionRenderResourceKey(hostKey, 'sess-other')]);
    await act(async () => {
      root.render(
        <PaneHarness sessionId="sess-busy" hostKey={hostKey} busy onRestore={onRestore} />,
      );
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(HIDDEN_PANE_COLD_PARK_MS + 60_000);
    });

    const node = container.querySelector('[data-testid="pane-harness"]');
    expect(node?.getAttribute('data-message-count')).toBe('1');
    expect(onRestore).not.toHaveBeenCalled();
  });
});
