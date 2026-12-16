/**
 * Per-render plan for the segment layer of one turn's open 已工作 fold:
 * which segments are in the window, which are open, and where each segment's
 * block lands in the turn's row list.
 */
import type { ReactElement } from 'react';
import type { MemoryPressureLevel } from '../notes/memory-governor.js';
import type { TurnWorkDisclosureProjection } from './turn-work-disclosure-model.js';
import {
  buildTurnWorkSegments,
  indexSegmentsByItem,
  resolveSegmentDefaultOpen,
  type TurnWorkSegment,
} from './turn-work-segments.js';
import type { TranscriptTurn } from '../conversation/transcript-turns.js';

/** Segment headers mounted before "显示更早的 N 段". */
export const TURN_WORK_SEGMENT_WINDOW = 40;
export const TURN_WORK_SEGMENT_MODERATE_WINDOW = 16;
export const TURN_WORK_SEGMENT_CRITICAL_WINDOW = 8;

export function resolveTurnWorkSegmentWindow(
  pressureLevel: MemoryPressureLevel = 'normal',
): number {
  switch (pressureLevel) {
    case 'critical':
      return TURN_WORK_SEGMENT_CRITICAL_WINDOW;
    case 'moderate':
      return TURN_WORK_SEGMENT_MODERATE_WINDOW;
    default:
      return TURN_WORK_SEGMENT_WINDOW;
  }
}

export type TurnWorkSegmentSlot = {
  /** Index in the turn's rendered row list reserved for the segment block. */
  at: number;
  /** The segment's narration: rendered whether the segment is open or not. */
  prose: ReactElement[];
  /** The segment's tool rows: built only while it is open. */
  rows: ReactElement[];
};

export type TurnWorkSegmentPlan = {
  segments: readonly TurnWorkSegment[];
  byItem: ReadonlyMap<number, TurnWorkSegment>;
  /** Older segments left out of the window. */
  hiddenCount: number;
  isVisible: (segment: TurnWorkSegment) => boolean;
  isOpen: (segment: TurnWorkSegment) => boolean;
  /** Filled while the turn's rows are built; one entry per visible segment. */
  slots: Map<string, TurnWorkSegmentSlot>;
};

export type PlanTurnWorkSegmentsInput = {
  turn: TranscriptTurn;
  projection: TurnWorkDisclosureProjection;
  /** 总是展开 / 详细: every segment starts open. */
  expandAll: boolean;
  /** Headers to mount, newest first; grows with "显示更早". */
  windowSize: number;
  /** Reader overrides by segment id. */
  openOverrides: Readonly<Record<string, boolean>>;
  /** Temporary pins from the scrollport; explicit toggles always win. */
  readingSegments?: ReadonlySet<string> | null;
  /** Active renderer memory pressure level. */
  pressureLevel?: MemoryPressureLevel;
};

export function planTurnWorkSegments(input: PlanTurnWorkSegmentsInput): TurnWorkSegmentPlan {
  const segments = buildTurnWorkSegments(
    input.turn,
    input.projection.startIndex,
    input.projection.endIndex,
  );
  const windowStart = Math.max(0, segments.length - Math.max(1, input.windowSize));
  const pinned = (segment: TurnWorkSegment) =>
    input.readingSegments?.has(segment.id) === true && input.openOverrides[segment.id] !== false;
  const hiddenCount = input.readingSegments?.size
    ? segments.slice(0, windowStart).filter((segment) => !pinned(segment)).length
    : windowStart;
  const lastOrdinal = segments.length;
  return {
    segments,
    byItem: indexSegmentsByItem(segments),
    hiddenCount,
    isVisible: (segment) => segment.ordinal > windowStart || pinned(segment),
    isOpen: (segment) =>
      input.openOverrides[segment.id] ??
      (pinned(segment) ||
        resolveSegmentDefaultOpen(segment, {
          isLast: segment.ordinal === lastOrdinal,
          expandAll: input.expandAll,
          ...(input.pressureLevel !== undefined ? { pressureLevel: input.pressureLevel } : {}),
        })),
    slots: new Map(),
  };
}
