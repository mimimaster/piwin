/**
 * 产品会话生命周期规划与执行的数据结构。
 * 采用“先生成不可变归档预览计划，再按 `planId` 显式应用”的两阶段流程，防止会话索引变化后误归档。
 *
 * Safe, explicit product-session lifecycle planning contracts.
 */

/**
 * 位于 `PiwinConfig.session.lifecycle.archive` 下的归档阈值策略。
 * Archive thresholds under `PiwinConfig.session.lifecycle.archive`.
 */
export type SessionArchivePolicy = {
  /** 归档超过指定天数未更新的主会话。Archive main sessions not updated for more than this many days. */
  maxInactiveDays?: number;
  /** 最多保留的活跃未置顶主会话数量上限，超出部分进入归档候选。Keep at most this many active, unpinned main sessions. */
  maxActiveMainSessions?: number;
};

/** 会话生命周期总配置。 */
export type SessionLifecycleConfig = {
  /** 未配置任何阈值时不会自动挑选归档候选。Missing thresholds mean no sessions are selected automatically. */
  archive?: SessionArchivePolicy;
};

/** 触发归档候选的原因：`inactive-age`（超期未活跃）或 `active-limit`（超过活跃数量上限）。 */
export type SessionLifecycleArchiveReason = 'inactive-age' | 'active-limit';

/** 生命周期归档计划中的单个候选会话条目。 */
export type SessionLifecycleArchiveCandidate = {
  sessionId: string;
  name?: string;
  updatedAt: string;
  reason: SessionLifecycleArchiveReason;
};

/**
 * 单次生命周期扫描生成的不可变预览计划。
 * `planId` 绑定本次生效策略与候选快照；应用阶段若检测到索引已变化则拒绝过期计划，避免静默误操作。
 *
 * Immutable preview of one lifecycle pass. The plan id binds the effective
 * policy and candidate snapshot; apply rejects a stale id instead of silently
 * acting on a changed index.
 */
export type SessionLifecyclePlan = {
  planId: string;
  generatedAt: string;
  policy: SessionArchivePolicy;
  candidates: SessionLifecycleArchiveCandidate[];
  /** 因已置顶而跳过的会话数量。 */
  skippedPinned: number;
  /** 因非主会话（如子代理或旁路会话）而跳过的数量。 */
  skippedNonMain: number;
};

/** 应用归档计划时单个候选会话被跳过的原因（如 `busy` 运行中、`already-archived` 已归档、`changed` 规划后有更新）。 */
export type SessionLifecycleApplySkipReason =
  'busy' | 'missing' | 'already-archived' | 'changed' | 'protected';

/** 应用会话生命周期归档计划后的执行结果汇总。 */
export type SessionLifecycleApplyResult = {
  planId: string;
  appliedAt: string;
  archived: string[];
  skipped: Array<{ sessionId: string; reason: SessionLifecycleApplySkipReason }>;
  failed: Array<{ sessionId: string; error: string }>;
};

/**
 * `session/delete` 命令成功时的返回结果。
 * `session/delete` success payload.
 */
export type SessionDeleteResult = {
  sessionId: string;
  deleted: true;
  /** 清理附属资源时的非致命警告信息（若存在）。 */
  cleanupWarning?: string;
  /**
   * 删除会话后仍保留在 Host 上的回合撤销变更记录数（此类记录归属工作区并按自身周期过期）。
   * Undo records of this session's turns that stay on the Host after the
   * delete (they belong to the workspace and expire on their own schedule).
   */
  turnChangeRecordsKept?: number;
};
