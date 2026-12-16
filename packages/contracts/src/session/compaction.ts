/**
 * @module compaction
 * 上下文压缩（Compaction）的数据类型与纯解析函数。
 * 涵盖压缩委派模型解析、持久化压缩边界记录、边界键格式化，以及 Pi 手动压缩无操作（no-op）结果的分类。
 */
import {
  isModelEnabled,
  isProviderEnabled,
  modelSupportsCapability,
  type CompactionConfig,
  type ModelProviderConfig,
} from '../config/config.js';
import type { ModelRef } from '../host/host.js';
import { resolveModelProtocol } from '../model/model-endpoint.js';

/**
 * Pi 手动压缩接口返回的无操作（no-op）分类：
 * - `already-compacted`：当前会话已压缩，无需重复执行
 * - `too-small`：上下文过短或没有可压缩内容
 */
/** The harmless no-op outcome reported by Pi's manual compaction API. */
export type CompactionNoOpKind = 'already-compacted' | 'too-small';

/** 已解析的压缩委派目标，写入后端会话蓝图，用于把压缩摘要生成交给独立模型（如更便宜的轻量模型）。 */
/** Resolved compaction delegation target compiled into a backend session blueprint. */
export type CompactionDelegationTarget = {
  /** 执行上下文压缩摘要的目标模型引用。 */
  model: ModelRef;
};

/**
 * 解析当前生效的压缩委派配置。
 * 仅当 `compaction.delegation.enabled` 为 `true` 且 `providerId`/`modelId` 均非空时返回去除首尾空白后的目标，否则返回 `undefined`。
 */
/**
 * Resolve active compaction delegation when enabled and backed by a complete ModelRef.
 */
export function resolveActiveCompactionDelegation(
  compaction: CompactionConfig | undefined,
): CompactionDelegationTarget | undefined {
  const delegation = compaction?.delegation;
  if (!delegation?.enabled || !delegation.model) {
    return undefined;
  }
  const providerId = delegation.model.providerId.trim();
  const modelId = delegation.model.modelId.trim();
  if (!providerId || !modelId) {
    return undefined;
  }
  return {
    model: {
      ...delegation.model,
      providerId,
      modelId,
    },
  };
}

/**
 * 在已配置的提供商列表中查找可用的压缩委派模型。
 * 要求目标提供商和模型当前均已启用且支持 `chat` 能力，否则返回 `undefined`。
 */
/**
 * Resolve active compaction delegation only when it targets a currently enabled
 * provider and enabled chat-capable model.
 */
export function findReadyCompactionDelegate(input: {
  compaction?: CompactionConfig;
  providers: readonly ModelProviderConfig[];
}): ModelRef | undefined {
  const active = resolveActiveCompactionDelegation(input.compaction);
  if (!active) {
    return undefined;
  }
  const { model } = active;
  const provider = input.providers.find(
    (candidate) =>
      candidate.id === model.providerId &&
      isProviderEnabled(candidate),
  );
  if (!provider) {
    return undefined;
  }
  const resolvedModel = provider.models.find(
    (candidate) =>
      candidate.id === model.modelId &&
      isModelEnabled(candidate) &&
      modelSupportsCapability(candidate, 'chat') &&
      (model.protocol === undefined ||
        provider.protocol === model.protocol ||
        resolveModelProtocol(provider, candidate) === model.protocol),
  );
  if (!resolvedModel) {
    return undefined;
  }
  return model;
}

/**
 * 重建 Pi 运行时所用的持久化压缩种子。
 * 摘要只作为发给模型的上下文，不写入用户可见的聊天记录，这样新运行时可以恢复 Pi 的原生压缩状态而不凭空多出一条消息。
 */
/**
 * A durable compaction boundary used when a Pi runtime is rebuilt.
 *
 * The summary is model-facing context, not a transcript message. Keeping it
 * separate lets a replacement runtime restore Pi's native compaction shape
 * without injecting a synthetic user-visible message into the product chat.
 */
export type SessionCompactionSeed = {
  /** 模型侧压缩摘要文本。 */
  summary: string;
  /** 压缩前的上下文 token 估算值。 */
  tokensBefore?: number;
};

/** 持久化保存的单次原生压缩记录，关联对话锚点、运行时实例和压缩前后 token 统计。 */
/** Durable product-side record of one successful native compaction. */
export type SessionCompactionRecord = SessionCompactionSeed & {
  /** 本次压缩记录的唯一标识。 */
  compactionId: string;
  /** 所属会话 ID。 */
  sessionId: string;
  /** 提交压缩瞬间对应的产品对话叶节点消息 ID，无消息时为 `null`。 */
  /** Product transcript leaf at the moment the compaction was committed. */
  anchorMessageId: string | null;
  /** 适配器暴露的 Pi 原生保留条目边界 ID（用于精准截断前文）。 */
  /** Pi-native retained-entry boundary, when the adapter exposes it. */
  firstKeptEntryId?: string;
  /**
   * Ordered product-row hints for Pi's *unsummarized* suffix, up to the leaf.
   * "u" represents a user row; assistant keys hash the existing opaque native
   * copy. Tool results travel with their issuing assistant, not as extra rows.
   * [] = known empty, absent = legacy/unknown. No raw prompt copies here.
   */
  retainedRowKeys?: string[];
  /** 压缩后的上下文 token 估算值。 */
  tokensAfter?: number;
  /** 触发本次压缩的运行时实例 ID。 */
  runtimeGenerationId?: string;
  /** 压缩记录创建时间戳（ISO 8601）。 */
  createdAt: string;
};

/**
 * 写入对话存储时的压缩记录输入类型（`sessionId` 由存储层自动补全）。
 */
/** Input to a transcript store; the store supplies the owning session id. */
export type SessionCompactionRecordInput = Omit<SessionCompactionRecord, 'sessionId'>;

/** 生成实时事件与历史回放共用的压缩边界键，格式为 `compact:<tokensBefore|na>:<tokensAfter|unknown>`（如 `compact:42000:6500`）。 */
/** Stable context-boundary key shared by live events and durable replay. */
export function formatCompactionBoundary(input: {
  tokensBefore?: number;
  tokensAfter?: number;
}): string {
  return `compact:${input.tokensBefore ?? 'na'}:${input.tokensAfter ?? 'unknown'}`;
}

/**
 * 将 Pi 返回的无操作提示语归类为 {@link CompactionNoOpKind}（如 `"already compacted"`、`"nothing to compact"`）。
 * 提供商报错或异常文本返回 `undefined`，避免掩盖真实错误。
 */
/**
 * Classify Pi's narrow no-op messages. Provider failures and malformed
 * results return undefined and must remain visible to callers.
 */
export function classifyCompactionNoOp(
  message: string | undefined,
): CompactionNoOpKind | undefined {
  const normalized = (message ?? '').toLowerCase();
  if (normalized.includes('already compacted')) return 'already-compacted';
  if (normalized.includes('nothing to compact') || normalized.includes('session too small')) {
    return 'too-small';
  }
  return undefined;
}
