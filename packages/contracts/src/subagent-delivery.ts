/**
 * 子代理结果的交付方式、版本引用、工作副本状态及输入字段校验。
 * 用于在编排器、Host 与客户端之间统一表达产出处理方式（如仅汇报、自动合入、保留为候选）
 * 以及查看、应用、解冲突、清理四项操作是否可执行。
 *
 * Delivery intent, result refs, and field-parse contracts for subagent results.
 */

import type { SubagentApplyPolicy } from './subagent.js';

/**
 * 子代理产出的交付意图：
 * - `report`：仅汇报分析结论（如代码审查、调研），不改动主工作区；
 * - `integrate`：执行完后自动把代码改动合入主工作区；
 * - `candidate`：作为候选方案保留，等待人工审查或显式点击应用。
 */
export type SubagentDeliveryIntent = 'report' | 'integrate' | 'candidate';

/** 子代理结果的版本引用（结果 ID + 递增版本号），用于在并发应用或清理时校验是否过期。 */
export type SubagentResultRef = { resultId: string; revision: number };

/** 变更集的版本引用（变更集 ID + 递增版本号）。 */
export type ChangeVersionRef = { changeSetId: string; revision: number };

/** 子代理独立工作副本（worktree 或目录拷贝）在磁盘上的当前状态（如 `present` 存在、`removed` 已删除、`released` 已归还槽位）。 */
export type SubagentCopyState =
  | 'present'
  | 'cleanup-pending'
  | 'removed'
  | 'missing'
  /**
   * 子副本在结果冻结为 Git 对象后已归还给共享写入槽位；
   * 冻结的审查数据依然可读，仅磁盘上的独立副本目录已被释放。
   *
   * The child copy was returned to the shared writer slot after its result
   * was frozen as Git objects. Frozen review data is still available; only
   * the on-disk copy is gone.
   */
  | 'released';

/** 单项操作（如应用、清理）是否可执行；不允许时通过 `reason` 说明原因。 */
export type SubagentResultActionAvailability = {
  allowed: boolean;
  reason?: string;
};

/** 子代理结果四项核心操作（查看、应用、解决冲突、清理）的可用状态，前端据此启用或禁用按钮。 */
export type SubagentResultAvailability = {
  view: SubagentResultActionAvailability;
  apply: SubagentResultActionAvailability;
  resolve: SubagentResultActionAvailability;
  cleanup: SubagentResultActionAvailability;
};

/** 交付字段解析失败的错误码：未知的 `deliveryIntent`、未知的 `applyPolicy`，或两者组合冲突。 */
export type SubagentDeliveryFieldErrorCode =
  | 'unknown-intent'
  | 'unknown-apply-policy'
  | 'conflicting-fields';

/** `parseSubagentDeliveryFields` 的解析结果：成功时返回规范化后的字段，失败时返回错误码与说明。 */
export type SubagentDeliveryFieldParse =
  | {
      ok: true;
      deliveryIntent: SubagentDeliveryIntent | undefined;
      applyPolicy: SubagentApplyPolicy | undefined;
    }
  | {
      ok: false;
      code: SubagentDeliveryFieldErrorCode;
      message: string;
    };

/** 调用方传入的原始交付意图与应用策略字符串（如 `{ deliveryIntent: 'candidate', applyPolicy: 'explicit' }`）。 */
export type SubagentDeliveryFieldsInput = {
  deliveryIntent?: string;
  applyPolicy?: string;
};

const DELIVERY_INTENTS = new Set<SubagentDeliveryIntent>(['report', 'integrate', 'candidate']);
const APPLY_POLICIES = new Set<SubagentApplyPolicy>(['none', 'auto', 'explicit']);

function isDeliveryIntent(value: string): value is SubagentDeliveryIntent {
  return DELIVERY_INTENTS.has(value as SubagentDeliveryIntent);
}

function isApplyPolicy(value: string): value is SubagentApplyPolicy {
  return APPLY_POLICIES.has(value as SubagentApplyPolicy);
}

function deliveryFieldsConflict(
  deliveryIntent: SubagentDeliveryIntent,
  applyPolicy: SubagentApplyPolicy,
): boolean {
  if (deliveryIntent === 'report') return applyPolicy !== 'none';
  if (deliveryIntent === 'integrate') return applyPolicy !== 'auto';
  return applyPolicy === 'auto';
}

/**
 * 解析并校验调用方传入的交付意图与应用策略：
 * 未知取值直接拒绝；未传的字段保持 `undefined`（不在此处补 Host 默认值）；
 * 同时拦截冲突组合（如 `report` 只能配 `none`，`integrate` 只能配 `auto`，`candidate` 不能配 `auto`）。
 *
 * Parse caller-supplied delivery fields. Unknown values fail closed; omitted
 * fields stay undefined. Does not resolve Host policy defaults.
 */
export function parseSubagentDeliveryFields(
  input: SubagentDeliveryFieldsInput = {},
): SubagentDeliveryFieldParse {
  const rawIntent = input.deliveryIntent;
  const rawPolicy = input.applyPolicy;

  let deliveryIntent: SubagentDeliveryIntent | undefined;
  if (typeof rawIntent === 'string' && rawIntent.length > 0) {
    if (!isDeliveryIntent(rawIntent)) {
      return { ok: false, code: 'unknown-intent', message: 'unknown deliveryIntent' };
    }
    deliveryIntent = rawIntent;
  }

  let applyPolicy: SubagentApplyPolicy | undefined;
  if (typeof rawPolicy === 'string' && rawPolicy.length > 0) {
    if (!isApplyPolicy(rawPolicy)) {
      return { ok: false, code: 'unknown-apply-policy', message: 'unknown applyPolicy' };
    }
    applyPolicy = rawPolicy;
  }

  if (
    deliveryIntent !== undefined &&
    applyPolicy !== undefined &&
    deliveryFieldsConflict(deliveryIntent, applyPolicy)
  ) {
    return {
      ok: false,
      code: 'conflicting-fields',
      message: 'deliveryIntent and applyPolicy conflict',
    };
  }

  return { ok: true, deliveryIntent, applyPolicy };
}
