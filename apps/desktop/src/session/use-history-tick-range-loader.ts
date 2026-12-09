/**
 * On-demand ordinal-range loader and revision-scoped cache for the history
 * tick rail. When a long session (> 128 turns) uses a sampled Host index,
 * hovering an L1/L2 cluster (or hydrating the recent L0 tail) fetches exact
 * anchors for just that 20-turn window once and caches them until the session
 * or index revision changes.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SessionUserMessageAnchor } from '@piwin/contracts';
import type { HistoryTickOrdinalRange } from './history-tick-groups.js';

export type HistoryTickRangeLoader = (
  range: HistoryTickOrdinalRange,
) => Promise<readonly SessionUserMessageAnchor[]>;

export type HistoryTickRangeLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

function toRangeKey(range: HistoryTickOrdinalRange): string {
  return `${range.startOrdinal}-${range.endOrdinal}`;
}

export function useHistoryTickRangeLoader(input: {
  sessionKey: string;
  onLoadRange?: HistoryTickRangeLoader | undefined;
}): {
  exactAnchorsByOrdinal: ReadonlyMap<number, SessionUserMessageAnchor>;
  requestRange: (range: HistoryTickOrdinalRange) => void;
  retryRange: (range: HistoryTickOrdinalRange) => void;
  getRangeStatus: (range: HistoryTickOrdinalRange) => HistoryTickRangeLoadStatus;
} {
  const { sessionKey, onLoadRange } = input;
  const [exactAnchorsByOrdinal, setExactAnchorsByOrdinal] = useState<
    ReadonlyMap<number, SessionUserMessageAnchor>
  >(() => new Map());
  const [rangeStatuses, setRangeStatuses] = useState<
    ReadonlyMap<string, HistoryTickRangeLoadStatus>
  >(() => new Map());

  const sessionKeyRef = useRef(sessionKey);
  const inFlightRef = useRef(new Set<string>());
  const loadedRangesRef = useRef(new Set<string>());
  const failedRangesRef = useRef(new Set<string>());

  useEffect(() => {
    if (sessionKeyRef.current === sessionKey) {
      return;
    }
    sessionKeyRef.current = sessionKey;
    inFlightRef.current.clear();
    loadedRangesRef.current.clear();
    failedRangesRef.current.clear();
    setExactAnchorsByOrdinal(new Map());
    setRangeStatuses(new Map());
  }, [sessionKey]);

  const fetchRange = useCallback(
    (range: HistoryTickOrdinalRange, forceRetry: boolean): void => {
      if (!onLoadRange) return;
      const rangeKey = toRangeKey(range);
      if (inFlightRef.current.has(rangeKey) || loadedRangesRef.current.has(rangeKey)) {
        return;
      }
      if (!forceRetry && failedRangesRef.current.has(rangeKey)) {
        return;
      }

      const capturedSessionKey = sessionKeyRef.current;
      inFlightRef.current.add(rangeKey);
      failedRangesRef.current.delete(rangeKey);
      setRangeStatuses((prev) => {
        const next = new Map(prev);
        next.set(rangeKey, 'loading');
        return next;
      });

      void onLoadRange(range)
        .then((anchors) => {
          inFlightRef.current.delete(rangeKey);
          if (sessionKeyRef.current !== capturedSessionKey) {
            return;
          }
          loadedRangesRef.current.add(rangeKey);
          setExactAnchorsByOrdinal((prev) => {
            if (anchors.length === 0) return prev;
            const next = new Map(prev);
            for (const anchor of anchors) {
              if (anchor.spanStartOrdinal === anchor.spanEndOrdinal) {
                next.set(anchor.ordinal, anchor);
              }
            }
            return next;
          });
          setRangeStatuses((prev) => {
            const next = new Map(prev);
            next.set(rangeKey, 'ready');
            return next;
          });
        })
        .catch(() => {
          inFlightRef.current.delete(rangeKey);
          if (sessionKeyRef.current !== capturedSessionKey) {
            return;
          }
          failedRangesRef.current.add(rangeKey);
          setRangeStatuses((prev) => {
            const next = new Map(prev);
            next.set(rangeKey, 'error');
            return next;
          });
        });
    },
    [onLoadRange],
  );

  const requestRange = useCallback(
    (range: HistoryTickOrdinalRange): void => {
      fetchRange(range, false);
    },
    [fetchRange],
  );

  const retryRange = useCallback(
    (range: HistoryTickOrdinalRange): void => {
      fetchRange(range, true);
    },
    [fetchRange],
  );

  const getRangeStatus = useCallback(
    (range: HistoryTickOrdinalRange): HistoryTickRangeLoadStatus => {
      return rangeStatuses.get(toRangeKey(range)) ?? 'idle';
    },
    [rangeStatuses],
  );

  return {
    exactAnchorsByOrdinal,
    requestRange,
    retryRange,
    getRangeStatus,
  };
}
