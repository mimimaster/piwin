/**
 * 用量统计的 Token 拆分归一化工具。
 *
 * Piwin 统一按 Pi 口径计数：`promptTokens` 只含未命中缓存的输入 token，
 * 且 `totalTokens = prompt + completion + cacheRead + cacheWrite`。
 * 部分外部后端按 OpenAI 口径上报（`promptTokens` 已包含缓存，且 `totalTokens = prompt + completion`），
 * 需先归一化，否则直接输入与缓存命中率分母会重复计数，且无法按目录单价估算费用。
 */
/**
 * Token split normalization for usage accounting.
 *
 * Piwin follows Pi's split: `promptTokens` is uncached input only, and
 * `totalTokens = prompt + completion + cacheRead + cacheWrite`. Some external
 * agent backends report OpenAI-style usage instead, where `promptTokens`
 * already includes the cached part and `totalTokens = prompt + completion`.
 * Summing those rows as-is counts cache twice in direct input and in the
 * cache-hit denominator, and makes the row unpriceable.
 */

/** 用量记录的最小 token 字段集，各类用量结构均包含这些字段。 */
/** The token fields a usage row carries; every usage record shape has them. */
export type UsageTokenSplit = {
  promptTokens?: number;
  completionTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  totalTokens: number;
};

/**
 * 将包含缓存的 OpenAI 口径 `promptTokens` 转换为 Pi 的非缓存输入口径（如 `prompt=1000, cacheRead=800, completion=200, total=1200` → `prompt=200`）。
 *
 * 仅在形态完全明确时转换：存在正数缓存 token、`totalTokens === promptTokens + completionTokens` 且 `promptTokens >= cacheTokens`。
 * 本来就是 Pi 口径的含缓存记录绝不会满足 `total === prompt + completion`，会原样返回；`totalTokens` 保持不变。
 */
/**
 * Rewrite a cache-inclusive prompt count into Pi's uncached split.
 *
 * The inclusive form is only recognized when it is unambiguous: cache tokens
 * are present, the total equals prompt + completion exactly, and the prompt is
 * large enough to contain the cache. A Pi-split row with cache never satisfies
 * `total === prompt + completion`, so it is returned unchanged. The total is
 * kept, since it already counts every token once.
 */
export function normalizeUsageTokenSplit<T extends UsageTokenSplit>(usage: T): T {
  const { promptTokens, completionTokens } = usage;
  if (promptTokens === undefined || completionTokens === undefined) return usage;
  const cacheTokens = (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
  if (cacheTokens <= 0 || promptTokens < cacheTokens) return usage;
  if (usage.totalTokens !== promptTokens + completionTokens) return usage;
  return { ...usage, promptTokens: promptTokens - cacheTokens };
}
