import { describe, expect, it } from 'vitest';
import type { SessionUserMessageAnchor, SessionUserMessageTurnMark } from '@piwin/contracts';
import type { HistoryTickMessage } from './history-tick-messages';
import {
  HISTORY_TICK_L1_BLOCK_SIZE,
  HISTORY_TICK_TIER_FOLD_THRESHOLD,
  buildClusterSubRanges,
  buildTieredHistoryTickGroups,
  findHistoryTickGroupIndex,
  findHistoryTickGroupIndexByOrdinal,
  findIncompleteFineTailRange,
  mergeExactRangeAnchors,
  planTieredHistorySpans,
  resolveHistoryTickCapacity,
} from './history-tick-groups';
import {
  computeHistoryRailLayout,
  measureTieredRailHeight,
  resolveTieredTickIndex,
} from './history-tick-geometry';

function tick(ordinal: number, marks: SessionUserMessageTurnMark[] = []): HistoryTickMessage {
  return {
    id: `t${ordinal}`,
    text: `turn ${ordinal}`,
    ordinal,
    spanStartOrdinal: ordinal,
    spanEndOrdinal: ordinal,
    marks,
  };
}

function sampledTick(
  startOrdinal: number,
  endOrdinal: number,
  marks: SessionUserMessageTurnMark[] = [],
): HistoryTickMessage {
  return {
    id: `t${startOrdinal}`,
    text: `turn ${startOrdinal}`,
    ordinal: startOrdinal,
    spanStartOrdinal: startOrdinal,
    spanEndOrdinal: endOrdinal,
    marks,
  };
}

describe('resolveHistoryTickCapacity', () => {
  it('fits ticks at the fixed pitch and is unbounded before measuring', () => {
    // 8px padding top and bottom, 1px ticks every 11px.
    expect(resolveHistoryTickCapacity(17)).toBe(1);
    expect(resolveHistoryTickCapacity(28)).toBe(2);
    expect(resolveHistoryTickCapacity(486)).toBe(43);
    expect(resolveHistoryTickCapacity(0)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('tiered history tick grouping (L0 / L1 / L2)', () => {
  it('keeps one L0 fine tick per turn up to the 30-turn threshold when rail height fits', () => {
    const ticks = Array.from({ length: HISTORY_TICK_TIER_FOLD_THRESHOLD }, (_, i) => tick(i));
    const groups = buildTieredHistoryTickGroups(ticks, 600);
    expect(groups).toHaveLength(30);
    expect(groups.every((group) => group.tier === 'fine' && group.turnCount === 1)).toBe(true);
    expect(groups[0]?.id).toBe('t0');
    expect(groups[29]?.id).toBe('t29');
  });

  it('folds the earliest 20 turns into one L1 thick cluster bar once past 30 turns and keeps boundaries stable', () => {
    const ticks35 = Array.from({ length: 35 }, (_, i) =>
      tick(i, i === 5 ? ['artifact'] : i === 12 ? ['error'] : []),
    );
    const groups35 = buildTieredHistoryTickGroups(ticks35, 600);
    expect(groups35).toHaveLength(16);
    expect(groups35[0]).toMatchObject({
      id: 'cluster-0-19',
      tier: 'cluster',
      spanStartOrdinal: 0,
      spanEndOrdinal: 19,
      turnCount: 20,
      hasCompleteMembers: true,
      marks: ['error', 'artifact'],
    });
    expect(groups35[0]?.members).toHaveLength(20);
    expect(groups35.slice(1).every((group) => group.tier === 'fine')).toBe(true);
    expect(groups35[1]?.spanStartOrdinal).toBe(20);
    expect(groups35[15]?.spanEndOrdinal).toBe(34);

    // Growing to 50 turns keeps #1–20 locked without reshuffling.
    const groups50 = buildTieredHistoryTickGroups(
      Array.from({ length: 50 }, (_, i) => tick(i)),
      600,
    );
    expect(groups50[0]).toMatchObject({
      id: 'cluster-0-19',
      tier: 'cluster',
      spanStartOrdinal: 0,
      spanEndOrdinal: 19,
    });
    expect(groups50.slice(1)).toHaveLength(30);

    // At 51 turns, #21–40 cleanly rolls into the second L1 cluster, leaving 11 fine ticks.
    const groups51 = buildTieredHistoryTickGroups(
      Array.from({ length: 51 }, (_, i) => tick(i)),
      600,
    );
    expect(groups51.slice(0, 2).map((group) => [group.tier, group.spanStartOrdinal, group.spanEndOrdinal])).toEqual([
      ['cluster', 0, 19],
      ['cluster', 20, 39],
    ]);
    expect(groups51.slice(2)).toHaveLength(11);
    expect(groups51.slice(2).every((group) => group.tier === 'fine')).toBe(true);
  });

  it('promotes oldest 100-turn L1 groups into L2 super bars and strictly fits any rail height', () => {
    for (const totalTurns of [120, 300, 500, 1500, 4000]) {
      for (const railHeight of [120, 260, 420, 640]) {
        const spans = planTieredHistorySpans(totalTurns, railHeight);
        const measuredHeight = measureTieredRailHeight(spans.map((span) => span.tier));
        expect(measuredHeight).toBeLessThanOrEqual(railHeight);
        expect(spans[0]?.startOrdinal).toBe(0);
        expect(spans[spans.length - 1]?.endOrdinal).toBe(totalTurns - 1);
        // Contiguous coverage with zero gaps or overlaps.
        for (let index = 1; index < spans.length; index += 1) {
          expect(spans[index]?.startOrdinal).toBe((spans[index - 1]?.endOrdinal ?? -1) + 1);
        }
      }
    }

    // Specifically verify 500 turns in a 420px viewport uses L2 + L1 + L0 tiers.
    const spans500 = planTieredHistorySpans(500, 420);
    expect(spans500.some((span) => span.tier === 'super')).toBe(true);
    expect(spans500.some((span) => span.tier === 'cluster')).toBe(true);
    expect(spans500.some((span) => span.tier === 'fine')).toBe(true);
  });

  it('keeps recent fine ticks alongside an older cluster in a short rail (50px with 12 turns)', () => {
    const ticks = Array.from({ length: 12 }, (_, i) =>
      tick(i, i === 4 ? ['artifact'] : i === 5 ? ['error'] : []),
    );
    const groups = buildTieredHistoryTickGroups(ticks, 50);
    expect(measureTieredRailHeight(groups.map((group) => group.tier))).toBeLessThanOrEqual(50);
    expect(
      groups.map((group) => [
        group.tier,
        group.spanStartOrdinal,
        group.spanEndOrdinal,
        group.marks,
      ]),
    ).toEqual([
      ['cluster', 0, 9, ['error', 'artifact']],
      ['fine', 10, 10, []],
      ['fine', 11, 11, []],
    ]);

    // Ultra-tiny 34px rail collapses all 12 turns into a single interactive cluster bar.
    const tinyGroups = buildTieredHistoryTickGroups(ticks, 34);
    expect(measureTieredRailHeight(tinyGroups.map((group) => group.tier))).toBeLessThanOrEqual(34);
    expect(tinyGroups).toHaveLength(1);
    expect(tinyGroups[0]).toMatchObject({
      id: 'cluster-0-11',
      tier: 'cluster',
      spanStartOrdinal: 0,
      spanEndOrdinal: 11,
      turnCount: 12,
    });
  });

  it('splits L2 super-cluster spans into 20-turn sub-ranges', () => {
    const ranges = buildClusterSubRanges(0, 99, HISTORY_TICK_L1_BLOCK_SIZE);
    expect(ranges).toEqual([
      { startOrdinal: 0, endOrdinal: 19 },
      { startOrdinal: 20, endOrdinal: 39 },
      { startOrdinal: 40, endOrdinal: 59 },
      { startOrdinal: 60, endOrdinal: 79 },
      { startOrdinal: 80, endOrdinal: 99 },
    ]);
  });

  it('merges lazy-loaded exact anchors into sampled ticks and detects incomplete fine tail', () => {
    // 200-turn session represented by 40 sampled anchors (5 turns each).
    const sampled = Array.from({ length: 40 }, (_, i) => sampledTick(i * 5, i * 5 + 4));
    const initialGroups = buildTieredHistoryTickGroups(sampled, 600);
    const missingTail = findIncompleteFineTailRange(initialGroups);
    expect(missingTail).toEqual({ startOrdinal: 180, endOrdinal: 199 });

    const loaded = new Map<number, SessionUserMessageAnchor>();
    for (let ordinal = 180; ordinal <= 199; ordinal += 1) {
      loaded.set(ordinal, {
        messageId: `exact-${ordinal}`,
        ordinal,
        createdAt: '2026-10-01T00:00:00Z',
        preview: `exact turn ${ordinal}`,
        spanStartOrdinal: ordinal,
        spanEndOrdinal: ordinal,
      });
    }
    const merged = mergeExactRangeAnchors(sampled, loaded);
    const hydratedGroups = buildTieredHistoryTickGroups(merged, 600);
    expect(findIncompleteFineTailRange(hydratedGroups)).toBeNull();
    const fineTail = hydratedGroups.filter((group) => group.tier === 'fine');
    expect(fineTail).toHaveLength(20);
    expect(fineTail[0]?.id).toBe('exact-180');
    expect(fineTail[19]?.id).toBe('exact-199');
  });

  it('locates groups by logical turn ordinal or tick index', () => {
    const groups = buildTieredHistoryTickGroups(
      Array.from({ length: 35 }, (_, i) => tick(i)),
      600,
    );
    expect(findHistoryTickGroupIndexByOrdinal(groups, 0)).toBe(0);
    expect(findHistoryTickGroupIndexByOrdinal(groups, 19)).toBe(0);
    expect(findHistoryTickGroupIndexByOrdinal(groups, 20)).toBe(1);
    expect(findHistoryTickGroupIndexByOrdinal(groups, 34)).toBe(15);
    expect(findHistoryTickGroupIndexByOrdinal(groups, null)).toBeNull();
    expect(findHistoryTickGroupIndexByOrdinal(groups, 35)).toBeNull();
    expect(findHistoryTickGroupIndex(groups, 10)).toBe(0);
    expect(findHistoryTickGroupIndex(groups, 20)).toBe(1);
  });

  it('computes variable-height layout and resolves pointer Y across tiers accurately', () => {
    const layout = computeHistoryRailLayout(['super', 'cluster', 'fine', 'fine']);
    // top(8) + super(5) + gap(10)+sec(6) + cluster(4) + gap(10)+sec(6) + fine(1) + gap(10) + fine(1) + bottom(8) = 69
    expect(layout.totalHeight).toBe(69);
    expect(layout.items[0]).toMatchObject({ top: 8, height: 5, centerY: 10.5, hasSectionGapBefore: false });
    expect(layout.items[1]).toMatchObject({ top: 29, height: 4, centerY: 31, hasSectionGapBefore: true });
    expect(layout.items[2]).toMatchObject({ top: 49, height: 1, centerY: 49.5, hasSectionGapBefore: true });
    expect(layout.items[3]).toMatchObject({ top: 60, height: 1, centerY: 60.5, hasSectionGapBefore: false });

    expect(resolveTieredTickIndex({ clientY: 110, railTop: 100, railScrollTop: 0, layout })).toBe(0);
    expect(resolveTieredTickIndex({ clientY: 131, railTop: 100, railScrollTop: 0, layout })).toBe(1);
    expect(resolveTieredTickIndex({ clientY: 149, railTop: 100, railScrollTop: 0, layout })).toBe(2);
    expect(resolveTieredTickIndex({ clientY: 162, railTop: 100, railScrollTop: 0, layout })).toBe(3);
  });
});
