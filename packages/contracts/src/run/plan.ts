/**
 * 会话计划（SessionPlan）的数据模型与版本校验工具。
 *
 * 定义应用层结构化计划（{@link SessionPlan}）、步骤依赖关系（`dependsOn` / `parallelGroup`）
 * 与乐观锁版本条件（{@link SessionPlanWriteExpectation}），用于 Host 保存计划并在多端并发编辑时防止误覆盖。
 */
/** Session plan artifact (application-layer; not a Pi kernel mode). */

import type { PlanExecutionState } from './plan-execution.js';

/** 单个计划步骤的状态：`pending` 待开始、`active` 进行中、`done` 已完成、`skipped` 已跳过。 */
export type PlanStepStatus = 'pending' | 'active' | 'done' | 'skipped';
/** 整个会话计划的状态：`draft` 草稿、`approved` 已批准、`executing` 执行中、`done` 已完成、`abandoned` 已废弃。 */
export type PlanStatus = 'draft' | 'approved' | 'executing' | 'done' | 'abandoned';
/** 计划来源：`user` 用户创建、`assistant` 助手生成、`skill` 技能生成。 */
export type PlanSource = 'user' | 'assistant' | 'skill';
/** 计划复杂度估算（`short` / `long`），用于推荐在当前会话顺序执行还是派发子代理执行。 */
export type PlanComplexity = 'short' | 'long';

/** 计划文档的乐观锁版本标识（计划 ID + 非负整数版本号），用于在覆盖写入前检测是否已被其他端修改。 */
/** Identity and revision of the document a caller read before replacing it. */
export type SessionPlanVersion = {
  planId: string;
  revision: number;
};

/** 计划写入的前置版本条件；传 `null` 表示期望目标计划尚不存在（仅允许新建）。 */
/** `null` means the caller expects the document not to exist yet. */
export type SessionPlanWriteExpectation = SessionPlanVersion | null;

/** 运行时校验：判断未知值是否为合法的 {@link SessionPlanVersion}（`planId` 非空且 `revision` 为非负安全整数）。 */
export function isSessionPlanVersion(value: unknown): value is SessionPlanVersion {
  if (typeof value !== 'object' || value === null) return false;
  if (!('planId' in value) || !('revision' in value)) return false;
  const record = value as { planId?: unknown; revision?: unknown };
  return (
    typeof record.planId === 'string' &&
    record.planId.trim().length > 0 &&
    typeof record.revision === 'number' &&
    Number.isSafeInteger(record.revision) &&
    record.revision >= 0
  );
}

/** 运行时校验：判断未知值是否为合法的 {@link SessionPlanWriteExpectation}（`null` 或合法版本对象）。 */
export function isSessionPlanWriteExpectation(
  value: unknown,
): value is SessionPlanWriteExpectation {
  return value === null || isSessionPlanVersion(value);
}

/** 计划中的单个步骤，可指定执行该步骤的子代理 `profileId`、前置依赖步骤（`dependsOn`）及并行分组（`parallelGroup`）。 */
export type PlanStep = {
  id: string;
  title: string;
  detail?: string;
  status: PlanStepStatus;
  /**
   * CE-SUB-PROF: optional subagent profile id for this step. When present,
   * plan execution passes it to spawnSubagent so the Host resolves the
   * profile's model/thinking/capabilities/isolation/skills. When absent,
   * plan execution uses its default (worktree + explicit apply).
   */
  profileId?: string;
  /**
   * CE-SUB-ORCH: task ids that must complete before this step can start.
   * The scheduler uses this to build a DAG; absent means no dependencies.
   */
  dependsOn?: string[];
  /**
   * CE-SUB-ORCH: optional grouping key; steps in the same group may be
   * scheduled together by the orchestrator.
   */
  parallelGroup?: string;
};

/** 绑定到会话与项目的完整计划文档，每次修改递增 `revision`，执行时会附带实时 `execution` 状态。 */
export type SessionPlan = {
  id: string;
  sessionId: string;
  projectPath: string;
  status: PlanStatus;
  title: string;
  goal: string;
  steps: PlanStep[];
  revision: number;
  createdAt: string;
  updatedAt: string;
  source: PlanSource;
  /** Skill id that produced this plan when source is 'skill'. */
  skillId?: string;
  /** Derived complexity used to recommend execution mode. */
  complexity?: PlanComplexity;
  /** Step ids that can be safely executed in isolated child sessions. */
  independentSteps?: string[];
  /** Live execution state, present only while/after the plan is executed. */
  execution?: PlanExecutionState;
};

/** 单个会话计划 JSON 序列化后的最大字节上限（64 KiB）。 */
export const MAX_PLAN_JSON_BYTES = 64 * 1024;
/** 单个计划允许包含的最大步骤数量上限。 */
export const MAX_PLAN_STEPS = 32;
/** 单个计划允许声明的最大独立并行步骤数量上限。 */
export const MAX_PLAN_INDEPENDENT_STEPS = 32;
