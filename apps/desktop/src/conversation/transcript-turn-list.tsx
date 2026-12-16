import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from 'react';
import { elementScroll, useVirtualizer } from '@tanstack/react-virtual';
import {
  buildTranscriptStreamingMeasureKey,
  buildTranscriptTurnsStructureKey,
  createTranscriptRangeExtractor,
  adoptUserScrollBeforeTurnMeasure,
  resolveTranscriptLiveTailPinCount,
  resolveTranscriptTurnOverscan,
  shouldAdjustTranscriptScrollOnItemSizeChange,
  shouldIgnoreTailRestick,
  shouldVirtualizeTranscript,
  transcriptVirtualizerMeasurePolicy,
  TRANSCRIPT_TURN_GAP_PX,
} from './transcript-turn-policy.js';
import { globalMemoryGovernor } from '../notes/memory-governor.js';
import { useTranscriptScrollPort, type TranscriptScrollPort } from './transcript-scroll-port';
import { scrollTranscriptToMessage } from '../session/history-anchor-jump';
import { readTranscriptTurnHeight, rememberTranscriptTurnHeight } from './transcript-scroll-memory';
import {
  normalizeTranscriptTurnHeight,
  readMountedTranscriptTurnHeight,
  resolveTranscriptTurnEstimate,
  TRANSCRIPT_TURN_ESTIMATED_HEIGHT_PX,
} from './transcript-turn-height';
import { indexTranscriptTurnsByMessageId, type TranscriptTurn } from './transcript-turns';
import {
  TRANSCRIPT_TURN_MEASURE_EVENT,
  type TranscriptTurnMeasureDetail,
} from './transcript-turn-measure.js';
import { alignTranscriptReadingAnchor } from './transcript-reading-anchor.js';
import { RenderProbeBoundary } from '../e2e/render-probe-boundary.js';

export type TranscriptTurnListProps = {
  turns: readonly TranscriptTurn[];
  pinnedMessageId: string | null;
  renderTurn: (turn: TranscriptTurn) => ReactElement;
  streaming?: boolean;
  /** Render in ordinary static document flow (bounded tail), avoiding tall virtual canvases. */
  staticFlow?: boolean | undefined;
  /** Reveal an earlier resident turn on demand before scrolling to its message node. */
  onEnsureMessageMounted?: ((messageId: string) => boolean) | undefined;
};

/**
 * The message → turn index is rebuilt on every token. Scroll callbacks read it
 * through a ref written during render, so they see this render's turns without
 * re-registering with the scroll port each time.
 */
type TurnIndexRef = { readonly current: ReadonlyMap<string, number> };

function useVirtualizedMessageJump(
  scrollPort: TranscriptScrollPort,
  indexByMessageIdRef: TurnIndexRef,
  ensureMountedRef: { readonly current: ((messageId: string) => boolean) | undefined },
  virtualizer: {
    scrollToIndex: (index: number, options: { align: 'start'; behavior: 'auto' }) => void;
  },
): void {
  const jumpFrameRef = useRef<number | null>(null);
  useEffect(() => {
    const scrollIntoView = (messageId: string, itemIndex: number): void => {
      virtualizer.scrollToIndex(itemIndex, { align: 'start', behavior: 'auto' });
      jumpFrameRef.current = window.requestAnimationFrame(() => {
        if (scrollTranscriptToMessage(messageId)) {
          jumpFrameRef.current = null;
          return;
        }
        virtualizer.scrollToIndex(itemIndex, { align: 'start', behavior: 'auto' });
        jumpFrameRef.current = window.requestAnimationFrame(() => {
          jumpFrameRef.current = null;
          scrollTranscriptToMessage(messageId);
        });
      });
    };
    const unregisterScroller = scrollPort.registerMessageScroller((messageId) => {
      const itemIndex = indexByMessageIdRef.current.get(messageId);
      if (itemIndex === undefined) {
        if (ensureMountedRef.current?.(messageId) !== true) {
          return false;
        }
        if (jumpFrameRef.current !== null) {
          window.cancelAnimationFrame(jumpFrameRef.current);
        }
        jumpFrameRef.current = window.requestAnimationFrame(() => {
          const revealedIndex = indexByMessageIdRef.current.get(messageId);
          if (revealedIndex === undefined) {
            jumpFrameRef.current = null;
            return;
          }
          if (scrollTranscriptToMessage(messageId)) {
            jumpFrameRef.current = null;
            return;
          }
          scrollIntoView(messageId, revealedIndex);
        });
        return true;
      }
      if (scrollTranscriptToMessage(messageId)) {
        return true;
      }
      if (jumpFrameRef.current !== null) {
        window.cancelAnimationFrame(jumpFrameRef.current);
      }
      scrollIntoView(messageId, itemIndex);
      return true;
    });
    return () => {
      unregisterScroller();
      if (jumpFrameRef.current !== null) {
        window.cancelAnimationFrame(jumpFrameRef.current);
        jumpFrameRef.current = null;
      }
    };
  }, [ensureMountedRef, indexByMessageIdRef, scrollPort, virtualizer]);
}

/**
 * History paging anchor for the virtualized list. Layout-phase registration so
 * the owner's layout effect (which runs after ours) sees this render's turns.
 */
function useVirtualizedReadingAnchor(
  scrollPort: TranscriptScrollPort,
  indexByMessageIdRef: TurnIndexRef,
  virtualizer: {
    scrollToIndex: (index: number, options: { align: 'start'; behavior: 'auto' }) => void;
    scrollOffset: number | null;
    scrollAdjustments: number;
  },
): void {
  const frameRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    const cancelFrame = (): void => {
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };
    const scroller = scrollPort.scrollElementRef.current;
    const gestures = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    for (const type of gestures) {
      scroller?.addEventListener(type, cancelFrame, { capture: true, passive: true });
    }
    const unregister = scrollPort.registerReadingAnchorRestorer((anchor) => {
      const container = scrollPort.scrollElementRef.current;
      if (!container) {
        return false;
      }
      cancelFrame();
      const align = (): boolean =>
        alignTranscriptReadingAnchor(container, anchor, {
          beforeScroll: scrollPort.beginProgrammaticScroll,
          // TanStack applies size corrections from its own scrollOffset, which
          // only catches up on the next scroll event. The measure of the rows
          // this page mounted lands first, so without this it re-applies the
          // pre-align offset and drags the reader back by the wheel delta.
          afterScroll: (scrollTop) => {
            virtualizer.scrollOffset = scrollTop;
            virtualizer.scrollAdjustments = 0;
          },
        });
      if (align()) {
        return true;
      }
      // The anchor's row was virtualized away (its old scroll offset now points
      // at freshly prepended rows). Mount it, then settle on the next frames.
      const turnIndex = indexByMessageIdRef.current.get(anchor.messageId);
      if (turnIndex === undefined) {
        return false;
      }
      scrollPort.beginProgrammaticScroll();
      virtualizer.scrollToIndex(turnIndex, { align: 'start', behavior: 'auto' });
      let attempts = 0;
      const settle = (): void => {
        frameRef.current = null;
        if (scrollPort.isFollowingTail() || align() || attempts >= 2) {
          return;
        }
        attempts += 1;
        frameRef.current = window.requestAnimationFrame(settle);
      };
      frameRef.current = window.requestAnimationFrame(settle);
      return true;
    });
    return () => {
      unregister();
      for (const type of gestures) scroller?.removeEventListener(type, cancelFrame, { capture: true });
      cancelFrame();
    };
  }, [indexByMessageIdRef, scrollPort, virtualizer]);
}

export function TranscriptTurnList(props: TranscriptTurnListProps): ReactElement {
  const scrollPort = useTranscriptScrollPort();
  const virtualize =
    props.staticFlow === true ? false : shouldVirtualizeTranscript(props.turns.length);
  const previousTailKeyRef = useRef<string | null>(null);
  const ensureMountedRef = useRef(props.onEnsureMessageMounted);
  ensureMountedRef.current = props.onEnsureMessageMounted;

  useEffect(() => {
    if (!scrollPort || virtualize) {
      return;
    }
    let jumpFrameId: number | null = null;
    const unregister = scrollPort.registerMessageScroller((messageId) => {
      if (scrollTranscriptToMessage(messageId)) {
        return true;
      }
      if (ensureMountedRef.current?.(messageId) !== true) {
        return false;
      }
      if (jumpFrameId !== null) {
        window.cancelAnimationFrame(jumpFrameId);
      }
      jumpFrameId = window.requestAnimationFrame(() => {
        jumpFrameId = null;
        scrollTranscriptToMessage(messageId);
      });
      return true;
    });
    return () => {
      unregister();
      if (jumpFrameId !== null) {
        window.cancelAnimationFrame(jumpFrameId);
      }
    };
  }, [scrollPort, virtualize]);

  const tailKey =
    props.turns.length === 0
      ? ''
      : buildTranscriptStreamingMeasureKey(props.turns.slice(-1), true);
  useLayoutEffect(() => {
    const previousTailKey = previousTailKeyRef.current;
    previousTailKeyRef.current = tailKey;
    if (!scrollPort || virtualize) {
      return;
    }
    // Skip notifyContentGrew when only older turns were prepended above the reading line.
    if (props.streaming === true || tailKey !== previousTailKey) {
      scrollPort.notifyContentGrew();
    }
  }, [scrollPort, virtualize, tailKey, props.streaming]);

  if (!scrollPort || !virtualize) {
    return (
      <>
        {props.turns.map((turn) => (
          <Fragment key={turn.id}>{props.renderTurn(turn)}</Fragment>
        ))}
      </>
    );
  }

  return <VirtualizedTranscriptTurns {...props} scrollPort={scrollPort} />;
}

/**
 * One turn's content. The virtualizer re-renders its list on every scroll
 * state change (scroll start/stop, range shifts) — synchronously, via
 * flushSync. Without this boundary each of those re-built every mounted turn:
 * a single 55-step call chain cost ~400ms at every scroll start and stop.
 * The turn object and renderTurn keep their identity across those renders.
 */
const TranscriptTurnBody = memo(function TranscriptTurnBody(props: {
  turn: TranscriptTurn;
  renderTurn: (turn: TranscriptTurn) => ReactElement;
}): ReactElement {
  return (
    <RenderProbeBoundary id={`turn:${props.turn.id}`}>
      {props.renderTurn(props.turn)}
    </RenderProbeBoundary>
  );
});

function VirtualizedTranscriptTurns(
  props: TranscriptTurnListProps & { scrollPort: TranscriptScrollPort },
): ReactElement {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const turnIndexByMessageId = useMemo(
    () => indexTranscriptTurnsByMessageId(props.turns),
    [props.turns],
  );
  const turnIndexByMessageIdRef = useRef(turnIndexByMessageId);
  turnIndexByMessageIdRef.current = turnIndexByMessageId;
  const memoryPressureLevel = useSyncExternalStore(
    globalMemoryGovernor.subscribe,
    globalMemoryGovernor.getLevel,
    () => 'normal' as const,
  );
  const overscan = resolveTranscriptTurnOverscan(memoryPressureLevel);
  const liveTailPinCount = resolveTranscriptLiveTailPinCount(
    memoryPressureLevel,
    props.streaming === true,
  );
  const pinnedTurnIndex = props.pinnedMessageId
    ? (turnIndexByMessageId.get(props.pinnedMessageId) ?? null)
    : null;
  const liveTailStartIndex =
    props.turns.length > 0 && liveTailPinCount > 0
      ? Math.max(0, props.turns.length - liveTailPinCount)
      : null;
  const rangeExtractor = useMemo(
    () => createTranscriptRangeExtractor(pinnedTurnIndex, liveTailStartIndex),
    [pinnedTurnIndex, liveTailStartIndex],
  );
  const getItemKey = useCallback(
    (turnIndex: number) => props.turns[turnIndex]?.id ?? turnIndex,
    [props.turns],
  );
  // Column width of the mounted turns, for the width-keyed height memory.
  // Unknown until the first measure; the memory treats that as a match.
  const columnWidthRef = useRef<number | undefined>(undefined);
  // Turns laid out at a remembered real height that their mount confirmed.
  // The opening cover lifts early when every mounted turn is one of them.
  const cachedSizeByTurnIdRef = useRef(new Map<string, number>());
  const estimateSize = useCallback(
    (turnIndex: number) => {
      const turn = props.turns[turnIndex];
      const cachedHeight =
        props.scrollPort.sessionId && turn
          ? readTranscriptTurnHeight(props.scrollPort.sessionId, turn.id, columnWidthRef.current)
          : null;
      const estimate = resolveTranscriptTurnEstimate({ turn, cachedHeight });
      if (turn && cachedHeight !== null && estimate === normalizeTranscriptTurnHeight(cachedHeight)) {
        cachedSizeByTurnIdRef.current.set(turn.id, estimate);
      } else if (turn) {
        cachedSizeByTurnIdRef.current.delete(turn.id);
      }
      return estimate;
    },
    [props.scrollPort.sessionId, props.turns],
  );
  const measureElement = useCallback(
    (
      element: HTMLElement,
      entry: ResizeObserverEntry | undefined,
      instance: {
        itemSizeCache: ReadonlyMap<string | number | bigint, number>;
        scrollElement: unknown;
        scrollOffset: number | null;
        scrollAdjustments: number;
        options: { anchorTo?: 'start' | 'end' };
      },
    ) => {
      adoptUserScrollBeforeTurnMeasure(instance, props.scrollPort.isFollowingTail());
      // Observer box can be the clipped slot; scrollHeight is the natural body.
      const rawHeight = readMountedTranscriptTurnHeight({ element, entry });
      const normalized = normalizeTranscriptTurnHeight(rawHeight);
      const turnId = element.dataset.turnId;
      const cachedSize = turnId ? cachedSizeByTurnIdRef.current.get(turnId) : undefined;
      if (turnId && cachedSize !== undefined && (normalized === null || Math.abs(normalized - cachedSize) > 1)) {
        cachedSizeByTurnIdRef.current.delete(turnId);
      }
      // The observer already carries the width; no extra layout read.
      const observedWidth =
        entry?.borderBoxSize?.[0]?.inlineSize ?? entry?.contentRect?.width;
      if (observedWidth !== undefined && observedWidth > 0) {
        columnWidthRef.current = Math.round(observedWidth);
      }
      if (normalized !== null && props.scrollPort.sessionId && turnId) {
        rememberTranscriptTurnHeight(
          props.scrollPort.sessionId,
          turnId,
          normalized,
          columnWidthRef.current,
        );
        return normalized;
      }
      if (normalized !== null) {
        return normalized;
      }
      // No box (a `hidden` split pane, a detached node): keep the last real
      // size. Writing the estimate would collapse every mounted turn and
      // scramble the list when the pane is shown again.
      return (turnId ? instance.itemSizeCache.get(turnId) : undefined)
        ?? TRANSCRIPT_TURN_ESTIMATED_HEIGHT_PX;
    },
    [props.scrollPort.isFollowingTail, props.scrollPort.sessionId],
  );

  const measurePolicy = transcriptVirtualizerMeasurePolicy();
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLElement>({
    count: props.turns.length,
    getScrollElement: () => props.scrollPort.scrollElement,
    estimateSize,
    getItemKey,
    anchorTo: props.scrollPort.isFollowingTail() ? 'end' : 'start',
    followOnAppend: false,
    gap: TRANSCRIPT_TURN_GAP_PX,
    measureElement,
    overscan,
    rangeExtractor,
    scrollMargin,
    scrollToFn: (offset, options, instance) => {
      const scroller = props.scrollPort.scrollElement;
      const target = offset + (options.adjustments ?? 0);
      if (
        scroller &&
        shouldIgnoreTailRestick({
          following: props.scrollPort.isFollowingTail(),
          liveScrollTop: scroller.scrollTop,
          maxScrollTop: Math.max(0, scroller.scrollHeight - scroller.clientHeight),
          targetScrollTop: target,
        })
      ) {
        return;
      }
      if (options.adjustments) {
        props.scrollPort.beginProgrammaticScroll();
      }
      elementScroll(offset, options, instance);
    },
    useAnimationFrameWithResizeObserver: measurePolicy.useAnimationFrameWithResizeObserver,
    useFlushSync: measurePolicy.useFlushSync,
  });
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, delta, instance) =>
    shouldAdjustTranscriptScrollOnItemSizeChange(
      item,
      delta,
      instance,
      props.scrollPort.isFollowingTail(),
    );

  const turnsStructureKey = useMemo(
    () => buildTranscriptTurnsStructureKey(props.turns),
    [props.turns],
  );
  const measureTurnBody = useCallback(
    (element: HTMLElement | null): void => {
      // A measurement can adjust scrollTop and request flushSync. Ref callbacks
      // and layout effects run inside React's commit; measure just after it,
      // before paint. ResizeObserver and scroll events keep their sync policy.
      queueMicrotask(() => {
        // Detached bodies retain an old data-index which may now identify a
        // different turn. Never let those stale nodes overwrite its height.
        if (element && (!element.isConnected || !listRef.current?.contains(element))) {
          return;
        }
        virtualizer.measureElement(element);
      });
    },
    [virtualizer],
  );
  const measureMountedTurns = useCallback((): void => {
    // measure() clears every exact size and falls back to estimates. Mounted
    // bodies may not resize afterward, so ResizeObserver cannot repair that
    // reset. Re-read only mounted bodies and retain off-screen measurements.
    // Read them from the DOM: elementsCache still holds unmounted bodies.
    const listElement = listRef.current;
    if (!listElement) {
      return;
    }
    for (const element of listElement.querySelectorAll<HTMLElement>(
      ':scope > .transcript-turn-window-item > .transcript-turn-window-item-body',
    )) {
      measureTurnBody(element);
    }
  }, [measureTurnBody]);
  useLayoutEffect(() => {
    measureMountedTurns();
  }, [measureMountedTurns, turnsStructureKey]);

  const streamingMeasureKey = useMemo(
    () => buildTranscriptStreamingMeasureKey(props.turns, props.streaming === true),
    [props.streaming, props.turns],
  );
  const streamingMeasureFrameRef = useRef<number | null>(null);
  const measureMountedTurnsRef = useRef(measureMountedTurns);
  measureMountedTurnsRef.current = measureMountedTurns;
  useLayoutEffect(() => {
    if (streamingMeasureKey.length === 0 || streamingMeasureFrameRef.current !== null) {
      return;
    }
    // One remeasure per animation frame — token floods must not sync-layout
    // thrash, but each frame of growth must still lift neighbors. A pending
    // frame is kept, not rescheduled: commits arrive faster than frames, and
    // cancelling on each one could postpone the measure indefinitely.
    streamingMeasureFrameRef.current = window.requestAnimationFrame(() => {
      streamingMeasureFrameRef.current = null;
      measureMountedTurnsRef.current();
    });
  }, [streamingMeasureKey]);
  useEffect(
    () => () => {
      if (streamingMeasureFrameRef.current !== null) {
        window.cancelAnimationFrame(streamingMeasureFrameRef.current);
        streamingMeasureFrameRef.current = null;
      }
    },
    [],
  );

  useEffect(() => {
    const onTurnMeasure = (event: Event): void => {
      const detail = (event as CustomEvent<TranscriptTurnMeasureDetail>).detail;
      const target = detail?.element;
      if (target instanceof HTMLElement) {
        // The event is document-wide; another transcript list may own target.
        measureTurnBody(target);
      } else {
        measureMountedTurns();
      }
      // Local folds remasure the slot only. Pin-to-end here is what made
      // clicking a call-chain dropdown look like a transcript refresh.
      // Automatic folds re-stick from useTranscriptLocalFoldMeasure instead.
    };
    document.addEventListener(TRANSCRIPT_TURN_MEASURE_EVENT, onTurnMeasure);
    return () => {
      document.removeEventListener(TRANSCRIPT_TURN_MEASURE_EVENT, onTurnMeasure);
    };
  }, [measureMountedTurns, measureTurnBody]);

  useLayoutEffect(() => {
    const listElement = listRef.current;
    const scrollElement = props.scrollPort.scrollElementRef.current;
    if (!listElement || !scrollElement) {
      return;
    }

    const measureScrollMargin = (): void => {
      const listBounds = listElement.getBoundingClientRect();
      const scrollBounds = scrollElement.getBoundingClientRect();
      const nextScrollMargin = scrollElement.scrollTop + listBounds.top - scrollBounds.top;
      setScrollMargin((currentMargin) =>
        Math.abs(currentMargin - nextScrollMargin) < 0.5 ? currentMargin : nextScrollMargin,
      );
    };

    measureScrollMargin();
    const resizeObserver =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measureScrollMargin);
    resizeObserver?.observe(listElement);
    if (listElement.parentElement) {
      resizeObserver?.observe(listElement.parentElement);
    }
    window.addEventListener('resize', measureScrollMargin);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener('resize', measureScrollMargin);
    };
  }, [props.scrollPort.scrollElement, props.scrollPort.scrollElementRef]);

  const ensureMountedRef = useRef(props.onEnsureMessageMounted);
  ensureMountedRef.current = props.onEnsureMessageMounted;
  useVirtualizedMessageJump(props.scrollPort, turnIndexByMessageIdRef, ensureMountedRef, virtualizer);
  useVirtualizedReadingAnchor(props.scrollPort, turnIndexByMessageIdRef, virtualizer);

  const virtualItems = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();
  useLayoutEffect(() => {
    // The DOM now contains the measured slot heights. Correct the following
    // viewport before paint, rather than showing the old bottom until a root
    // ResizeObserver / animation frame eventually notices the new list size.
    props.scrollPort.notifyContentGrew();
  }, [props.scrollPort, totalSize]);
  return (
    <div
      ref={listRef}
      className="transcript-turn-window"
      data-testid="transcript-turn-window"
      data-transcript-turn-count={props.turns.length}
      style={{ height: totalSize }}
    >
      {virtualItems.map((virtualItem) => {
        const turn = props.turns[virtualItem.index];
        if (!turn) {
          return null;
        }
        return (
          <div
            key={virtualItem.key}
            className={
              virtualItem.index === props.turns.length - 1
                ? 'transcript-turn-window-item is-live-tail'
                : 'transcript-turn-window-item'
            }
            data-testid="transcript-turn-window-item"
            data-live-tail={
              virtualItem.index === props.turns.length - 1 ? 'true' : undefined
            }
            data-height-cached={cachedSizeByTurnIdRef.current.has(turn.id) ? 'true' : undefined}
            style={{
              height: `${virtualItem.size}px`,
              top: `${virtualItem.start - scrollMargin}px`,
            }}
          >
            {/*
              Measure the inner body (natural height). The outer slot is locked
              to virtualItem.size so under-measure cannot paint over neighbors.
            */}
            <div
              ref={measureTurnBody}
              className="transcript-turn-window-item-body"
              data-index={virtualItem.index}
              data-turn-id={turn.id}
            >
              <TranscriptTurnBody turn={turn} renderTurn={props.renderTurn} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
