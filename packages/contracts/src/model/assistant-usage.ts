/**
 * 单次 Assistant 回复的用量与耗时记录类型及解析校验。
 * 用于统一记录各模型后端的 Token 消耗、首字延迟、总耗时和费用（如统计会话用量面板），并安全解析来自磁盘或事件的原始数据。
 */
import { isThinkingLevel, type ThinkingLevel } from '../host/host.js';
import type { UsageFirstTokenKind, UsageTimingScope } from './usage.js';

/** 单条 Assistant 消息的用量与延迟统计记录（如记录一次回答耗费了多少 Token、首字耗时几毫秒）。 */
export type AssistantUsageMeasurement = {
  /** 稳定唯一标识；建议由 `sessionId + runtimeGenerationId + messageId` 组合生成。 */
  measurementId: string; // stable; suggested key sessionId + runtimeGenerationId + messageId
  /** 所属会话 ID。 */
  sessionId: string;
  /** 关联的 Host Run ID（若在 Run 上下文中产生）。 */
  runId?: string;
  /** 本次测量的运行时实例编号（每次重启或重建后端实例会变化）。 */
  runtimeGenerationId?: string;
  /** 对应的 Assistant 消息 ID。 */
  messageId: string;
  /** 实际执行的模型 ID（如 `'claude-sonnet-4-5'`）。 */
  modelId?: string;
  /** 本次推理使用的思考深度等级（如 `'medium'`、`'high'`）。 */
  thinkingLevel?: ThinkingLevel;
  /** 输入提示词消耗的 Token 数。 */
  promptTokens?: number;
  /** 模型输出补全消耗的 Token 数。 */
  completionTokens?: number;
  /** 命中上下文缓存读取的 Token 数。 */
  cacheReadTokens?: number;
  /** 写入上下文缓存的 Token 数。 */
  cacheWriteTokens?: number;
  /** 总 Token 消耗（必填非负有限数）。 */
  totalTokens: number;
  /** 整体生成耗时（毫秒）。 */
  durationMs?: number;
  /** 首字到达耗时（TTFT，毫秒）。 */
  firstTokenMs?: number;
  /** 耗时统计范围：`request`（单次模型请求）或 `turn`（含工具调用的整轮对话）。 */
  timingScope?: UsageTimingScope;
  /** Reasoning tokens when the provider reports them; a subset of completionTokens. */
  reasoningTokens?: number;
  /** 首个输出 Token 的类型：`reasoning`（思考过程）或 `content`（正式回复）。 */
  firstTokenKind?: UsageFirstTokenKind;
  /** Direct USD charge reported by an external backend CLI when available. */
  costUsd?: number;
  /** 模型停止生成的原因（如 `'end_turn'`、`'max_tokens'`、`'tool_use'`）。 */
  stopReason?: string;
  /** 记录时间戳（ISO-8601 字符串）。 */
  recordedAt: string;
};

/** 从未知数据中安全解析 `AssistantUsageMeasurement`；缺少必填标识或数值非法（如负数、NaN）时返回 `null`。 */
export function parseAssistantUsageMeasurement(value: unknown): AssistantUsageMeasurement | null {
  if (!isRecord(value)) {
    return null;
  }
  if (
    !isNonEmptyString(value.measurementId) ||
    !isNonEmptyString(value.sessionId) ||
    !isNonEmptyString(value.messageId) ||
    !isNonEmptyString(value.recordedAt) ||
    !isFiniteNonNegativeNumber(value.totalTokens)
  ) {
    return null;
  }
  const measurement: AssistantUsageMeasurement = {
    measurementId: value.measurementId,
    sessionId: value.sessionId,
    messageId: value.messageId,
    totalTokens: value.totalTokens,
    recordedAt: value.recordedAt,
  };
  const runId = optionalNonEmptyString(value.runId);
  if (runId === false) return null;
  if (runId !== undefined) measurement.runId = runId;
  const runtimeGenerationId = optionalNonEmptyString(value.runtimeGenerationId);
  if (runtimeGenerationId === false) return null;
  if (runtimeGenerationId !== undefined) measurement.runtimeGenerationId = runtimeGenerationId;
  const modelId = optionalNonEmptyString(value.modelId);
  if (modelId === false) return null;
  if (modelId !== undefined) measurement.modelId = modelId;
  if (value.thinkingLevel !== undefined) {
    if (!isThinkingLevel(value.thinkingLevel)) return null;
    measurement.thinkingLevel = value.thinkingLevel;
  }
  const stopReason = optionalNonEmptyString(value.stopReason);
  if (stopReason === false) return null;
  if (stopReason !== undefined) measurement.stopReason = stopReason;
  if (!copyOptionalFiniteNonNegative(value, measurement, 'promptTokens')) return null;
  if (!copyOptionalFiniteNonNegative(value, measurement, 'completionTokens')) return null;
  if (!copyOptionalFiniteNonNegative(value, measurement, 'cacheReadTokens')) return null;
  if (!copyOptionalFiniteNonNegative(value, measurement, 'cacheWriteTokens')) return null;
  if (!copyOptionalFiniteNonNegative(value, measurement, 'durationMs')) return null;
  if (!copyOptionalFiniteNonNegative(value, measurement, 'firstTokenMs')) return null;
  if (value.timingScope !== undefined) {
    if (value.timingScope !== 'request' && value.timingScope !== 'turn') return null;
    measurement.timingScope = value.timingScope;
  }
  if (!copyOptionalFiniteNonNegative(value, measurement, 'reasoningTokens')) return null;
  if (!copyOptionalFiniteNonNegative(value, measurement, 'costUsd')) return null;
  if (value.firstTokenKind !== undefined) {
    if (value.firstTokenKind !== 'reasoning' && value.firstTokenKind !== 'content') return null;
    measurement.firstTokenKind = value.firstTokenKind;
  }
  return measurement;
}

function copyOptionalFiniteNonNegative(
  source: Record<string, unknown>,
  target: AssistantUsageMeasurement,
  key:
    | 'promptTokens'
    | 'completionTokens'
    | 'cacheReadTokens'
    | 'cacheWriteTokens'
    | 'durationMs'
    | 'firstTokenMs'
    | 'reasoningTokens'
    | 'costUsd',
): boolean {
  const value = source[key];
  if (value === undefined) {
    return true;
  }
  if (!isFiniteNonNegativeNumber(value)) {
    return false;
  }
  target[key] = value;
  return true;
}

function isFiniteNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function optionalNonEmptyString(value: unknown): string | undefined | false {
  if (value === undefined) return undefined;
  return isNonEmptyString(value) ? value : false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
