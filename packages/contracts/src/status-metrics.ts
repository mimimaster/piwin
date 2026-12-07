/**
 * CLI 状态栏与 Desktop 输入框状态条共用的纯指标计算与格式化工具。
 * 统一汇总首字延迟（TTFT）、输出速度（tok/s）、对话轮次、Token 用量、提示词缓存命中率、
 * 费用与上下文占用，各端再按当前宽度挑选要显示的条目（如宽屏展示完整费用，窄屏只显示核心计数）。
 *
 * Shared status-bar metrics for the CLI status line and the Desktop composer
 * bar: first-token latency, speed, session turns, tokens, cache, cost and context.
 * Pure; each shell decides which of these to draw for its width.
 */
import { computePromptCacheHitRate, computeTokensPerSecond, type SessionUsageTotals, type UsageReasoningTiming } from './usage.js';

/** 状态指标的配色等级：正常（ok）、警告（warn）、严重（critical），用于高亮慢响应或高上下文占用。 */
export type StatusTone = 'ok' | 'warn' | 'critical';
/** 按终端或窗口宽度划分的状态栏展示档位（如 `wide` 展示全部指标，`narrow` 仅展示精简项）。 */
export type StatusTier = 'wide' | 'medium' | 'narrow';

/** 单次模型请求的耗时与 Token 计数（如 `firstTokenMs`、`completionTokens`），用于计算首字延迟、速度与缓存命中率。 */
export type StatusRequestTiming = {
  promptTokens?: number | undefined;
  cacheReadTokens?: number | undefined;
  cacheWriteTokens?: number | undefined;
  completionTokens?: number | undefined;
  durationMs?: number | undefined;
  firstTokenMs?: number | undefined;
  reasoningTokens?: number | undefined;
  firstTokenKind?: UsageReasoningTiming['firstTokenKind'] | undefined;
};

/** 上下文窗口占用计算参数（已用 Token、上限及是否为估算值，如 `used: 64000, limit: 200000`）。 */
export type StatusContextInput = { used: number; limit: number; estimated?: boolean };

/** 组装状态栏指标所需的原始数据（会话累计用量、最近一次请求与上下文窗口信息）。 */
export type StatusMetricsInput = {
  totals?: SessionUsageTotals | null | undefined;
  /**
   * 实时收到的最新一次请求数据（来自 `usage/update`），优先级高于 `totals.latestRequest`。
   *
   * The newest request seen live (usage/update); wins over the totals copy.
   */
  lastRequest?: StatusRequestTiming | null | undefined;
  context?: { tokensUsed?: number; tokensLimit?: number; estimated?: boolean } | null | undefined;
};

/** 计算后的上下文占用指标（含占用比例、是否估算与配色等级，如 `ratio: 0.72, tone: 'warn'`）。 */
export type StatusContextMetric = { used: number; limit: number; ratio: number; estimated: boolean; tone: StatusTone };

/** 供 CLI / Desktop 状态栏直接渲染的指标集合；暂无数据的字段保持省略。 */
export type StatusMetrics = {
  ttftMs?: number;
  ttftTone?: StatusTone;
  tokensPerSecond?: number;
  lastDurationMs?: number;
  /**
   * 当前会话的用户提问轮次；为 0 时省略。
   *
   * User turns in the session; omitted while zero.
   */
  userTurnCount?: number;
  /**
   * 累计输入 Token 总量（含常规 prompt、缓存读取与缓存写入）。
   *
   * All input incl. cache reads/writes.
   */
  inputTokens?: number;
  outputTokens?: number;
  /**
   * 最近一次请求的提示词缓存命中率（取最新请求而非整场均值，避免早期命中掩盖当前失效）。
   *
   * Prompt-cache hit rate of the latest request (not the session average).
   */
  cacheHitRate?: number;
  /**
   * 累计估算费用（美元），仅在 Host 至少对一次请求完成计价时提供（如 `0.14`）。
   *
   * Only when the Host priced at least one request.
   */
  costUsd?: number;
  context?: StatusContextMetric;
};

/** 启用 `wide` 宽屏状态栏的最小列数阈值（120 列）。 */
export const STATUS_WIDE_MIN = 120;
/** 启用 `medium` 中等状态栏的最小列数阈值（80 列）。 */
export const STATUS_MEDIUM_MIN = 80;

/** 根据终端列数或容器宽度返回对应的状态栏档位（`>= 120` 为 `wide`，`>= 80` 为 `medium`，其余为 `narrow`）。 */
export function pickStatusTier(width: number): StatusTier {
  return width >= STATUS_WIDE_MIN ? 'wide' : width >= STATUS_MEDIUM_MIN ? 'medium' : 'narrow';
}

/** 按上下文占用比例返回配色等级（`>= 90%` 为 `critical`，`>= 70%` 为 `warn`，其余为 `ok`）。 */
export function contextTone(ratio: number): StatusTone {
  return ratio >= 0.9 ? 'critical' : ratio >= 0.7 ? 'warn' : 'ok';
}

/** 按首字延迟（毫秒）返回配色等级（`> 5000ms` 为 `critical`，`> 2000ms` 为 `warn`，其余为 `ok`）。 */
export function ttftTone(ms: number): StatusTone {
  return ms > 5000 ? 'critical' : ms > 2000 ? 'warn' : 'ok';
}

/** 将 Token 数量格式化为简短文本（如 `1200000` → `1.2M`、`12400` → `12k`、`850` → `850`），负数按 0 处理。 */
export function formatCompactTokens(value: number): string {
  const n = Math.max(0, value);
  if (n >= 1_000_000) return `${trimZero((n / 1_000_000).toFixed(1))}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(Math.round(n));
}

/** 将毫秒耗时格式化为易读时长（如 `1230` → `1.23s`、`15400` → `15.4s`、`95000` → `1m35s`）。 */
export function formatStatusSeconds(ms: number): string {
  const seconds = Math.max(0, ms) / 1000;
  if (seconds < 10) return `${seconds.toFixed(2)}s`;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}m${String(whole % 60).padStart(2, '0')}s`;
}

/** 将美元金额格式化为状态栏文本（如 `0.004` → `<$0.01`，`0.15` → `$0.15`）。 */
export function formatStatusUsd(usd: number): string {
  return usd < 0.01 ? '<$0.01' : `$${usd.toFixed(2)}`;
}

/** 按上下文占用比例生成等宽进度条（默认 6 格，如 `0.5` → `▰▰▰▱▱▱`）。 */
export function contextBar(ratio: number, cells = 6): string {
  const filled = Math.max(0, Math.min(cells, Math.round(Math.max(0, ratio) * cells)));
  return '▰'.repeat(filled) + '▱'.repeat(cells - filled);
}

function trimZero(text: string): string {
  return text.endsWith('.0') ? text.slice(0, -2) : text;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * 根据会话累计用量、最新请求耗时与上下文快照计算完整的 `StatusMetrics`。
 * 自动跳过缺失或非有限数值，`lastRequest` 优先于 `totals.latestRequest`。
 */
export function buildStatusMetrics(input: StatusMetricsInput): StatusMetrics {
  const metrics: StatusMetrics = {};
  const totals = input.totals ?? undefined;
  const request = input.lastRequest ?? totals?.latestRequest;
  if (request) {
    if (finite(request.firstTokenMs)) {
      metrics.ttftMs = request.firstTokenMs;
      metrics.ttftTone = ttftTone(request.firstTokenMs);
    }
    if (finite(request.durationMs) && request.durationMs > 0) metrics.lastDurationMs = request.durationMs;
    if (finite(request.completionTokens)) {
      const speed = computeTokensPerSecond({
        completionTokens: request.completionTokens,
        ...(request.durationMs !== undefined ? { durationMs: request.durationMs } : {}),
        ...(request.firstTokenMs !== undefined ? { firstTokenMs: request.firstTokenMs } : {}),
        ...(request.reasoningTokens !== undefined ? { reasoningTokens: request.reasoningTokens } : {}),
        ...(request.firstTokenKind !== undefined ? { firstTokenKind: request.firstTokenKind } : {}),
      });
      if (speed !== null) metrics.tokensPerSecond = speed;
    }
    // The latest request shows whether the cache holds right now; a session
    // average hides a miss behind earlier hits.
    if (finite(request.promptTokens) || finite(request.cacheReadTokens) || finite(request.cacheWriteTokens)) {
      const hit = computePromptCacheHitRate({
        promptTokens: finite(request.promptTokens) ? request.promptTokens : 0,
        cacheReadTokens: finite(request.cacheReadTokens) ? request.cacheReadTokens : 0,
        cacheWriteTokens: finite(request.cacheWriteTokens) ? request.cacheWriteTokens : 0,
      });
      if (hit !== null) metrics.cacheHitRate = hit;
    }
  }
  if (totals && totals.entryCount > 0) {
    if (totals.userTurnCount > 0) metrics.userTurnCount = totals.userTurnCount;
    metrics.inputTokens = totals.promptTokens + totals.cacheReadTokens + totals.cacheWriteTokens;
    metrics.outputTokens = totals.completionTokens;
    if (finite(totals.estimatedCostUsd) && (totals.pricedEntryCount ?? 1) > 0) metrics.costUsd = totals.estimatedCostUsd;
  }
  const context = input.context;
  if (context && finite(context.tokensUsed) && finite(context.tokensLimit) && context.tokensLimit > 0) {
    const ratio = context.tokensUsed / context.tokensLimit;
    metrics.context = {
      used: context.tokensUsed, limit: context.tokensLimit, ratio,
      estimated: context.estimated === true, tone: contextTone(ratio),
    };
  }
  return metrics;
}
