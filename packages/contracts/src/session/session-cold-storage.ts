/**
 * 手动会话冷存储（预览规划 / 执行卸载 / 恢复 / 对账修复）的数据结构与错误类型（R1 PR3）。
 * 破坏性的本地卸载必须先生成内存预览计划并核对 `confirmationDigest` 才能执行；
 * 打包与恢复过程中的中间状态仅记在 Host 事务日志中，不直接作为会话索引的最终状态。
 *
 * Manual cold-storage plan / execute / restore / reconcile contracts (R1 PR3).
 *
 * Destructive offload is gated by an in-memory plan + confirmation digest.
 * Intermediate packing/restoring states live only in Host journals, never as
 * the sole authority on the session index.
 */

import { PiwinError } from '../host/piwin-error.js';
import type { SessionStorageInfo } from './session-storage.js';
import {
  SESSION_PACK_INVALID,
  SESSION_PACK_STALE,
  SESSION_STORAGE_BUSY,
  SESSION_STORAGE_CONFLICT,
} from './session-storage.js';

/** 默认仅允许对已归档超过 30 天的主会话生成冷存储卸载计划。 */
export const DEFAULT_COLD_STORAGE_MIN_ARCHIVED_AGE_DAYS = 30;
/** 冷存储执行计划在内存中的有效期（10 分钟），过期后需重新规划。 */
export const COLD_STORAGE_PLAN_TTL_MS = 10 * 60 * 1000;

/** 会话冷存储功能配置。 */
export type SessionColdStorageConfig = {
  enabled: boolean;
  /** Host 本地绝对路径形式的外部归档包输出目录，严禁位于 `piwinRoot` 内部。Host-absolute external publish directory; never under piwinRoot. */
  packOutputDir?: string;
  /** 仅用于状态展示与规划参考的本地容量预算（字节），绝不触发自动卸载。Status / planner only; never auto-executes. */
  localBudgetBytes?: number;
  /** 规划器仅筛选已归档且归档时长超过此天数的主会话。Planner only selects main archived sessions older than this. */
  minArchivedAgeDays: number;
};

/** 创建默认关闭、最小归档天数为 30 天的会话冷存储配置。 */
export function createDefaultSessionColdStorageConfig(): SessionColdStorageConfig {
  return {
    enabled: false,
    minArchivedAgeDays: DEFAULT_COLD_STORAGE_MIN_ARCHIVED_AGE_DAYS,
  };
}

/** 会话在冷存储规划阶段被跳过的原因（如 `not-archived` 未归档、`pinned` 已置顶、`live` 运行中、`too-young` 归档时间不足）。 */
export type SessionColdStorageSkipReason =
  | 'disabled'
  | 'missing-output-dir'
  | 'output-dir-invalid'
  | 'not-main'
  | 'not-archived'
  | 'pinned'
  | 'live'
  | 'not-local'
  | 'too-young'
  | 'missing-transcript'
  | 'unknown';

/** 冷存储计划中待卸载的单个目标会话及其内容校验摘要。 */
export type SessionColdStoragePlanTarget = {
  sessionId: string;
  name?: string;
  archivedAt?: string;
  estimatedPayloadBytes: number;
  /** 消息记录的 SHA-256 摘要，用于在执行阶段校验本地内容未被篡改。 */
  transcriptSha256: string;
  /** 关联媒体目录树的 SHA-256 摘要（若存在媒体附件）。 */
  mediaTreeSha256?: string;
};

/** 冷存储规划阶段被排除的会话及跳过原因。 */
export type SessionColdStorageSkippedSession = {
  sessionId: string;
  reason: SessionColdStorageSkipReason;
  detail?: string;
};

/** 不可变冷存储卸载预览计划，通过 `planId` 与 `confirmationDigest` 约束后续执行必须与预览一致。 */
export type SessionColdStoragePlan = {
  planId: string;
  /** 绑定目标集合与内容摘要的确认指纹，防止规划与执行之间发生漂移。 */
  confirmationDigest: string;
  generatedAt: string;
  expiresAt: string;
  action: 'offload';
  packOutputDir: string;
  /** 打包过程预估的峰值临时磁盘占用（字节）。 */
  estimatedPeakBytes: number;
  targets: SessionColdStoragePlanTarget[];
  skipped: SessionColdStorageSkippedSession[];
};

/** 执行冷存储卸载计划后的结果汇总，分别列出成功打包与失败的会话。 */
export type SessionColdStorageExecuteResult = {
  planId: string;
  executedAt: string;
  offloaded: Array<{
    sessionId: string;
    packId: string;
    packPath: string;
    payloadBytes: number;
  }>;
  failed: Array<{ sessionId: string; error: string }>;
};

/** 冷存储子系统的当前健康与容量状态快照（供设置页与诊断面板展示）。 */
export type SessionColdStorageStatus = {
  config: SessionColdStorageConfig;
  packOutputDirValid: boolean;
  localPayloadBytes: number;
  overBudget: boolean;
  eligibleCount: number;
  /** 尚未完成或中断残留的冷存储事务列表。 */
  residualTransactions: SessionColdStorageResidualTransaction[];
  /** 索引指向冷存储但外部归档包已缺失的会话 ID 列表。 */
  missingPackSessionIds: string[];
};

/** Host 日志中残留的未完结冷存储事务摘要。 */
export type SessionColdStorageResidualTransaction = {
  transactionId: string;
  sessionId: string;
  kind: SessionColdStorageTransactionKind;
  phase: SessionColdStorageTransactionPhase;
};

/** 冷存储事务方向：`offload`（本地卸载到归档包）或 `restore`（从归档包恢复到本地）。 */
export type SessionColdStorageTransactionKind = 'offload' | 'restore';

/** 冷存储事务日志中的推进阶段。 */
export type SessionColdStorageTransactionPhase =
  | 'started'
  | 'published'
  | 'payload-moved'
  | 'indexed'
  | 'extracted'
  | 'committed'
  | 'aborted';

/** 从冷存储归档包恢复单个会话到本地后的结果。 */
export type SessionColdStorageRestoreResult = {
  sessionId: string;
  packId: string;
  packPath: string;
  /** 恢复时是否因原索引缺失而新建了索引记录。 */
  createdIndexRecord: boolean;
  storage: SessionStorageInfo;
};

/** 对账检查发现的单条冷存储一致性问题或诊断报告。 */
export type SessionColdStorageReconcileReport = {
  kind:
    | 'residual-transaction'
    | 'missing-pack'
    | 'pack-readable'
    | 'split-brain'
    | 'dirty-metadata';
  sessionId?: string;
  transactionId?: string;
  detail: string;
};

/** 执行冷存储对账与残留事务修复后的完整返回结果。 */
export type SessionColdStorageReconcileResult = {
  recovered: Array<{
    transactionId: string;
    sessionId: string;
    action: string;
  }>;
  updatedSessionIds: string[];
  reports: SessionColdStorageReconcileReport[];
};

/** 会话存储正被另一卸载/恢复操作占用时抛出的可重试错误。 */
export class SessionStorageBusyError extends PiwinError {
  readonly sessionId: string;

  constructor(sessionId: string) {
    super(SESSION_STORAGE_BUSY, `${SESSION_STORAGE_BUSY}: Session "${sessionId}" storage is busy`, {
      category: 'validation',
      retryable: true,
    });
    this.sessionId = sessionId;
  }
}

/** 会话当前存储状态与目标操作冲突时抛出的校验错误。 */
export class SessionStorageConflictError extends PiwinError {
  readonly sessionId: string;

  constructor(sessionId: string, detail: string) {
    super(
      SESSION_STORAGE_CONFLICT,
      `${SESSION_STORAGE_CONFLICT}: Session "${sessionId}" ${detail}`,
      { category: 'validation' },
    );
    this.sessionId = sessionId;
  }
}

/** 归档包发布后本地会话数据发生变化导致包过期时抛出的错误。 */
export class SessionPackStaleError extends PiwinError {
  readonly sessionId: string;

  constructor(sessionId: string) {
    super(
      SESSION_PACK_STALE,
      `${SESSION_PACK_STALE}: Session "${sessionId}" local payload changed after the pack was published`,
      { category: 'validation' },
    );
    this.sessionId = sessionId;
  }
}

/** 外部冷存储归档包格式损坏或校验失败时抛出的错误。 */
export class SessionPackInvalidError extends PiwinError {
  constructor(detail: string) {
    super(SESSION_PACK_INVALID, `${SESSION_PACK_INVALID}: ${detail}`, {
      category: 'validation',
    });
  }
}
