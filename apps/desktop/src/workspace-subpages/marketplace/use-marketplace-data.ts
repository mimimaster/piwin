/**
 * Loads the curated catalog and the Host inventory, and keeps the inventory
 * fresh from Host pushes. The inventory is only replaced by a successful
 * Host response; a failed refresh keeps the last known state and reports why.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  HostCommand,
  HostResponse,
  HostServerMessage,
  MarketplaceCatalogEntry,
  MarketplaceCatalogListData,
  MarketplaceInstalledItem,
  MarketplaceInstalledListData,
} from '@piwin/contracts';
import { formatError } from '@piwin/contracts';

const TERMINAL_DEPLOYMENT_PHASES = new Set([
  'active',
  'failed',
  'rolled-back',
  'restart-required',
  'superseded',
]);

export type MarketplaceData = {
  entries: MarketplaceCatalogEntry[];
  items: MarketplaceInstalledItem[];
  loading: boolean;
  error: string | null;
  refreshInventory: () => Promise<void>;
};

function catalogEntriesFingerprint(entries: readonly MarketplaceCatalogEntry[]): string {
  return entries
    .map(
      (entry) =>
        `${entry.entryId}:${entry.version}:${entry.withdrawn ? entry.withdrawn.replacementEntryId ?? '1' : '0'}`,
    )
    .join('|');
}

export function useMarketplaceData(options: {
  request: (command: HostCommand) => Promise<HostResponse>;
  sessionId?: string | null | undefined;
  subscribeHostMessages?:
    ((listener: (message: HostServerMessage) => void) => () => void) | undefined;
}): MarketplaceData {
  const { request, sessionId, subscribeHostMessages } = options;
  const [entries, setEntries] = useState<MarketplaceCatalogEntry[]>([]);
  const [items, setItems] = useState<MarketplaceInstalledItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  // Parents pass fresh closures every render; pin them so streaming re-renders
  // elsewhere in the workbench do not refetch or resubscribe.
  const requestRef = useRef(request);
  requestRef.current = request;
  const subscribeRef = useRef(subscribeHostMessages);
  subscribeRef.current = subscribeHostMessages;
  const canSubscribe = subscribeHostMessages !== undefined;

  const refreshInFlightRef = useRef<Promise<void> | null>(null);
  const refreshQueuedRef = useRef(false);

  const refreshInventory = useCallback(async (): Promise<void> => {
    if (refreshInFlightRef.current) {
      refreshQueuedRef.current = true;
      return refreshInFlightRef.current;
    }
    const generation = generationRef.current;
    const run = (async () => {
      try {
        // Host-global scope only: remote Hosts reject client-supplied paths, and
        // project-local resources belong to the repository, not the marketplace.
        const response = await requestRef.current({
          type: 'marketplace/installed-list',
          ...(sessionId ? { sessionId } : {}),
        });
        if (!mountedRef.current || generation !== generationRef.current) return;
        if (!response.success) {
          setError(response.error);
          return;
        }
        const data = response.data as MarketplaceInstalledListData;
        setItems(data.items);
        setError(null);
      } catch (caught: unknown) {
        if (mountedRef.current && generation === generationRef.current) {
          setError(formatError(caught));
        }
      } finally {
        refreshInFlightRef.current = null;
        if (refreshQueuedRef.current && mountedRef.current && generation === generationRef.current) {
          refreshQueuedRef.current = false;
          void refreshInventory();
        }
      }
    })();
    refreshInFlightRef.current = run;
    return run;
  }, [sessionId]);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const [catalog] = await Promise.all([
          // Withdrawn entries let Installed explain why an item left the catalog.
          // A cold or expired registry must not hold up the initial page.
          requestRef.current({
            type: 'marketplace/catalog-list',
            includeWithdrawn: true,
            cachedOnly: true,
          }),
          refreshInventory(),
        ]);
        if (cancelled) return;
        let cachedFingerprint: string | null = null;
        if (catalog.success) {
          const cachedEntries = (catalog.data as MarketplaceCatalogListData).entries;
          cachedFingerprint = catalogEntriesFingerprint(cachedEntries);
          setEntries(cachedEntries);
        } else {
          setError(catalog.error);
        }
        setLoading(false);

        const refreshed = await requestRef.current({
          type: 'marketplace/catalog-list',
          includeWithdrawn: true,
        });
        if (cancelled) return;
        if (refreshed.success) {
          const refreshedEntries = (refreshed.data as MarketplaceCatalogListData).entries;
          const refreshedFingerprint = catalogEntriesFingerprint(refreshedEntries);
          if (refreshedFingerprint !== cachedFingerprint) {
            setEntries(refreshedEntries);
            // Newly fetched entries can identify installed resources and updates.
            await refreshInventory();
          }
        } else {
          setError(refreshed.error);
        }
      } catch (caught: unknown) {
        if (!cancelled) setError(formatError(caught));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      mountedRef.current = false;
      generationRef.current += 1;
      refreshInFlightRef.current = null;
      refreshQueuedRef.current = false;
    };
  }, [refreshInventory]);

  useEffect(() => {
    const subscribe = subscribeRef.current;
    if (!canSubscribe || !subscribe) return undefined;
    return subscribe((message) => {
      if (message.type === 'marketplace/inventory-updated' || message.type === 'modules/updated') {
        // Session-scoped availability can differ from the global revision,
        // so equal revisions are not a reason to skip the re-read.
        void refreshInventory();
        return;
      }
      if (
        message.type === 'extension/deployment-updated' &&
        TERMINAL_DEPLOYMENT_PHASES.has(message.deployment.phase) &&
        (!sessionId || message.deployment.sessionId === sessionId)
      ) {
        void refreshInventory();
      }
    });
  }, [canSubscribe, refreshInventory, sessionId]);

  return { entries, items, loading, error, refreshInventory };
}
