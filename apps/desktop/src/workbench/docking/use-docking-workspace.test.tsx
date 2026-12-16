// @vitest-environment happy-dom
import { act, useEffect, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useBrowserInspectorReveal } from '../../hooks/use-browser-inspector-reveal.js';
import { closeView } from './view-commands.js';
import { WORKSPACE_LAYOUT_SCHEMA_VERSION } from './constants.js';
import { DockingWorkspace } from './docking-workspace.js';
import { saveWorkspaceState } from './persist.js';
import { useDockingWorkspace, type DockingWorkspaceController } from './use-docking-workspace.js';
import { selectVisibleSessionIds } from './visible-sessions.js';
import type { MovableToolKind, WorkspaceState } from './types.js';
import type { HostServerMessage } from '@piwin/contracts';
import type { HostClient } from '../../host/host-client.js';
import { createLiveSessionInventory } from '../live-session-inventory.js';
import { PiwinUiProvider } from '@piwin/ui-kit';
import { PIWIN_APPEARANCE_DARK } from '../../theme/appearance-tokens.js';
import { MediaPreviewReadProvider } from '../../media/media-preview-read-context.js';
import { ChatThreadResourceBoundary } from '../../conversation/chat-thread-resource-boundary.js';
import { useSessionRenderReclamation } from '../../hooks/use-session-render-reclamation.js';
import { sessionRenderResources } from '../../session/session-render-resources.js';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function mountController(onReveal: (kind: MovableToolKind) => void): {
  root: Root;
  current: () => DockingWorkspaceController;
} {
  let controller: DockingWorkspaceController | null = null;
  function Probe(): null {
    controller = useDockingWorkspace({ enabled: true, rightPanelOpen: false, onRevealRightTool: onReveal });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Probe />));
  return {
    root,
    current: () => {
      if (!controller) throw new Error('controller not mounted');
      return controller;
    },
  };
}

describe('useDockingWorkspace right panel reveal', () => {
  let root: Root | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    window.localStorage.clear();
  });

  it('does not treat a Memory selection as a visible docked tool while its previous visibility signal is stale', () => {
    let controller: DockingWorkspaceController | null = null;
    function Probe(props: { memory: boolean }): null {
      controller = useDockingWorkspace({
        enabled: true, rightPanelOpen: true, inspectorTab: props.memory ? 'memory' : 'canvas',
      });
      return null;
    }
    const current = (): DockingWorkspaceController => {
      if (controller === null) throw new Error('workspace did not mount');
      return controller;
    };
    root = createRoot(document.createElement('div'));
    act(() => { root?.render(<Probe memory={false} />); });
    act(() => { current().setRightBodyVisible(true); });
    expect(current().rightHost.bodyVisible).toBe(true);
    act(() => { root?.render(<Probe memory />); });
    expect(current().rightHost.bodyVisible).toBe(false);
  });

  it('reveals the current conversation browser even when collapsed, never a background session', () => {
    const listeners = new Set<(message: HostServerMessage) => void>();
    const hostClient = { updateSubscriptions: async () => undefined, subscribe: (listener: (message: HostServerMessage) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    } } as unknown as HostClient;
    const reveal = vi.fn();
    function Probe(props: { sessionId: string; open: boolean }): null {
      const docking = useDockingWorkspace({ enabled: true, rightPanelOpen: props.open, onRevealRightTool: reveal });
      useBrowserInspectorReveal(hostClient, () => docking.openToolView('browser'), { sessionId: props.sessionId });
      return null;
    }
    root = createRoot(document.createElement('div'));
    const emit = (sessionId: string) => act(() => {
      for (const listener of listeners) listener({ type: 'browser/controller', owner: 'agent', sessionId, ts: 0 });
    });
    act(() => root?.render(<Probe sessionId="a" open />));
    emit('b');
    expect(reveal).not.toHaveBeenCalled();
    emit('a');
    expect(reveal).toHaveBeenLastCalledWith('browser');
    reveal.mockClear();
    act(() => root?.render(<Probe sessionId="b" open={false} />));
    emit('a');
    expect(reveal).not.toHaveBeenCalled();
    emit('b');
    expect(reveal).toHaveBeenCalledExactlyOnceWith('browser');
    reveal.mockClear();
    act(() => root?.render(<Probe sessionId="b" open />));
    emit('a');
    expect(reveal).not.toHaveBeenCalled();
    emit('b');
    expect(reveal).toHaveBeenCalledExactlyOnceWith('browser');
  });

  it('reveals tools opened into the right group, but not plain focus changes', () => {
    const onReveal = vi.fn();
    const mounted = mountController(onReveal);
    root = mounted.root;

    act(() => mounted.current().openToolView('canvas'));
    expect(onReveal).toHaveBeenCalledTimes(1);
    expect(onReveal).toHaveBeenLastCalledWith('canvas');

    act(() => mounted.current().openToolView('browser'));
    expect(onReveal).toHaveBeenLastCalledWith('browser');

    // Opening the browser again focuses the existing one: no second tab.
    act(() => mounted.current().openToolView('browser'));
    expect(Object.values(mounted.current().state.views).filter((view) => view.kind === 'browser')).toHaveLength(1);

    // Closing the browser refocuses the canvas tab: no reveal for that.
    const browserId = Object.values(mounted.current().state.views).find((view) => view.kind === 'browser')?.viewId;
    act(() => mounted.current().setState((state) => (browserId ? closeView(state, browserId) : state)));
    expect(onReveal).toHaveBeenCalledTimes(3);
  });

  it('keeps a closed Browser tab closed when the completed session continues pushing page state', () => {
    const listeners = new Set<(message: HostServerMessage) => void>();
    const hostClient = {
      updateSubscriptions: async () => undefined,
      subscribe: (listener: (message: HostServerMessage) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    } as unknown as HostClient;
    const reveal = vi.fn();
    let controller: DockingWorkspaceController | null = null;
    function Probe(): null {
      const docking = useDockingWorkspace({ enabled: true, rightPanelOpen: true, onRevealRightTool: reveal });
      controller = docking;
      useBrowserInspectorReveal(hostClient, () => docking.openToolView('browser'), {
        sessionId: 'completed-conversation',
      });
      return null;
    }
    const current = (): DockingWorkspaceController => {
      if (!controller) throw new Error('controller not mounted');
      return controller;
    };
    const emit = (message: HostServerMessage): void => act(() => {
      for (const listener of listeners) listener(message);
    });
    const browserViews = () => Object.values(current().state.views).filter((view) => view.kind === 'browser');
    root = createRoot(document.createElement('div'));
    act(() => root?.render(<Probe />));
    act(() => current().openToolView('canvas'));
    emit({ type: 'browser/controller', owner: 'agent', reason: 'agent-write', sessionId: 'completed-conversation', ts: 1 });
    const browserId = browserViews()[0]?.viewId;
    if (!browserId) throw new Error('expected Browser tab');
    emit({ type: 'browser/controller', owner: 'idle', reason: 'run-terminal', sessionId: 'completed-conversation', ts: 2 });
    act(() => current().setState((state) => closeView(state, browserId)));
    const focusedAfterClose = current().state.focusedViewId;
    reveal.mockClear();

    for (let revision = 1; revision <= 3; revision += 1) {
      emit({ type: 'browser/state', sessionId: 'completed-conversation', ts: revision + 2,
        url: 'https://linux.do/t/topic/2904802', lifecycle: 'ready', documentRevision: revision });
    }
    expect(browserViews()).toHaveLength(0);
    expect(current().state.focusedViewId).toBe(focusedAfterClose);
    expect(reveal).not.toHaveBeenCalled();

    emit({ type: 'browser/controller', owner: 'agent', reason: 'mirror-start', sessionId: 'completed-conversation', ts: 6 });
    expect(browserViews()).toHaveLength(0);
    expect(reveal).not.toHaveBeenCalled();

    // A subsequent genuine agent browser operation still reveals the surface.
    emit({ type: 'browser/controller', owner: 'agent', reason: 'agent-write', sessionId: 'completed-conversation', ts: 7 });
    expect(browserViews()).toHaveLength(1);
    expect(reveal).toHaveBeenCalledExactlyOnceWith('browser');
  });
});

describe('useDockingWorkspace right tools follow the session', () => {
  let root: Root | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    window.localStorage.clear();
  });

  function mountFollowing(): {
    setSession: (sessionId: string | null) => void;
    current: () => DockingWorkspaceController;
  } {
    let controller: DockingWorkspaceController | null = null;
    function Probe(_props: { sessionId: string | null }): null {
      controller = useDockingWorkspace({
        enabled: true,
        rightPanelOpen: true,
      });
      return null;
    }
    const mountedRoot = createRoot(document.createElement('div'));
    root = mountedRoot;
    act(() => mountedRoot.render(<Probe sessionId="a" />));
    return {
      setSession: (sessionId) => act(() => mountedRoot.render(<Probe sessionId={sessionId} />)),
      current: () => {
        if (!controller) throw new Error('controller not mounted');
        return controller;
      },
    };
  }

  const toolKinds = (controller: DockingWorkspaceController): string[] =>
    Object.values(controller.state.views)
      .map((view) => view.kind)
      .sort();

  it('keeps runtime owners without replaying per-session tool snapshots', () => {
    const mounted = mountFollowing();
    act(() => mounted.current().openToolView('browser'));
    expect(toolKinds(mounted.current())).toEqual(['browser']);

    // Runtime owners remain available; the panel navigation starts on its launcher.
    mounted.setSession('b');
    expect(toolKinds(mounted.current())).toEqual(['browser']);
    const browserId = Object.values(mounted.current().state.views).find((view) => view.kind === 'browser')?.viewId;
    act(() => mounted.current().setState((state) => (browserId ? closeView(state, browserId) : state)));
    act(() => mounted.current().openToolView('changes'));
    expect(toolKinds(mounted.current())).toEqual(['changes']);

    mounted.setSession('a');
    expect(toolKinds(mounted.current())).toEqual(['changes']);

    mounted.setSession('b');
    expect(toolKinds(mounted.current())).toEqual(['changes']);

    // A draft keeps what is showing, and so does the session it becomes.
    mounted.setSession(null);
    mounted.setSession('c');
    expect(toolKinds(mounted.current())).toEqual(['changes']);
  });
});

describe('useDockingWorkspace live-session contribution', () => {
  let root: Root | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    window.localStorage.clear();
  });

  it('contributes stage sessions to the shared inventory instead of writing subscriptions', async () => {
    const inventory = createLiveSessionInventory();
    let controller: DockingWorkspaceController | null = null;
    function Probe(): null {
      controller = useDockingWorkspace({ enabled: true, inventory });
      return null;
    }
    root = createRoot(document.createElement('div'));
    await act(async () => {
      root?.render(<Probe />);
      await Promise.resolve();
    });
    const current = (): DockingWorkspaceController => {
      if (!controller) throw new Error('controller not mounted');
      return controller;
    };

    act(() => current().openOrFocusSession('session-docked'));
    expect([...inventory.resolve().sessionIds]).toEqual(['session-docked']);

    // Unmounting withdraws the contribution.
    await act(async () => {
      root?.unmount();
      await Promise.resolve();
    });
    root = undefined;
    expect([...inventory.resolve().sessionIds]).toEqual([]);
  });
});

function buildSavedWorkspaceState(input: {
  stage: WorkspaceState['stage'];
  groups: WorkspaceState['groups'];
  views: WorkspaceState['views'];
  activeGroupId: string;
  sessionTargetId: string | null;
}): WorkspaceState {
  return {
    version: WORKSPACE_LAYOUT_SCHEMA_VERSION,
    stage: input.stage,
    groups: {
      ...input.groups,
      'g-right': { groupId: 'g-right', viewIds: [], activeViewId: null },
    },
    views: input.views,
    rightPanel: { groupIds: ['g-right'] },
    activeGroupId: input.activeGroupId,
    focusedViewId: null,
    sessionTargetId: input.sessionTargetId,
    displayMode: 'normal',
    maximizedGroupId: null,
    reopenStack: [],
  };
}

describe('cross-scope Agent to first Chat session blank-screen regression', () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    window.localStorage.clear();
    sessionRenderResources.reset();
    vi.useRealTimers();
  });

  function mountCrossScopeStage(args: {
    initialScopeKey: string;
    initialSessionId: string;
    onPromoteSession: (sessionId: string) => void;
    onPrimaryMount: () => void;
  }): {
    rerender: (next: { scopeKey: string; sessionId: string }) => void;
    current: () => DockingWorkspaceController;
    container: HTMLDivElement;
  } {
    let controller: DockingWorkspaceController | null = null;
    const hostClient = {
      getTransport: () => 'mock',
      getHostInstanceId: () => 'host-1',
      getRemoteTarget: () => undefined,
      isReady: () => true,
      supportsCommand: () => false,
      request: async () => ({ success: false, error: 'unused' }),
      subscribe: () => () => undefined,
    } as unknown as HostClient;

    function PrimaryThreadProbe(props: { sessionId: string }): ReactElement {
      useEffect(() => {
        args.onPrimaryMount();
      }, []);
      return (
        <ChatThreadResourceBoundary sessionId={props.sessionId}>
          {(ref) => (
            <div ref={ref} data-testid="chat-thread-body" data-session-id={props.sessionId}>
              messages:{props.sessionId}
            </div>
          )}
        </ChatThreadResourceBoundary>
      );
    }

    function Harness(props: { scopeKey: string; sessionId: string }): ReactElement {
      const docking = useDockingWorkspace({
        enabled: true,
        scopeKey: props.scopeKey,
      });
      controller = docking;
      const dockingScopeReady = docking.scopeSynced !== false;
      const liveSessionId = dockingScopeReady
        ? (docking.state.sessionTargetId ?? props.sessionId)
        : props.sessionId;
      useSessionRenderReclamation({
        hostKey: 'test-host',
        visibleSessionIds: [
          liveSessionId,
          props.sessionId,
          ...selectVisibleSessionIds({
            dockingState: dockingScopeReady ? docking.state : null,
            paneLayout: null,
            activeSessionId: props.sessionId,
            conversationCovered: false,
            phoneSinglePane: false,
          }),
        ],
        sideChatTab: null,
      });
      return (
        <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
          <MediaPreviewReadProvider
            sessionId={props.sessionId}
            readMedia={null}
            resourceHostKey="test-host"
          >
            <DockingWorkspace
              controller={docking}
              primaryPane={<PrimaryThreadProbe sessionId={props.sessionId} />}
              primarySessionId={props.sessionId}
              onPromoteSession={args.onPromoteSession}
              activeProjectScopeKey={props.scopeKey}
              sessions={[
                { id: 'chat-1', name: 'First Chat' },
                { id: 'chat-stale', name: 'Stale Chat' },
              ]}
              hostClient={hostClient}
              activeTheme={PIWIN_APPEARANCE_DARK}
              artifactThemeKey={1}
              artifactInlineEnabled={false}
              readMedia={null}
              locale="zh-CN"
              onCreateConversation={async () => null}
            />
          </MediaPreviewReadProvider>
        </PiwinUiProvider>
      );
    }

    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <Harness scopeKey={args.initialScopeKey} sessionId={args.initialSessionId} />,
      );
    });
    return {
      rerender: (next) => {
        act(() => {
          root?.render(<Harness scopeKey={next.scopeKey} sessionId={next.sessionId} />);
        });
      },
      current: () => {
        if (!controller) throw new Error('controller not mounted');
        return controller;
      },
      container,
    };
  }

  it('does not hijack or reclaim the first Chat session when leaving a split Agent project', () => {
    vi.useFakeTimers();
    const projectScopeKey = 'project:/repo';
    saveWorkspaceState(
      buildSavedWorkspaceState({
        stage: {
          kind: 'split',
          splitId: 'split-proj',
          orientation: 'row',
          ratio: 0.5,
          first: { kind: 'group', groupId: 'g-agent-1' },
          second: { kind: 'group', groupId: 'g-agent-2' },
        },
        groups: {
          'g-agent-1': { groupId: 'g-agent-1', viewIds: ['v-agent-1'], activeViewId: 'v-agent-1' },
          'g-agent-2': { groupId: 'g-agent-2', viewIds: ['v-agent-2'], activeViewId: 'v-agent-2' },
        },
        views: {
          'v-agent-1': { viewId: 'v-agent-1', kind: 'session', sessionId: 'agent-1' },
          'v-agent-2': { viewId: 'v-agent-2', kind: 'session', sessionId: 'agent-2' },
        },
        activeGroupId: 'g-agent-1',
        sessionTargetId: 'agent-1',
      }),
      window.localStorage,
      projectScopeKey,
    );
    saveWorkspaceState(
      buildSavedWorkspaceState({
        stage: { kind: 'group', groupId: 'g-chat' },
        groups: {
          'g-chat': { groupId: 'g-chat', viewIds: ['v-chat-stale'], activeViewId: 'v-chat-stale' },
        },
        views: {
          'v-chat-stale': { viewId: 'v-chat-stale', kind: 'session', sessionId: 'chat-stale' },
        },
        activeGroupId: 'g-chat',
        sessionTargetId: 'chat-stale',
      }),
      window.localStorage,
      'general',
    );

    const onPromoteSession = vi.fn();
    const onPrimaryMount = vi.fn();
    const mounted = mountCrossScopeStage({
      initialScopeKey: projectScopeKey,
      initialSessionId: 'agent-1',
      onPromoteSession,
      onPrimaryMount,
    });

    act(() => {
      mounted.current().openOrFocusSession('chat-1', 'general');
    });
    mounted.rerender({ scopeKey: 'general', sessionId: 'chat-1' });
    act(() => {
      vi.runAllTimers();
    });

    expect(onPromoteSession).not.toHaveBeenCalled();
    expect(mounted.current().state.sessionTargetId).toBe('chat-1');
    expect(mounted.container.querySelector('[data-testid="chat-thread-reclaimed"]')).toBeNull();
    expect(mounted.container.querySelector('[data-testid="chat-thread-body"]')?.textContent).toBe(
      'messages:chat-1',
    );
  });

  it('focuses the first Chat session without unmounting primaryPane when general has a persisted split', () => {
    vi.useFakeTimers();
    const projectScopeKey = 'project:/repo';
    saveWorkspaceState(
      buildSavedWorkspaceState({
        stage: { kind: 'group', groupId: 'g-agent' },
        groups: {
          'g-agent': { groupId: 'g-agent', viewIds: ['v-agent-1'], activeViewId: 'v-agent-1' },
        },
        views: {
          'v-agent-1': { viewId: 'v-agent-1', kind: 'session', sessionId: 'agent-1' },
        },
        activeGroupId: 'g-agent',
        sessionTargetId: 'agent-1',
      }),
      window.localStorage,
      projectScopeKey,
    );
    saveWorkspaceState(
      buildSavedWorkspaceState({
        stage: {
          kind: 'split',
          splitId: 'split-chat',
          orientation: 'row',
          ratio: 0.5,
          first: { kind: 'group', groupId: 'g-chat-left' },
          second: { kind: 'group', groupId: 'g-chat-right' },
        },
        groups: {
          'g-chat-left': {
            groupId: 'g-chat-left',
            viewIds: ['v-chat-stale', 'v-chat-1'],
            activeViewId: 'v-chat-stale',
          },
          'g-chat-right': {
            groupId: 'g-chat-right',
            viewIds: ['v-chat-2'],
            activeViewId: 'v-chat-2',
          },
        },
        views: {
          'v-chat-stale': { viewId: 'v-chat-stale', kind: 'session', sessionId: 'chat-stale' },
          'v-chat-1': { viewId: 'v-chat-1', kind: 'session', sessionId: 'chat-1' },
          'v-chat-2': { viewId: 'v-chat-2', kind: 'session', sessionId: 'chat-2' },
        },
        activeGroupId: 'g-chat-left',
        sessionTargetId: 'chat-stale',
      }),
      window.localStorage,
      'general',
    );

    const onPromoteSession = vi.fn();
    const onPrimaryMount = vi.fn();
    const mounted = mountCrossScopeStage({
      initialScopeKey: projectScopeKey,
      initialSessionId: 'agent-1',
      onPromoteSession,
      onPrimaryMount,
    });
    expect(onPrimaryMount).toHaveBeenCalledTimes(1);

    act(() => {
      mounted.current().openOrFocusSession('chat-1', 'general');
    });
    mounted.rerender({ scopeKey: 'general', sessionId: 'chat-1' });
    act(() => {
      vi.runAllTimers();
    });

    expect(onPromoteSession).not.toHaveBeenCalled();
    expect(mounted.current().state.sessionTargetId).toBe('chat-1');
    expect(mounted.current().state.groups['g-chat-left']?.activeViewId).toBe('v-chat-1');
    expect(mounted.container.querySelector('[data-testid="chat-thread-reclaimed"]')).toBeNull();
    const body = mounted.container.querySelector('[data-testid="chat-thread-body"]');
    expect(body?.textContent).toBe('messages:chat-1');
    expect(body?.closest('.docking-surface-pool')).toBeNull();
  });
});
