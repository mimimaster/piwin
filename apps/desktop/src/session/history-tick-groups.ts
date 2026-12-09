/**
 * Tiered history tick grouping:
 * - L0 (`fine`): individual turns when the session is short (<= 30 turns) and
 *   for the most recent tail turns in longer sessions.
 * - L1 (`cluster`): older turns folded in stable 20-turn blocks (#1–20, #21–40…)
 *   so new messages never reshuffle earlier boundaries. Hovering opens an
 *   interactive list of those 20 turns.
 * - L2 (`super`): ultra-long-session fallback that promotes the oldest 5×20
 *   (100-turn, or pairwise-merged 200/400-turn multiples of 20) blocks when L1
 *   clusters alone would overflow the rail height. Hovering exposes 20-turn
 *   sub-range tabs inside the popover so every turn remains reachable without
 *   rail overflow.
 */
import {
  SESSION_USER_MESSAGE_TURN_MARKS,
  type SessionUserMessageAnchor,
  type SessionUserMessageTurnMark,
} from '@piwin/contracts';
import type { HistoryTickMessage } from './history-tick-messages.js';
import {
  CLUSTER_TICK_HEIGHT_PX,
  COLLAPSED_TICK_GAP_PX,
  COLLAPSED_TICK_HEIGHT_PX,
  COLLAPSED_TICK_PADDING_TOP_PX,
  COLLAPSED_TICK_STEP_PX,
  measureTieredRailHeight,
  type HistoryTickTier,
} from './history-tick-geometry.js';

export const HISTORY_TICK_TIER_FOLD_THRESHOLD = 30;
export const HISTORY_TICK_L1_BLOCK_SIZE = 20;
export const HISTORY_TICK_L2_BLOCK_SIZE = 100;
export const HISTORY_TICK_TAIL_MIN_FINE = 11;

export type HistoryTickGroup = {
  /** Stable React key & test id (`<messageId>` for L0 fine ticks, `<tier>-<start>-<end>` for aggregates). */
  id: string;
  tier: HistoryTickTier;
  /** Representative tick (first available member) for quick jump & fallback preview. */
  first: HistoryTickMessage;
  /** Locally known ticks overlapping this group, sorted by ordinal. */
  members: readonly HistoryTickMessage[];
  /** True when `members` has one exact single-turn entry for every ordinal in `[spanStartOrdinal, spanEndOrdinal]`. */
  hasCompleteMembers: boolean;
  /** Index of `first` in the tick list. */
  startTickIndex: number;
  /** Number of local ticks matched into this group. */
  tickCount: number;
  /** Logical turns represented (`spanEndOrdinal - spanStartOrdinal + 1`). */
  turnCount: number;
  spanStartOrdinal: number;
  spanEndOrdinal: number;
  /** Union of member marks, highest display priority first. */
  marks: readonly SessionUserMessageTurnMark[];
};

export type HistoryTickOrdinalRange = {
  startOrdinal: number;
  endOrdinal: number;
};

export type PlannedHistorySpan = {
  tier: HistoryTickTier;
  startOrdinal: number;
  endOrdinal: number;
};

/** Fine ticks a rail of this height fits at fixed pitch; Infinity when unmeasured. */
export function resolveHistoryTickCapacity(railHeightPx: number): number {
  if (!Number.isFinite(railHeightPx) || railHeightPx <= 0) return Number.POSITIVE_INFINITY;
  const usable = railHeightPx - COLLAPSED_TICK_PADDING_TOP_PX * 2 - COLLAPSED_TICK_HEIGHT_PX;
  return Math.max(1, Math.floor(usable / COLLAPSED_TICK_STEP_PX) + 1);
}

function resolveUniformClusterCapacity(railHeightPx: number): number {
  if (!Number.isFinite(railHeightPx) || railHeightPx <= 0) return Number.POSITIVE_INFINITY;
  const step = CLUSTER_TICK_HEIGHT_PX + COLLAPSED_TICK_GAP_PX;
  const usable = railHeightPx - COLLAPSED_TICK_PADDING_TOP_PX * 2 - CLUSTER_TICK_HEIGHT_PX;
  return Math.max(1, Math.floor(usable / step) + 1);
}

function measurePlanHeight(spans: readonly PlannedHistorySpan[]): number {
  return measureTieredRailHeight(spans.map((span) => span.tier));
}

function buildTailSpans(
  tailStart: number,
  totalTurns: number,
  foldTailIntoCluster: boolean,
  fineTailCount: number,
): PlannedHistorySpan[] {
  const remaining = totalTurns - tailStart;
  if (remaining <= 0) return [];
  if (!foldTailIntoCluster) {
    return Array.from({ length: remaining }, (_, offset) => {
      const ordinal = tailStart + offset;
      return { tier: 'fine' as const, startOrdinal: ordinal, endOrdinal: ordinal };
    });
  }
  const fineCount = Math.min(remaining, Math.max(0, fineTailCount));
  const clusterCount = remaining - fineCount;
  const spans: PlannedHistorySpan[] = [];
  if (clusterCount > 0) {
    spans.push({
      tier: clusterCount === 1 ? 'fine' : 'cluster',
      startOrdinal: tailStart,
      endOrdinal: tailStart + clusterCount - 1,
    });
  }
  for (let offset = 0; offset < fineCount; offset += 1) {
    const ordinal = tailStart + clusterCount + offset;
    spans.push({ tier: 'fine', startOrdinal: ordinal, endOrdinal: ordinal });
  }
  return spans;
}

function mergeSuperSpansPairwise(spans: readonly PlannedHistorySpan[]): PlannedHistorySpan[] {
  const merged: PlannedHistorySpan[] = [];
  for (let index = 0; index < spans.length; index += 2) {
    const first = spans[index];
    const second = spans[index + 1];
    if (!first) continue;
    if (second) {
      merged.push({
        tier: 'super',
        startOrdinal: first.startOrdinal,
        endOrdinal: second.endOrdinal,
      });
    } else {
      merged.push(first);
    }
  }
  return merged;
}

/**
 * Plan logical ordinal spans across L2 (100-turn+), L1 (20-turn), and L0 (1-turn)
 * tiers so the resulting rail strictly fits within `railHeightPx`.
 */
export function planTieredHistorySpans(
  totalTurns: number,
  railHeightPx: number,
): PlannedHistorySpan[] {
  if (totalTurns <= 0) return [];
  const maxHeight =
    Number.isFinite(railHeightPx) && railHeightPx > 0 ? railHeightPx : Number.POSITIVE_INFINITY;

  // Step 1: Short sessions stay entirely fine-grained when they fit the rail.
  if (totalTurns <= HISTORY_TICK_TIER_FOLD_THRESHOLD) {
    const allFine = buildTailSpans(0, totalTurns, false, totalTurns);
    if (measurePlanHeight(allFine) <= maxHeight) {
      return allFine;
    }
  }

  // Step 2: Anchor L1 20-turn clusters at stable 20-turn boundaries while keeping
  // 11..30 recent turns fine when height allows.
  const initialL1Count =
    totalTurns > HISTORY_TICK_TIER_FOLD_THRESHOLD
      ? Math.floor((totalTurns - HISTORY_TICK_TAIL_MIN_FINE) / HISTORY_TICK_L1_BLOCK_SIZE)
      : Math.floor(totalTurns / HISTORY_TICK_L1_BLOCK_SIZE);

  let superSpans: PlannedHistorySpan[] = [];
  const l1Spans: PlannedHistorySpan[] = [];
  for (let block = 0; block < initialL1Count; block += 1) {
    const startOrdinal = block * HISTORY_TICK_L1_BLOCK_SIZE;
    l1Spans.push({
      tier: 'cluster',
      startOrdinal,
      endOrdinal: startOrdinal + HISTORY_TICK_L1_BLOCK_SIZE - 1,
    });
  }

  const tailStart = (): number => {
    const lastL1 = l1Spans[l1Spans.length - 1];
    if (lastL1) return lastL1.endOrdinal + 1;
    const lastL2 = superSpans[superSpans.length - 1];
    if (lastL2) return lastL2.endOrdinal + 1;
    return 0;
  };

  const assemble = (foldTail = false, fineTail = 0): PlannedHistorySpan[] => [
    ...superSpans,
    ...l1Spans,
    ...buildTailSpans(tailStart(), totalTurns, foldTail, fineTail),
  ];

  let plan = assemble();
  if (measurePlanHeight(plan) <= maxHeight) {
    return plan;
  }

  // Step 2b: Only fold excess tail turns down to keep 11..20 recent fine ticks
  // (never erase the recent fine tail before trying L2 promotion).
  while (
    measurePlanHeight(plan) > maxHeight &&
    totalTurns - tailStart() > HISTORY_TICK_L1_BLOCK_SIZE
  ) {
    const startOrdinal = tailStart();
    l1Spans.push({
      tier: 'cluster',
      startOrdinal,
      endOrdinal: startOrdinal + HISTORY_TICK_L1_BLOCK_SIZE - 1,
    });
    plan = assemble();
  }
  if (measurePlanHeight(plan) <= maxHeight) {
    return plan;
  }

  // Step 3: Promote the oldest 5×20 = 100-turn L1 blocks into L2 super clusters
  // while preserving the recent fine L0 tail.
  const l1PerL2 = HISTORY_TICK_L2_BLOCK_SIZE / HISTORY_TICK_L1_BLOCK_SIZE;
  while (measurePlanHeight(plan) > maxHeight && l1Spans.length >= l1PerL2) {
    const promoted = l1Spans.splice(0, l1PerL2);
    const firstPromoted = promoted[0];
    const lastPromoted = promoted[promoted.length - 1];
    if (firstPromoted && lastPromoted) {
      superSpans.push({
        tier: 'super',
        startOrdinal: firstPromoted.startOrdinal,
        endOrdinal: lastPromoted.endOrdinal,
      });
    }
    plan = assemble();
  }
  if (measurePlanHeight(plan) <= maxHeight) {
    return plan;
  }

  // Step 3b: Extreme session lengths (thousands of turns) — pairwise-merge L2
  // blocks (100 → 200 → 400… turns, always multiples of 20) until L2 fits.
  while (measurePlanHeight(plan) > maxHeight && superSpans.length > 1) {
    superSpans = mergeSuperSpansPairwise(superSpans);
    plan = assemble();
  }
  if (measurePlanHeight(plan) <= maxHeight) {
    return plan;
  }

  // Step 4: Very short viewport — shrink the fine tail gracefully while keeping
  // as many recent fine ticks as fit alongside a trailing cluster.
  const remaining = totalTurns - tailStart();
  if (remaining > 0) {
    for (let fineTail = Math.max(0, remaining - 2); fineTail >= 0; fineTail -= 1) {
      const candidate = assemble(true, fineTail);
      if (measurePlanHeight(candidate) <= maxHeight) {
        return candidate;
      }
    }
  }

  // Step 4b: Absorb remaining L1 blocks into the lone L2 super cluster if needed.
  if (superSpans.length === 1 && l1Spans.length > 0) {
    while (l1Spans.length > 0) {
      const nextL1 = l1Spans.shift();
      const loneSuper = superSpans[0];
      if (nextL1 && loneSuper) {
        superSpans[0] = {
          tier: 'super',
          startOrdinal: loneSuper.startOrdinal,
          endOrdinal: nextL1.endOrdinal,
        };
      }
      const candidate = assemble(true, 0);
      if (measurePlanHeight(candidate) <= maxHeight) {
        return candidate;
      }
    }
  }

  // Step 5: Ultimate guarantee for tiny heights (e.g. 50px window) — partition
  // evenly into cluster bars that strictly fit the rail height.
  const clusterCapacity = Math.min(totalTurns, resolveUniformClusterCapacity(maxHeight));
  const fallback: PlannedHistorySpan[] = [];
  for (let bucket = 0; bucket < clusterCapacity; bucket += 1) {
    const startOrdinal = Math.floor((bucket * totalTurns) / clusterCapacity);
    const endOrdinal = Math.max(
      startOrdinal,
      Math.floor(((bucket + 1) * totalTurns) / clusterCapacity) - 1,
    );
    fallback.push({
      tier: startOrdinal === endOrdinal ? 'fine' : 'cluster',
      startOrdinal,
      endOrdinal,
    });
  }
  return fallback;
}

/**
 * Merge on-demand exact anchors (loaded when hovering a cluster or filling the
 * L0 tail in a sampled session) into the base tick list, replacing coarse
 * sampled anchors wherever exact single-turn anchors exist.
 */
export function mergeExactRangeAnchors(
  baseTicks: readonly HistoryTickMessage[],
  exactAnchorsByOrdinal: ReadonlyMap<number, SessionUserMessageAnchor>,
): HistoryTickMessage[] {
  if (exactAnchorsByOrdinal.size === 0) {
    return [...baseTicks];
  }
  const exactTicks = new Map<number, HistoryTickMessage>();
  for (const [ordinal, anchor] of exactAnchorsByOrdinal.entries()) {
    exactTicks.set(ordinal, {
      id: anchor.messageId,
      text: anchor.preview,
      createdAt: anchor.createdAt,
      anchor,
      ordinal: anchor.ordinal,
      spanStartOrdinal: anchor.ordinal,
      spanEndOrdinal: anchor.ordinal,
      marks: anchor.marks ?? [],
    });
  }

  const merged: HistoryTickMessage[] = [];
  const emittedExactOrdinals = new Set<number>();

  for (const tick of baseTicks) {
    if (tick.spanStartOrdinal === tick.spanEndOrdinal) {
      const exact = exactTicks.get(tick.ordinal);
      merged.push(exact ?? tick);
      emittedExactOrdinals.add(tick.ordinal);
      continue;
    }
    let uncoveredCount = 0;
    for (let ordinal = tick.spanStartOrdinal; ordinal <= tick.spanEndOrdinal; ordinal += 1) {
      const exact = exactTicks.get(ordinal);
      if (exact) {
        if (!emittedExactOrdinals.has(ordinal)) {
          merged.push(exact);
          emittedExactOrdinals.add(ordinal);
        }
      } else {
        uncoveredCount += 1;
      }
    }
    if (uncoveredCount > 0) {
      merged.push(tick);
    }
  }

  for (const [ordinal, exact] of exactTicks.entries()) {
    if (!emittedExactOrdinals.has(ordinal)) {
      merged.push(exact);
    }
  }

  merged.sort((left, right) => {
    if (left.spanStartOrdinal !== right.spanStartOrdinal) {
      return left.spanStartOrdinal - right.spanStartOrdinal;
    }
    const leftExact = left.spanStartOrdinal === left.spanEndOrdinal ? 0 : 1;
    const rightExact = right.spanStartOrdinal === right.spanEndOrdinal ? 0 : 1;
    return leftExact - rightExact;
  });

  return merged;
}

/**
 * Group history ticks into tiered rail entries (`fine` / `cluster` / `super`).
 */
export function buildTieredHistoryTickGroups(
  ticks: readonly HistoryTickMessage[],
  railHeightPx: number,
): HistoryTickGroup[] {
  if (ticks.length === 0) return [];

  const firstTick = ticks[0];
  const lastTick = ticks[ticks.length - 1];
  if (!firstTick || !lastTick) return [];

  // Sparse partial list (e.g. a single non-zero sampled anchor in a test):
  // keep each tick as-is without fabricating empty buckets around it.
  if (firstTick.spanStartOrdinal > 0 && ticks.length <= HISTORY_TICK_TIER_FOLD_THRESHOLD) {
    return ticks.map((tick, index) => toSingleTickGroup(tick, index));
  }

  const coveredTurns = lastTick.spanEndOrdinal + 1;
  const spans = planTieredHistorySpans(coveredTurns, railHeightPx);
  const groups: HistoryTickGroup[] = [];

  for (const span of spans) {
    const matchedIndices: number[] = [];
    for (let index = 0; index < ticks.length; index += 1) {
      const tick = ticks[index];
      if (!tick) continue;
      if (tick.spanEndOrdinal < span.startOrdinal) continue;
      if (tick.spanStartOrdinal > span.endOrdinal) break;
      matchedIndices.push(index);
    }
    if (matchedIndices.length === 0) continue;

    const matchedTicks = matchedIndices
      .map((index) => ticks[index])
      .filter((tick): tick is HistoryTickMessage => tick !== undefined);

    const exactMembers = matchedTicks.filter(
      (tick) =>
        tick.spanStartOrdinal === tick.spanEndOrdinal &&
        tick.ordinal >= span.startOrdinal &&
        tick.ordinal <= span.endOrdinal,
    );
    const turnCount = span.endOrdinal - span.startOrdinal + 1;
    const hasCompleteMembers =
      exactMembers.length === turnCount &&
      exactMembers.every((member, offset) => member.ordinal === span.startOrdinal + offset);

    const members = hasCompleteMembers ? exactMembers : matchedTicks;
    const first = members[0] ?? matchedTicks[0];
    const startTickIndex = matchedIndices[0] ?? 0;
    if (!first) continue;

    // A planned 1-turn L0 slot that only matches a coarse sampled anchor (before
    // tail hydration arrives) emits that sampled anchor once with its true span.
    if (span.tier === 'fine' && !hasCompleteMembers && first.spanStartOrdinal !== first.spanEndOrdinal) {
      groups.push(toSingleTickGroup(first, startTickIndex));
      continue;
    }

    const effectiveTier: HistoryTickTier =
      span.tier === 'fine' && turnCount === 1 && first.spanStartOrdinal === first.spanEndOrdinal
        ? 'fine'
        : span.tier === 'fine'
          ? 'cluster'
          : span.tier;

    const effectiveSpanStart =
      effectiveTier === 'fine' ? first.spanStartOrdinal : span.startOrdinal;
    const effectiveSpanEnd = effectiveTier === 'fine' ? first.spanEndOrdinal : span.endOrdinal;
    const effectiveTurnCount = effectiveSpanEnd - effectiveSpanStart + 1;

    groups.push({
      id:
        effectiveTier === 'fine'
          ? first.id
          : `${effectiveTier}-${effectiveSpanStart}-${effectiveSpanEnd}`,
      tier: effectiveTier,
      first,
      members,
      hasCompleteMembers,
      startTickIndex,
      tickCount: matchedTicks.length,
      turnCount: effectiveTurnCount,
      spanStartOrdinal: effectiveSpanStart,
      spanEndOrdinal: effectiveSpanEnd,
      marks: matchedTicks.length === 1 ? first.marks : unionMarks(matchedTicks),
    });
  }

  const deduped: HistoryTickGroup[] = [];
  for (const group of groups) {
    const previous = deduped[deduped.length - 1];
    if (
      previous &&
      previous.id === group.id &&
      previous.spanStartOrdinal === group.spanStartOrdinal &&
      previous.spanEndOrdinal === group.spanEndOrdinal
    ) {
      continue;
    }
    deduped.push(group);
  }
  return deduped;
}

function toSingleTickGroup(tick: HistoryTickMessage, index: number): HistoryTickGroup {
  const turnCount = tick.spanEndOrdinal - tick.spanStartOrdinal + 1;
  const tier: HistoryTickTier = turnCount > 1 ? 'cluster' : 'fine';
  return {
    id: tick.id,
    tier,
    first: tick,
    members: [tick],
    hasCompleteMembers: turnCount === 1,
    startTickIndex: index,
    tickCount: 1,
    turnCount,
    spanStartOrdinal: tick.spanStartOrdinal,
    spanEndOrdinal: tick.spanEndOrdinal,
    marks: tick.marks,
  };
}

/**
 * Split a group's ordinal span into 20-turn sub-ranges for L2 super clusters
 * (or any aggregate larger than 20 turns).
 */
export function buildClusterSubRanges(
  spanStartOrdinal: number,
  spanEndOrdinal: number,
  chunkSize: number = HISTORY_TICK_L1_BLOCK_SIZE,
): HistoryTickOrdinalRange[] {
  const ranges: HistoryTickOrdinalRange[] = [];
  for (let start = spanStartOrdinal; start <= spanEndOrdinal; start += chunkSize) {
    ranges.push({
      startOrdinal: start,
      endOrdinal: Math.min(spanEndOrdinal, start + chunkSize - 1),
    });
  }
  return ranges;
}

/**
 * Return the missing ordinal tail range `[start, end]` if the fine L0 tail
 * still relies on coarse sampled anchors (e.g. a 500-turn session before
 * hydrating the latest <= 30 turns).
 */
export function findIncompleteFineTailRange(
  groups: readonly HistoryTickGroup[],
): HistoryTickOrdinalRange | null {
  let start: number | null = null;
  let end: number | null = null;
  for (let index = groups.length - 1; index >= 0; index -= 1) {
    const group = groups[index];
    if (!group) break;
    if (group.tier === 'super') break;
    if (group.tier === 'cluster' && group.turnCount >= HISTORY_TICK_L1_BLOCK_SIZE) break;
    if (!group.hasCompleteMembers) {
      start = start === null ? group.spanStartOrdinal : Math.min(start, group.spanStartOrdinal);
      end = end === null ? group.spanEndOrdinal : Math.max(end, group.spanEndOrdinal);
    }
  }
  if (start === null || end === null || end - start + 1 > HISTORY_TICK_TIER_FOLD_THRESHOLD) {
    return null;
  }
  return { startOrdinal: start, endOrdinal: end };
}

/** Group holding a logical turn ordinal (the reader's turn), or null. */
export function findHistoryTickGroupIndexByOrdinal(
  groups: readonly HistoryTickGroup[],
  ordinal: number | null,
): number | null {
  if (ordinal === null) return null;
  let low = 0;
  let high = groups.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const group = groups[middle];
    if (!group) return null;
    if (ordinal < group.spanStartOrdinal) high = middle - 1;
    else if (ordinal > group.spanEndOrdinal) low = middle + 1;
    else return middle;
  }
  return null;
}

/** Group holding a local tick index, or null (backwards-compatible helper). */
export function findHistoryTickGroupIndex(
  groups: readonly HistoryTickGroup[],
  tickIndex: number | null,
): number | null {
  if (tickIndex === null) return null;
  for (let index = 0; index < groups.length; index += 1) {
    const group = groups[index];
    if (!group) continue;
    if (tickIndex >= group.startTickIndex && tickIndex < group.startTickIndex + group.tickCount) {
      return index;
    }
  }
  return null;
}

function unionMarks(ticks: readonly HistoryTickMessage[]): SessionUserMessageTurnMark[] {
  const found = new Set<SessionUserMessageTurnMark>();
  for (const tick of ticks) for (const mark of tick.marks) found.add(mark);
  return SESSION_USER_MESSAGE_TURN_MARKS.filter((mark) => found.has(mark));
}
