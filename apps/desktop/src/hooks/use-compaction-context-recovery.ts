import { useEffect, type Dispatch } from 'react';
import { parseSessionContextSnapshot } from '@piwin/contracts';
import type { ContextTelemetryState } from '../context/context-telemetry-reducer';
import type { ChatUiAction } from '../conversation/chat-ui-types';
import type { HostClient } from '../host/host-client';

/**
 * A compact can complete outside any run. Give the normal snapshot push a
 * chance, then pull a bounded number of times if it never caught up. A slow
 * response cannot cross a host/session switch or overwrite a newer revision.
 */
export function useCompactionContextRecovery(
  host: HostClient,
  telemetry: ContextTelemetryState,
  dispatch: Dispatch<ChatUiAction>,
): void {
  const {
    selectedSessionId: sessionId,
    compactionGap,
    capabilitySupported,
    disconnected,
    selectionEpoch,
    hostInstanceId,
  } = telemetry;
  useEffect(() => {
    if (
      !sessionId ||
      !compactionGap ||
      !capabilitySupported ||
      disconnected ||
      host.supportsCommand?.('session/context-get') === false
    )
      return;
    const instance = host.getHostInstanceId();
    if (hostInstanceId !== null && instance !== hostInstanceId) return;
    let cancelled = false;
    let timer: ReturnType<typeof globalThis.setTimeout>;
    const delays = [250, 750, 2_000];
    const schedule = (attempt: number): void => {
      const delay = delays[attempt];
      if (cancelled || delay === undefined) return;
      timer = globalThis.setTimeout(() => {
        void (async () => {
          try {
            const reply = await host.request({ type: 'session/context-get', sessionId });
            if (cancelled || instance !== host.getHostInstanceId()) return;
            const snapshot = reply.success ? parseSessionContextSnapshot(reply.data) : null;
            if (snapshot?.sessionId === sessionId) {
              dispatch({ type: 'context-telemetry/snapshot', snapshot, source: 'hydrate' });
            }
          } catch {
            // A failed read is not evidence of occupancy. Keep the pending UI.
          }
          schedule(attempt + 1);
        })();
      }, delay);
    };
    schedule(0);
    return () => {
      cancelled = true;
      globalThis.clearTimeout(timer);
    };
  }, [
    host,
    sessionId,
    compactionGap,
    capabilitySupported,
    disconnected,
    selectionEpoch,
    hostInstanceId,
    dispatch,
  ]);
}
