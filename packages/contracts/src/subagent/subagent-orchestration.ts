/**
 * 并行子代理编排类型与批次校验（CE-SUB-ORCH）。
 * 定义批次调度请求、工作区租约（readonly / worktree）、冻结后的 Provider 配置、
 * 父会话中的委派调用记录、结构化失败信息、后端执行器接口（`SubagentTaskRunner`）及批次校验函数，
 * 供调度器、进程后端、worktree 集成、Plan 执行与 Desktop 共用，不暴露 Pi 原生结构。
 *
 * CE-SUB-ORCH: safe parallel subagent orchestration contracts.
 *
 * Provider runtime envelope for worker sessions.
 *
 * The orchestrator freezes provider runtimes before dispatch so the worker
 * never resolves secrets itself (Phase 7 plan §6). This type is a minimal
 * contract-level mirror of the agent-host `SerializableProviderRuntime`; it
 * captures only the serializable shape needed to cross the package boundary.
 * The agent-host side casts to its own concrete type when calling the worker
 * protocol.
 */

/**
 * 跨包传递的精简 Provider 运行时配置（包含协议、模型列表与鉴权描述）。
 * 编排器在派发前把配置冻结好，避免 Worker 进程自己去读配置或解析密钥；
 * 结构需与 `@piwin/agent-host` 中的 `SerializableProviderRuntime` 保持一致。
 *
 * Minimal provider runtime envelope for cross-package transport.
 *
 * Contracts cannot import from agent-host, so this type mirrors the
 * `SerializableProviderRuntime` shape defined in agent-host's
 * `rpc/serializable-blueprint.ts`. The two types must stay structurally
 * compatible. When the worker task runner receives this envelope it casts
 * to the agent-host type before passing to the worker client.
 */
import type { EphemeralProviderSecret, WorkerProviderAuthDescriptor } from '../config/provider-auth.js';
import type { ProviderChatApi } from '../config/config.js';
import type { ModelRequestBody } from '../model/model-request-body.js';
import type { SubagentTaskOutcome } from './subagent-task-outcome.js';
export type SubagentProviderEnvelope = {
  readonly providerId: string;
  readonly protocol?: 'openai-compatible' | 'anthropic-compatible' | 'google-gemini' | 'google-vertex' | 'amazon-bedrock';
  /** Pi chat transport (e.g. `openai-responses`); omitted = protocol default. */
  readonly chatApi?: ProviderChatApi;
  readonly baseUrl?: string;
  readonly headers?: Record<string, string>;
  readonly models: ReadonlyArray<{
    readonly id: string;
    readonly label?: string;
    readonly input?: ReadonlyArray<'text' | 'image'>;
    readonly reasoning?: boolean;
    readonly contextWindow?: number;
    readonly maxOutputTokens?: number;
    /** ADR 0079: Host-resolved wire for a model overriding its provider protocol. */
    readonly protocol?: 'openai-compatible' | 'anthropic-compatible' | 'google-gemini' | 'google-vertex' | 'amazon-bedrock';
    readonly baseUrl?: string;
    /** ADR 0082: Host-resolved system prompt role; omitted = backend default. */
    readonly supportsDeveloperRole?: boolean;
    /** Host-resolved headers (provider overlaid by model); omitted = provider headers. */
    readonly headers?: Record<string, string>;
    /** ADR 0095: Host-resolved custom request body; omitted = none. */
    readonly extraBody?: ModelRequestBody;
  }>;
  readonly auth: WorkerProviderAuthDescriptor;
};

/**
 * The orchestrator schedules tasks with bounded concurrency, delegates
 * execution to a backend, and tracks three orthogonal result axes
 * (execution, summary, integration). These contracts are consumed by the
 * scheduler, process backend, worktree integration, plan execution, the
 * model-facing tool, and Desktop — without exposing Pi-native shapes.
 */

import type { ModelRef, ThinkingLevel } from '../host/host.js';
import type {
  SubagentExecutionStatus,
  SubagentIntegrationStatus,
  SubagentSummaryStatus,
} from './subagent-lifecycle.js';
import type {
  ChangeVersionRef,
  SubagentCopyState,
  SubagentDeliveryIntent,
  SubagentResultRef,
} from './subagent-delivery.js';
import type {
  SubagentDeliveryVerification,
  SubagentReviewAuthority,
  SubagentReviewRecord,
  SubagentReviewRef,
  SubagentReviewTarget,
  SubagentVerificationRef,
} from './subagent-review.js';
import type { SubagentResultReviewStatus } from './subagent-result.js';
import type { SubagentApplyPolicy, SubagentIsolationMode } from './subagent.js';
import type { SubagentCapability, SubagentRuntimeSnapshot } from './subagent-profile.js';
import type { BackendPreparedPrompt } from '../agent/backend-prepared-prompt.js';
import type { BackendSessionBlueprint } from '../agent/backend-session-blueprint.js';
import type { SessionSeedMessage } from '../session/session-seed.js';

/**
 * 批次中单个任务失败时的处理策略：`continue` 继续跑其余无依赖任务，`fail-fast` 立即中止未完成任务。
 * What to do when a task in a batch fails.
 */
export type SubagentFailurePolicy = 'continue' | 'fail-fast';

/**
 * 只读工作区租约：子代理直接在父仓库目录做只读查询（如代码探索、审查），不创建独立 worktree。
 * A readonly workspace lease allocated by the workspace service.
 */
export type SubagentReadonlyWorkspaceLease = {
  readonly mode: 'readonly';
  readonly cwd: string;
  /** Parent repository path (the main worktree/repo root). */
  readonly parentRepoPath: string;
  /** Keeps legacy property reads narrowed to `undefined` for readonly leases. */
  readonly worktreePath?: never;
};

/**
 * Host 在新建 worktree 后执行的依赖安装结果（如 `pnpm install` 耗时与状态）。
 * 由 Host 统一安装，避免子代理在空 worktree 里自己软链主目录 `node_modules` 导致误测主分支代码。
 *
 * Host-run dependency install for a fresh worktree. A bare `git worktree add`
 * has no installed packages; children that improvise (for example by
 * symlinking node_modules to the main checkout) end up verifying the main
 * checkout's code instead of their own.
 */
export type SubagentWorktreeDependencySetup = {
  /** `reused` means the slot already held a matching dependency fingerprint. */
  readonly status: 'installed' | 'reused' | 'skipped' | 'failed';
  readonly manager?: 'pnpm' | 'npm' | 'yarn' | 'bun';
  /** Skip reason or bounded failure detail. */
  readonly reason?: string;
  readonly durationMs?: number;
  /**
   * Hash of the dependency inputs (lockfile, workspace manifest, registry
   * config, patches, declared package manager). A workspace whose fingerprint
   * still matches keeps its installed tree instead of reinstalling.
   */
  readonly fingerprint?: string;
};

/**
 * 独立 Git worktree 工作区租约：允许子代理隔离改代码，可独占新建也可复用项目共享的 writer-slot 池。
 * A worktree workspace lease allocated by the workspace service.
 */
export type SubagentWorktreeWorkspaceLease = {
  readonly mode: 'worktree';
  readonly cwd: string;
  /**
   * Parent repository path (the main worktree/repo root). It is the repository
   * identity: writer-slot bucket, project write lock and snapshot refs key off
   * it, so it never changes when a task targets a different checkout.
   */
  readonly parentRepoPath: string;
  /**
   * Checkout the child was based on and that a result is applied back to, when
   * it is a linked worktree other than the project root (the lead works on a
   * feature branch in its own worktree). Absent: `parentRepoPath`.
   */
  readonly targetPath?: string;
  /** Allocated worktree path. */
  readonly worktreePath: string;
  /** Allocated worktree branch. */
  readonly worktreeBranch: string;
  /**
   * Exact commit checked out at child admission (S0): the parent workspace
   * snapshot, or the originally recorded base on a legacy lease. Freeze,
   * delivery and continuation always use this commit, never recovery-time HEAD.
   */
  readonly baseCommit: string;
  /**
   * HEAD of the target checkout when S0 was captured. Used for parent branch
   * bookkeeping, not as a diff base. A clean capture can equal baseCommit;
   * legacy leases omit the field and keep their original integration semantics.
   */
  readonly parentHeadCommit?: string;
  /**
   * Writer-slot id when this lease came from the shared per-project slot
   * pool. Slot leases are shared across tasks: the copy is returned to the
   * pool on release instead of being deleted or retained per task.
   */
  readonly slotId?: string;
  /** Dependency install the Host ran after creating the worktree. */
  readonly dependencySetup?: SubagentWorktreeDependencySetup;
};

/**
 * 保存在父仓库 Git 对象库中的子代理产出快照。
 * 用 `refs/piwin/results/<resultId>` 锚定 `tree` 与 `commit`，即使副本目录已回收或父分支做过 rebase，
 * 仍能无损还原符号链接、可执行权限和大文件。
 *
 * Authoritative child result as Git objects inside the parent repository.
 *
 * `tree` is the frozen S1 tree, `commit` parents it on the lease `baseCommit`,
 * and `ref` (`refs/piwin/results/<resultId>`) keeps S0 and S1 reachable after the
 * copy is released and after the parent branch is amended or rebased.
 * Symlinks, executable bits and large blobs round-trip exactly, unlike the
 * regular-file-only CAS.
 */
export type SubagentGitSnapshot = {
  /** 冻结后的子工作区树对象哈希（S1）。 */
  readonly tree: string;
  /** 以租约 `baseCommit` 为父提交创建的快照提交哈希。 */
  readonly commit: string;
  /** 防止 Git GC 回收该快照的引用路径（如 `refs/piwin/results/res_123`）。 */
  readonly ref: string;
};

/**
 * 工作区服务分配给子代理的租约（只读目录或独立 worktree 二选一）。
 * A workspace lease allocated by the workspace service.
 */
export type SubagentWorkspaceLease =
  SubagentReadonlyWorkspaceLease | SubagentWorktreeWorkspaceLease;

/**
 * 编排批次中的单个子代理任务定义，包含依赖关系（`dependsOn`）、隔离模式覆写、评审/交付方式及续跑信息。
 * A single task in a batch request.
 */
export type SubagentTaskSpec = {
  id: string;
  parentSessionId: string;
  task: string;
  /** Stable Host identity for one parent delegation invocation. */
  invocationId?: string;
  /** Parent Run that emitted the delegation tool call. */
  parentRunId?: string;
  /** Generation-normalized parent tool call used as the transcript anchor. */
  parentToolCallId?: string;
  /** Optional display name for the child session. */
  sessionName?: string;
  /**
   * Product call name (scheme roster role, e.g. scout). Distinct from
   * `profileId`, which is the capability recipe.
   */
  role?: string;
  profileId?: string;
  model?: ModelRef;
  thinkingLevel?: ThinkingLevel;
  /** Task ids that must complete before this one can start. */
  dependsOn?: string[];
  /** Optional grouping key; tasks in the same group may be scheduled together. */
  parallelGroup?: string;
  /** Caller may make the profile stricter (worktree → readonly), never wider. */
  isolationOverride?: SubagentIsolationMode;
  /** Resolved application policy for worktree changes. */
  applyPolicy?: SubagentApplyPolicy;
  /** How the child result should be delivered to the parent workspace. */
  deliveryIntent?: SubagentDeliveryIntent;
  /** True when this spec was produced by a pre-delivery manual worktree action. */
  legacyManual?: boolean;
  /** Frozen result identity once a result record exists. */
  resultRef?: SubagentResultRef;
  /** Mutually exclusive alternative group. Never used as v1/v2 repair lineage. */
  candidateGroupId?: string;
  reviewTarget?: SubagentReviewTarget;
  reviewRef?: SubagentReviewRef;
  /** Host-only: who may approve this candidate. Absent = independent reviewer. */
  reviewAuthority?: SubagentReviewAuthority;
  /**
   * Host-only, with `reviewAuthority: 'lead'`: a candidate over either bound
   * needs an independent reviewer; the Lead review is refused.
   */
  leadReviewLimit?: { maxFiles: number; maxChangedLines: number };
  /**
   * Host-only: start the worktree from a snapshot of the parent workspace
   * (uncommitted and untracked files included) instead of HEAD, and do not
   * take the project write lock or a writer slot. Used by the detached tester,
   * whose changes are never applied.
   */
  workspaceSnapshot?: boolean;
  /**
   * Branch the child starts from, and whose checkout receives the applied
   * result. The Host resolves it to the worktree that has the branch checked
   * out, so the model names a branch and never a path. Omitted: the parent
   * session's own working checkout, else the project root.
   */
  baseBranch?: string;
  candidateLineageId?: string;
  candidateGeneration?: number;
  predecessorResult?: SubagentResultRef;
  /** Whether a worktree should be retained after successful execution. */
  retainWorktree?: boolean;
  /** Resolved capability ceiling captured before dispatch. */
  capabilities?: SubagentCapability[];
  /** Resolved skill allowlist captured before dispatch. */
  skillIds?: string[];
  allowedOutputPaths?: string[];
  /**
   * Optional scout return-format contract. Host prepends it to the child's
   * first prompt; continuations do not re-inject it.
   */
  reportContract?: string;
  /** Reuse an existing terminal child identity for a continuation Run. */
  continuationSessionId?: string;
  /** Host-validated existing workspace; continuation never allocates a new worktree. */
  continuationWorkspaceLease?: SubagentWorkspaceLease;
  /**
   * Frozen state a continuation must restore before the child resumes.
   *
   * A continuation reuses a shared writer slot, so the copy it inherits has
   * been reset since: the child's own last state only survives as Git objects.
   * `baseCommit` is the predecessor's lease base (not the parent's current
   * HEAD) and `tree` is the predecessor's frozen result tree.
   */
  continuationRestore?: { readonly baseCommit: string; readonly tree: string };
};

/**
 * 父会话对话记录中单次子代理委派的持久化状态（如 `running`、`needs-integration` 待合入、`completed`）。
 * Durable parent-transcript projection for one delegation tool invocation.
 */
export type SubagentInvocationStatus =
  'queued' | 'starting' | 'running' | 'completed' | 'needs-integration' | 'failed' | 'cancelled';

/**
 * 可直接展示在 UI 上的子代理当前活动（如 `thinking`、`tool` 正在调用某工具、`permission` 等待授权），
 * 断线重连或 Host 重启后仍可恢复。
 * Display-safe semantic activity retained across reconnect and Host restart.
 */
export type SubagentInvocationActivity =
  | { kind: 'queued' }
  | { kind: 'preparing' }
  | { kind: 'thinking' }
  | { kind: 'responding' }
  | { kind: 'tool'; toolName: string; title?: string }
  | { kind: 'permission'; action: string }
  | { kind: 'completed'; summary?: string }
  | { kind: 'needs-integration'; message?: string }
  | { kind: 'failed'; message?: string }
  | { kind: 'cancelled' };

/**
 * Host 从子会话事件流统计并持久化的资源消耗（如调用了 6 次工具、消耗 18500 Token、发起 3 次模型请求）。
 * Host-measured work of one invocation's child run. The Host counts these
 * from the child's own event stream (distinct `tool/start` calls and
 * finalized provider requests), not from any client-side bounded tail, and
 * persists them with the invocation so settled and reloaded sessions keep
 * them. Older Hosts omit the whole object.
 */
export type SubagentInvocationUsage = {
  /** Distinct tool calls the child started during this invocation. */
  toolCalls: number;
  /**
   * Sum of `totalTokens` over the child's finalized provider requests
   * (prompt + completion as the provider reports them, cache reads included).
   * Zero until the first request finalizes.
   */
  totalTokens: number;
  /** Finalized provider requests contributing to `totalTokens`. */
  requests: number;
};

/**
 * 父会话中单次子代理委派的持久化记录，挂在对应的父工具调用下；
 * `revision` 随每次更新递增，客户端可据此丢弃乱序到达的旧推送。
 */
export type SubagentInvocation = {
  id: string;
  parentSessionId: string;
  /** Batch Run that owns the task. */
  runId: string;
  /** Parent foreground Run that emitted the delegation tool. */
  parentRunId?: string;
  /** Generation-normalized tool id anchoring the inline parent block. */
  parentToolCallId?: string;
  taskId: string;
  task: string;
  title?: string;
  /** Scheme/product role when known (scout, reviewer, …). */
  role?: string;
  profileId?: string;
  model?: ModelRef;
  isolation?: SubagentIsolationMode;
  childSessionId?: string;
  status: SubagentInvocationStatus;
  activity: SubagentInvocationActivity;
  taskOutcome?: SubagentTaskOutcome;
  reviewTarget?: SubagentReviewTarget;
  reviewRef?: SubagentReviewRef;
  candidateLineageId?: string;
  candidateGeneration?: number;
  predecessorResult?: SubagentResultRef;
  /** Host-measured tool calls and tokens; absent on older Hosts. */
  usage?: SubagentInvocationUsage;
  /** Monotonic within this invocation; consumers ignore stale revisions. */
  revision: number;
  createdAt: string;
  updatedAt: string;
};

/**
 * 可直接存盘并展示给用户的失败类别（如 `integration-conflict` 合入冲突、`provider` 模型报错、`host-interrupted` Host 重启中断）。
 * Stable, redacted, display-safe failure projection for persisted results.
 */
export type SubagentFailureKind =
  | 'host-interrupted'
  | 'integration-conflict'
  | 'integration-failed'
  | 'validation'
  | 'provider'
  | 'internal'
  | 'cancelled';

/**
 * 标识失败发生在哪个环节：执行阶段（execution）、合入阶段（integration）或清理阶段（cleanup）。
 * Which lifecycle axis produced the failure.
 */
export type SubagentFailurePhase = 'execution' | 'integration' | 'cleanup';

/**
 * 附在任务结果上的结构化失败信息。
 * `code` 为稳定错误码，`message` 已脱敏并限制长度；原有的纯文本 `error` 字段仅作兼容保留。
 *
 * Structured failure attached to a task result. `code` is a stable
 * machine-readable identifier; `message` is bounded and redacted. The
 * human-readable `error` field remains for compatibility but must never be
 * the only durable representation.
 */
export type SubagentFailure = {
  kind: SubagentFailureKind;
  code: string;
  phase: SubagentFailurePhase;
  retryable: boolean;
  message: string;
};

/**
 * 提交给编排器执行的一批子代理任务请求。
 * A batch of tasks to orchestrate.
 */
export type SubagentBatchRequest = {
  parentSessionId: string;
  tasks: SubagentTaskSpec[];
  maxConcurrency?: number;
  failurePolicy?: SubagentFailurePolicy;
};

/**
 * 单批次最多允许提交的子代理任务数（硬上限 8 个）；用户设置只能调低不能调高。
 * Absolute product safety ceiling; Settings may only lower this value.
 */
export const MAX_SUBAGENT_TASKS_PER_BATCH = 8 as const;

/**
 * 单个子代理任务结算后的完整结果，汇总执行/摘要/集成三项状态、变更文件、Git 快照及评审验证引用。
 * Per-task result after orchestration.
 */
export type SubagentTaskResult = {
  taskOutcome?: SubagentTaskOutcome;
  runId: string;
  taskId: string;
  childSessionId?: string;
  executionStatus: SubagentExecutionStatus;
  summaryStatus: SubagentSummaryStatus;
  integrationStatus: SubagentIntegrationStatus;
  role?: string;
  profileId?: string;
  model?: ModelRef;
  summaryPreview?: string;
  changedFiles?: string[];
  /**
   * Set at freeze when the child's tree equals its base tree: nothing to apply,
   * review or discard. Such a result settles immediately instead of waiting in
   * `retained` for a decision no one can usefully make.
   */
  noChanges?: boolean;
  verification?: string;
  error?: string;
  /** Structured, redacted failure detail (present whenever a task failed). */
  failure?: SubagentFailure;
  worktreePath?: string;
  /** Relative paths that the integration operation is allowed to apply. */
  allowedOutputPaths?: string[];
  /** Frozen child result identity. */
  resultRef?: SubagentResultRef;
  /** Child S0→S1 snapshot. Not the parent Git HEAD. */
  childChanges?: ChangeVersionRef;
  /** Disk residency of the child copy that produced this result. */
  copyState?: SubagentCopyState;
  /** Authoritative Git-object snapshot of the frozen child result. */
  gitSnapshot?: SubagentGitSnapshot;
  deliveryIntent?: SubagentDeliveryIntent;
  applyPolicy?: SubagentApplyPolicy;
  legacyManual?: boolean;
  candidateGroupId?: string;
  targetWorkspaceId?: string;
  reviewTarget?: SubagentReviewTarget;
  reviewRef?: SubagentReviewRef;
  review?: SubagentReviewRecord;
  latestReview?: SubagentReviewRef;
  reviewStatus?: SubagentResultReviewStatus;
  verificationRef?: SubagentVerificationRef;
  latestVerification?: SubagentVerificationRef;
  deliveryVerification?: SubagentDeliveryVerification;
  appliedChanges?: ChangeVersionRef;
  latestOperationId?: string;
  candidateLineageId?: string;
  candidateGeneration?: number;
  predecessorResult?: SubagentResultRef;
};

/**
 * 批次内所有任务终结后的聚合结果。
 * Batch-level result after all tasks settle.
 */
export type SubagentBatchResult = {
  runId: string;
  status: 'completed' | 'failed' | 'cancelled' | 'needs-integration';
  results: SubagentTaskResult[];
};

/**
 * 状态查询命令返回的批次实时快照。
 * 与终态 `SubagentBatchResult` 分开定义（多了 `running` 与 `unknown`），避免调用方把还在跑的批次误当成已完成。
 *
 * Current batch projection returned by the status command.
 *
 * Active batches intentionally use a separate type from the terminal result
 * so consumers cannot accidentally treat a running batch as completed.
 */
export type SubagentBatchProjection = {
  runId: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'needs-integration' | 'unknown';
  results: SubagentTaskResult[];
};

/**
 * 调度器产出的就绪任务集合（其前置依赖已全部满足）。
 * A ready-to-run batch produced by the scheduler.
 */
export type SubagentReadyBatch = {
  /** Task ids that are ready to execute (dependencies satisfied). */
  taskIds: string[];
};

/**
 * 批次请求校验发现的单条问题记录。
 * Validation issue for a batch request.
 */
export type SubagentBatchValidationIssue = {
  taskId?: string;
  message: string;
};

/**
 * 后端执行器上报的实际能力（如 `processIsolation: true` 表示每个子代理跑在独立 Worker 进程中）。
 * Capabilities reported by the task runner backend.
 */
export type SubagentTaskRunnerCapabilities = {
  /** True when the backend runs tasks in isolated worker processes. */
  processIsolation: boolean;
};

/**
 * 派发给后端执行器的已冻结任务输入（含会话蓝图、预处理后的提示词、工作区租约与运行时快照）。
 * 执行器运行期间不再回读 Settings 或 Profile，保证中途改配置不影响已派发任务。
 *
 * Frozen input for a task run — the runner does not re-read Settings or profiles.
 */
export type SubagentTaskRunInput = {
  taskRunId: string;
  parentSessionId: string;
  childSessionId: string;
  runtimeGenerationId: string;
  task: SubagentTaskSpec;
  runtimeSnapshot: SubagentRuntimeSnapshot;
  workspaceLease: SubagentWorkspaceLease;
  /** JSON-safe compiled blueprint — frozen before backend dispatch. */
  sessionBlueprint: BackendSessionBlueprint;
  /** Prepared prompt text and images — frozen before dispatch. */
  preparedPrompt: BackendPreparedPrompt;
  /** Bounded product transcript used to reconstruct a continuation worker. */
  seedMessages?: readonly SessionSeedMessage[];
  /** In-memory secret material for the worker's one-shot bootstrap channel. */
  providerSecrets?: readonly EphemeralProviderSecret[];
  /**
   * Provider runtime envelope — frozen before backend dispatch.
   *
   * The worker must not resolve secrets itself (Phase 7 plan §6). The
   * orchestrator compiles the provider runtimes and passes them through
   * so the worker can construct model clients without reading settings.
   * A provider-backed task requires at least one entry; `providers: []`
   * is forbidden for tasks that need model access.
   */
  providers?: SubagentProviderEnvelope[];
};

/**
 * 单次后端任务运行的输出结果。
 * Output from a task run.
 */
export type SubagentTaskRunOutput = {
  taskOutcome?: SubagentTaskOutcome;
  executionStatus: SubagentExecutionStatus;
  summaryStatus: SubagentSummaryStatus;
  integrationStatus: SubagentIntegrationStatus;
  childSessionId?: string;
  summaryPreview?: string;
  changedFiles?: string[];
  verification?: string;
  error?: string;
};

/**
 * 子代理后端执行器接口：在隔离的 Pi 会话或进程中运行单个已冻结任务。
 * 并发数大于 1 时要求 `capabilities.processIsolation === true`（SC-06/SC-07）。
 *
 * Backend seam: runs a single task in an isolated Pi session/process.
 *
 * The input is frozen before dispatch. The runner does not re-read Settings,
 * project trust, profiles, or prompt attachments.
 *
 * SC-06: Product concurrency above one requires `processIsolation=true`.
 * SC-07: Isolation is a backend fact; callers do not send a process-policy switch.
 */
export interface SubagentTaskRunner {
  readonly capabilities: SubagentTaskRunnerCapabilities;
  runTask(input: SubagentTaskRunInput, signal: AbortSignal): Promise<SubagentTaskRunOutput>;
}

/**
 * 校验子代理批次请求并返回问题列表（不抛异常，由调用方决定是否拒绝）。
 * 检查项包括：任务列表为空、超过 `MAX_SUBAGENT_TASKS_PER_BATCH`（8 个）、任务 ID 缺失或重复、
 * 引用不存在的依赖、自依赖、循环依赖（如 A → B → A），以及 `maxConcurrency < 1`。
 *
 * Validate a batch request. Returns issues (never throws); the caller
 * decides whether to reject the batch. Checks for:
 * - empty tasks
 * - duplicate task ids
 * - unknown dependency ids
 * - self-dependencies
 * - negative maxConcurrency
 */
export function validateSubagentBatchRequest(
  request: SubagentBatchRequest,
): SubagentBatchValidationIssue[] {
  const issues: SubagentBatchValidationIssue[] = [];

  if (request.tasks.length === 0) {
    issues.push({ message: 'batch must contain at least one task' });
    return issues;
  }
  if (request.tasks.length > MAX_SUBAGENT_TASKS_PER_BATCH) {
    issues.push({
      message: `batch cannot contain more than ${MAX_SUBAGENT_TASKS_PER_BATCH} tasks`,
    });
  }

  const ids = new Set<string>();
  for (const task of request.tasks) {
    if (!task.id.trim()) {
      issues.push({ message: 'task id is required' });
      continue;
    }
    if (ids.has(task.id)) {
      issues.push({ taskId: task.id, message: 'duplicate task id' });
    }
    ids.add(task.id);
  }

  for (const task of request.tasks) {
    if (!task.dependsOn) continue;
    for (const dep of task.dependsOn) {
      if (dep === task.id) {
        issues.push({ taskId: task.id, message: `self-dependency on "${dep}"` });
      } else if (!ids.has(dep)) {
        issues.push({
          taskId: task.id,
          message: `unknown dependency "${dep}"`,
        });
      }
    }
  }

  // Check for dependency cycles using DFS.
  const taskIds = new Set<string>();
  for (const task of request.tasks) {
    taskIds.add(task.id);
  }

  // Build adjacency list: task -> tasks it depends on.
  const adj = new Map<string, string[]>();
  for (const task of request.tasks) {
    adj.set(task.id, task.dependsOn ?? []);
  }

  // DFS-based cycle detection (WHITE→GRAY→BLACK coloring).
  const WHITE = 0,
    GRAY = 1,
    BLACK = 2;
  const color = new Map<string, number>();
  for (const id of taskIds) {
    color.set(id, WHITE);
  }

  function hasCycle(id: string): boolean {
    const c = color.get(id);
    if (c === GRAY) return true; // back edge → cycle
    if (c === BLACK) return false; // already processed
    color.set(id, GRAY);
    const deps = adj.get(id) ?? [];
    for (const dep of deps) {
      if (taskIds.has(dep) && hasCycle(dep)) return true;
    }
    color.set(id, BLACK);
    return false;
  }

  for (const id of taskIds) {
    if (color.get(id) === WHITE) {
      if (hasCycle(id)) {
        issues.push({ message: 'dependency cycle detected in task graph' });
        break;
      }
    }
  }

  if (request.maxConcurrency !== undefined && request.maxConcurrency < 1) {
    issues.push({ message: 'maxConcurrency must be >= 1' });
  }

  return issues;
}
