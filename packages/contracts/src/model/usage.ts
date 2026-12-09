/**
 * Token 与上下文用量观测数据结构（CE-OBS）。
 * Host 将 Pi `contextUsage` 和模型上报的用量转为 `AgentEvent`（`usage/update`），
 * 本文件定义上下文快照、账本记录、多维汇总报表、滚动调用日志，以及缓存命中率与生成速率计算函数。
 */
/**
 * Token / context usage contracts (CE-OBS).
 * Host maps Pi `contextUsage` / assistant usage → `AgentEvent` `usage/update`.
 */

import type { SessionScope, ThinkingLevel } from '../host/host.js';
import type { UsageCostEstimate, UsageCostTotals, UsagePricingCatalog } from './usage-cost.js';

/** 用量来源：`pi-contextUsage` 实时上下文占用、`assistant-usage` 模型结束上报用量、`host-estimate` Host 兜底估算。 */
export type UsageSource = 'pi-contextUsage' | 'assistant-usage' | 'host-estimate';
/** 耗时统计范围：`request` 仅计单次模型请求，`turn` 包含工具执行与用户审批等待时间。 */
/** Turn timing includes tool/approval waits; request timing describes one model call. */
export type UsageTimingScope = 'request' | 'turn';
/**
 * 流式输出收到的首个内容块类型：
 * - `reasoning`：思考过程流式下发，全部输出都落在首字之后；
 * - `content`：首字就是正文，隐藏思考发生在首字等待期间。
 */
/**
 * What the first observed stream increment carried. `reasoning` means the
 * model's thinking was streamed, so the whole output falls after the first
 * token; `content` means any reasoning happened unseen before it.
 */
export type UsageFirstTokenKind = 'reasoning' | 'content';

/** 推理 token 与首字类型信息，用于判断解码窗口内实际产出了哪些 token。 */
/** Reasoning accounting that decides which tokens the decode window covers. */
export type UsageReasoningTiming = {
  /** 服务商上报的推理 token 数，属于 `completionTokens` 的子集。 */
  /** Reasoning tokens when the provider reports them; a subset of completionTokens. */
  reasoningTokens?: number;
  firstTokenKind?: UsageFirstTokenKind;
};

/**
 * 上下文占用环形图浮层的分类明细（如系统提示词、工具定义、规则、对话历史各自占比）。
 * 已知的分类填估算 token 数，省略的分类在 UI 中显示为未知。
 */
/**
 * Optional category breakdown for context ring popover.
 * Values are token estimates when known; omitted categories render as unknown.
 */
export type ContextUsageBreakdown = {
  systemPromptTokens?: number;
  toolDefinitionsTokens?: number;
  rulesTokens?: number;
  skillsTokens?: number;
  mcpTokens?: number;
  conversationTokens?: number;
  /** 非模型直接上报时，标明分类估算的来源（`pi` 或 `host-estimate`）。 */
  /** How the breakdown was produced when not from the model. */
  source?: 'pi' | 'host-estimate';
};

/** 会话当前上下文窗口占用与最近一轮 token 消耗的实时快照。 */
/** Snapshot of context window and last-turn token accounting. */
export type ContextUsageSnapshot = {
  sessionId: string;
  /** Model id reported by Pi for this usage sample when available. */
  modelId?: string;
  /** Thinking effort configured for the turn when known. */
  thinkingLevel?: ThinkingLevel;
  /** Tokens currently occupying the model context when known. */
  tokensUsed?: number;
  /** Model context window size when known. */
  tokensLimit?: number;
  promptTokens?: number;
  completionTokens?: number;
  /** Input tokens served from the provider prompt cache. */
  cacheReadTokens?: number;
  /** Input tokens written to the provider prompt cache. */
  cacheWriteTokens?: number;
  totalTokens?: number;
  /** Generation duration in milliseconds when reported. */
  durationMs?: number;
  /** First token latency in milliseconds when reported. */
  firstTokenMs?: number;
  timingScope?: UsageTimingScope;
  /** Reasoning tokens when the provider reports them; a subset of completionTokens. */
  reasoningTokens?: number;
  firstTokenKind?: UsageFirstTokenKind;
  /** 0–1 fraction of context used when computable. */
  contextRatio?: number;
  updatedAt: string;
  source?: UsageSource;
  /** Category split for UI ring details (optional). */
  breakdown?: ContextUsageBreakdown;
};

/**
 * 判断新收到的上下文用量快照是否应替换当前快照。
 *
 * `host-estimate` 仅用于不上报用量的适配器兜底；无论事件到达先后，估算值绝不能覆盖来自 Pi 或服务商的真实数据。
 */
/**
 * Decide whether an incoming usage snapshot may replace the current one.
 *
 * Host estimates are only a fallback for adapters that do not report usage.
 * They must never replace provider/Pi measurements, regardless of event order.
 */
export function shouldAcceptContextUsage(
  current: ContextUsageSnapshot | null | undefined,
  incoming: ContextUsageSnapshot,
): boolean {
  if (!current) {
    return true;
  }
  return current.source === 'host-estimate' || incoming.source !== 'host-estimate';
}

/**
 * 写入用量账本的单条计费记录（CE-OBS）。
 * 仅记录 `assistant-usage`（`agent_end`）和 `host-estimate`；
 * `pi-contextUsage` 是累计上下文占用，不能跨轮相加，因此不写入账本。
 */
/**
 * One billable turn recorded in the usage ledger (CE-OBS).
 * Only assistant-usage (agent_end) and host-estimate entries are recorded;
 * `pi-contextUsage` snapshots are cumulative context occupancy and never summable.
 */
export type UsageRecord = {
  sessionId: string;
  /** Project path when the session is project-scoped; null for general sessions. */
  projectPath: string | null;
  /**
   * Provider configuration used for the turn. A provider configuration owns
   * one credential source, so this is the safe, non-secret Key dimension for
   * usage attribution. The API key value is never stored in the ledger.
   */
  providerId?: string;
  /** Model used for the turn when known. */
  modelId?: string;
  /** Thinking effort configured for the turn when known. */
  thinkingLevel?: ThinkingLevel;
  promptTokens?: number;
  completionTokens?: number;
  /** Input tokens served from the provider prompt cache. */
  cacheReadTokens?: number;
  /** Input tokens written to the provider prompt cache. */
  cacheWriteTokens?: number;
  /** Provider-reported total; includes cache tokens when the provider reports them. */
  totalTokens: number;
  source: 'assistant-usage' | 'host-estimate';
  /** ISO timestamp of the turn. */
  recordedAt: string;
  /** Generation duration in milliseconds when known. */
  durationMs?: number;
  /** First token latency in milliseconds when known. */
  firstTokenMs?: number;
  timingScope?: UsageTimingScope;
  /** Reasoning tokens when the provider reports them; a subset of completionTokens. */
  reasoningTokens?: number;
  firstTokenKind?: UsageFirstTokenKind;
  /** Direct USD charge reported by an external backend CLI when available. */
  costUsd?: number;
  /** Turn outcome status. */
  success?: boolean;
  measurementId?: string;
  runId?: string;
  messageId?: string;
  /** Set when the call came from a subagent child session; names its parent. */
  parentSessionId?: string;
};

/** 按单个模型、单日或单会话聚合的 token 与耗时统计桶。 */
/** Token aggregate for a single model / day / session bucket. */
export type UsageBucket = UsageCostTotals & {
  promptTokens: number;
  completionTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  entryCount: number;
  /** 上报了耗时字段的记录的累计生成时长（毫秒）。 */
  /** Total generation duration in ms across records that reported it. */
  durationMs?: number;
  /**
   * 仅累加包含 `durationMs` 的记录的输出 token，
   * 避免部分记录缺少耗时时算歪平均 tok/s 速率。
   */
  /**
   * Completion tokens belonging to records that reported `durationMs`.
   * Keeps tok/s honest when only part of a bucket carries duration data.
   */
  durationMsCompletionTokens?: number;
  firstTokenMs?: number;
  successCount?: number;
};

/**
 * 输入区状态栏展示的单会话累计用量：包含该会话所有已完成请求（含所有分支，因均已计费），
 * 以及当前活跃路径上的用户对话轮数。
 */
/**
 * One session's cumulative model usage for the composer stats line: every
 * finalized request of the session (all branches, since all were billed),
 * plus the user turns on the displayed active path.
 */
export type SessionUsageTotals = UsageBucket & {
  sessionId: string;
  userTurnCount: number;
  /**
   * 最近一次已记录请求的输入拆分、输出与耗时，供状态栏计算缓存命中率和 tok/s，
   * 与累计总量同批推送以保持显示一致。
   */
  /**
   * Prompt split, output and timing of the most recently recorded request,
   * for the stats line's cache hit rate and tok/s. Read with the totals so both refresh on the same push.
   */
  latestRequest?: SessionLatestRequestTiming;
};

/** 会话最近一次已完成请求的输入拆分与耗时快照。 */
export type SessionLatestRequestTiming = UsageReasoningTiming & {
  messageId: string;
  /** 本次单请求的非缓存输入 token，供状态栏计算缓存命中率。 */
  /** Prompt split of this one request, for the stats line's cache hit rate. */
  promptTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  completionTokens?: number;
  durationMs?: number;
  firstTokenMs?: number;
};

/** 汇总报表（rollup）里的单会话用量条目。 */
/** Per-session total for the rollup session breakdown. */
export type UsageSessionTotal = UsageBucket & {
  sessionId: string;
  firstAt: string;
  lastAt: string;
};

/**
 * 按“模型 + 服务商配置（Key）”聚合的用量行（如 `openai-work` + `gpt-5`）。
 * `providerId` 标识凭据配置而不暴露密钥本身；`null` 表示引入归因前的历史账本记录。
 */
/**
 * Model + Key usage row. `providerId` identifies the provider configuration
 * (and therefore its credential source) without exposing the credential.
 * `null` represents legacy ledger entries written before provider attribution.
 */
export type UsageModelKeyTotal = UsageBucket & {
  /** 该行已定价记录命中的模型目录参考标识（如 `anthropic/claude-sonnet-4-5`）。 */
  /** Catalog match for the priced records in this row. */
  costReference?: string;
  providerId: string | null;
  modelId: string;
};

/**
 * 按 Pi 归一化口径计算提示词缓存命中率：`cacheRead / (prompt + cacheRead + cacheWrite)`。
 * 不包含输出 token；当可缓存输入为 0 时返回 `null`，供界面展示未知状态。
 */
/**
 * Prompt-cache hit rate using Pi's normalized token semantics:
 * cache reads / (uncached input + cache reads + cache writes).
 * Output tokens are deliberately excluded. Returns null when no input tokens
 * were reported, so clients can render an honest unknown state.
 */
export function computePromptCacheHitRate(
  usage: Pick<UsageBucket, 'promptTokens' | 'cacheReadTokens' | 'cacheWriteTokens'>,
): number | null {
  const promptTokens = Math.max(0, usage.promptTokens);
  const cacheReadTokens = Math.max(0, usage.cacheReadTokens);
  const cacheWriteTokens = Math.max(0, usage.cacheWriteTokens);
  const cacheableInputTokens = promptTokens + cacheReadTokens + cacheWriteTokens;
  if (cacheableInputTokens === 0) {
    return null;
  }
  return cacheReadTokens / cacheableInputTokens;
}

/**
 * Same floor as assistant request-timing: a sub-50ms "decode" with real
 * output is a buffered flush (the 9000 tok/s bug), not a rate.
 */
const MIN_PLAUSIBLE_DECODE_MS = 50;
const LARGE_OUTPUT_TOKEN_THRESHOLD = 10;

/**
 * 计算输出生成速率（tokens/s）。
 *
 * 解码窗口（`durationMs - firstTokenMs`）只统计窗口内实际产出的 token：
 * - 首字为 `reasoning`：整个 `completionTokens` 都在窗口内；
 * - 首字为 `content` 且上报了 `reasoningTokens`：只算正文部分（隐藏思考发生在首字等待期，避免速率虚高）；
 * - 其他情况，或解码窗口过短（<50ms 且输出 >10 token 的缓冲瞬刷）时，退回端到端平均速率。
 * 耗时或输出 token 无效时返回 `null`。
 */
/**
 * Output speed in tokens per second.
 *
 * The decode window (duration − firstToken) only rates the tokens that were
 * produced inside it. `completionTokens` includes reasoning, so:
 * - reasoning streamed first: the whole output is inside the window;
 * - content first with a reported reasoning count: only the visible tokens are
 *   (hidden reasoning ran during the first-token wait — dividing all output by
 *   the tail is the 40000 tok/s bug);
 * - otherwise it is unknown where the tokens fell, so the rate is end-to-end.
 * No minimum wall-clock — a 1s flash completion is a real rate; oh-my-tps' 2s
 * rule is for live overlay only.
 */
export function computeTokensPerSecond(
  usage: Pick<
    UsageBucket,
    'completionTokens' | 'durationMs' | 'durationMsCompletionTokens' | 'firstTokenMs'
  > &
    UsageReasoningTiming,
): number | null {
  const durationMs = usage.durationMs;
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0) {
    return null;
  }
  const completionTokens = Math.max(0, usage.durationMsCompletionTokens ?? usage.completionTokens);
  if (completionTokens === 0) {
    return null;
  }
  const endToEnd = completionTokens / (durationMs / 1000);
  const firstTokenMs = usage.firstTokenMs;
  if (typeof firstTokenMs !== 'number' || !Number.isFinite(firstTokenMs) || firstTokenMs < 0) {
    return endToEnd;
  }
  const decodeTokens = resolveDecodeWindowTokens(completionTokens, usage);
  const decodeMs = durationMs - firstTokenMs;
  const decodeIsUsable =
    decodeTokens !== undefined &&
    decodeTokens > 0 &&
    decodeMs > 0 &&
    !(decodeMs < MIN_PLAUSIBLE_DECODE_MS && decodeTokens > LARGE_OUTPUT_TOKEN_THRESHOLD);
  return decodeIsUsable ? decodeTokens / (decodeMs / 1000) : endToEnd;
}

/** Tokens produced after the first token, or undefined when that is unknown. */
function resolveDecodeWindowTokens(
  completionTokens: number,
  usage: UsageReasoningTiming,
): number | undefined {
  if (usage.firstTokenKind === 'reasoning') {
    return completionTokens;
  }
  const reasoningTokens = usage.reasoningTokens;
  if (
    usage.firstTokenKind !== 'content' ||
    typeof reasoningTokens !== 'number' ||
    !Number.isFinite(reasoningTokens) ||
    reasoningTokens < 0
  ) {
    return undefined;
  }
  return completionTokens - reasoningTokens;
}

/**
 * 滚动调用日志（`usage/list-recent`）中的单次模型调用记录。
 * 将 `UsageRecord` 展平并把可选 token 补齐为 0，方便表格直接渲染；`id` 在轮询间保持不变。
 */
/**
 * One model call in the rolling call log (`usage/list-recent`).
 *
 * A flattened `UsageRecord` with the optional token fields defaulted, so the
 * client renders a table without re-deriving zeroes per cell. `id` is stable
 * across polls, which keeps React keys (and row identity) steady.
 */
export type UsageCallLogEntry = {
  /** Reference cost at the current catalog price; absent when unpriced. */
  cost?: UsageCostEstimate;
  id: string;
  recordedAt: string;
  sessionId: string;
  projectPath: string | null;
  providerId: string | null;
  modelId: string | null;
  thinkingLevel?: ThinkingLevel;
  promptTokens: number;
  completionTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  /** Duration in ms; timingScope distinguishes a model call from an entire turn. */
  durationMs?: number;
  /** First observable model content latency in ms when measured. */
  firstTokenMs?: number;
  timingScope?: UsageTimingScope;
  /** Reasoning tokens when the provider reports them; a subset of completionTokens. */
  reasoningTokens?: number;
  firstTokenKind?: UsageFirstTokenKind;
  /** Turn outcome when the ledger recorded one. */
  success?: boolean;
  source: 'assistant-usage' | 'host-estimate';
  /** Parent session when this call was made by a subagent. */
  parentSessionId?: string;
};

/** 整个滚动时间窗口（如最近 1 小时）内所有调用的 token 汇总，不限于当前分页，保证表头汇总与总调用数一致。 */
/**
 * Token totals over every call in the rolling window, not just one page, so
 * the log header and the call count share one scope.
 */
export type UsageCallLogWindowSummary = {
  promptTokens: number;
  completionTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  /** 命中过提示词缓存（`cacheReadTokens > 0`）的调用次数。 */
  /** Calls that read anything from the prompt cache. */
  cachedCalls: number;
};

/**
 * `usage/list-recent` 返回的单页滚动调用日志。
 * 按最新优先顺序使用 offset 分页；Host 会把越界的 `offset` 修正到窗口范围内并回传。
 */
/**
 * One page of the rolling call log returned by `usage/list-recent`.
 *
 * Paging is offset-based over a newest-first ordering. The window is bounded
 * (an hour by default), so offsets stay small and a page is cheap to skip to;
 * `offset` is echoed back because the Host clamps it to the window size.
 */
export type UsageCallLog = {
  /** Length of the rolling window in minutes. */
  windowMinutes: number;
  /** ISO lower bound of the window (inclusive). */
  from: string;
  /** ISO timestamp the log was produced. */
  to: string;
  /** Calls on this page, newest first. */
  entries: UsageCallLogEntry[];
  /** Zero-based index of the first returned row within the window. */
  offset: number;
  /** Page size that was applied. */
  limit: number;
  /** Total calls inside the window, across all pages. */
  totalInWindow: number;
  /** True when rows exist outside this page. */
  truncated: boolean;
  /** Window-wide totals; omitted by older Hosts, whose clients fall back to the page. */
  windowSummary?: UsageCallLogWindowSummary;
  pricingCatalog?: UsagePricingCatalog;
};

/** `usage/get-rollup` 返回的多维 token 与费用汇总报表（按模型、模型+Key、按日、按会话分组）。 */
/** Aggregated token statistics returned by `usage/get-rollup`. */
export type UsageRollup = UsageCostTotals & {
  /** Used models in this project/scope across all dates, independent of model/time filters. Absent on older Hosts. */
  availableModels?: string[];
  pricingCatalog?: UsagePricingCatalog;
  scope: SessionScope | { kind: 'global' };
  promptTokens: number;
  completionTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  entryCount: number;
  sessionCount: number;
  firstAt: string | null;
  lastAt: string | null;
  byModel: Record<string, UsageBucket>;
  /** Provider-config (Key) + model rows, sorted by total tokens descending. */
  byModelKey: UsageModelKeyTotal[];
  byDay: Record<string, UsageBucket>;
  bySession: UsageSessionTotal[];
};
