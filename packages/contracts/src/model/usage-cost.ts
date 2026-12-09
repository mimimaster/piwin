/**
 * 模型用量的美元参考费用估算工具。
 * 按模型目录里的公开单价在读取时估算参考成本，不代表服务商实际账单扣费。
 */
import type { ModelCatalogEntry, ModelCatalogStatus } from './model-catalog.js';
import type { UsageRecord } from './usage.js';

/** 单条用量记录的参考费用估算（非服务商实际扣费）。 */
/** Read-side reference prices, not the service's actual charge. */
export type UsageCostEstimate = {
  /** 按当前模型目录单价算出的美元参考金额（如 `0.0142`）。 */
  usd: number;
  /** 命中的模型目录 `catalogProviderId/modelId`（如 `anthropic/claude-sonnet-4-5`），可能与用户配置的 Key 名称不同。 */
  /** The catalog provider/model used, which may differ from the configured Key. */
  reference: string;
};

/** 聚合统计桶的参考费用汇总；未知单价的条目不计入费用，不会被误算为免费。 */
export type UsageCostTotals = {
  /** 仅统计成功定价条目的参考费用总和（美元），按当前目录单价计算。 */
  /** Sum for priced entries only, at the current catalog rates. */
  estimatedCostUsd?: number;
  /** 成功参与计费的条目数；旧版 Host 可能省略，未定价条目不计入。 */
  /** Omitted for older Hosts; unknown entries are not counted as free. */
  pricedEntryCount?: number;
};

/** 用于费用估算的模型目录版本信息，方便 UI 标注参考价来源和更新时间。 */
export type UsagePricingCatalog = Pick<ModelCatalogStatus, 'source' | 'catalogVersion' | 'fetchedAt'>;

/**
 * 根据 Pi token 拆分与模型目录单价估算单次调用的美元参考费用。
 *
 * 计算前提（任一不满足即返回 `undefined`，不伪造 0 费用）：
 * - 仅处理 `source === 'assistant-usage'` 且有 `promptTokens`/`completionTokens` 拆分的记录；
 * - 四类 token（非缓存输入、输出、缓存读、缓存写）均为非负有限数，且相加严格等于 `totalTokens`；
 * - 凡是非零 token 对应的单价必须明确存在（兼容旧快照将缺失单价记为 0 的情况）。
 * 注：Pi 用量中非缓存输入与缓存分开计数，推理 token 已含在 `completionTokens` 内。
 */
/** Pi usage separates uncached input from cache. Reasoning is already in output. */
export function estimateUsageCost(
  usage: UsageRecord,
  model: ModelCatalogEntry | undefined,
): UsageCostEstimate | undefined {
  if (!model?.cost || usage.source !== 'assistant-usage') return undefined;
  // Cached catalog JSON from older Hosts may be structurally incomplete.
  if (model.missingCostFields !== undefined && !Array.isArray(model.missingCostFields)) return undefined;
  // A total-only legacy/occupancy record cannot be priced from a guessed split.
  if (usage.promptTokens === undefined || usage.completionTokens === undefined) return undefined;
  const tokens = {
    input: usage.promptTokens,
    output: usage.completionTokens,
    cacheRead: usage.cacheReadTokens ?? 0,
    cacheWrite: usage.cacheWriteTokens ?? 0,
  };
  const keys = ['input', 'output', 'cacheRead', 'cacheWrite'] as const;
  if (keys.some((key) => !isNonNegativeFinite(tokens[key]))) return undefined;
  const sum = tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite;
  if (!isNonNegativeFinite(usage.totalTokens) || sum !== usage.totalTokens) return undefined;
  if (keys.some((key) => !isNonNegativeFinite(model.cost[key]))) return undefined;
  // Old snapshots collapsed missing rates to zero. Do not invent a free price.
  if (model.missingCostFields === undefined && keys.every((key) => model.cost[key] === 0)) {
    return undefined;
  }
  for (const key of keys) {
    if (tokens[key] === 0) continue;
    if (model.missingCostFields?.includes(key)) return undefined;
    if (model.missingCostFields === undefined && model.cost[key] === 0) return undefined;
  }
  const usd = keys.reduce((cost, key) => cost + tokens[key] * model.cost[key] / 1_000_000, 0);
  if (!isNonNegativeFinite(usd)) return undefined;
  return { usd, reference: `${model.catalogProviderId}/${model.modelId}` };
}

function isNonNegativeFinite(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}
