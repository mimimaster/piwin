/**
 * 计划执行（Plan Execution）相关类型定义。
 *
 * 定义已批准 {@link SessionPlan} 的执行方式（当前会话顺序执行或派生子代理执行）、状态流转、启动请求与执行汇总（{@link PlanExecutionSummary}）。
 * 注意：`PlanExecutionSummary` 是 Host 内部记录步骤完成情况的数据对象（也作为生成 Walkthrough 的素材），不是面向用户的 `WalkthroughArtifact` 报告。
 */
/** Plan execution contract: how an approved SessionPlan is carried out. */

/** 计划执行模式：`inline`（在当前会话内顺序执行）或 `subagent-driven`（派生子代理会话协同执行）。 */
export type PlanExecutionMode = 'inline' | 'subagent-driven';

/** 计划执行状态（如 `queued` 排队中、`running` 执行中、`completed` 已完成、`aborted` 已中止）。 */
export type PlanExecutionStatus =
  | 'idle'
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'aborted';

/** 启动计划执行的请求参数，支持传入 `expectedRevision` 防止点击过期卡片，或设置 `approveDraft` 顺带批准草稿计划。 */
export type PlanExecutionRequest = {
  sessionId: string;
  planId: string;
  mode: PlanExecutionMode;
  /** Reject a stale card instead of executing a newer plan revision. */
  expectedRevision?: number;
  /** Atomically approve a draft plan as part of starting execution. */
  approveDraft?: boolean;
};

/** A durable choice made by a plan-specific UI; labels are not protocol values. */
export type PlanExecutionSelection = {
  sessionId: string;
  planId: string;
  expectedRevision: number;
  mode: PlanExecutionMode;
};

export type PlanStepActor = {
  stepId: string;
  actor: 'inline' | 'subagent';
  runId?: string;
  childSessionId?: string;
};

/** 计划执行的实时状态，记录关联的父 Run、当前步骤、派生的子会话 ID 列表及结束汇总。 */
export type PlanExecutionState = {
  sessionId: string;
  planId: string;
  /** Current effective mode. */
  mode: PlanExecutionMode;
  /** Original request, retained across fallback, retry and mode switches. */
  requestedMode?: PlanExecutionMode;
  /** Last known implementation actor per step; legacy plans can omit this. */
  stepActors?: PlanStepActor[];
  status: PlanExecutionStatus;
  /** Source RunRegistry parent for this execution. */
  runId?: string;
  /** Step currently being worked on, if any. */
  currentStepId?: string;
  /** Child session ids created by subagent-driven execution. */
  childSessionIds: string[];
  /** Human-readable failure reason when status is 'failed'. */
  error?: string;
  startedAt?: string;
  endedAt?: string;
  /** Durable bounded completion evidence consumed by Walkthrough generation. */
  summary?: PlanExecutionSummary;
};

/**
 * 计划执行结束时生成的结构化汇总（Host 内部数据，不是面向用户的 Walkthrough 报告），
 * 记录完成/失败/跳过的步骤 ID 与合并的子会话 ID，供后续生成 Walkthrough 使用。
 */
/** Bounded summary produced at the end of a plan execution. */
export type PlanExecutionSummary = {
  planId: string;
  mode: PlanExecutionMode;
  completedStepIds: string[];
  failedStepIds: string[];
  skippedStepIds: string[];
  mergedChildSessionIds: string[];
  verificationResult?: string;
  unresolvedItems?: string[];
  startedAt?: string;
  endedAt?: string;
};

/** 计划执行错误信息的最大保留字符数上限（避免状态快照膨胀）。 */
export const MAX_PLAN_EXECUTION_ERROR_CHARS = 500;
/** 传递给 Walkthrough 生成的未解决事项条数上限。 */
export const MAX_PLAN_WALKTHROUGH_UNRESOLVED = 16;
