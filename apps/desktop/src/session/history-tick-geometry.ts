/**
 * Collapsed history rail geometry: tiered tick heights, variable-pitch rail
 * layout, hover wave profile, and pointer/bubble placement. Pure math so the
 * rail never measures every tick on every mouse event.
 */
import type { CSSProperties } from 'react';

export type HistoryTickTier = 'fine' | 'cluster' | 'super';

// Keep these geometry values in sync with transcript-history-ticks.css.
export const COLLAPSED_TICK_HEIGHT_PX = 1;
export const CLUSTER_TICK_HEIGHT_PX = 4;
export const SUPER_TICK_HEIGHT_PX = 5;
export const COLLAPSED_TICK_GAP_PX = 10;
export const TIER_SECTION_GAP_PX = 6;
export const COLLAPSED_TICK_PADDING_TOP_PX = 8;
export const COLLAPSED_TICK_STEP_PX = COLLAPSED_TICK_HEIGHT_PX + COLLAPSED_TICK_GAP_PX;

export function getHistoryTickHeightPx(tier: HistoryTickTier): number {
  if (tier === 'super') return SUPER_TICK_HEIGHT_PX;
  if (tier === 'cluster') return CLUSTER_TICK_HEIGHT_PX;
  return COLLAPSED_TICK_HEIGHT_PX;
}

export type HistoryRailLayoutItem = {
  index: number;
  tier: HistoryTickTier;
  top: number;
  height: number;
  centerY: number;
  hitTop: number;
  hitBottom: number;
  hasSectionGapBefore: boolean;
};

export type HistoryRailLayout = {
  items: readonly HistoryRailLayoutItem[];
  totalHeight: number;
};

/** Compute vertical positions and pointer hit intervals for a tiered rail. */
export function computeHistoryRailLayout(tiers: readonly HistoryTickTier[]): HistoryRailLayout {
  if (tiers.length === 0) {
    return { items: [], totalHeight: 0 };
  }

  const raw: Array<{
    index: number;
    tier: HistoryTickTier;
    top: number;
    height: number;
    centerY: number;
    hasSectionGapBefore: boolean;
  }> = [];

  let cursorY = COLLAPSED_TICK_PADDING_TOP_PX;
  for (let index = 0; index < tiers.length; index += 1) {
    const tier = tiers[index] ?? 'fine';
    const prevTier = index > 0 ? tiers[index - 1] : undefined;
    const hasSectionGapBefore = prevTier !== undefined && prevTier !== tier;
    if (index > 0) {
      cursorY += COLLAPSED_TICK_GAP_PX + (hasSectionGapBefore ? TIER_SECTION_GAP_PX : 0);
    }
    const height = getHistoryTickHeightPx(tier);
    raw.push({
      index,
      tier,
      top: cursorY,
      height,
      centerY: cursorY + height / 2,
      hasSectionGapBefore,
    });
    cursorY += height;
  }

  const items: HistoryRailLayoutItem[] = raw.map((entry, index) => {
    const prev = index > 0 ? raw[index - 1] : undefined;
    const next = index + 1 < raw.length ? raw[index + 1] : undefined;
    return {
      ...entry,
      hitTop: prev ? (prev.centerY + entry.centerY) / 2 : Number.NEGATIVE_INFINITY,
      hitBottom: next ? (entry.centerY + next.centerY) / 2 : Number.POSITIVE_INFINITY,
    };
  });

  return {
    items,
    totalHeight: cursorY + COLLAPSED_TICK_PADDING_TOP_PX,
  };
}

/** Exact pixel height a sequence of tiered ticks takes inside the rail. */
export function measureTieredRailHeight(tiers: readonly HistoryTickTier[]): number {
  return computeHistoryRailLayout(tiers).totalHeight;
}

// Hover wave profile for L0 fine ticks, peak first. Widths fall off on an
// ease-out curve so the wave reads as one soft lens; opacity fades toward
// the resting tone in CSS; the peak and first shoulders gain a little weight.
// Keep the base width in sync with the compact rail CSS.
const COLLAPSED_TICK_BASE_WIDTH_PX = 8;
const HISTORY_TICK_WAVE_MAX_WIDTH_PX = 24;
const HISTORY_TICK_WAVE_PROFILE = [
  { widthPx: HISTORY_TICK_WAVE_MAX_WIDTH_PX, opacity: 0.75, thicknessPx: 2 },
  { widthPx: 17, opacity: 0.4, thicknessPx: 1.5 },
  { widthPx: 12.5, opacity: 0.25, thicknessPx: 1.5 },
  { widthPx: 9.5, opacity: 0.17, thicknessPx: 1 },
] as const;

type HistoryTickWaveStep = (typeof HISTORY_TICK_WAVE_PROFILE)[number];

function getHistoryTickWaveStep(distance: number): HistoryTickWaveStep | null {
  if (!Number.isFinite(distance)) {
    return null;
  }
  return HISTORY_TICK_WAVE_PROFILE[Math.round(Math.abs(distance))] ?? null;
}

/** Returns the horizontal scale for a collapsed fine tick at a wave distance. */
export function getHistoryTickWaveScale(distance: number): number {
  const step = getHistoryTickWaveStep(distance);
  return step ? step.widthPx / COLLAPSED_TICK_BASE_WIDTH_PX : 1;
}

/** Inline wave style for a fine tick, or undefined when it rests (CSS styles it). */
export function getHistoryTickWaveStyle(distance: number | null): CSSProperties | undefined {
  const step = distance === null ? null : getHistoryTickWaveStep(distance);
  if (!step) {
    return undefined;
  }
  const style: CSSProperties = {
    transform: `scaleX(${step.widthPx / COLLAPSED_TICK_BASE_WIDTH_PX})`,
    opacity: step.opacity,
  };
  if (step.thicknessPx !== COLLAPSED_TICK_HEIGHT_PX) {
    // Negative block margins keep the extra weight out of layout, so the
    // column (and the pointer→tick mapping) never shifts.
    style.height = `${step.thicknessPx}px`;
    style.marginBlock = `${(COLLAPSED_TICK_HEIGHT_PX - step.thicknessPx) / 2}px`;
  }
  return style;
}

export type CollapsedBubbleAnchor = {
  /** Viewport X of the bubble's right edge; the bubble opens leftward. */
  edgeX: number;
  top: number;
};

export type CollapsedRailMetrics = {
  rail: HTMLDivElement;
  top: number;
  bubbleEdgeX: number;
  tickCount: number;
};

/** Gap between the peak wave tip and the preview bubble. Keep small so the
 *  tooltip reads as attached to the tick rail rather than floating mid-stage. */
const COLLAPSED_BUBBLE_OFFSET_PX = 8;
export const COLLAPSED_BUBBLE_MAX_HALF_HEIGHT_PX = 120;
export const CLUSTER_POPOVER_MAX_HALF_HEIGHT_PX = 200;
const COLLAPSED_BUBBLE_VIEWPORT_PADDING_PX = 12;

export function clampCollapsedBubbleTop(
  centerY: number,
  maxHalfHeightPx: number = COLLAPSED_BUBBLE_MAX_HALF_HEIGHT_PX,
): number {
  const viewportHeight = window.innerHeight || 768;
  const effectiveHalfHeight = Math.min(
    maxHalfHeightPx,
    Math.max(48, viewportHeight / 2 - COLLAPSED_BUBBLE_VIEWPORT_PADDING_PX),
  );
  const minTop = COLLAPSED_BUBBLE_VIEWPORT_PADDING_PX + effectiveHalfHeight;
  const maxTop = Math.max(
    minTop,
    viewportHeight - COLLAPSED_BUBBLE_VIEWPORT_PADDING_PX - effectiveHalfHeight,
  );
  return Math.min(Math.max(centerY, minTop), maxTop);
}

/** Viewport X just short of the peak wave tip for a right-edge rail. Ticks
 *  are right-aligned in the strip, so the tip sits at railRight - max width. */
export function getBubbleEdgeXFromRailRight(railRight: number): number {
  return railRight - HISTORY_TICK_WAVE_MAX_WIDTH_PX - COLLAPSED_BUBBLE_OFFSET_PX;
}

export function getCollapsedBubbleAnchor(
  element: HTMLElement,
  maxHalfHeightPx: number = COLLAPSED_BUBBLE_MAX_HALF_HEIGHT_PX,
): CollapsedBubbleAnchor {
  const bounds = element.getBoundingClientRect();
  return {
    // Focus path measures the tick itself; use its painted left edge so a
    // scaled wave tip is the anchor rather than the full reserved strip.
    edgeX: bounds.left - COLLAPSED_BUBBLE_OFFSET_PX,
    top: clampCollapsedBubbleTop(bounds.top + bounds.height / 2, maxHalfHeightPx),
  };
}

/**
 * Map a pointer Y on a uniform fine-tick rail to the nearest tick index.
 * Kept for uniform-pitch callers and backwards-compatible tests.
 */
export function resolveCollapsedTickIndex(options: {
  clientY: number;
  railTop: number;
  railScrollTop: number;
  tickCount: number;
}): number | null {
  if (options.tickCount <= 0) {
    return null;
  }

  const localY =
    options.clientY - options.railTop + options.railScrollTop - COLLAPSED_TICK_PADDING_TOP_PX;
  const rawPosition = (localY - COLLAPSED_TICK_HEIGHT_PX / 2) / COLLAPSED_TICK_STEP_PX;
  const pointerPosition = Math.min(Math.max(rawPosition, 0), options.tickCount - 1);
  return Math.round(pointerPosition);
}

/**
 * Map a pointer Y on a variable-height tiered rail to the nearest tick index.
 * Shared by hover preview and click actions so gaps between ticks resolve to
 * the closest tick without DOM measurements per pointer move.
 */
export function resolveTieredTickIndex(options: {
  clientY: number;
  railTop: number;
  railScrollTop: number;
  layout: HistoryRailLayout;
}): number | null {
  const { items } = options.layout;
  if (items.length === 0) {
    return null;
  }
  const localY = options.clientY - options.railTop + options.railScrollTop;
  let low = 0;
  let high = items.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const item = items[mid];
    if (!item) return null;
    if (localY < item.hitTop) {
      high = mid - 1;
    } else if (localY >= item.hitBottom) {
      low = mid + 1;
    } else {
      return mid;
    }
  }
  return Math.min(Math.max(low, 0), items.length - 1);
}
