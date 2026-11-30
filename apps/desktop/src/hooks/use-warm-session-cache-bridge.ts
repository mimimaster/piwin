import { useEffect, useRef, type Dispatch } from 'react';
import type { ChatUiAction } from '../conversation/chat-ui-types.js';
import { notifyIdleCacheActivity } from '../notes/idle-cache-activity.js';
import {
  registerWarmCache,
  type WarmSessionCache,
} from '../session/session-warm-cache.js';

/**
 * Registers a reducer-owned `WarmSessionCache` with the global warm-cache
 * registry so governor pressure trims, 5-minute idle expiry sweeps, and manual
 * reclaim can evict resident snapshots in place.
 */
export function useWarmSessionCacheBridge(
  warmSessionCache: WarmSessionCache,
  dispatch: Dispatch<ChatUiAction>,
): void {
  const cacheRef = useRef(warmSessionCache);
  cacheRef.current = warmSessionCache;

  useEffect(() => {
    return registerWarmCache({
      get: () => cacheRef.current,
      set: (next) => {
        dispatch({ type: 'session/warm-cache-replace', warmSessionCache: next });
      },
    });
  }, [dispatch]);

  useEffect(() => {
    if (warmSessionCache.order.length > 0) {
      notifyIdleCacheActivity();
    }
  }, [warmSessionCache]);
}
