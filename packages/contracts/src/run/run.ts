import type { SessionRunPhase } from '../host/host.js';
import type { AgentFailure } from '../agent/agent-failure.js';
import type { AgentPromptOutcome } from '../agent/agent-prompt-outcome.js';
import type { RunIdleLoopNotice } from './run-idle-loop.js';

/**
 * 结构化并发执行单元（CE-RUN）的数据结构与终态码（runtime-refactor Phase 2）。
 * `RunRegistry` 统一管理所有 Run 的状态流转（包括前台回合、计划执行、子代理批次和子代理任务）：
 * 它们组成树状层级，取消父 Run 时先禁止新子任务加入再中止后代，且在任意后代未结束前父 Run 不能结束。
 *
 * CE-RUN: structured concurrency run contracts (runtime-refactor Phase 2).
 *
 * RunRegistry is the only Run lifecycle and terminal authority. Runs form
 * a tree: foreground turns, plan execution, subagent batches, and subagent
 * tasks are all Runs. Parent cancellation closes admission before aborting
 * descendants. A parent cannot become terminal while a descendant is
 * non-terminal.
 */

/** 执行 Run 的业务种类（前台会话回合、计划执行、子代理批次或单个子代理任务）。Kind of execution run. */
export type ExecutionRunKind =
  'session-turn' | 'plan-execution' | 'subagent-batch' | 'subagent-task';

/** Run 生命周期状态；进入终态（`completed`/`failed`/`cancelled`/`interrupted`）后不可变。Run lifecycle status. Terminal states are immutable. */
export type ExecutionRunStatus =
  'queued' | 'running' | 'cancelling' | 'completed' | 'failed' | 'cancelled' | 'interrupted';

/** 不可变 Run 状态快照记录。Immutable run record. */
export type ExecutionRunRecord = {
  /** Run 唯一标识。 */
  runId: string;
  /** Host 递增的状态版本号（旧版协议记录可能不含此字段）。Monotonic authority revision; legacy wire records may omit it. */
  revision?: number;
  kind: ExecutionRunKind;
  status: ExecutionRunStatus;
  /** 所属执行树的根 Run ID。 */
  rootRunId: string;
  /** 直接父 Run ID；根 Run 时缺省。 */
  parentRunId?: string;
  sessionId: string;
  /** 关联的计划 ID（若属于计划执行）。 */
  planId?: string;
  /** 关联的子代理任务 ID（若属于子代理执行）。 */
  taskId?: string;
  /** 绑定的运行时实例版本 ID。 */
  runtimeGenerationId?: string;
  /** 当前前台执行阶段（如思考中、调用工具中）；是否已结束以 `status` 为准。Normalized foreground phase; terminality remains represented by status. */
  phase?: SessionRunPhase;
  /** Host 提供的当前阶段补充说明。Optional host-provided explanation for the current phase. */
  phaseDetail?: string;
  /** 最近一次阶段迁移时间戳（ISO 字符串）。Timestamp of the latest phase transition. */
  phaseUpdatedAt?: string;
  /** 暂停或恢复中的前台 Run 关联的持久化检查点 ID。Durable checkpoint attached to a paused or resumed foreground run. */
  resumeCheckpointId?: string;
  /** 模型提供方是否已为本次 Run 产出首个 token。Whether the provider has produced the first model token for this Run. */
  firstTokenReceived?: boolean;
  startedAt?: string;
  endedAt?: string;
  /** 终态原因码（见 {@link RUN_TERMINAL_CODES}）。 */
  terminalCode?: string;
  /** 面向日志或展示的错误摘要。 */
  error?: string;
  /** 记录自 prompt 结果的原生 Agent 停止原因。Native Agent stop reason recorded from the prompt outcome. */
  agentStopReason?: AgentPromptOutcome['stopReason'];
  /** 当 Run 因 prompt 失败而结束时的结构化失败详情。Structured Agent failure when the Run ended from a failed prompt outcome. */
  failure?: AgentFailure;
  /** 仅检测用的空转/复读循环提示，不代表 Run 已被中止。Detection-only idle-loop notice; never implies the Run was stopped. */
  idleLoop?: RunIdleLoopNotice;
};

/** 属于 `HostPush` 的 Run 状态推送消息（`run/updated` 更新或 `run/terminal` 结束）。Run push variants for HostPush. */
export type RunHostPush =
  | { type: 'run/updated'; run: ExecutionRunRecord }
  | { type: 'run/terminal'; run: ExecutionRunRecord };

/** 判断 Run 状态是否已进入终态。Check if a run status is terminal. */
export function isRunTerminal(status: ExecutionRunStatus): boolean {
  return (
    status === 'completed' ||
    status === 'failed' ||
    status === 'cancelled' ||
    status === 'interrupted'
  );
}

/** 判断 Run 状态是否仍处于活跃（非终态）阶段。Check if a run status is active (non-terminal). */
export function isRunActive(status: ExecutionRunStatus): boolean {
  return status === 'queued' || status === 'running' || status === 'cancelling';
}

/** Run 结束时使用的标准原因码常量（如 `completed`、`cancelled`、`worker-crash`、`timeout`）。Stable terminal codes for run terminalization. */
export const RUN_TERMINAL_CODES = {
  completed: 'completed',
  failed: 'failed',
  cancelled: 'cancelled',
  interrupted: 'interrupted',
  paused: 'paused',
  integrationRequired: 'integration-required',
  jobCleanupFailed: 'job-cleanup-failed',
  workerCrash: 'worker-crash',
  startupFailed: 'startup-failed',
  timeout: 'timeout',
  hostShutdown: 'host-shutdown',
  runtimeMemoryPressure: 'runtime-memory-pressure',
  supersededByNewPrompt: 'superseded-by-new-prompt',
  toolLoopStalled: 'tool-loop-stalled',
} as const;

/** 由 {@link RUN_TERMINAL_CODES} 派生的 Run 结束原因码联合类型。 */
export type RunTerminalCode = (typeof RUN_TERMINAL_CODES)[keyof typeof RUN_TERMINAL_CODES];
