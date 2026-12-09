/**
 * 模型上下文预算与已占用 token 估算工具。
 *
 * 供 Host 与前端（Desktop/CLI）共用同一套窗口计算口径，用于模型切换预检、自动压缩触发判断
 * 与待发送输入估算（如 128k 窗口扣除输出预留与 5% 安全余量，再与 80% 软上限取较小值）；
 * 最终结果以持有真实模型配置的 Host 为准。
 */
import {
  DEFAULT_MODEL_CONTEXT_WINDOW,
  DEFAULT_MODEL_MAX_OUTPUT_TOKENS,
} from '../config/config.js';
import type { SessionContextSnapshot } from './context-telemetry.js';
import type { ContextUsageSnapshot } from './usage.js';

/**
 * 模型切换时的上下文软上限比例（0.8），将迁移后的占用控制在供应商硬限制之下，
 * 确保下一轮对话仍留有足够的工作空间。
 */
/** Keep migration below the hard provider limit so the next turn has working room. */
export const MODEL_SWITCH_CONTEXT_SOFT_LIMIT_RATIO = 0.8;

/** 计算模型上下文预算时的输入参数，缺省时回退到全局默认窗口与最大输出配置。 */
export type ModelContextBudgetInput = {
  /** 模型总上下文窗口大小（token）；无效或未提供时使用默认值。 */
  contextWindow?: number;
  /** 模型单次最大输出 token 上限；无效或未提供时使用默认值。 */
  maxOutputTokens?: number;
};

/** 经保守裁剪后的模型上下文预算分解结果（单位：token）。 */
export type ModelContextBudget = {
  /** 生效的模型总上下文窗口大小。 */
  contextWindow: number;
  /** 为模型回复预留的输出 token 额度，上限不超过 `contextWindow - 1`。 */
  outputReserve: number;
  /** 安全余量（至少 4096 或窗口的 5%），吸收分词误差与系统开销。 */
  safetyReserve: number;
  /** 实际可用于输入上下文的预算，取硬预算与软上限比例二者中的较小值（至少为 1）。 */
  inputBudget: number;
};

/**
 * 计算 Host 与前端共用的保守模型输入预算。
 * 同时受硬余量（总窗口减去输出预留与安全余量）和 80% 软上限约束，最终以 Host 读取到的真实配置为准。
 */
/**
 * Resolve a conservative target-model input budget shared by Host and shells.
 * Host remains authoritative because it resolves the model values from config.
 */
export function resolveModelContextBudget(input: ModelContextBudgetInput): ModelContextBudget {
  const contextWindow = positiveInteger(input.contextWindow, DEFAULT_MODEL_CONTEXT_WINDOW);
  const outputReserve = Math.min(
    contextWindow - 1,
    positiveInteger(input.maxOutputTokens, DEFAULT_MODEL_MAX_OUTPUT_TOKENS),
  );
  const safetyReserve = Math.max(4_096, Math.ceil(contextWindow * 0.05));
  const hardInputBudget = Math.max(1, contextWindow - outputReserve - safetyReserve);
  const softInputBudget = Math.max(
    1,
    Math.floor(contextWindow * MODEL_SWITCH_CONTEXT_SOFT_LIMIT_RATIO),
  );
  return {
    contextWindow,
    outputReserve,
    safetyReserve,
    inputBudget: Math.min(hardInputBudget, softInputBudget),
  };
}

/**
 * 从会话上下文快照或旧版用量快照中读取当前已占用的 token 数（向上取整）。
 *
 * 优先使用新版 `SessionContextSnapshot.occupancy`（已知状态下已包含缓存与输出 token），
 * 若占用状态未知则返回 `undefined` 而非误报 `0`；旧版 `ContextUsageSnapshot` 保留按
 * `tokensUsed -> promptTokens -> totalTokens -> contextRatio * tokensLimit` 的降级链。
 */
/**
 * Prefer Host snapshot occupancy (cache + output already included when known).
 * Unknown occupancy is not 0. Legacy ContextUsageSnapshot keeps prior fallbacks.
 */
export function readContextOccupiedTokens(
  usage: ContextUsageSnapshot | SessionContextSnapshot | null | undefined,
): number | undefined {
  if (!usage) {
    return undefined;
  }
  if ('occupancy' in usage) {
    if (usage.occupancy.kind !== 'known') {
      return undefined;
    }
    return Math.ceil(usage.occupancy.tokensUsed);
  }
  const ratioEstimate =
    typeof usage.contextRatio === 'number' &&
    Number.isFinite(usage.contextRatio) &&
    typeof usage.tokensLimit === 'number' &&
    Number.isFinite(usage.tokensLimit)
      ? usage.contextRatio * usage.tokensLimit
      : undefined;
  const value = usage.tokensUsed ?? usage.promptTokens ?? usage.totalTokens ?? ratioEstimate;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.ceil(value)
    : undefined;
}

/**
 * 粗略估算尚未发送的用户本轮输入及其附件、上下文引用的 token 数。
 * 文本按每 4 字符约 1 token 向上取整，每个附件和上下文引用各按 1024 token 计（如 400 字 + 1 个附件 ≈ 1124 token）。
 */
/** Conservative fallback for the not-yet-sent user turn and structured refs. */
export function estimatePendingPromptTokens(input: {
  text: string;
  attachmentCount?: number;
  contextRefCount?: number;
}): number {
  const textTokens = Math.ceil(input.text.length / 4);
  const attachmentTokens = positiveCount(input.attachmentCount) * 1_024;
  const contextRefTokens = positiveCount(input.contextRefCount) * 1_024;
  return textTokens + attachmentTokens + contextRefTokens;
}

function positiveInteger(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : fallback;
}

function positiveCount(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}
