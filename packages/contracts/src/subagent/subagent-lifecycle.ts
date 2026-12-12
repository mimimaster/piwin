/**
 * 子代理三条互相独立的生命周期状态（CE-SUB-LIFE）。
 * 将“任务跑完”、“结论合入父会话”和“代码改动合入工作区”拆开记录，
 * 例如子代理执行已是 `completed`，但代码改动可能仍是 `conflict` 或 `retained`，避免误把跑完当成已落地。
 *
 * CE-SUB-LIFE: orthogonal subagent lifecycle state axes.
 *
 * Execution completion, parent-summary merge, and code integration are
 * separate state axes. A completed child may have an unmerged summary or
 * unapplied/conflicted changes. `done` must never imply that a code change
 * was integrated.
 */

import type { SubagentTaskOutcome } from './subagent-task-outcome.js';

/** 任务执行状态：仅表示子代理本身是否排队、运行中、跑完、失败或被取消，不代表代码已合入。 */
export type SubagentExecutionStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

/** 摘要合入状态：表示子代理的结论是否已写回父会话上下文（如 `merged` 已合入、`not-requested` 无需合入）。 */
export type SubagentSummaryStatus =
  | 'not-requested'
  | 'pending'
  | 'merged'
  | 'failed';

/** 代码集成状态：表示子代理在 worktree 中的改动是否已应用到父工作区（如 `applied`、`conflict`、`retained` 待审、`discarded` 已丢弃）。 */
export type SubagentIntegrationStatus =
  | 'not-requested'
  | 'pending'
  | 'applied'
  | 'conflict'
  | 'failed'
  | 'retained'
  | 'discarded';

/**
 * 持久化在子会话上的三项状态快照。
 * Persisted lifecycle state for a child session.
 */
export type SubagentLifecycleState = {
  taskOutcome?: SubagentTaskOutcome;
  /** 任务执行状态（如 `running`、`completed`）。 */
  executionStatus: SubagentExecutionStatus;
  /** 父会话摘要合入状态（如 `pending`、`merged`）。 */
  summaryStatus: SubagentSummaryStatus;
  /** 工作区代码集成状态（如 `retained`、`applied`、`conflict`）。 */
  integrationStatus: SubagentIntegrationStatus;
};

/**
 * 创建新建子会话的默认生命周期状态：执行为 `queued`，摘要与代码集成均为 `not-requested`。
 * Default state for a newly created child before seeding.
 */
export function createDefaultSubagentLifecycleState(): SubagentLifecycleState {
  return {
    executionStatus: 'queued',
    summaryStatus: 'not-requested',
    integrationStatus: 'not-requested',
  };
}
