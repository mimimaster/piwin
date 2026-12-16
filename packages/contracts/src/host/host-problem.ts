/**
 * 失败 `HostResponse` 携带的结构化错误详情（`HostProblem`）。
 * 向客户端提供机器可识别的错误码和上下文（如设置并发冲突、重试会覆盖已改文件、会话被占用等），
 * 用于驱动弹窗确认或自动刷新，与面向用户的 `error` 文案互补而非替代。
 */
import type { SessionRunPhase } from './host.js';

/**
 * 失败 `HostResponse` 上的通用结构化错误对象；补充但不替代面向用户的 `error` 文本。
 * Structured problem payload on failed HostResponse.
 * Complements the human-readable `error` string; does not replace it.
 */
export type HostProblem = {
  code: string;
  retryable?: boolean;
  data?: unknown;
};

/** 前台运行检查不通过的原因：`active`（已有运行）、`changed`（换了运行）、`already-finished`（已结束）、`transitioning`（状态切换中）。 */
export type ForegroundRunMismatchReason =
  | 'active'
  | 'changed'
  | 'already-finished'
  | 'transitioning';

/**
 * 发送 prompt 时因会话前台运行状态与客户端预期不一致而被拒（如另一端已发起运行）。可赋值给 `HostProblem`。
 * Typed problem when prompt foreground admission is refused because of an
 * existing or changing run. Assignable to HostProblem.
 */
export type ForegroundRunMismatchProblem = {
  code: 'foreground-run-mismatch';
  data: {
    reason: ForegroundRunMismatchReason;
    actualRun?: {
      runId: string;
      /** 远程 Host 只返回 `{ runId }`，不包含 `status`。Remote Hosts project `{ runId }` only; status is stripped. */
      status?: 'queued' | 'running' | 'cancelling';
      phase?: SessionRunPhase;
    };
  };
};

/** 保存设置时版本号已过期（另一端刚改过设置），返回冲突的配置域列表和可选最新快照。 */
export type SettingsRevisionConflictProblem = {
  code: 'settings-revision-conflict';
  data: {
    expectedRevision: string;
    actualRevision: string;
    conflictingDomains: string[];
    snapshot?: unknown;
  };
};

/** 一次性审批或操作票据已被使用（如重复点击同一权限弹窗）。 */
export type TicketConsumedProblem = {
  code: 'ticket-consumed';
  data: { requestId: string };
};

/** 保存笔记时内容哈希冲突（笔记在另一端被修改过）。 */
export type NotesRevisionConflictProblem = {
  code: 'notes-revision-conflict';
  data: { noteId: string; actualContentHash?: string };
};

/** 更新会话待办列表时版本冲突（需拉取最新待办后重试）。 */
export type TodoRevisionConflictProblem = {
  code: 'todo-revision-conflict';
  data: { sessionId: string; actualRevision: string };
};

/** 重试某条历史消息将丢弃已写入工作区的文件改动时返回，附带受影响文件清单供用户二次确认。 */
export type RetryDiscardsWritesProblem = {
  code: 'retry-discards-writes';
  data: import('../workspace/workspace-writes.js').WorkspaceWrites;
};

/**
 * 编辑消息或切换分支将离开已写入工作区文件的当前尝试时返回（附带受影响文件清单供用户确认）。
 * Edit/open-branch leaving the active attempt that wrote workspace files.
 */
export type BranchLeavesWritesProblem = {
  code: 'branch-leaves-writes';
  data: import('../workspace/workspace-writes.js').WorkspaceWrites;
};

/** 会话正被后台任务（`body-job`）或前台运行（`foreground-run`）占用，无法执行当前操作。 */
export type SessionBusyProblem = {
  code: 'session-busy';
  data: { sessionId: string; reason: 'body-job' | 'foreground-run' };
};

/** 要求幂等的写命令未传 `idempotencyKey` 时返回。 */
export type IdempotencyKeyRequiredProblem = {
  code: 'idempotency-key-required';
};

/** 同一个 `idempotencyKey` 被复用于不同请求参数时返回。 */
export type IdempotencyConflictProblem = {
  code: 'idempotency-conflict';
};

/** Host 幂等键记录表已满，暂时无法受理新的写请求。 */
export type IdempotencyRegistryCapacityProblem = {
  code: 'idempotency-registry-capacity';
};

/** 幂等键已记录，但历史结果因体积过大等原因未保存，无法直接重放返回。 */
export type IdempotencyReplayOmittedProblem = {
  code: 'idempotency-replay-omitted';
};

/**
 * 生成对话摘要（如 handoff 交接或 compact-export 压缩导出）时目标模型不可用。
 * 未解析出具体模型时省略 `model`；`reason` 为模型提供方或运行时的原始错误信息。
 *
 * A transcript summary (handoff / compact-export) could not run on its model.
 * `model` is absent when none was resolved and the runtime chose; `reason` is the
 * provider or runtime message, not localized.
 */
export type SummaryModelUnavailableProblem = {
  code: 'summary-model-unavailable';
  data: { model?: { providerId: string; modelId: string }; reason: string };
};

/**
 * `session/handoff` 未能创建交接会话的具体原因（如对话为空 `empty-transcript`、会话已归档 `archived`）；
 * `cancelled` 表示客户端主动发送 `session/compact-abort` 取消了交接。
 *
 * `session/handoff` did not create a session for a known, user-actionable
 * reason. `cancelled` follows a `session/compact-abort` the shell sent itself.
 */
export type SessionHandoffRefusedReason =
  | 'cancelled'
  | 'empty-transcript'
  | 'already-running'
  | 'archived'
  | 'empty-summary';

/** 会话交接（handoff）被拒时返回的错误详情。 */
export type SessionHandoffRefusedProblem = {
  code: 'session-handoff-refused';
  data: { reason: SessionHandoffRefusedReason };
};

/**
 * 目标会话存在，但对应的交接摘要文件不存在（如已被清理）。
 * The session exists, but its handoff summary file does not.
 */
export type SessionHandoffSummaryMissingProblem = {
  code: 'session-handoff-summary-missing';
};

/**
 * 可选功能模块未启用或当前运行实例中不可用时返回的结构化错误（ADR 0106）。
 * Structured problem when an optional official feature module is disabled or inactive.
 */
export type ModuleUnavailableProblem = {
  code: 'module-unavailable';
  data: {
    moduleId: import('../modules/feature-modules.js').FeatureModuleId;
    command: string;
    reasons: readonly import('../modules/feature-modules.js').FeatureModuleInactiveReason[];
    restartRequired?: boolean;
  };
};

/**
 * 可选功能模块尚未安装到本地 Host 时返回的结构化错误（ADR 0106）。
 * Structured problem when an optional official feature module is not installed.
 */
export type ModuleNotInstalledProblem = {
  code: 'module-not-installed';
  data: {
    moduleId: import('../modules/feature-modules.js').FeatureModuleId;
    command: string;
  };
};
