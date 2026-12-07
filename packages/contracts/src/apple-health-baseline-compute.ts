/**
 * Apple Health 个人基线统计的纯函数计算。
 * 手机端基于本地私密每日数据运行，Host 端基于用户选择保存的健康摘要运行；
 * 两端共用同一纯函数，确保均值、标准差与舍入规则完全一致。
 */
/**
 * Personal baseline statistics from daily values. On the phone this runs over
 * days that never leave it; on the Host it runs over the summaries the user
 * chose to store. Pure, so both sides share one definition of "baseline".
 */
import type { AppleHealthRecord } from './apple-health.js';
import {
  APPLE_HEALTH_BASELINE_MIN_SAMPLE_DAYS,
  isAppleHealthBaselineMetric,
  type AppleHealthBaseline,
  type AppleHealthBaselineLatest,
} from './apple-health-baseline.js';
import {
  APPLE_HEALTH_CUMULATIVE_METRIC_IDS,
  SLEEP_SCHEDULE_BEDTIME_COMPONENT,
  SLEEP_SCHEDULE_WAKE_COMPONENT,
  appleHealthMetricUnit,
  type AppleHealthMetricId,
} from './apple-health-metrics.js';

/** 个人基线统计的本地日期左闭右开区间 `[startDate, endDateExclusive)`（如 `['2026-03-01', '2026-03-29')`）。 */
export type HealthBaselineWindow = {
  /** 窗口起始本地日期（含，格式 `YYYY-MM-DD`，如 `'2026-03-01'`）。 */
  startDate: string;
  /** 窗口结束本地日期（不含，格式 `YYYY-MM-DD`，如 `'2026-03-29'`）。 */
  endDateExclusive: string;
};

/** 计算 Apple Health 个人基线的输入参数。 */
export type ComputeHealthBaselinesInput = {
  /** 需要计算基线的健康指标列表（如 `['steps', 'resting-heart-rate']`，非基线指标会自动跳过）。 */
  metrics: readonly AppleHealthMetricId[];
  /** 基线窗口内的每日健康记录（仅使用无 `localHour` 的按日汇总记录）。 */
  /** Daily records inside the baseline window. */
  baselineRecords: readonly AppleHealthRecord[];
  /** 本次返回给调用方的记录列表，用于查找 `latestLocalDate` 对应的对比日数值。 */
  /** Records being returned; the comparison day is looked up here. */
  records: readonly AppleHealthRecord[];
  window: HealthBaselineWindow;
  /** 本次查询的最后一天本地日期（如 `'2026-03-29'`），用来和基线均值/标准差对比。 */
  /** The last requested local day, compared against the baseline. */
  latestLocalDate: string;
  /** 设备当前的本地“今天”日期；累积型指标（如步数、活动热量）在今天结束前会被标记为 `partialDay: true`。 */
  /** Today on the device; a cumulative total for it is still incomplete. */
  todayLocalDate: string;
};

const SLEEP_SCHEDULE_COMPONENTS = [
  SLEEP_SCHEDULE_BEDTIME_COMPONENT,
  SLEEP_SCHEDULE_WAKE_COMPONENT,
] as const;

/**
 * 基于按日样本计算各指标的个人基线（`sleep-schedule` 会拆分为入睡、起床两个分量分别计算）：
 * 窗口内有效样本天数至少达到 `APPLE_HEALTH_BASELINE_MIN_SAMPLE_DAYS` 才产出结果，
 * 输出均值、样本标准差（n-1 分母）与最大/最小值（保留两位小数），并在有对比日数据时计算 `deltaPercent`、`zScore` 和 `partialDay`。
 */
export function computeHealthBaselines(input: ComputeHealthBaselinesInput): AppleHealthBaseline[] {
  const baselines: AppleHealthBaseline[] = [];
  for (const metric of input.metrics) {
    if (!isAppleHealthBaselineMetric(metric)) {
      continue;
    }
    const components = metric === 'sleep-schedule' ? SLEEP_SCHEDULE_COMPONENTS : [undefined];
    for (const component of components) {
      const baseline = computeBaseline(input, metric, component);
      if (baseline !== undefined) {
        baselines.push(baseline);
      }
    }
  }
  return baselines;
}

function computeBaseline(
  input: ComputeHealthBaselinesInput,
  metric: AppleHealthMetricId,
  component: string | undefined,
): AppleHealthBaseline | undefined {
  const samples: number[] = [];
  for (const record of input.baselineRecords) {
    if (
      record.metric !== metric ||
      record.localHour !== undefined ||
      record.localDate < input.window.startDate ||
      record.localDate >= input.window.endDateExclusive
    ) {
      continue;
    }
    const sample = sampleValue(record, component);
    if (sample !== undefined) {
      samples.push(sample);
    }
  }
  if (samples.length < APPLE_HEALTH_BASELINE_MIN_SAMPLE_DAYS) {
    return undefined;
  }
  const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  const variance =
    samples.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (samples.length - 1);
  const stdDev = Math.sqrt(variance);
  const baseline: AppleHealthBaseline = {
    metric,
    unit: appleHealthMetricUnit(metric),
    startDate: input.window.startDate,
    endDateExclusive: input.window.endDateExclusive,
    sampleDays: samples.length,
    mean: round2(mean),
    stdDev: round2(stdDev),
    min: round2(Math.min(...samples)),
    max: round2(Math.max(...samples)),
  };
  if (component !== undefined) {
    baseline.component = component;
  }
  const latestRecord = input.records.find(
    (record) =>
      record.metric === metric &&
      record.localHour === undefined &&
      record.localDate === input.latestLocalDate,
  );
  const latestValue = latestRecord === undefined ? undefined : sampleValue(latestRecord, component);
  if (latestValue !== undefined) {
    const latest: AppleHealthBaselineLatest = {
      localDate: input.latestLocalDate,
      value: round2(latestValue),
    };
    if (mean > 0) {
      latest.deltaPercent = round2(((latestValue - mean) / mean) * 100);
    }
    if (stdDev > 0) {
      latest.zScore = round2((latestValue - mean) / stdDev);
    }
    if (
      input.latestLocalDate === input.todayLocalDate &&
      APPLE_HEALTH_CUMULATIVE_METRIC_IDS.includes(metric)
    ) {
      latest.partialDay = true;
    }
    baseline.latest = latest;
  }
  return baseline;
}

function sampleValue(record: AppleHealthRecord, component: string | undefined): number | undefined {
  const value = component === undefined ? record.value : record.components?.[component];
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
