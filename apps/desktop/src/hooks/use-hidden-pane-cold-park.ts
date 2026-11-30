import { useEffect, useRef, useSyncExternalStore, type Dispatch } from 'react';
import type { ChatUiAction } from '../conversation/chat-ui-types.js';
import { notifySessionColdParked } from '../notes/session-idle-reclaim.js';
import {
  sessionRenderResourceKey,
  sessionRenderResources,
} from '../session/session-render-resources.js';

/** Hidden background panes release heavy transcript state after 5 minutes. */
export const HIDDEN_PANE_COLD_PARK_MS = 5 * 60 * 1000;

export type HiddenPaneColdParkInput = {
  hostKey: string;
  sessionId: string;
  /** True while the pane reducer holds messages, outline, runs, walkthroughs, or warm cache. */
  hasResidentPayload: boolean;
  /** True while streaming, running, or compacting — never cold-park live work. */
  isBusy: boolean;
  dispatch: Dispatch<ChatUiAction>;
  /** Invoked when a cold-parked pane becomes visible again so it re-hydrates via session/resume. */
  onRestoreNeeded: () => void;
  /** Optional override for tests. */
  delayMs?: number;
};

/**
 * Cold-parks a hidden background ConversationPaneSession after 5 minutes of
 * continuous invisibility: clears heavy transcript state via `session/cold-park`
 * while leaving component-local composer text and attachments untouched, and
 * notifies the idle reclaim coordinator to schedule a cooled-down native
 * WebView memory purge. Becoming visible again triggers `onRestoreNeeded`.
 */
export function useHiddenPaneColdPark(input: HiddenPaneColdParkInput): void {
  const {
    hostKey,
    sessionId,
    hasResidentPayload,
    isBusy,
    dispatch,
    onRestoreNeeded,
    delayMs = HIDDEN_PANE_COLD_PARK_MS,
  } = input;

  const sessionKey = sessionRenderResourceKey(hostKey, sessionId);
  const visible = useSyncExternalStore(
    sessionRenderResources.subscribe,
    () => sessionRenderResources.isVisible(sessionKey),
    () => true,
  );

  const isBusyRef = useRef(isBusy);
  isBusyRef.current = isBusy;
  const onRestoreRef = useRef(onRestoreNeeded);
  onRestoreRef.current = onRestoreNeeded;
  const parkedSessionIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (parkedSessionIdRef.current !== null && parkedSessionIdRef.current !== sessionId) {
      parkedSessionIdRef.current = null;
    }
  }, [sessionId]);

  useEffect(() => {
    if (visible) {
      if (parkedSessionIdRef.current === sessionId) {
        parkedSessionIdRef.current = null;
        onRestoreRef.current();
      }
      return;
    }
    if (!hasResidentPayload || isBusy) {
      return;
    }
    const timer = setTimeout(() => {
      if (isBusyRef.current) return;
      if (sessionRenderResources.isVisible(sessionKey)) return;
      parkedSessionIdRef.current = sessionId;
      dispatch({ type: 'session/cold-park', sessionId });
      notifySessionColdParked();
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [visible, hasResidentPayload, isBusy, sessionId, sessionKey, dispatch, delayMs]);
}
