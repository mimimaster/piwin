/**
 * Interactive popover for collapsed L1 (20-turn) and L2 (100-turn+) history
 * tick bars. Portaled to document.body alongside the fine-tick bubble so it
 * shares the frosted glass material and viewport-relative positioning.
 *
 * For L1 clusters, displays every turn in the block directly.
 * For L2 super clusters (> 20 turns), splits the span into 20-turn sub-range
 * tabs at the top so the list stays scannable and lazy-loads only the active
 * 20-turn slice when the Host index is in sampled mode.
 */
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import type { CollapsedBubbleAnchor } from './history-tick-geometry.js';
import {
  HISTORY_TICK_L1_BLOCK_SIZE,
  buildClusterSubRanges,
  type HistoryTickGroup,
  type HistoryTickOrdinalRange,
} from './history-tick-groups.js';
import type { HistoryTickMessage } from './history-tick-messages.js';
import {
  formatCompactTimestamp,
  formatHistoryTickPosition,
  formatTurnMarks,
  truncateMessageText,
  type HistoryTickLocale,
} from './history-tick-bubble.js';
import type { HistoryTickRangeLoadStatus } from './use-history-tick-range-loader.js';

export type HistoryTickClusterPopoverProps = {
  group: HistoryTickGroup;
  anchor: CollapsedBubbleAnchor;
  totalTurns: number;
  locale: HistoryTickLocale;
  readingOrdinal: number | null;
  pinned: boolean;
  onSelectTurn: (tick: HistoryTickMessage) => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onClose: () => void;
  popoverRef: (element: HTMLDivElement | null) => void;
  onRequestRange?: ((range: HistoryTickOrdinalRange) => void) | undefined;
  onRetryRange?: ((range: HistoryTickOrdinalRange) => void) | undefined;
  getRangeStatus?: ((range: HistoryTickOrdinalRange) => HistoryTickRangeLoadStatus) | undefined;
};

function resolveInitialSubRangeIndex(
  subRanges: readonly HistoryTickOrdinalRange[],
  readingOrdinal: number | null,
): number {
  if (readingOrdinal === null) return 0;
  const found = subRanges.findIndex(
    (range) => readingOrdinal >= range.startOrdinal && readingOrdinal <= range.endOrdinal,
  );
  return found >= 0 ? found : 0;
}

function formatRangeLabel(range: HistoryTickOrdinalRange): string {
  const start = range.startOrdinal + 1;
  const end = range.endOrdinal + 1;
  return start === end ? `${start}` : `${start}–${end}`;
}

function formatClusterHeading(group: HistoryTickGroup, locale: HistoryTickLocale): string {
  const start = group.spanStartOrdinal + 1;
  const end = group.spanEndOrdinal + 1;
  if (locale === 'zh-CN') {
    return start === end ? `第 ${start} 轮` : `第 ${start}–${end} 轮`;
  }
  return start === end ? `Turn ${start}` : `Turns ${start}–${end}`;
}

export function HistoryTickClusterPopover(props: HistoryTickClusterPopoverProps): ReactElement {
  const {
    group,
    anchor,
    totalTurns,
    locale,
    readingOrdinal,
    pinned,
    onSelectTurn,
    onMouseEnter,
    onMouseLeave,
    onClose,
    popoverRef,
    onRequestRange,
    onRetryRange,
    getRangeStatus,
  } = props;

  const subRanges = useMemo(
    () =>
      buildClusterSubRanges(
        group.spanStartOrdinal,
        group.spanEndOrdinal,
        HISTORY_TICK_L1_BLOCK_SIZE,
      ),
    [group.spanEndOrdinal, group.spanStartOrdinal],
  );

  const [activeSubIndex, setActiveSubIndex] = useState<number>(() =>
    resolveInitialSubRangeIndex(subRanges, readingOrdinal),
  );

  useEffect(() => {
    setActiveSubIndex(resolveInitialSubRangeIndex(subRanges, readingOrdinal));
  }, [group.id, readingOrdinal, subRanges]);

  const safeSubIndex = Math.min(activeSubIndex, Math.max(0, subRanges.length - 1));
  const activeRange = useMemo(
    () =>
      subRanges[safeSubIndex] ?? {
        startOrdinal: group.spanStartOrdinal,
        endOrdinal: group.spanEndOrdinal,
      },
    [group.spanEndOrdinal, group.spanStartOrdinal, safeSubIndex, subRanges],
  );

  const { visibleItems, isActiveRangeComplete } = useMemo(() => {
    const overlapping = group.members.filter(
      (tick) =>
        tick.spanEndOrdinal >= activeRange.startOrdinal &&
        tick.spanStartOrdinal <= activeRange.endOrdinal,
    );
    const exact = overlapping.filter(
      (tick) =>
        tick.spanStartOrdinal === tick.spanEndOrdinal &&
        tick.ordinal >= activeRange.startOrdinal &&
        tick.ordinal <= activeRange.endOrdinal,
    );
    const expectedCount = activeRange.endOrdinal - activeRange.startOrdinal + 1;
    const complete =
      exact.length === expectedCount &&
      exact.every((item, offset) => item.ordinal === activeRange.startOrdinal + offset);

    return {
      visibleItems: complete ? exact : overlapping,
      isActiveRangeComplete: complete,
    };
  }, [activeRange.endOrdinal, activeRange.startOrdinal, group.members]);

  useEffect(() => {
    if (!isActiveRangeComplete && onRequestRange) {
      onRequestRange(activeRange);
    }
  }, [activeRange, isActiveRangeComplete, onRequestRange]);

  const loadStatus: HistoryTickRangeLoadStatus = isActiveRangeComplete
    ? 'ready'
    : (getRangeStatus?.(activeRange) ?? 'idle');

  const marks = formatTurnMarks(group.marks, locale);
  const heading = formatClusterHeading(group, locale);
  const subCount = activeRange.endOrdinal - activeRange.startOrdinal + 1;

  return createPortal(
    <div
      ref={popoverRef}
      id="history-message-bubble"
      className={`history-message-bubble history-message-bubble--collapsed history-message-bubble--cluster${pinned ? ' is-pinned' : ''}`}
      data-testid="history-message-bubble"
      data-cluster-tier={group.tier}
      data-cluster-pinned={pinned ? 'true' : undefined}
      role="dialog"
      aria-label={heading}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{
        right: `${(document.documentElement.clientWidth || window.innerWidth) - anchor.edgeX}px`,
        top: `${anchor.top}px`,
      }}
    >
      <div className="history-bubble-header history-cluster-header">
        <span className="history-cluster-heading">
          <span className="history-bubble-time">{heading}</span>
          <span className="history-cluster-count">
            {locale === 'zh-CN' ? `共 ${group.turnCount} 轮` : `${group.turnCount} turns`}
          </span>
        </span>
        <span className="history-cluster-header-right">
          <span className="history-bubble-position">
            {formatHistoryTickPosition(group, totalTurns)}
          </span>
          {pinned ? (
            <button
              type="button"
              className="history-cluster-close"
              data-testid="history-cluster-close"
              aria-label={locale === 'zh-CN' ? '关闭历史列表' : 'Close history list'}
              onClick={(event) => {
                event.stopPropagation();
                onClose();
              }}
            >
              ×
            </button>
          ) : null}
        </span>
      </div>

      {marks ? (
        <div className="history-bubble-marks" data-testid="history-bubble-marks">
          {marks}
        </div>
      ) : null}

      {subRanges.length > 1 ? (
        <div
          className="history-cluster-subtabs"
          data-testid="history-cluster-subtabs"
          role="tablist"
          aria-label={locale === 'zh-CN' ? '按 20 轮分段切换' : '20-turn slices'}
        >
          {subRanges.map((range, index) => {
            const isSelected = index === safeSubIndex;
            const containsReading =
              readingOrdinal !== null &&
              readingOrdinal >= range.startOrdinal &&
              readingOrdinal <= range.endOrdinal;
            return (
              <button
                key={`${range.startOrdinal}-${range.endOrdinal}`}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={`history-cluster-subtab${isSelected ? ' is-active' : ''}${containsReading ? ' has-reading' : ''}`}
                data-testid={`history-cluster-subtab-${index}`}
                onClick={(event) => {
                  event.stopPropagation();
                  setActiveSubIndex(index);
                }}
              >
                {formatRangeLabel(range)}
              </button>
            );
          })}
        </div>
      ) : null}

      {loadStatus === 'loading' ? (
        <div className="history-cluster-status" data-testid="history-cluster-loading" role="status">
          {locale === 'zh-CN'
            ? `正在加载第 ${formatRangeLabel(activeRange)} 轮（${subCount} 条）…`
            : `Loading turns ${formatRangeLabel(activeRange)}…`}
        </div>
      ) : loadStatus === 'error' ? (
        <div className="history-cluster-status is-error" data-testid="history-cluster-error">
          <span>
            {locale === 'zh-CN' ? '加载完整记录失败' : 'Failed to load full slice'}
          </span>
          {onRetryRange ? (
            <button
              type="button"
              className="history-cluster-retry"
              onClick={(event) => {
                event.stopPropagation();
                onRetryRange(activeRange);
              }}
            >
              {locale === 'zh-CN' ? '重试' : 'Retry'}
            </button>
          ) : null}
        </div>
      ) : null}

      <div
        className="history-cluster-list"
        data-testid="history-cluster-list"
        role="listbox"
        aria-label={
          locale === 'zh-CN'
            ? `第 ${formatRangeLabel(activeRange)} 轮对话历史`
            : `Conversation turns ${formatRangeLabel(activeRange)}`
        }
      >
        {visibleItems.map((item) => {
          const isReading =
            readingOrdinal !== null &&
            readingOrdinal >= item.spanStartOrdinal &&
            readingOrdinal <= item.spanEndOrdinal;
          const isExactItem = item.spanStartOrdinal === item.spanEndOrdinal;
          const ordinalLabel = isExactItem
            ? `#${item.ordinal + 1}`
            : `#${item.spanStartOrdinal + 1}–${item.spanEndOrdinal + 1}`;
          const itemTime = formatCompactTimestamp(item.createdAt);
          const itemMarksLabel = formatTurnMarks(item.marks, locale);
          const primaryMark = item.marks[0];
          const previewText = truncateMessageText(item.text, 96);

          return (
            <button
              key={`${item.id}-${item.spanStartOrdinal}`}
              type="button"
              role="option"
              aria-selected={isReading}
              className={`history-cluster-item${isReading ? ' is-reading' : ''}`}
              data-testid={`history-cluster-item-${item.ordinal}`}
              data-mark={primaryMark}
              title={truncateMessageText(item.text, 240)}
              onClick={(event) => {
                event.stopPropagation();
                onSelectTurn(item);
              }}
            >
              <span className="history-cluster-item-ordinal">{ordinalLabel}</span>
              <span className="history-cluster-item-text">{previewText}</span>
              <span className="history-cluster-item-meta">
                {primaryMark ? (
                  <span
                    className="history-cluster-item-mark-dot"
                    data-mark={primaryMark}
                    title={itemMarksLabel}
                    aria-label={itemMarksLabel}
                  />
                ) : null}
                {itemTime ? <span className="history-cluster-item-time">{itemTime}</span> : null}
              </span>
            </button>
          );
        })}
      </div>
    </div>,
    document.body,
  );
}
