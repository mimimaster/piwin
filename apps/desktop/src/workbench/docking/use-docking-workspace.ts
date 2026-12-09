import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { HostClient } from '../../host/host-client.js';
import type { LiveSessionInventory } from '../live-session-inventory.js';
import { shouldRevealBrowserInspector } from '../../browser/browser-inspector-reveal.js';
import type { RightPanelTab } from '../../right-panel/right-panel.js';
import type { SurfaceTitlebar } from '../../conversation/surface-titlebar.js';
import { PERSIST_DEBOUNCE_MS } from './constants.js';
import { inspectorTabToToolKind, tryOpenDockingTool } from './docking-tool-bridge.js';
import { createWorkspaceIdFactory, type WorkspaceIdFactory } from './ids.js';
import { selectLiveSessionIds } from './live-budget.js';
import {
  backupConversationPaneV1,
  loadWorkspaceState,
  saveWorkspaceState,
} from './persist.js';
import { isPrimaryDockingLayout, syncPrimarySessionView } from './primary-layout.js';
import { findViewGroupId, isRightGroupId } from './topology.js';
import type { WorkspaceState } from './types.js';
import { createWorkspaceState, openSessionView, openToolView as applyOpenToolView } from './view-commands.js';
import { isMovableToolKind, type MovableToolKind } from './types.js';

export type DockingWorkspaceController = {
  enabled: boolean;
  /** False while storage for the requested scopeKey has not hydrated into `state` yet. */
  scopeSynced?: boolean | undefined;
  state: WorkspaceState;
  notice: string | null;
  /** This layout's live-session contribution (stage/right/hidden-MRU ids; no side chats). */
  liveSessionIds: string[];
  createId: WorkspaceIdFactory;
  dismissNotice: () => void;
  pushNotice: (message: string) => void;
  setState: (update: (current: WorkspaceState) => WorkspaceState) => void;
  openOrFocusSession: (sessionId: string, targetScopeKey?: string) => void;
  openToolView: (kind: MovableToolKind) => void;
  /** Ask the workbench right panel to show the focused right-group tool. */
  requestRightReveal: () => void;
  /** Elements the workbench right panel lends to the right tool group. */
  rightHost: DockingRightHost;
  setRightSlot: (node: HTMLElement | null) => void;
  setRightPanelElement: (node: HTMLElement | null) => void;
  setRightTitlebar: (titlebar: SurfaceTitlebar | null) => void;
  setRightBodyVisible: (visible: boolean) => void;
};

/**
 * The right tool group has no chrome of its own: it lives inside the
 * workbench right panel, which provides the body slot, the drop target, and
 * the titlebar slots a docked browser takes over.
 */
export type DockingRightHost = {
  open: boolean;
  bodyVisible: boolean;
  /** Tool explicitly requested for the right panel while its body handoff settles. */
  pendingTool?: MovableToolKind | null;
  slot: HTMLElement | null;
  panel: HTMLElement | null;
  titlebar: SurfaceTitlebar | null;
};

export function useDockingWorkspace(args: {
  enabled: boolean;
  scopeKey?: string;
  hostClient?: HostClient;
  /** Shared live-session inventory (S04a): this hook contributes, never writes. */
  inventory?: LiveSessionInventory;
  hiddenMruSessionIds?: readonly string[];
  inspectorTab?: RightPanelTab | null;
  /** The primary conversation; the right group's tools follow it (null: a draft). */
  followSessionId?: string | null;
  rightPanelOpen?: boolean;
  /** A tool was opened or dropped into the right group: show it there. */
  onRevealRightTool?: (kind: MovableToolKind) => void;
}): DockingWorkspaceController {
  const createId = useMemo(() => createWorkspaceIdFactory(), []);
  const [state, setState] = useState<WorkspaceState>(() => createWorkspaceState(createId));
  const [notice, setNotice] = useState<string | null>(null);
  const [loadedScopeKey, setLoadedScopeKey] = useState<string | undefined>(undefined);
  const [hydrated, setHydrated] = useState(false);
  const hydratedRef = useRef(hydrated);
  hydratedRef.current = hydrated;
  const loadedScopeKeyRef = useRef(loadedScopeKey);
  loadedScopeKeyRef.current = loadedScopeKey;
  const pendingScopedSessionRef = useRef<{ scopeKey: string; sessionId: string } | null>(null);
  const persistTimer = useRef<number | null>(null);
  const [rightSlot, setRightSlot] = useState<HTMLElement | null>(null);
  const [rightBodyVisible, setRightBodyVisible] = useState(false);
  const [rightPanelElement, setRightPanelElement] = useState<HTMLElement | null>(null);
  const [rightTitlebar, setRightTitlebarState] = useState<SurfaceTitlebar | null>(null);
  const [revealTick, setRevealTick] = useState(0);
  const revealRef = useRef(args.onRevealRightTool);
  revealRef.current = args.onRevealRightTool;
  const hasStorage = typeof window !== 'undefined' && Boolean(window.localStorage);
  const scopeSynced = !args.enabled || !hasStorage || (hydrated && loadedScopeKey === args.scopeKey);

  useEffect(() => {
    if (!args.enabled) return;
    const storage = typeof window === 'undefined' ? undefined : window.localStorage;
    if (!storage) return;
    if (hydrated && loadedScopeKey === args.scopeKey) return;
    backupConversationPaneV1(storage, args.scopeKey);
    const loaded = loadWorkspaceState(createId, storage, args.scopeKey);
    let nextState = loaded.state;
    const pending = pendingScopedSessionRef.current;
    if (pending && pending.scopeKey === args.scopeKey) {
      pendingScopedSessionRef.current = null;
      if (nextState.stage.kind === 'group') {
        nextState = syncPrimarySessionView(nextState, pending.sessionId, createId);
      }
      if (!isPrimaryDockingLayout(nextState)) {
        const focused = openSessionView(nextState, pending.sessionId, createId);
        if (focused.ok) nextState = focused.state;
      }
    }
    setState(nextState);
    setNotice(loaded.notice);
    setLoadedScopeKey(args.scopeKey);
    setHydrated(true);
    if (loaded.migrated || nextState !== loaded.state) {
      saveWorkspaceState(nextState, storage, args.scopeKey);
    }
  }, [args.enabled, args.scopeKey, createId, hydrated, loadedScopeKey]);

  useEffect(() => {
    if (!args.enabled || !hydrated || loadedScopeKey !== args.scopeKey) return;
    const storage = typeof window === 'undefined' ? undefined : window.localStorage;
    if (!storage) return;
    if (persistTimer.current !== null) window.clearTimeout(persistTimer.current);
    persistTimer.current = window.setTimeout(() => {
      saveWorkspaceState(state, storage, args.scopeKey);
    }, PERSIST_DEBOUNCE_MS);
    return () => {
      if (persistTimer.current !== null) window.clearTimeout(persistTimer.current);
    };
  }, [args.enabled, args.scopeKey, hydrated, loadedScopeKey, state]);

  // Tool tabs are opened explicitly; saved per-session right layouts are not replayed.

  const liveSessionIds = useMemo(
    () => selectLiveSessionIds(state, args.hiddenMruSessionIds ?? []),
    [args.hiddenMruSessionIds, state],
  );
  const liveSignature = liveSessionIds.join('\u0000');

  // Declares the docked workspace's live sessions; the inventory writer issues
  // the single `updateSubscriptions` call. Side chats are contributed by the
  // writer, so this set is layout-owned ids only (stage > right > hidden MRU).
  useEffect(() => {
    const inventory = args.inventory;
    if (!args.enabled || !inventory) return;
    inventory.setContribution('docking', liveSessionIds);
    return () => inventory.setContribution('docking', null);
  }, [args.enabled, args.inventory, liveSignature, liveSessionIds]);

  const apply = useCallback((update: (current: WorkspaceState) => WorkspaceState) => {
    setState((current) => update(current));
  }, []);

  const openOrFocusSession = useCallback(
    (sessionId: string, targetScopeKey?: string) => {
      const storageAvailable = typeof window !== 'undefined' && Boolean(window.localStorage);
      if (
        targetScopeKey !== undefined &&
        storageAvailable &&
        (!hydratedRef.current || loadedScopeKeyRef.current !== targetScopeKey)
      ) {
        pendingScopedSessionRef.current = { scopeKey: targetScopeKey, sessionId };
        return;
      }
      pendingScopedSessionRef.current = null;
      setState((current) => {
        const result = openSessionView(current, sessionId, createId);
        return result.ok ? result.state : current;
      });
    },
    [createId],
  );

  const openToolView = useCallback(
    (kind: MovableToolKind) => {
      setState((current) => {
        const result = applyOpenToolView(current, kind, createId);
        if (!result.ok) {
          const message = result.message;
          window.setTimeout(() => setNotice(message), 0);
          return current;
        }
        return result.state;
      });
      setRevealTick((tick) => tick + 1);
    },
    [createId],
  );

  const requestRightReveal = useCallback(() => setRevealTick((tick) => tick + 1), []);

  // Only explicit opens and drops reveal; plain focus changes (closing a tab,
  // hydrating a layout) must not pop the right panel open.
  const handledRevealTick = useRef(0);
  useEffect(() => {
    if (!args.enabled || revealTick === handledRevealTick.current) return;
    handledRevealTick.current = revealTick;
    const focused = state.focusedViewId;
    const view = focused ? state.views[focused] : undefined;
    if (!view || !isMovableToolKind(view.kind)) return;
    const groupId = findViewGroupId(state, view.viewId);
    if (!groupId || !isRightGroupId(state, groupId)) return;
    revealRef.current?.(view.kind);
  }, [args.enabled, revealTick, state]);

  const setRightTitlebar = useCallback((titlebar: SurfaceTitlebar | null) => {
    setRightTitlebarState((current) =>
      current?.tabsSlot === titlebar?.tabsSlot && current?.actionsSlot === titlebar?.actionsSlot
        ? current
        : titlebar,
    );
  }, []);

  const rightPanelOpen = args.rightPanelOpen === true;
  const rightToolSelected = args.inspectorTab == null || inspectorTabToToolKind(args.inspectorTab) !== null;
  const requestedRightTool =
    args.enabled && rightPanelOpen && args.inspectorTab != null
      ? inspectorTabToToolKind(args.inspectorTab)
      : null;
  const revealKey =
    requestedRightTool === null ? null : `${String(rightPanelOpen)}:${args.inspectorTab ?? ''}`;
  const [pendingReveal, setPendingReveal] = useState<{
    key: string;
    kind: MovableToolKind;
    handedOff: boolean;
  } | null>(() =>
    requestedRightTool !== null && revealKey !== null
      ? { key: revealKey, kind: requestedRightTool, handedOff: false }
      : null,
  );
  const nextPendingReveal =
    requestedRightTool === null || revealKey === null
      ? null
      : pendingReveal !== null && pendingReveal.key === revealKey
        ? !pendingReveal.handedOff && rightBodyVisible
          ? { ...pendingReveal, handedOff: true }
          : pendingReveal
        : { key: revealKey, kind: requestedRightTool, handedOff: rightBodyVisible };
  if (nextPendingReveal !== pendingReveal) {
    setPendingReveal(nextPendingReveal);
  }
  const pendingTool: MovableToolKind | null =
    nextPendingReveal !== null && !nextPendingReveal.handedOff ? nextPendingReveal.kind : null;

  useEffect(() => {
    if (pendingTool === null) return;
    const viewOnStage = Object.values(state.views).some((view) => {
      if (view.kind !== pendingTool) return false;
      const groupId = findViewGroupId(state, view.viewId);
      return groupId !== null && !isRightGroupId(state, groupId);
    });
    if (viewOnStage) {
      setPendingReveal((current) =>
        current !== null && !current.handedOff ? { ...current, handedOff: true } : current,
      );
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      setPendingReveal((current) =>
        current !== null && !current.handedOff ? { ...current, handedOff: true } : current,
      );
    }, 100);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [pendingTool, state]);

  const rightHost = useMemo<DockingRightHost>(
    () => ({
      open: rightPanelOpen,
      bodyVisible: rightBodyVisible && rightToolSelected,
      pendingTool,
      slot: rightSlot,
      panel: rightPanelElement,
      titlebar: rightTitlebar,
    }),
    [pendingTool, rightBodyVisible, rightPanelElement, rightPanelOpen, rightSlot, rightTitlebar, rightToolSelected],
  );

  useEffect(() => {
    if (!args.enabled) return;
    tryOpenDockingTool({
      enabled: true,
      tab: args.inspectorTab ?? null,
      openToolView,
    });
  }, [args.enabled, args.inspectorTab, openToolView]);

  useEffect(() => {
    if (!args.enabled || !args.hostClient || !rightPanelOpen) return;
    return args.hostClient.subscribe((message) => {
      if (shouldRevealBrowserInspector(message, args.followSessionId ?? null)) openToolView('browser');
    });
  }, [args.enabled, args.hostClient, args.followSessionId, openToolView, rightPanelOpen]);

  const dismissNotice = useCallback(() => setNotice(null), []);
  const pushNotice = useCallback((message: string) => setNotice(message), []);

  return useMemo(
    () => ({
      enabled: args.enabled,
      scopeSynced,
      state,
      notice,
      liveSessionIds,
      createId,
      dismissNotice,
      pushNotice,
      setState: apply,
      openOrFocusSession,
      openToolView,
      requestRightReveal,
      rightHost,
      setRightSlot,
      setRightPanelElement,
      setRightTitlebar,
      setRightBodyVisible,
    }),
    [
      apply,
      args.enabled,
      createId,
      dismissNotice,
      liveSessionIds,
      notice,
      openOrFocusSession,
      openToolView,
      pushNotice,
      requestRightReveal,
      rightHost,
      scopeSynced,
      setRightTitlebar,
      state,
    ],
  );
}
