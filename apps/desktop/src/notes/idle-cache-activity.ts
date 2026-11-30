/**
 * Leaf activity pub/sub shared by disposable caches so they can arm the
 * single-timer session idle reclaim scheduler without circular imports.
 */
const listeners = new Set<() => void>();

export function subscribeIdleCacheActivity(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifyIdleCacheActivity(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (error) {
      console.warn('[idle-cache-activity] listener error:', error);
    }
  }
}
