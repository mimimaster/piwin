import type { ReactElement } from 'react';
import type { DesktopLocale } from '../i18n/desktop-locale.js';
import { BrowserActivityChip } from './browser-activity-chip.js';
import { useSharedBrowserSession } from './browser-session-provider.js';

function displayHost(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

export function CollapsedBrowserActivity(props: {
  locale: DesktopLocale;
  onOpen: () => void;
}): ReactElement | null {
  const session = useSharedBrowserSession();
  const url = session?.committedUrl.trim() ?? '';
  const agentDriving = session?.owner === 'agent';
  if (!agentDriving && (!url || url === 'about:blank')) return null;

  return (
    <BrowserActivityChip
      locale={props.locale}
      agentDriving={agentDriving}
      title={session?.title.trim() || displayHost(url)}
      onOpen={props.onOpen}
    />
  );
}
