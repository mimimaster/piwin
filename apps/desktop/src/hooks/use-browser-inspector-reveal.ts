/** Only genuine agent activity can open the workbench, even from a collapsed rail. */
import { useEffect, useEffectEvent } from 'react';
import type { HostClient } from '../host/host-client';
import type { RightPanelTab } from '../right-panel/right-panel';
import { shouldRevealBrowserInspector } from '../browser/browser-inspector-reveal';

export type BrowserInspectorRevealOptions = {
  sessionId?: string | null;
  /** False for unsupported hosts, build editions and layouts. */
  enabled?: boolean;
};

export function useBrowserInspectorReveal(
  hostClient: HostClient,
  openInspector: (tab: RightPanelTab) => void,
  options: BrowserInspectorRevealOptions = {},
): void {
  const enabled = options.enabled !== false;
  const sessionId = options.sessionId;
  const reveal = useEffectEvent(() => openInspector('browser'));
  useEffect(() => {
    if (!enabled || sessionId === null) return;
    return hostClient.subscribe((message) => {
      if (shouldRevealBrowserInspector(message, sessionId)) {
        reveal();
      }
    });
  }, [enabled, hostClient, sessionId]);
}
