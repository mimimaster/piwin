/**
 * Apple Health 健康指标白名单、标准单位与日期格式校验。
 * 健康数据读取和个人基线计算共用此文件，保证跨端指标 ID、单位与日期格式一致。
 */
/**
 * Apple Health metric allowlist: ids, canonical units, and the shape rules
 * shared by the read contract and the baseline contract.
 */

/** 允许跨端读取与汇总的 Apple Health 指标 ID 白名单（如 `'steps'`、`'sleep-duration'`、`'resting-heart-rate'`）。 */
export const APPLE_HEALTH_METRIC_IDS = [
  'steps',
  'active-energy',
  'exercise-minutes',
  'workouts',
  'sleep-duration',
  'sleep-stages',
  'resting-heart-rate',
  'heart-rate-variability',
  'sleep-schedule',
  'body-mass',
  'body-fat-percentage',
  'vo2-max',
  'respiratory-rate',
  'blood-oxygen',
  'wrist-temperature',
  'mindful-minutes',
  'time-in-daylight',
] as const;

/** Apple Health 合法指标 ID 类型。 */
export type AppleHealthMetricId = (typeof APPLE_HEALTH_METRIC_IDS)[number];

/** Apple Health 指标对应的标准单位（如 `'count'`、`'kcal'`、`'bpm'`、`'degC'`）。 */
export type AppleHealthUnit =
  | 'count'
  | 'kcal'
  | 'minute'
  | 'bpm'
  | 'ms'
  | 'kg'
  | 'percent'
  | 'ml/kg/min'
  | 'breaths/min'
  | 'degC';

/**
 * HealthKit 按时间区间累加求和的指标（如步数 `steps`、活动热量 `active-energy`）。
 * 只有这类指标支持按小时分桶，且在当天尚未结束时会被标记为不完整（`partialDay`）。
 */
/**
 * Metrics HealthKit sums over an interval. Only these have hourly buckets, and
 * only these are incomplete while the day is still running.
 */
export const APPLE_HEALTH_CUMULATIVE_METRIC_IDS: readonly AppleHealthMetricId[] = [
  'steps',
  'active-energy',
  'exercise-minutes',
  'mindful-minutes',
  'time-in-daylight',
];

const METRIC_SET: ReadonlySet<string> = new Set(APPLE_HEALTH_METRIC_IDS);

const METRIC_UNITS: Record<AppleHealthMetricId, AppleHealthUnit> = {
  steps: 'count',
  'active-energy': 'kcal',
  'exercise-minutes': 'minute',
  workouts: 'minute',
  'sleep-duration': 'minute',
  'sleep-stages': 'minute',
  'resting-heart-rate': 'bpm',
  'heart-rate-variability': 'ms',
  'sleep-schedule': 'minute',
  'body-mass': 'kg',
  'body-fat-percentage': 'percent',
  'vo2-max': 'ml/kg/min',
  'respiratory-rate': 'breaths/min',
  'blood-oxygen': 'percent',
  'wrist-temperature': 'degC',
  'mindful-minutes': 'minute',
  'time-in-daylight': 'minute',
};

/**
 * `sleep-schedule` 主睡眠时段的入睡时间分量名。
 * 以“前一个本地日正午起的分钟数”计量（如 23:30 → 690，01:00 → 780），
 * 让跨午夜的入睡时间保持线性递增，可直接求均值与标准差。
 */
/**
 * `sleep-schedule` clock components for the main sleep episode of a night.
 * Bedtime counts minutes from noon of the previous local day so that times on
 * both sides of midnight stay ordered and averageable (23:30 → 690, 01:00 → 780).
 */
export const SLEEP_SCHEDULE_BEDTIME_COMPONENT = 'bedtime-minutes-after-noon';
/** `sleep-schedule` 主睡眠时段的起床时间分量名（当天 00:00 起的分钟数，如 07:30 → 450）。 */
export const SLEEP_SCHEDULE_WAKE_COMPONENT = 'wake-minute-of-day';

/** 检查字符串是否为白名单内的 `AppleHealthMetricId`（如 `'steps'`）。 */
export function isAppleHealthMetricId(value: string): value is AppleHealthMetricId {
  return METRIC_SET.has(value);
}

/** 返回指定健康指标对应的唯一标准单位（如 `'steps'` → `'count'`，`'body-mass'` → `'kg'`）。 */
export function appleHealthMetricUnit(metric: AppleHealthMetricId): AppleHealthUnit {
  return METRIC_UNITS[metric];
}

const LOCAL_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 检查字符串是否为真实存在的公历日期（`YYYY-MM-DD`，如拒绝 `'2026-02-30'`）。 */
/** A real calendar date written as YYYY-MM-DD. */
export function isAppleHealthLocalDate(value: string): boolean {
  const match = LOCAL_DATE_PATTERN.exec(value);
  if (!match || match[1] === undefined || match[2] === undefined || match[3] === undefined) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}
