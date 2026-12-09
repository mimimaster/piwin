/**
 * @module job
 * CE-JOB 后台作业（Job）管理接口定义（runtime-refactor Phase 1）。
 *
 * Job 是由 Host 托管的非交互式子进程，分为一次性命令（`command`，如跑测试/构建）和常驻服务（`service`，如开发服务器）；
 * Job 与 Run 生命周期相互独立，通过 `ownerRunId`/`ownerSessionId` 关联归属。
 * 实现位于 `@piwin/process`，由 `@piwin/host-runtime` 创建唯一 `JobController` 实例统一管理。
 *
 * CE-JOB: unified job control contracts (runtime-refactor Phase 1).
 *
 * Jobs are Host-owned non-interactive OS child processes. Two kinds:
 * - `command`: expected to terminate (tests, builds).
 * - `service`: expected to stay alive until stopped (dev server).
 *
 * Jobs and Runs are separate lifecycles linked by owner identities.
 * `@piwin/process` owns implementation; `@piwin/host-runtime` constructs
 * one `JobController` and is the only product Job authority.
 */

/**
 * 作业类型：`command` 预期自行退出（如构建/测试），`service` 预期持续运行直至显式停止（如开发服务器）。
 * Job kind: command terminates, service stays alive.
 */
export type JobKind = 'command' | 'service';

/**
 * 作业生命周期归属：决定作业随 `run`、`session` 结束还是随整个 `host` 退出自动回收。
 * Job lifetime determines when it is automatically stopped.
 */
export type JobLifetime = 'run' | 'session' | 'host';

/**
 * 作业生命周期状态。进入终态（`exited`/`failed`/`cancelled`/`interrupted`）后记录不可再变更。
 * Job lifecycle status. Terminal states are immutable.
 */
export type JobStatus =
  | 'starting'
  | 'running'
  | 'ready'
  | 'stopping'
  | 'exited'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

/**
 * 作业结束的原因分类（如 `completed` 正常完成、`user-stop` 手动停止、`startup-failed` 启动失败），用于展示与级联清理。
 * Stable reason for terminal transition.
 */
export type JobTerminalReason =
  | 'completed'
  | 'failed'
  | 'user-stop'
  | 'run-completed'
  | 'run-cancelled'
  | 'session-closed'
  | 'host-shutdown'
  | 'startup-failed'
  | 'readiness-failed'
  | 'stop-failed'
  | 'process-error'
  | 'host-restarted';

/**
 * 作业快照记录；终态记录一经固化不可修改。
 * Immutable job record. Terminal records never change after terminalization.
 */
export type JobRecord = {
  jobId: string;
  kind: JobKind;
  lifetime: JobLifetime;
  command: string;
  argv: string[];
  cwd: string;
  status: JobStatus;
  ownerRunId?: string;
  ownerSessionId?: string;
  ownerProjectPath?: string;
  label?: string;
  processId?: number;
  processGroupId?: number;
  startedAt: string;
  readyAt?: string;
  endedAt?: string;
  exitCode?: number | null;
  terminalReason?: JobTerminalReason;
  lastError?: string;
  latestLogCursor: number;
};

/**
 * 批量停止/清理作业的聚合结果，区分成功停止、本已终态与停止失败的作业 ID。
 * Result of a cleanup operation that stops multiple jobs.
 */
export type JobCleanupResult = {
  requestedJobIds: string[];
  stoppedJobIds: string[];
  alreadyTerminalJobIds: string[];
  failedJobIds: string[];
};

/**
 * 停止单个作业的返回结果（含最新作业快照与级联清理明细）。
 * Result of stopping a single job (includes cascade cleanup).
 */
export type JobStopResult = {
  job: JobRecord;
  cleanup: JobCleanupResult;
};

/**
 * 常驻服务的就绪检查方式：不探测（`none`）、检测 TCP 端口连通（`tcp`）或检测 HTTP 路径响应（`http`）。
 * Readiness probe configuration for service jobs.
 */
export type JobReadinessProbe =
  | { type: 'none' }
  | { type: 'tcp'; port: number; host?: string; timeoutMs?: number }
  | {
      type: 'http';
      port: number;
      host?: string;
      path?: string;
      timeoutMs?: number;
    };

/**
 * 启动新作业的输入参数。
 * Input for starting a new job.
 */
export type StartJobInput = {
  kind: JobKind;
  lifetime: JobLifetime;
  command: string;
  argv: string[];
  cwd: string;
  ownerRunId?: string;
  ownerSessionId?: string;
  ownerProjectPath?: string;
  label?: string;
  /**
   * 附加环境变量；含敏感特征的值必须在日志中脱敏，且绝不持久化或回传给客户端。
   * Secret-like env values must be redacted in logs. Never persisted or returned.
   */
  env?: Record<string, string>;
  readinessProbe?: JobReadinessProbe;
};

/**
 * 查询作业列表的过滤条件。
 * Filter for listing jobs.
 */
export type JobListFilter = {
  status?: JobStatus | JobStatus[];
  kind?: JobKind;
  lifetime?: JobLifetime;
  ownerRunId?: string;
  ownerSessionId?: string;
  ownerProjectPath?: string;
};

/**
 * 增量拉取作业日志的请求参数。
 * Input for reading job logs.
 */
export type ReadJobLogsInput = {
  jobId: string;
  /**
   * 日志游标（仅返回大于该值的分片）；默认 0 表示从第一条日志开始读取。
   * Monotonic cursor (exclusive lower bound). Default 0 = from start.
   */
  afterCursor?: number;
  /**
   * 单次返回的最大字节数上限。
   * Maximum number of bytes to return.
   */
  maxBytes?: number;
};

/**
 * 作业日志分页读取结果。
 * Result of reading job logs.
 */
export type ReadJobLogsResult = {
  jobId: string;
  chunks: JobLogChunk[];
  /**
   * 下一页请求应传入的游标值（本次已消费的最大位置）。
   * Cursor to pass for the next page (exclusive upper bound consumed).
   */
  nextCursor: number;
  /**
   * 是否在 `nextCursor` 之后仍有更多未读日志。
   * True when there are more logs beyond nextCursor.
   */
  hasMore: boolean;
};

/**
 * 单条带递增游标的作业日志分片（区分 `stdout`、`stderr` 与 `system` 消息）。
 * A single log chunk with monotonic cursor.
 */
export type JobLogChunk = {
  jobId: string;
  stream: 'stdout' | 'stderr' | 'system';
  text: string;
  at: string;
  /**
   * 递增序号，供客户端分页拉取日志时作为 `afterCursor` 传入。
   * Monotonic position for cursor-based pagination.
   */
  cursor: number;
};

/**
 * 等待作业结束或就绪的请求参数。
 * Input for waiting on a job.
 */
export type WaitForJobInput = {
  jobId: string;
  /**
   * 可选等待超时时间（毫秒）。
   * Optional timeout in milliseconds.
   */
  timeoutMs?: number;
};

/**
 * Host 内部传递的作业启动放行上下文（ADR 0019 §4.1）。
 * 不从外部客户端命令读取：`job/start` 只接受 `StartJobInput`，确保客户端始终经过可信项目目录校验。
 *
 * Job controller interface — the only product Job authority surface.
 * Host-internal admission for one Job start (ADR 0019 §4.1). Never read from a
 * client command: `job/start` passes only `StartJobInput`, so clients keep the
 * trusted-project check.
 */
export type StartJobAdmission = {
  /**
   * Host 权限层本次放行的作业工作目录根目录白名单。
   * Directories the Host permission layer admitted as this Job's cwd root.
   */
  admittedCwdRoots?: readonly string[];
};

/**
 * 作业控制器接口，是产品内管理后台作业的唯一入口。
 * 提供启动、查询、增量读日志、可取消等待、按作业/Run/Session 停止及 Host 退出时统一清理等能力。
 */
export interface JobController {
  start(input: StartJobInput, admission?: StartJobAdmission): Promise<JobRecord>;
  list(filter?: JobListFilter): Promise<JobRecord[]>;
  get(jobId: string): Promise<JobRecord | undefined>;
  readLogs(input: ReadJobLogsInput): Promise<ReadJobLogsResult>;
  wait(input: WaitForJobInput, signal: AbortSignal): Promise<JobRecord>;
  stop(jobId: string, reason: JobTerminalReason): Promise<JobStopResult>;
  stopByRun(runId: string, reason: JobTerminalReason): Promise<JobCleanupResult>;
  stopBySession(sessionId: string, reason: JobTerminalReason): Promise<JobCleanupResult>;
  dispose(): Promise<JobCleanupResult>;
}

/**
 * 作业相关的下行推送事件（如 `job/started`、`job/log`、`job/exited`），汇入 `HostPush`。
 * Job push variants for HostPush.
 */
export type JobHostPush =
  | { type: 'job/started'; job: JobRecord }
  | { type: 'job/updated'; job: JobRecord }
  | { type: 'job/ready'; job: JobRecord }
  | { type: 'job/log'; chunk: JobLogChunk }
  | { type: 'job/exited'; job: JobRecord };

/**
 * 判断作业状态是否已进入不可变终态（`exited`/`failed`/`cancelled`/`interrupted`）。
 * Check if a job status is terminal (immutable).
 */
export function isJobTerminal(status: JobStatus): boolean {
  return (
    status === 'exited' ||
    status === 'failed' ||
    status === 'cancelled' ||
    status === 'interrupted'
  );
}

/**
 * 判断作业状态是否仍处于活跃（非终态）阶段（`starting`/`running`/`ready`/`stopping`）。
 * Check if a job status is active (non-terminal).
 */
export function isJobActive(status: JobStatus): boolean {
  return (
    status === 'starting' ||
    status === 'running' ||
    status === 'ready' ||
    status === 'stopping'
  );
}

/**
 * 校验 `StartJobInput` 的必填字段与生命周期归属约束（如 `run` 必含 `ownerRunId`，`session` 必含 `ownerSessionId`）。
 * 返回错误描述数组，永不抛异常；空数组表示校验通过。
 *
 * Validate owner requirements for a start input. Returns issues (never throws).
 */
export function validateStartJobInput(input: StartJobInput): string[] {
  const issues: string[] = [];

  if (!input.command || typeof input.command !== 'string') {
    issues.push('command is required');
  }
  if (!Array.isArray(input.argv)) {
    issues.push('argv must be an array');
  } else {
    for (const arg of input.argv) {
      if (typeof arg !== 'string') {
        issues.push('argv entries must be strings');
        break;
      }
    }
  }
  if (!input.cwd || typeof input.cwd !== 'string') {
    issues.push('cwd is required');
  }

  // Owner requirements are structural.
  if (input.lifetime === 'run' && !input.ownerRunId) {
    issues.push('run lifetime requires ownerRunId');
  }
  if (input.lifetime === 'session' && !input.ownerSessionId) {
    issues.push('session lifetime requires ownerSessionId');
  }
  // host lifetime requires no lower owner — intentionally no check.

  return issues;
}
