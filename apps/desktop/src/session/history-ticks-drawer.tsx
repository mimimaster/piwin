/**
 * Tiered history ticks for the transcript viewport (right-edge ruler).
 *
 * - L0 (`fine`): recent turns (or short sessions <= 30 turns) render as thin
 *   1px ticks with a symmetric hover wave and lightweight single-turn preview.
 * - L1 (`cluster`): older turns fold into stable 20-turn thick bars (#1–20,
 *   #21–40…). Hovering opens an interactive 20-turn history list; clicking an
 *   entry jumps straight to that turn.
 * - L2 (`super`): ultra-long sessions promote oldest 100-turn+ blocks so the
 *   rail never overflows its height; hovering offers 20-turn sub-range tabs.
 */
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
} from 'react';
import type { SessionUserMessageIndexData } from '@piwin/contracts';
import type { ChatMessageUi } from '../conversation/chat-reducer';
import { useTranscriptScrollPort } from '../conversation/transcript-scroll-port';
import { useHistoryTickReadingPosition } from './history-tick-reading-position';
import {
  buildHistoryTickMessages,
  countHistoryTickTurns,
  type HistoryTickMessage,
} from './history-tick-messages.js';
import {
  buildTieredHistoryTickGroups,
  findHistoryTickGroupIndex,
  findHistoryTickGroupIndexByOrdinal,
  findIncompleteFineTailRange,
  mergeExactRangeAnchors,
  type HistoryTickGroup,
} from './history-tick-groups.js';
import {
  CLUSTER_POPOVER_MAX_HALF_HEIGHT_PX,
  COLLAPSED_BUBBLE_MAX_HALF_HEIGHT_PX,
  COLLAPSED_TICK_GAP_PX,
  COLLAPSED_TICK_PADDING_TOP_PX,
  TIER_SECTION_GAP_PX,
  clampCollapsedBubbleTop,
  computeHistoryRailLayout,
  getBubbleEdgeXFromRailRight,
  getCollapsedBubbleAnchor,
  getHistoryTickWaveStyle,
  resolveTieredTickIndex,
  type CollapsedBubbleAnchor,
  type CollapsedRailMetrics,
} from './history-tick-geometry.js';
import { jumpToHistoryMessage, type HistoryAnchorJumpHandler } from './history-anchor-jump.js';
import {
  HistoryTickBubble,
  formatHistoryTickPosition,
  formatTurnMarks,
  truncateMessageText,
  type HistoryTickLocale,
} from './history-tick-bubble.js';
import { HistoryTickClusterPopover } from './history-tick-cluster-popover.js';
import {
  useHistoryTickRangeLoader,
  type HistoryTickRangeLoader,
} from './use-history-tick-range-loader.js';

export type HistoryTicksDrawerProps = {
  messages?: ChatMessageUi[] | undefined;
  historyIndex?: SessionUserMessageIndexData | null | undefined;
  onJumpToAnchor?: HistoryAnchorJumpHandler | undefined;
  onLoadRange?: HistoryTickRangeLoader | undefined;
  locale?: HistoryTickLocale | undefined;
};

/** Hover-bridge grace period so moving from a thick bar into its popover does not dismiss it. */
const CLUSTER_HOVER_CLOSE_DELAY_MS = 180;

/**
 * Rail height in px (the drawer box spans the space the rail may use).
 * Measured before paint so a dense rail never shows unmerged ticks first.
 */
function useRailHeight(element: HTMLElement | null): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    if (!element) return;
    const measure = (): void => setHeight(element.clientHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return height;
}

function isAggregateGroup(group: HistoryTickGroup): boolean {
  return group.tier !== 'fine' || group.turnCount > 1;
}

export const HistoryTicksDrawer = memo(function HistoryTicksDrawer({
  messages = [],
  historyIndex = null,
  onJumpToAnchor,
  onLoadRange,
  locale = 'en',
}: HistoryTicksDrawerProps): ReactElement | null {
  const transcriptScrollPort = useTranscriptScrollPort();
  const [hoveredGroupId, setHoveredGroupId] = useState<string | null>(null);
  const [pinnedGroupId, setPinnedGroupId] = useState<string | null>(null);
  const [collapsedBubbleAnchor, setCollapsedBubbleAnchor] = useState<CollapsedBubbleAnchor | null>(
    null,
  );
  const [waveCenterIndex, setWaveCenterIndex] = useState<number | null>(null);
  const [drawerElement, setDrawerElement] = useState<HTMLDivElement | null>(null);

  const railMetricsRef = useRef<CollapsedRailMetrics | null>(null);
  const hoveredIndexRef = useRef<number | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const popoverElementRef = useRef<HTMLDivElement | null>(null);
  const pointerInPopoverRef = useRef(false);

  const sessionKey = historyIndex
    ? `${historyIndex.sessionId}:${historyIndex.revision}`
    : 'resident-local';

  const { exactAnchorsByOrdinal, requestRange, retryRange, getRangeStatus } =
    useHistoryTickRangeLoader({
      sessionKey,
      onLoadRange,
    });

  const baseTicks = useMemo(
    () => buildHistoryTickMessages(messages, historyIndex),
    [historyIndex, messages],
  );
  const ticks = useMemo(
    () => mergeExactRangeAnchors(baseTicks, exactAnchorsByOrdinal),
    [baseTicks, exactAnchorsByOrdinal],
  );
  const totalTurns = countHistoryTickTurns(ticks, historyIndex);
  const railHeight = useRailHeight(drawerElement);
  const groups = useMemo(
    () => buildTieredHistoryTickGroups(ticks, railHeight),
    [railHeight, ticks],
  );
  const railLayout = useMemo(
    () => computeHistoryRailLayout(groups.map((group) => group.tier)),
    [groups],
  );

  // Hydrate the recent fine tail in sampled sessions (> 128 turns) so the
  // latest L0 ticks are exact one-per-turn entries without extra user effort.
  useEffect(() => {
    if (historyIndex?.mode !== 'sampled' || !onLoadRange) return;
    const tailRange = findIncompleteFineTailRange(groups);
    if (tailRange) {
      requestRange(tailRange);
    }
  }, [groups, historyIndex?.mode, onLoadRange, requestRange]);

  const tickIds = useMemo(() => ticks.map((tick) => tick.id), [ticks]);
  const readingTickIndex = useHistoryTickReadingPosition(
    transcriptScrollPort?.scrollElement ?? null,
    tickIds,
  );
  const readingOrdinal = readingTickIndex !== null ? (ticks[readingTickIndex]?.ordinal ?? null) : null;
  const readingIndex =
    readingOrdinal !== null
      ? findHistoryTickGroupIndexByOrdinal(groups, readingOrdinal)
      : findHistoryTickGroupIndex(groups, readingTickIndex);

  const cancelPendingClose = useCallback((): void => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const clearPreview = useCallback((): void => {
    cancelPendingClose();
    pointerInPopoverRef.current = false;
    setHoveredGroupId(null);
    setPinnedGroupId(null);
    setCollapsedBubbleAnchor(null);
  }, [cancelPendingClose]);

  const clearRailInteraction = useCallback((): void => {
    clearPreview();
    setWaveCenterIndex(null);
    railMetricsRef.current = null;
    hoveredIndexRef.current = null;
  }, [clearPreview]);

  useEffect(() => () => cancelPendingClose(), [cancelPendingClose]);

  const activeGroupId = pinnedGroupId ?? hoveredGroupId;
  const activeGroup = useMemo(
    () => groups.find((group) => group.id === activeGroupId) ?? null,
    [activeGroupId, groups],
  );

  const scheduleDelayedClose = useCallback((): void => {
    cancelPendingClose();
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      if (!pointerInPopoverRef.current) {
        clearRailInteraction();
      }
    }, CLUSTER_HOVER_CLOSE_DELAY_MS);
  }, [cancelPendingClose, clearRailInteraction]);

  const handleRailOrDrawerLeave = useCallback((): void => {
    if (pinnedGroupId !== null) {
      setWaveCenterIndex(null);
      hoveredIndexRef.current = null;
      return;
    }
    if (activeGroup && isAggregateGroup(activeGroup)) {
      scheduleDelayedClose();
      return;
    }
    clearRailInteraction();
  }, [activeGroup, clearRailInteraction, pinnedGroupId, scheduleDelayedClose]);

  const refreshRailMetrics = useCallback(
    (rail: HTMLDivElement): CollapsedRailMetrics => {
      const bounds = rail.getBoundingClientRect();
      const metrics: CollapsedRailMetrics = {
        rail,
        top: bounds.top,
        bubbleEdgeX: getBubbleEdgeXFromRailRight(bounds.right),
        tickCount: groups.length,
      };
      railMetricsRef.current = metrics;
      return metrics;
    },
    [groups.length],
  );

  const resolveRailIndex = useCallback(
    (
      rail: HTMLDivElement,
      clientY: number,
    ): { index: number; metrics: CollapsedRailMetrics } | null => {
      const metrics =
        railMetricsRef.current?.rail === rail && railMetricsRef.current.tickCount === groups.length
          ? railMetricsRef.current
          : refreshRailMetrics(rail);
      const index = resolveTieredTickIndex({
        clientY,
        railTop: metrics.top,
        railScrollTop: rail.scrollTop,
        layout: railLayout,
      });
      return index === null ? null : { index, metrics };
    },
    [groups.length, railLayout, refreshRailMetrics],
  );

  const computeAnchorForIndex = useCallback(
    (metrics: CollapsedRailMetrics, rail: HTMLDivElement, index: number, group: HistoryTickGroup) => {
      const layoutItem = railLayout.items[index];
      const centerY = layoutItem
        ? metrics.top + layoutItem.centerY - rail.scrollTop
        : metrics.top + COLLAPSED_TICK_PADDING_TOP_PX;
      const halfHeight = isAggregateGroup(group)
        ? CLUSTER_POPOVER_MAX_HALF_HEIGHT_PX
        : COLLAPSED_BUBBLE_MAX_HALF_HEIGHT_PX;
      return {
        edgeX: metrics.bubbleEdgeX,
        top: clampCollapsedBubbleTop(centerY, halfHeight),
      };
    },
    [railLayout],
  );

  const updateRailPreview = useCallback(
    (rail: HTMLDivElement, clientY: number): void => {
      cancelPendingClose();
      const resolved = resolveRailIndex(rail, clientY);
      if (!resolved) {
        return;
      }
      const { index: nextIndex, metrics } = resolved;
      const group = groups[nextIndex];
      if (!group) {
        return;
      }
      // Keep the visual wave independent from preview state; only L0 fine ticks
      // drive the hairline wave so thick cluster bars stay steady.
      setWaveCenterIndex(group.tier === 'fine' ? nextIndex : null);

      if (pinnedGroupId !== null) {
        return;
      }

      if (hoveredIndexRef.current !== nextIndex) {
        hoveredIndexRef.current = nextIndex;
        setHoveredGroupId(group.id);
        setCollapsedBubbleAnchor(computeAnchorForIndex(metrics, rail, nextIndex, group));
      }
    },
    [cancelPendingClose, computeAnchorForIndex, groups, pinnedGroupId, resolveRailIndex],
  );

  const handleTurnJump = useCallback(
    (tick: HistoryTickMessage): void => {
      jumpToHistoryMessage({
        port: transcriptScrollPort,
        messageId: tick.id,
        anchor: tick.anchor,
        onJumpToAnchor,
      });
    },
    [onJumpToAnchor, transcriptScrollPort],
  );

  const handleClusterTurnSelect = useCallback(
    (tick: HistoryTickMessage): void => {
      handleTurnJump(tick);
      clearRailInteraction();
    },
    [clearRailInteraction, handleTurnJump],
  );

  const activateGroup = useCallback(
    (
      group: HistoryTickGroup,
      index: number,
      anchor: CollapsedBubbleAnchor | null,
    ): void => {
      if (isAggregateGroup(group)) {
        cancelPendingClose();
        if (pinnedGroupId === group.id) {
          clearRailInteraction();
          return;
        }
        hoveredIndexRef.current = index;
        setWaveCenterIndex(null);
        setHoveredGroupId(group.id);
        setPinnedGroupId(group.id);
        if (anchor) {
          setCollapsedBubbleAnchor(anchor);
        }
        return;
      }
      setPinnedGroupId(null);
      hoveredIndexRef.current = index;
      setWaveCenterIndex(index);
      setHoveredGroupId(group.id);
      handleTurnJump(group.first);
    },
    [cancelPendingClose, clearRailInteraction, handleTurnJump, pinnedGroupId],
  );

  /** Click anywhere on the rail (including gaps between ticks) activates the nearest tick. */
  const handleRailClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>): void => {
      const resolved = resolveRailIndex(event.currentTarget, event.clientY);
      const group = resolved ? groups[resolved.index] : undefined;
      if (!resolved || !group) {
        return;
      }
      event.preventDefault();
      const anchor = computeAnchorForIndex(
        resolved.metrics,
        event.currentTarget,
        resolved.index,
        group,
      );
      activateGroup(group, resolved.index, anchor);
    },
    [activateGroup, computeAnchorForIndex, groups, resolveRailIndex],
  );

  const handleTickFocus = useCallback(
    (index: number, event: ReactFocusEvent<HTMLSpanElement>): void => {
      cancelPendingClose();
      const element = event.currentTarget;
      const group = groups[index];
      const rail = element.closest('.history-ticks-border-strip');
      if (rail instanceof HTMLDivElement) {
        refreshRailMetrics(rail);
        hoveredIndexRef.current = index;
        setWaveCenterIndex(group?.tier === 'fine' ? index : null);
      }
      if (!group) return;
      setHoveredGroupId(group.id);
      const halfHeight = isAggregateGroup(group)
        ? CLUSTER_POPOVER_MAX_HALF_HEIGHT_PX
        : COLLAPSED_BUBBLE_MAX_HALF_HEIGHT_PX;
      setCollapsedBubbleAnchor(getCollapsedBubbleAnchor(element, halfHeight));
    },
    [cancelPendingClose, groups, refreshRailMetrics],
  );

  const handleTickBlur = useCallback(
    (event: ReactFocusEvent<HTMLSpanElement>): void => {
      const nextTarget = event.relatedTarget;
      if (
        nextTarget instanceof Node &&
        (popoverElementRef.current?.contains(nextTarget) || drawerElement?.contains(nextTarget))
      ) {
        return;
      }
      if (pinnedGroupId !== null) {
        return;
      }
      clearRailInteraction();
    },
    [clearRailInteraction, drawerElement, pinnedGroupId],
  );

  const handlePopoverMouseEnter = useCallback((): void => {
    pointerInPopoverRef.current = true;
    cancelPendingClose();
  }, [cancelPendingClose]);

  const handlePopoverMouseLeave = useCallback((): void => {
    pointerInPopoverRef.current = false;
    if (pinnedGroupId !== null) {
      return;
    }
    scheduleDelayedClose();
  }, [pinnedGroupId, scheduleDelayedClose]);

  const setPopoverRef = useCallback((element: HTMLDivElement | null): void => {
    popoverElementRef.current = element;
  }, []);

  // Clear preview if a session swap or regroup removes the active tick.
  useEffect(() => {
    if (activeGroupId && !groups.some((group) => group.id === activeGroupId)) {
      clearRailInteraction();
    }
  }, [activeGroupId, clearRailInteraction, groups]);

  // Dismiss on transcript/outer scroll, while allowing scrolling inside the
  // 20-turn cluster popover itself.
  useEffect(() => {
    if (!activeGroupId) {
      return;
    }

    const clearPreviewOnScroll = (event: Event): void => {
      if (
        popoverElementRef.current &&
        event.target instanceof Node &&
        popoverElementRef.current.contains(event.target)
      ) {
        return;
      }
      clearRailInteraction();
    };
    window.addEventListener('scroll', clearPreviewOnScroll, true);
    return () => {
      window.removeEventListener('scroll', clearPreviewOnScroll, true);
    };
  }, [activeGroupId, clearRailInteraction]);

  // Dismiss pinned/open cluster popover on Escape or outside click.
  useEffect(() => {
    if (!activeGroupId) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        clearRailInteraction();
      }
    };
    const handlePointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (drawerElement?.contains(target) || popoverElementRef.current?.contains(target)) {
        return;
      }
      clearRailInteraction();
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [activeGroupId, clearRailInteraction, drawerElement]);

  // Keep this guard after every hook so an empty session can become populated
  // without changing the component's hook order.
  if (groups.length === 0) {
    return null;
  }

  const hasAggregates = groups.some((group) => isAggregateGroup(group));

  return (
    <div
      ref={setDrawerElement}
      className="history-ticks-drawer"
      onMouseLeave={handleRailOrDrawerLeave}
      onMouseOut={(event) => {
        const nextTarget = event.relatedTarget;
        if (
          nextTarget instanceof Node &&
          (event.currentTarget.contains(nextTarget) ||
            popoverElementRef.current?.contains(nextTarget))
        ) {
          return;
        }
        handleRailOrDrawerLeave();
      }}
      data-testid="history-ticks-drawer"
      data-history-index-mode={historyIndex?.mode ?? 'resident-fallback'}
      data-history-total-user-messages={totalTurns}
      data-history-segmented={hasAggregates || groups.length < ticks.length ? 'true' : undefined}
    >
      <div
        className="history-ticks-border-strip"
        data-testid="history-drawer-handle"
        style={
          {
            '--history-tick-gap': `${COLLAPSED_TICK_GAP_PX}px`,
            '--history-tick-pad-y': `${COLLAPSED_TICK_PADDING_TOP_PX}px`,
            '--history-tier-gap': `${TIER_SECTION_GAP_PX}px`,
          } as CSSProperties
        }
        onMouseEnter={(event) => {
          updateRailPreview(event.currentTarget, event.clientY);
        }}
        onMouseMove={(event) => {
          updateRailPreview(event.currentTarget, event.clientY);
        }}
        onMouseLeave={handleRailOrDrawerLeave}
        onClick={handleRailClick}
        onScroll={clearRailInteraction}
      >
        <div className="border-ticks-list">
          {groups.map((group, index) => {
            const isPreviewed = group.id === activeGroupId;
            const isFine = group.tier === 'fine';
            const waveDistance =
              isFine && waveCenterIndex !== null ? Math.abs(index - waveCenterIndex) : null;
            const waveStyle = getHistoryTickWaveStyle(waveDistance);
            const waveClass = isPreviewed ? 'is-hovered' : waveStyle ? 'is-in-wave' : '';
            const readingClass = index === readingIndex ? ' is-reading' : '';
            const tierClass =
              group.tier === 'super'
                ? ' is-super'
                : group.tier === 'cluster'
                  ? ' is-cluster'
                  : '';
            const sectionGapClass = railLayout.items[index]?.hasSectionGapBefore
              ? ' has-tier-gap'
              : '';
            const marks = formatTurnMarks(group.marks, locale);
            const ariaLabel = isAggregateGroup(group)
              ? locale === 'zh-CN'
                ? `展开第 ${group.spanStartOrdinal + 1}–${group.spanEndOrdinal + 1} 轮历史记录（共 ${group.turnCount} 轮）${marks ? `（${marks}）` : ''}`
                : `Open turns ${group.spanStartOrdinal + 1}–${group.spanEndOrdinal + 1} (${group.turnCount} turns)${marks ? ` (${marks})` : ''}`
              : `Jump to history message ${formatHistoryTickPosition(group, totalTurns)}${marks ? ` (${marks})` : ''}: ${truncateMessageText(group.first.text, 60)}`;

            return (
              <span
                key={group.id}
                className={`border-tick-line ${waveClass}${readingClass}${tierClass}${sectionGapClass}`}
                style={waveStyle}
                data-testid={`history-tick-${group.id}`}
                data-tier={group.tier}
                data-mark={group.marks[0]}
                data-tick-count={group.turnCount > 1 ? group.turnCount : undefined}
                onFocus={(event) => handleTickFocus(index, event)}
                onBlur={handleTickBlur}
                onClick={(event) => {
                  event.stopPropagation();
                  const halfHeight = isAggregateGroup(group)
                    ? CLUSTER_POPOVER_MAX_HALF_HEIGHT_PX
                    : COLLAPSED_BUBBLE_MAX_HALF_HEIGHT_PX;
                  activateGroup(group, index, getCollapsedBubbleAnchor(event.currentTarget, halfHeight));
                }}
                role="button"
                tabIndex={0}
                aria-haspopup={isAggregateGroup(group) ? 'dialog' : undefined}
                aria-expanded={isAggregateGroup(group) ? isPreviewed : undefined}
                aria-describedby={
                  isPreviewed && !isAggregateGroup(group) ? 'history-message-bubble' : undefined
                }
                aria-current={index === readingIndex ? 'location' : undefined}
                aria-label={ariaLabel}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    const halfHeight = isAggregateGroup(group)
                      ? CLUSTER_POPOVER_MAX_HALF_HEIGHT_PX
                      : COLLAPSED_BUBBLE_MAX_HALF_HEIGHT_PX;
                    activateGroup(
                      group,
                      index,
                      getCollapsedBubbleAnchor(event.currentTarget, halfHeight),
                    );
                  }
                }}
              />
            );
          })}
        </div>
      </div>

      {activeGroup && collapsedBubbleAnchor ? (
        isAggregateGroup(activeGroup) ? (
          <HistoryTickClusterPopover
            group={activeGroup}
            anchor={collapsedBubbleAnchor}
            totalTurns={totalTurns}
            locale={locale}
            readingOrdinal={readingOrdinal}
            pinned={pinnedGroupId === activeGroup.id}
            onSelectTurn={handleClusterTurnSelect}
            onMouseEnter={handlePopoverMouseEnter}
            onMouseLeave={handlePopoverMouseLeave}
            onClose={clearRailInteraction}
            popoverRef={setPopoverRef}
            onRequestRange={onLoadRange ? requestRange : undefined}
            onRetryRange={onLoadRange ? retryRange : undefined}
            getRangeStatus={onLoadRange ? getRangeStatus : undefined}
          />
        ) : (
          <HistoryTickBubble
            group={activeGroup}
            anchor={collapsedBubbleAnchor}
            totalTurns={totalTurns}
            locale={locale}
          />
        )
      ) : null}
    </div>
  );
});
