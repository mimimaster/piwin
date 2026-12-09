/**
 * 后台健康摘要同步与定时简报（ADR 0062 M2）。
 * 定义已配对手机上传每日健康汇总（如睡眠、心率、步数）的 HTTP 接口与校验规则、Host 存储端口，
 * 以及存储开关、保留天数和定时简报（digest）的配置规范化逻辑。
 *
 * Background health summaries (ADR 0062 M2): the batch a paired phone uploads,
 * the Host-side settings that decide whether it is kept, and the scheduled
 * digest that reads what was kept.
 */

import type { ClientToolParseResult } from '../tools/client-tool.js';
import type { ModelRef } from '../host/host.js';
import {
  APPLE_HEALTH_MAX_METRICS_PER_CALL,
  parseAppleHealthRecords,
  type AppleHealthRecord,
} from './apple-health.js';
import {
  APPLE_HEALTH_METRIC_IDS,
  isAppleHealthLocalDate,
  isAppleHealthMetricId,
  type AppleHealthMetricId,
} from './apple-health-metrics.js';

/** 手机端上传健康摘要批次的 Host HTTP 路径。 */
export const HEALTH_SUMMARY_SYNC_PATH = '/v1/device-health/summaries:sync';
/** 删除指定设备已存储健康摘要的 Host HTTP 路径。 */
export const HEALTH_SUMMARY_DELETE_PATH = '/v1/device-health/summaries';
/** 单次同步批次允许的最大请求体字节数（256 KiB）。 */
export const HEALTH_SUMMARY_MAX_BATCH_BYTES = 262_144;
/**
 * 单次同步批次可覆盖的最大本地天数窗口（90 天），因为每次上传会整天重算并覆盖该窗口。
 * A batch recomputes whole local days; this bounds how far back one reaches.
 */
export const HEALTH_SUMMARY_MAX_WINDOW_DAYS = 90;
/** Host 端健康摘要默认保留天数（90 天）。 */
export const HEALTH_SUMMARY_DEFAULT_RETENTION_DAYS = 90;
/** Host 端健康摘要允许配置的最大保留天数（365 天）。 */
export const HEALTH_SUMMARY_MAX_RETENTION_DAYS = 365;
/** HTTP 入口传递已鉴权设备标识的请求头名（批次正文禁止自报设备 ID）。 */
export const HEALTH_SUMMARY_DEVICE_ID_HEADER = 'x-piwin-device-id';

/**
 * 手机端单次上传的健康摘要批次（v1）。
 * 手机会重算 `[startDate, endDateExclusive)` 窗口内所列指标的每一天数据，
 * 服务端直接按整窗覆盖：窗口内未出现在 `records` 里的日期视为已无数据。
 *
 * One upload from the phone. The phone recomputes every listed metric for
 * every local day of the window, so the batch replaces that window outright:
 * a day with no record in it has no data any more.
 */
export type HealthSummarySyncBatchV1 = {
  schemaVersion: 1;
  batchId: string;
  generatedAt: string;
  timeZone: string;
  startDate: string;
  endDateExclusive: string;
  metrics: AppleHealthMetricId[];
  /** 仅允许按天汇总记录，不存储按小时分桶的数据。Daily records only; hourly buckets are never stored. */
  records: AppleHealthRecord[];
};

/** Host 应用同步批次后的结果。 */
export type HealthSummarySyncResult = {
  /** 当已有更新的批次覆盖该窗口而忽略本次写入时为 `false`。False when a newer batch already covered this window. */
  applied: boolean;
  storedRecords: number;
};

/** 单个已配对设备在 Host 端的健康摘要存储状态。 */
export type HealthSummaryDeviceStatus = {
  deviceId: string;
  lastSyncAt: string;
  timeZone: string;
  recordCount: number;
  oldestLocalDate?: string;
  newestLocalDate?: string;
};

/** 最近一次健康定时简报的执行状态摘要。 */
export type HealthDigestRunStatus = {
  lastRunAt?: string;
  lastStatus?: 'ok' | 'error' | 'skipped';
  lastMessage?: string;
  lastSessionId?: string;
};

/** 健康摘要存储与定时简报的整体运行状态视图。 */
export type HealthSummaryStatus = {
  storageEnabled: boolean;
  devices: HealthSummaryDeviceStatus[];
  digest: HealthDigestRunStatus & { enabled: boolean };
};

/**
 * Host HTTP 入口依赖的健康摘要同步端口，由 `@piwin/host-runtime` 注入具体实现。
 * What the Host HTTP ingress needs; implemented by the Host runtime.
 */
export interface HealthSummarySyncPort {
  /** 用户是否已开启 Host 端健康摘要存储。Whether the user turned Host-side storage on. */
  isStorageEnabled(): Promise<boolean>;
  sync(deviceId: string, batch: HealthSummarySyncBatchV1): Promise<HealthSummarySyncResult>;
  deleteDevice(deviceId: string): Promise<void>;
}

/** 健康定时简报的执行周期：`daily`（每日）或 `weekly`（每周）。 */
export type HealthDigestCadence = 'daily' | 'weekly';

/** 健康定时简报配置。 */
export type HealthDigestConfig = {
  enabled: boolean;
  /** 用户显式指定的模型；简报不会静默回退到其他模型。Chosen by the user; the digest never falls back to another model. */
  model: ModelRef | null;
  cadence: HealthDigestCadence;
  /** Host 本地墙钟时间（`HH:MM`）。Host-local wall clock, `HH:MM`. */
  time: string;
  /** 周几（0 = 周日 … 6 = 周六），仅 `weekly` 周期生效。0 = Sunday … 6 = Saturday; used by the weekly cadence. */
  weekday: number;
  metrics: AppleHealthMetricId[];
};

/** 健康子系统完整配置（包含摘要存储与定时简报）。 */
export type HealthConfig = {
  /** 是否保留已配对手机上传的每日健康摘要，默认关闭直到用户主动启用。Keep the daily summaries paired phones upload. Off until the user turns it on. */
  summaryStore: {
    enabled: boolean;
    retentionDays: number;
  };
  digest: HealthDigestConfig;
};

/** 定时健康简报默认包含的核心 Apple Health 指标集合。 */
export const DEFAULT_HEALTH_DIGEST_METRICS: readonly AppleHealthMetricId[] = [
  'sleep-duration',
  'sleep-schedule',
  'resting-heart-rate',
  'heart-rate-variability',
  'steps',
  'active-energy',
  'exercise-minutes',
  'workouts',
];

/** 创建默认关闭的健康配置对象（默认保留 90 天、每日 08:00、内置默认指标集）。 */
export function createDefaultHealthConfig(): HealthConfig {
  return {
    summaryStore: { enabled: false, retentionDays: HEALTH_SUMMARY_DEFAULT_RETENTION_DAYS },
    digest: {
      enabled: false,
      model: null,
      cadence: 'daily',
      time: '08:00',
      weekday: 1,
      metrics: [...DEFAULT_HEALTH_DIGEST_METRICS],
    },
  };
}

const DIGEST_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * 将磁盘读取或外部传入的配置整理为合法的 `HealthConfig`。
 * 保留天数限制在 `7` 到 `365` 天之间；若未开启摘要存储或未选模型，定时简报会自动设为关闭，避免“开着却空转”。
 *
 * Coerce stored config into a usable shape. A digest that cannot run — no
 * model chosen, or nothing stored to read — is normalized to off rather than
 * left "enabled" and silently idle.
 */
export function normalizeHealthConfig(value: unknown): HealthConfig {
  const defaults = createDefaultHealthConfig();
  if (!isPlainRecord(value)) {
    return defaults;
  }
  const store = isPlainRecord(value.summaryStore) ? value.summaryStore : {};
  const digest = isPlainRecord(value.digest) ? value.digest : {};
  const retentionDays =
    typeof store.retentionDays === 'number' && Number.isInteger(store.retentionDays)
      ? Math.min(Math.max(store.retentionDays, 7), HEALTH_SUMMARY_MAX_RETENTION_DAYS)
      : defaults.summaryStore.retentionDays;
  const storeEnabled = store.enabled === true;
  const model = readModelRef(digest.model);
  const metrics = readMetrics(digest.metrics);
  return {
    summaryStore: { enabled: storeEnabled, retentionDays },
    digest: {
      enabled: digest.enabled === true && storeEnabled && model !== null,
      model,
      cadence: digest.cadence === 'weekly' ? 'weekly' : 'daily',
      time:
        typeof digest.time === 'string' && DIGEST_TIME_PATTERN.test(digest.time)
          ? digest.time
          : defaults.digest.time,
      weekday:
        typeof digest.weekday === 'number' &&
        Number.isInteger(digest.weekday) &&
        digest.weekday >= 0 &&
        digest.weekday <= 6
          ? digest.weekday
          : defaults.digest.weekday,
      metrics: metrics.length > 0 ? metrics : defaults.digest.metrics,
    },
  };
}

/**
 * 严格解析并校验手机上传的 `HealthSummarySyncBatchV1` 请求体。
 * 拒绝未知字段（防止请求体自报设备 ID）、校验日期窗口不超过 90 天、校验指标列表无重复且在白名单内，
 * 并确保每条记录都是按天汇总且落在 `[startDate, endDateExclusive)` 窗口内。
 */
export function parseHealthSummarySyncBatch(
  value: unknown,
): ClientToolParseResult<HealthSummarySyncBatchV1> {
  if (!isPlainRecord(value)) {
    return fail('health summary batch must be a plain object');
  }
  const allowed = new Set([
    'schemaVersion',
    'batchId',
    'generatedAt',
    'timeZone',
    'startDate',
    'endDateExclusive',
    'metrics',
    'records',
  ]);
  // A body that names its own device is refused: identity comes from the credential.
  if (Object.keys(value).some((key) => !allowed.has(key))) {
    return fail('health summary batch has unknown fields');
  }
  if (value.schemaVersion !== 1) {
    return fail('health summary batch schemaVersion must be 1');
  }
  if (
    typeof value.batchId !== 'string' ||
    value.batchId.length === 0 ||
    value.batchId.length > 128 ||
    !/^[A-Za-z0-9_-]+$/.test(value.batchId)
  ) {
    return fail('health summary batch id is invalid');
  }
  if (typeof value.generatedAt !== 'string' || !Number.isFinite(Date.parse(value.generatedAt))) {
    return fail('health summary batch generatedAt is invalid');
  }
  if (
    typeof value.timeZone !== 'string' ||
    value.timeZone.length === 0 ||
    value.timeZone.length > 64 ||
    !/^[A-Za-z0-9_+\-/]+$/.test(value.timeZone)
  ) {
    return fail('health summary batch timeZone is invalid');
  }
  if (
    typeof value.startDate !== 'string' ||
    typeof value.endDateExclusive !== 'string' ||
    !isAppleHealthLocalDate(value.startDate) ||
    !isAppleHealthLocalDate(value.endDateExclusive) ||
    value.startDate >= value.endDateExclusive
  ) {
    return fail('health summary batch window is invalid');
  }
  const windowDays =
    (Date.parse(`${value.endDateExclusive}T00:00:00Z`) -
      Date.parse(`${value.startDate}T00:00:00Z`)) /
    86_400_000;
  if (windowDays > HEALTH_SUMMARY_MAX_WINDOW_DAYS) {
    return fail('health summary batch window exceeds 90 days');
  }
  const metrics = readMetrics(value.metrics);
  if (
    !Array.isArray(value.metrics) ||
    metrics.length !== value.metrics.length ||
    metrics.length === 0 ||
    metrics.length > APPLE_HEALTH_MAX_METRICS_PER_CALL
  ) {
    return fail('health summary batch metrics must be 1..8 unique allowlisted ids');
  }
  const records = parseAppleHealthRecords(value.records, { requestedMetrics: metrics });
  if (!records.ok) {
    return records;
  }
  for (const record of records.value) {
    if (record.localHour !== undefined) {
      return fail('health summary batch records must be daily');
    }
    if (record.localDate < value.startDate || record.localDate >= value.endDateExclusive) {
      return fail('health summary batch record is outside its window');
    }
  }
  return {
    ok: true,
    value: {
      schemaVersion: 1,
      batchId: value.batchId,
      generatedAt: value.generatedAt,
      timeZone: value.timeZone,
      startDate: value.startDate,
      endDateExclusive: value.endDateExclusive,
      metrics,
      records: records.value,
    },
  };
}

function readMetrics(value: unknown): AppleHealthMetricId[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const metrics: AppleHealthMetricId[] = [];
  for (const item of value) {
    if (typeof item === 'string' && isAppleHealthMetricId(item) && !metrics.includes(item)) {
      metrics.push(item);
    }
  }
  return metrics.slice(0, APPLE_HEALTH_METRIC_IDS.length);
}

function readModelRef(value: unknown): ModelRef | null {
  if (!isPlainRecord(value)) {
    return null;
  }
  if (
    typeof value.providerId !== 'string' ||
    value.providerId.length === 0 ||
    typeof value.modelId !== 'string' ||
    value.modelId.length === 0
  ) {
    return null;
  }
  return value as ModelRef;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function fail(reason: string): { ok: false; reason: string } {
  return { ok: false, reason };
}
