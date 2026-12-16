/**
 * 双模 Agent Host 核心接口与类型（实现位于 `@piwin/agent-host`）：涵盖会话生命周期、Prompt、权限审批、工具卡片展示、统一事件流与关机报告。
 * Dual-mode agent host contracts. Implementations live in @piwin/agent-host.
 */

import type { ContextUsageSnapshot } from '../model/usage.js';
import type { SubagentSpawnOptions } from '../subagent/subagent.js';
import type { SubagentRuntimeSnapshot } from '../subagent/subagent-profile.js';
import type {
  SubagentExecutionStatus,
  SubagentIntegrationStatus,
  SubagentLifecycleState,
  SubagentSummaryStatus,
} from '../subagent/subagent-lifecycle.js';
import type { CompactionFileOps } from '../session/compaction-fileops.js';
import type { PromptAttachment } from '../browser/browser.js';
import type { AttachmentContentKind } from '../artifact/attachment.js';
import type { AgentModeId, PermissionPreset } from '../config/permission.js';
import type { CreateSessionOptions, NativeContextEntry } from '../session/session-seed.js';
import type { HealthToolCardSummary } from '../health/apple-health.js';
import type { AgentPromptOutcome } from '../agent/agent-prompt-outcome.js';
import type {
  SubagentControlDisplay,
  SubagentLoopControlDisplay,
} from '../subagent/subagent-tool-presentation.js';

/** Agent Host 后端运行模式：`sdk`（进程内 Pi SDK）或 `rpc`（独立子进程 RPC）。 */
export type HostMode = 'sdk' | 'rpc';

/** 模型思考深度等级（从 `off` 到 `max`）；`ultra` 为产品增强档，由 Host 映射到协议最高档。 */
export type ThinkingLevel =
  | 'off'
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max'
  /** Product-only enhanced mode. Host maps it to protocol API maximum. */
  | 'ultra';

/** 面向常规 UI 选择器的标准思考深度列表（不含产品增强档 `ultra`）。 */
export const THINKING_LEVEL_OPTIONS: readonly ThinkingLevel[] = [
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];

/** 类型守卫：判断给定值是否为合法的 `ThinkingLevel`（包含 `ultra`）。 */
export function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return (
    value === 'off' ||
    value === 'minimal' ||
    value === 'low' ||
    value === 'medium' ||
    value === 'high' ||
    value === 'xhigh' ||
    value === 'max' ||
    value === 'ultra'
  );
}

/** 权限策略或用户审批的裁决结果（`allow` 允许、`deny` 拒绝、`ask` 弹窗询问）。 */
export type PermissionDecision = 'allow' | 'deny' | 'ask';

/**
 * 允许裁决的记忆范围（`once` 单次、`session` 会话内存、`project` 持久化到 `~/.piwin/projects.json`）。
 * Scope for an allow decision (ADR 0024 §4).
 *
 * - `once`    — this action only
 * - `session` — in-memory for this session only (ADR 0024)
 * - `project` — persisted to `~/.piwin/projects.json`
 */
export type PermissionRememberScope = 'once' | 'session' | 'project';

/**
 * 会话作用域：`general`（无绑定项目）或 `project`（绑定已打开且受信任的项目根目录）。
 * Every session has one explicit scope. General sessions do not require a
 * project; project sessions require an opened and trusted project root.
 */
export type SessionScope = { kind: 'general' } | { kind: 'project'; projectPath: string };

/** 仅限 Host 内部使用的已解析会话目录（客户端只传作用域意图，不直接传工作目录）。Host-only resolved location for a session. Apps send scope intent, never a raw path. */
export type ResolvedSessionLocation = {
  scope: SessionScope;
  workingDirectory: string;
};

/** 权限请求涉及的操作类型（如 `command` 执行命令、`file-write` 写文件、`git`、`network`）。 */
export type PermissionRiskKind = 'command' | 'file-write' | 'git' | 'network' | 'mcp' | 'unknown';

/** 供权限弹窗展示的统一风险信息（由适配器填充，前端不解析 Pi 原始结构）。Normalized risk facts for permission UI (adapters fill; UI never parses Pi-native shapes). */
export type PermissionRequestContext = {
  kind: PermissionRiskKind;
  summary: string;
  reason?: string;
  cwd?: string;
  command?: string;
  paths?: string[];
  host?: string;
  serverId?: string;
  branch?: string;
  remote?: string;
  destructive?: boolean;
  secretRelated?: boolean;
  /** The operation targets a path outside the session's bound workspace. */
  outsideWorkspace?: boolean;
  /** Structured MCP tool-call target (never parse detail strings in UI). */
  mcpTool?: McpToolCallTarget;
  /**
   * External agent choices (ADR 0082). When present the client renders these
   * buttons verbatim and resolves with `optionId`; piwin remembered-permission
   * scopes do not apply.
   */
  backendOptions?: import('../agent/agent-backend-capabilities.js').BackendPermissionOption[];
  /** Agent that owns this request when it is not Pi. */
  backendAgentId?: string;
  /**
   * What a file write would change, when the Host could compute it before
   * asking (edit / write_file). Optional: older Hosts omit it, and clients
   * that do not know it ignore it.
   */
  proposedChange?: PermissionProposedChange;
};

/** 写文件权限审批前由 Host 预计算的 diff 预览（供用户在批准前查看将修改的内容）。 */
export type PermissionProposedChange = {
  /** Path as the tool named it (absolute or workspace-relative). */
  path: string;
  /** Unified diff of the current file against the proposed content. */
  patch: string;
  additions: number;
  deletions: number;
  /** The patch was cut to stay bounded; counts still describe the whole change. */
  truncated?: boolean;
};

/** MCP 工具调用的风险分类（如 `read` 只读、`local-write` 写本地文件、`credential` 涉及凭据）。 */
export type McpToolRisk =
  'read' | 'network' | 'external-write' | 'local-write' | 'process' | 'credential' | 'unknown';

/** Host 构建的 MCP 工具调用风险摘要，供权限 UI 与策略层使用。Host-built MCP call facts for permission UI and policy. */
export type McpToolCallTarget = {
  serverId: string;
  toolName: string;
  selector: string;
  risk: McpToolRisk;
  /** Redacted + length-bounded argument summary. */
  argumentsSummary: string;
};

/** 持久化在 `~/.piwin/media/` 下的媒体附件引用，随消息与工具事件传递。 */
export type MediaAttachmentRef = {
  id: string;
  kind: 'media';
  path: string;
  mimeType: string;
  /** Original display name; paths are Host-owned and may be redacted remotely. */
  name?: string;
  /** Image, extracted text, or extracted document. */
  contentKind?: AttachmentContentKind;
  byteSize: number;
  width?: number;
  height?: number;
  source: 'paste' | 'drop' | 'file-picker' | 'generated';
  /** Original web page URL where a fetched web image came from (http/https only). */
  sourceUrl?: string;
  /** Display title of the source page or image attribution label. */
  sourceTitle?: string;
  /** Short caption or description for display beneath/alongside the image. */
  caption?: string;
};

/** 客户端提交单轮 Prompt 的输入参数（含文本、附件、分支/重试目标、模型与模式覆盖项等）。 */
export type PromptInput = {
  text: string;
  /** Sending shell's measured chat column, in CSS pixels; advisory, never a fixed layout. */
  inlineArtifactWidthPx?: number;
  /** Sending shell's resolved light/dark mode; advisory so artifacts match the host background. */
  artifactHostTheme?: 'light' | 'dark';
  /**
   * Artifact renderer generation of the sending shell (`ARTIFACT_KIT_VERSION`).
   * Absent on shells that predate runtime contract v14; Host then tells the
   * model to keep to the older rules for that turn.
   */
  artifactKit?: number;
  /**
   * Explicit installed Skill selected for this turn. This is structured Host
   * intent, not a value inferred from model-facing prompt text.
   */
  skillId?: string;
  attachments?: PromptAttachment[];
  /**
   * Optional client-generated id for the user turn. When present, the product
   * transcript stores this id so the optimistic chat bubble and the stored
   * row share one identity (and later branch actions can reference it). Host
   * still generates an id when omitted (CLI / older clients).
   */
  clientMessageId?: string;
  /**
   * True prompt fork (ADR 0055 / 0064): this prompt replaces the given user
   * row as a sibling. Host moves the active leaf to that row's parent, then
   * appends. Send only when text / attachments / contextRefs actually changed.
   * Mutually exclusive with `retryUserMessageId`.
   */
  branchFromMessageId?: string;
  /**
   * Re-run the same user turn (ADR 0064). Host moves the active leaf to this
   * user row itself and does not append another user row — new answers land
   * as assistant siblings. Target must be a user row on the active path.
   * Mutually exclusive with `branchFromMessageId`.
   */
  retryUserMessageId?: string;
  /**
   * Keep the previous attempt as a sibling answer ("try another answer").
   * Default false: truncate that attempt's subtree before re-running.
   * Only meaningful with `retryUserMessageId`.
   */
  keepPreviousAttempt?: boolean;
  /**
   * Structured context references (SIDE spec §8.2). Host resolves these
   * during prompt preparation; the user transcript keeps the original text +
   * refs and never treats resolved context as handwritten content.
   */
  contextRefs?: import('../session/side-chat.js').PromptContextRef[];
  /** Per-turn model for this prompt only (not a synthetic chat message). */
  model?: ModelRef;
  /** Per-turn thinking level for this prompt only. */
  thinkingLevel?: ThinkingLevel;
  streamingBehavior?: 'steer' | 'followUp';
  /**
   * Agent collaboration mode for this prompt.
   * - Host injects the mode operating contract into model-facing text only
   *   (transcript / naming keep the raw user body).
   * - Agent / Goal do not change the permission floor; the composer Run Mode
   *   pill (`permissionPreset`) is the only session override.
   */
  agentMode?: AgentModeId;
  /**
   * Composer Run Mode for this prompt (ADR 0024). Session-level: the pill is
   * the primary control and must override `config.permissions` for the
   * following tool calls. Omit from CLI / older clients so Host falls back to
   * CLI flag + config. Conversation chat should omit this.
   */
  permissionPreset?: PermissionPreset;
  /**
   * Per-send orchestration scheme id (ORCH). Omit or 'off' means no scheme
   * injection. Unknown id fails the prompt — never silent Off.
   */
  orchestrationSchemeId?: string;
  /**
   * Per-turn model-facing delegation policy. `disabled` removes the
   * subagent tool from a newly compiled turn surface and is enforced by Host
   * even when an existing runtime still has the tool registered.
   */
  delegationMode?: 'auto' | 'disabled';
  /**
   * How this prompt entered the Host.
   * `continuation` is Host-authored repair after truncation or a failed turn
   * that already did work: no new user row, no rebase, no truncate.
   * Mutually exclusive with `retryUserMessageId` and `branchFromMessageId`.
   */
  source?: 'user' | 'resume' | 'queued-turn' | 'voice-delegation' | 'continuation';
  /**
   * When `source` is `voice-delegation`, product Live call id (never upstream
   * provider event ids or audio metadata).
   */
  voiceCallId?: string;
  /** Internal Host checkpoint reference used by session/resume-run. */
  resumeCheckpointId?: string;
};

/** 单轮请求因模型不可用、超出上下文长度或配置不支持而失败时的错误详情。Structured failure for unavailable/over-limit turn profiles (HostResponse data). */
export type SessionTurnProfileError = {
  code: 'model-unavailable' | 'context-limit-exceeded' | 'turn-profile-unsupported';
  message: string;
  estimatedTokens?: number;
  contextLimit?: number;
};

/** 创建新会话（主会话、子 Agent 会话或 side-chat）的输入参数。 */
export type CreateSessionInput = {
  /**
   * Session scope. When not set internally during migration, callers must
   * provide `scope` explicitly. A bare `projectPath` without `scope` is
   * treated as `{ kind: 'project', projectPath }` for backward compat.
   */
  scope?: SessionScope;
  /** @deprecated Use `scope: { kind: 'project', projectPath }` instead. */
  projectPath?: string;
  /**
   * Opaque id from remote `project/list`. Host resolves it to a registered
   * project path. Remote clients must send this instead of `projectPath`.
   * Must not be combined with `scope: { kind: 'project' }` or `projectPath`.
   */
  projectId?: string;
  sessionName?: string;
  model?: ModelRef;
  thinkingLevel?: ThinkingLevel;
  /** When set, creates a product-layer sub-agent session (depth max 1). */
  parentSessionId?: string;
  /** Initial task text for sub-agent (seeded as first user prompt after create). */
  task?: string;
  /** CE-SUB isolation / apply (only when parentSessionId set). */
  subagent?: SubagentSpawnOptions;
  /** Optional agent cwd override (worktree path). Defaults to projectPath / workspace. */
  cwd?: string;
  /**
   * Internal: product session kind. `side-chat` is created only through the
   * `side-chat/open` command; apps must not assemble side relations via bare
   * `session/create`. Absent means a regular main session.
   * @internal
   */
  sessionKind?: 'main' | 'side-chat';
  /**
   * Internal: immutable runtime snapshot captured at child creation. Used by
   * the Host to resume a child with its original model/thinking/capabilities/
   * skills/cwd. Model-facing callers must not supply or mutate this field.
   * @internal
   */
  runtimeSnapshot?: SubagentRuntimeSnapshot;
  /** Product-owned presentation seeded at create (Doc Cards sequence viewer). */
  presentation?: SessionPresentation;
  /**
   * Knowledge bases to mount at creation, so the first prompt's system-prompt
   * compile already sees them — avoids the create → `session/set-knowledge-bases`
   * race where the first turn ran before the follow-up mount landed.
   */
  knowledgeBaseIds?: string[];
  /** MCP servers switched off for this session before its first prompt. */
  disabledMcpServerIds?: string[];
  /** Session-level custom system prompt preset id (`__builtin__` opts out of defaults). */
  systemPromptPresetId?: string;
  /**
   * External agent backend (ADR 0082). Absent or `pi` creates a Pi session.
   * Other ids require the agent to be ready; `model`/`thinkingLevel` are then
   * ignored in favour of `backendModelId` / `backendEffortId`.
   */
  agentId?: string;
  /** Initial backend model id (from `SessionBackendOptions.models`). */
  backendModelId?: string;
  /** Initial backend effort id. */
  backendEffortId?: string;
};
/** 创建会话时可附带的产品层专属展示形态（如文档闪卡序列视图）。 */
export type SessionPresentation = {
  kind: 'doccard-sequence';
  sequenceId: string;
  generationId: string;
  workspaceName: string;
  cardIds: string[];
};

/** 模型提供方底层调用协议分类。 */
export type ModelProtocol = 'openai-compatible' | 'anthropic-compatible' | 'google-gemini' | 'google-vertex' | 'amazon-bedrock';

/** 跨边界使用的统一模型引用（如 `{ providerId: 'openai', modelId: 'gpt-5' }`）。 */
export type ModelRef = {
  providerId: string;
  modelId: string;
  protocol?: ModelProtocol;
  source?: import('../model/subscription-oauth.js').ModelSource;
};

/** 从输入对象提取 `ModelRef`，去掉值为 `undefined` 的可选字段以保持 JSON 干净。 */
export function toModelRef(input: {
  providerId: string;
  modelId: string;
  protocol?: ModelProtocol;
  source?: import('../model/subscription-oauth.js').ModelSource;
}): ModelRef {
  const ref: ModelRef = {
    providerId: input.providerId,
    modelId: input.modelId,
  };
  if (input.protocol !== undefined) {
    ref.protocol = input.protocol;
  }
  if (input.source !== undefined) {
    ref.source = input.source;
  }
  return ref;
}

/** 供会话列表与侧边栏展示的会话摘要（含作用域、置顶/归档、最后预览、子 Agent 状态及外部后端标识）。 */
export type SessionSummary = {
  id: string;
  /** Session scope. projectPath is always set for project-scoped records. */
  scope: SessionScope;
  /** Resolved working directory at session creation time. */
  workingDirectory: string;
  /**
   * Project path for project-scoped sessions. Present when scope is project;
   * callers must narrow scope before reading this field.
   * @deprecated Use `scope` to determine the project path.
   */
  projectPath: string;
  name?: string;
  /** @see SessionIndexRecord.nameSource */
  nameSource?: 'default' | 'text' | 'llm' | 'user';
  /**
   * Last composer model for this session (restored into the Desktop/CLI
   * picker on open/resume). Absent on legacy sessions.
   */
  model?: ModelRef;
  /** Last composer thinking level paired with `model`. */
  thinkingLevel?: ThinkingLevel;
  /** Knowledge bases mounted on this session (`session/set-knowledge-bases`). Absent = none. */
  knowledgeBaseIds?: string[];
  /** MCP servers switched off for this session (`session/set-mcp-servers`). Absent = none. */
  disabledMcpServerIds?: string[];
  /** Session-level custom system prompt preset id (`__builtin__` opts out of defaults). */
  systemPromptPresetId?: string;
  updatedAt: string;
  messageCount: number;
  /** Short last user/assistant preview for session list UI. */
  lastPreview?: string;
  parentSessionId?: string;
  depth?: number;
  kind?: 'main' | 'subagent' | 'side-chat';
  /** SIDE: product relation binding this session to its source main session. */
  sideChatRelation?: import('../session/side-chat.js').SideChatRelation;
  subagentStatus?: 'running' | 'done' | 'failed' | 'cancelled';
  task?: string;
  /** Stable Host identity for the delegation invocation that created this child. */
  subagentInvocationId?: string;
  /** Task identity within the owning subagent batch. */
  subagentTaskId?: string;
  /** Parent foreground Run that emitted the delegation. */
  subagentParentRunId?: string;
  /**
   * Run of the subagent batch that drives this child now, or drove it last.
   * A follow-up is a new batch, so a shell tells its completion apart from
   * the previous one by this id.
   */
  subagentBatchRunId?: string;
  /** Generation-normalized parent tool call anchoring the inline block. */
  subagentParentToolCallId?: string;
  /** ISO time when child summary was merged into parent transcript. */
  mergedAt?: string;
  /** Parent transcript message id for the merge card. */
  mergeMessageId?: string;
  /** Short extractive summary for list cards. */
  summaryPreview?: string;
  /** CE-CHAT pin: session stays visible at top of list when true. */
  isPinned?: boolean;
  pinnedAt?: string;
  /** PD-SESS: soft-hidden from default session list when true. */
  isArchived?: boolean;
  archivedAt?: string;
  subagentMode?: 'readonly' | 'worktree';
  subagentApplyPolicy?: 'none' | 'auto' | 'explicit';
  worktreePath?: string;
  worktreeBranch?: string;
  /** Scheme/product role (scout, reviewer, …). Distinct from profile id. */
  subagentRole?: string;
  /** CE-SUB-PROF: resolved profile id (safe projection of runtime snapshot). */
  subagentProfileId?: string;
  /** CE-SUB-PROF: resolved model ref (safe projection of runtime snapshot). */
  subagentModel?: ModelRef;
  /** CE-SUB-PROF: resolved thinking level (safe projection of runtime snapshot). */
  subagentThinkingLevel?: ThinkingLevel;
  /** CE-SUB-LIFE: orthogonal execution state axis. */
  subagentExecutionStatus?: SubagentExecutionStatus;
  /** CE-SUB-LIFE: orthogonal summary-merge state axis. */
  subagentSummaryStatus?: SubagentSummaryStatus;
  /** CE-SUB-LIFE: orthogonal code-integration state axis. */
  subagentIntegrationStatus?: SubagentIntegrationStatus;
  /**
   * CE-SUB-LIFE: full lifecycle blob when present on the index record.
   * Carries `taskOutcome` plus the three orthogonal axes already flattened above.
   */
  subagentLifecycle?: SubagentLifecycleState;
  /** SF-*: product-level session origin (duplicate or fork). Absent on legacy records. */
  origin?: import('../session/session-origin.js').ProductSessionOrigin;
  /**
   * Disk residency of the recoverable session payload. Absent means local.
   * Offloaded / missing-pack stubs stay listable but must not be resumed.
   */
  storage?: import('../session/session-storage.js').SessionStorageInfo;
  /**
   * External agent backend (ADR 0082). Absent means Pi. Clients read this to
   * show the backend badge; capabilities come from the session snapshot.
   */
  backend?: {
    agentId: string;
    /** Agent-reported activity (`idle`, `working`, ...) when known. */
    activity?: string;
    /** The agent session runs in a git worktree. */
    isWorktree?: boolean;
  };
};

/** 对话消息角色（`user` 用户、`assistant` 助手、`system` 系统、`tool` 工具）。 */
export type AgentMessageRole = 'user' | 'assistant' | 'system' | 'tool';

/** 面向客户端的统一对话消息视图。 */
export type AgentMessageView = {
  id: string;
  role: AgentMessageRole;
  text: string;
  createdAt?: string;
  attachments?: PromptAttachment[];
};

/** 会话分支树中的单个节点。 */
export type SessionTreeNode = {
  id: string;
  parentId: string | null;
  kind: string;
  preview: string;
  children: SessionTreeNode[];
};

/** 会话分支树视图，包含根节点与当前活跃叶节点 ID。 */
export type SessionTreeView = {
  root: SessionTreeNode | null;
  activeLeafId: string | null;
};

/** 单次运行的细分阶段（ADR 0015），如 `connecting-model`、`streaming`、`tool-running`、`waiting-permission`。ADR 0015: run lifecycle phases for responsive Desktop transport. */
export type SessionRunPhase =
  | 'accepted'
  | 'preparing'
  | 'connecting-model'
  | 'waiting-first-token'
  | 'streaming'
  | 'tool-running'
  | 'waiting-permission'
  | 'pausing'
  | 'cancelling'
  | 'waiting-resource'
  | 'waiting-subagents';

/** 运行终态稳定原因码（ADR 0015）。ADR 0015: stable terminal codes for run outcomes. */
export type SessionRunTerminalCode =
  'cancelled' | 'paused' | 'job-cleanup-failed' | 'host-shutdown' | 'runtime-memory-pressure';

/** `session/prompt` 立即返回的受理回执数据（ADR 0015）。ADR 0015: immediate acknowledgement returned by session/prompt. */
export type SessionRunAcceptedData = {
  sessionId: string;
  runId: string;
  acceptedAt: string;
};

/** 单次运行的最终结果分类（ADR 0015）。ADR 0015: terminal outcome for a run. */
export type SessionRunOutcome = 'completed' | 'cancelled' | 'failed' | 'paused';

/**
 * 附加在 Host 边界事件上的幂等投递信封（用于去重与乱序检测）。
 * Additive envelope for idempotent event delivery.
 * Every event emitted at the host boundary should carry one.
 */
export type AgentEventEnvelope = {
  eventId: string;
  sequence: number;
  runId?: string;
};

/** Host 触发上下文压缩（compaction）的原因。Why the host started a context compaction operation. */
export type CompactionReason = 'manual' | 'threshold' | 'overflow' | 'unknown';

/** Host 统一后的工具分类白名单（如 `filesystem`、`shell`、`git`），供前端直接渲染卡片而无需自行猜测。Host-normalized tool presentation for UI cards (Desktop must not re-infer semantics). */
export const TOOL_KINDS = [
  'filesystem',
  'shell',
  'git',
  'web',
  'mcp',
  'process',
  'image',
  'video',
  'subagent',
  'health',
  'other',
] as const;

/** 工具分类联合类型。 */
export type ToolKind = (typeof TOOL_KINDS)[number];

const TOOL_KIND_SET: ReadonlySet<string> = new Set(TOOL_KINDS);

/** 类型守卫：判断给定值是否为合法的 `ToolKind`。 */
export function isToolKind(value: unknown): value is ToolKind {
  return typeof value === 'string' && TOOL_KIND_SET.has(value);
}

/** 面向 UI 展示的工具输出视图（含截断与脱敏标记）。 */
export type ToolOutputView = {
  text: string;
  truncated?: boolean;
  redacted?: boolean;
  /** Host-normalized reason and range when the tool returned a partial result. */
  truncation?: ToolOutputTruncation;
};

/** 工具输出发生截断时的原因、展示行范围与续读偏移量。 */
export type ToolOutputTruncation = {
  reason: 'line-limit' | 'byte-limit' | 'output-limit';
  shownLines?: {
    start: number;
    end: number;
  };
  totalLines?: number;
  nextOffset?: number;
  limitLines?: number;
  limitBytes?: number;
  firstLineExceedsLimit?: boolean;
};

/** 工具执行失败时的错误分类（如 `timeout`、`permission`）与说明文本。 */
export type ToolErrorView = {
  category: 'execution' | 'permission' | 'timeout' | 'cancelled' | 'unknown';
  message: string;
};

/**
 * Host 提供的结构化工具展示数据，汇总标题、目标路径、输出/错误及各领域富卡片（如闪卡、搜索、计划）。
 * Structured tool presentation supplied by the host.
 * Fields are optional when the provider does not expose them.
 */
export type ToolPresentation = {
  kind: ToolKind;
  title: string;
  /** Effective target selected by a routing wrapper; AgentEvent.toolName remains the invoked tool. */
  routedToolName?: string;
  /** The transcript can return this tool's persisted output on demand. */
  outputAvailableOnDemand?: true;
  summary?: string;
  inputPreview?: string;
  command?: string;
  targetPaths?: string[];
  /** Product-openable logical refs; does not rewrite targetPaths. */
  documentTargets?: import('../extensions/skills.js').DocumentTargetRef[];
  /** Structured flashcard create/batch-create display; not Generic Artifact HTML. */
  flashcard?: import('../knowledge/flashcards.js').FlashcardDisplayPayload;
  /** Structured goal signal lifted from a `goal_*` tool's details. */
  goal?: import('../run/goal.js').GoalDisplayPayload;
  /** Citations lifted from a `knowledge_search` / `knowledge_read` tool's details. */
  knowledge?: import('../knowledge/knowledge-base.js').KnowledgeToolDetails;
  /** Per-source outcome of a `web_search` call, lifted from its details. */
  webSearch?: import('../tools/web.js').WebSearchDiagnostics;
  /** Bounded provider-native search facts; excludes query/prompt/header/body data. */
  nativeSearch?: import('../tools/web.js').NativeSearchDiagnostic;
  /** Message-bound saved plan snapshot used by the Desktop plan card. */
  plan?: import('../run/plan-display.js').PlanDisplayPayload;
  startedAt?: string;
  endedAt?: string;
  durationMs?: number;
  /** Part of `durationMs` spent queued on the Host workspace write gate. */
  queuedMs?: number;
  /** This call's own file change, lifted from the Host result details. */
  fileChange?: import('../tools/tool-result.js').ToolFileChange;
  exitCode?: number | null;
  changedPaths?: string[];
  output?: ToolOutputView;
  error?: ToolErrorView;
  actionVerb?: string;
  lineRange?: string;
  countTag?: string;
  /** Bounded Health card projection when kind is health. */
  health?: HealthToolCardSummary;
  /** Copied from ToolResult.details so secondary ingest can skip Health. */
  sensitivity?: 'health';
  /** Async subagent control-tool aggregate (start / wait / cancel). */
  subagentControl?: SubagentControlDisplay;
  /**
   * Review-loop tools (result read / review / apply / verification).
   * Desktop may ignore this until loop UI exists.
   */
  subagentLoop?: SubagentLoopControlDisplay;
};

/** 适配器从 Pi SDK / RPC / 外部后端转换而来的统一 Agent 事件（如文本增量、工具启停、权限请求、上下文压缩）。 */
export type AgentEvent =
  | { type: 'session/started'; sessionId: string }
  | { type: 'session/ended'; sessionId: string }
  /** User-requested cancellation; partial assistant text is retained when messageId is set. */
  | { type: 'session/aborted'; sessionId: string; messageId?: string; runId?: string }
  | {
      type: 'message/start';
      /** Opaque product-normalized message id exposed to clients. */
      messageId: string;
      /** Original backend id retained only as persistence provenance. */
      backendMessageId?: string;
      role: AgentMessageRole;
      runId?: string;
      /**
       * Model that owns this assistant turn. Host attaches the session's
       * in-memory ModelRef before client push so the shell can pin identity
       * without reading the current composer selection.
       */
      model?: ModelRef;
    }
  | { type: 'message/text_delta'; messageId: string; delta: string; runId?: string }
  /** C1: complete snapshot emitted when host detects cumulative text (replaces, does not append). */
  | { type: 'message/text_snapshot'; messageId: string; text: string; runId?: string }
  | { type: 'message/thinking_delta'; messageId: string; delta: string; runId?: string }
  /**
   * Tool-call argument tokens are streaming. Count-only: never carry the
   * argument body (write_file HTML would otherwise flood every shell).
   */
  | {
      type: 'message/tool_args_progress';
      messageId: string;
      /** Cumulative characters of tool-call arguments streamed so far. */
      argumentCharCount: number;
      /** Present once the provider reveals the tool name. */
      toolName?: string;
      runId?: string;
    }
  | { type: 'message/end'; messageId: string; runId?: string }
  /**
   * Host-internal opaque native context copy (spec: session-conversation-tree §4).
   * Never forwarded to clients; host-runtime persists it and strips it before egress.
   */
  | {
      type: 'message/native_context';
      messageId: string;
      role: 'assistant' | 'toolResult';
      entry: NativeContextEntry;
      /** Owning assistant message for toolResult entries. */
      responseMessageId?: string;
      runId?: string;
    }
  | {
      type: 'tool/start';
      toolCallId: string;
      toolName: string;
      /** Assistant response that emitted this call when the backend can prove it. */
      responseMessageId?: string;
      runId?: string;
      presentation?: ToolPresentation;
    }
  | {
      type: 'tool/update';
      toolCallId: string;
      delta: string;
      /** Assistant response that owns this call when the backend can prove it. */
      responseMessageId?: string;
      runId?: string;
      /** Optional display-safe cumulative snapshot for chunked output. */
      presentation?: ToolPresentation;
    }
  | {
      type: 'tool/end';
      toolCallId: string;
      isError: boolean;
      /** Assistant response that owns this call when the backend can prove it. */
      responseMessageId?: string;
      runId?: string;
      /** Media generated by a Host tool or imported from a backend, owned by this message. */
      attachments?: MediaAttachmentRef[];
      presentation?: ToolPresentation;
    }
  | {
      type: 'permission/request';
      requestId: string;
      action: string;
      detail: string;
      defaultDecision: PermissionDecision;
      context?: PermissionRequestContext;
      runId?: string;
    }
  | { type: 'permission/resolved'; requestId: string; decision: PermissionDecision; runId?: string }
  | {
      type: 'model/retry';
      phase: 'waiting' | 'attempting' | 'finished';
      attempt: number;
      maxAttempts?: number;
      delayMs?: number;
      runId?: string;
    }
  | {
      type: 'compaction/start';
      runId?: string;
      /** Stable operation identity shared by start/end when available. */
      operationId?: string;
      reason?: CompactionReason;
    }
  | {
      type: 'compaction/end';
      /** Stable operation identity shared by start/end when available. */
      operationId?: string;
      ok?: boolean;
      /** True when the user or runtime aborted the operation. */
      aborted?: boolean;
      /** Whether the host intends to retry after an aborted/failed operation. */
      willRetry?: boolean;
      reason?: CompactionReason;
      message?: string;
      /** Model-facing summary text when Pi exposes it. */
      summary?: string;
      tokensBefore?: number;
      tokensAfter?: number;
      /** Host-measured wall time (ms) when available. */
      durationMs?: number;
      /** Pi-native retained-entry boundary, when exposed by the adapter. */
      firstKeptEntryId?: string;
      /** Host-only ordered replay keys; never contains prompt or tool content. */
      retainedRowKeys?: string[];
      /** CE-COMP: deterministic file touch lists from Pi FileOperations. */
      fileOps?: CompactionFileOps;
      /** True when Pi rejected the request because there was no eligible history. */
      noOp?: boolean;
      runId?: string;
    }
  | {
      type: 'error';
      message: string;
      retriable?: boolean;
      runId?: string;
      /** Structured failure. Legacy frames omit it and decode to unknown-agent-failure. */
      failure?: import('../agent/agent-failure.js').AgentFailure;
    }
  /** CE-OBS: mapped from Pi contextUsage / assistant usage. */
  | { type: 'usage/update'; sessionId: string; usage: ContextUsageSnapshot }
  | {
      type: 'context/measurement';
      measurement: import('../model/context-telemetry.js').ContextMeasurement;
    }
  | {
      type: 'usage/finalized';
      measurement: import('../model/assistant-usage.js').AssistantUsageMeasurement;
    }
  /** CE-MEM-05 optional silent extract progress. */
  | { type: 'memory/extraction_start'; sessionId: string }
  | {
      type: 'memory/extraction_end';
      sessionId: string;
      written?: number;
      message?: string;
    };

/** 手动触发会话上下文压缩（`compact`）的返回结果。Result of manual session compaction. */
export type SessionCompactResult = {
  ok: boolean;
  message?: string;
  summary?: string;
  tokensBefore?: number;
  tokensAfter?: number;
  durationMs?: number;
  /** Pi-native retained-entry boundary, when exposed by the adapter. */
  firstKeptEntryId?: string;
  /** Host-only ordered replay keys; never contains prompt or tool content. */
  retainedRowKeys?: string[];
  fileOps?: CompactionFileOps;
};

/** 单个活跃会话的后端操作句柄，统一封装 Pi SDK/RPC 与外部 Agent 后端的提问、干预、中止与事件订阅。 */
export interface SessionHandle {
  readonly id: string;
  /** Options are Host-only; raw command identity never comes from client PromptInput fields. */
  prompt(input: PromptInput, options?: { extensionCommandText?: string }): Promise<AgentPromptOutcome>;
  steer(message: string): Promise<void>;
  followUp(message: string): Promise<void>;
  /** Arm a literal instruction for this exact active Run's next safe checkpoint. */
  armRunIntervention?(
    intervention: import('../run/run-intervention.js').BackendRunIntervention,
  ): Promise<void>;
  /** Remove an intervention that is still staged and has not been claimed. */
  cancelRunIntervention?(interventionId: string, expectedRevision: number): Promise<boolean>;
  /** Backend intervention lifecycle; deliberately separate from AgentEvent. */
  subscribeRunInterventions?(
    listener: (
      event: import('../run/run-intervention.js').BackendRunInterventionEvent,
    ) => Promise<import('../run/run-intervention.js').BackendRunInterventionEventResult>,
  ): () => void;
  abort(): Promise<void>;
  getMessages(): Promise<AgentMessageView[]>;
  getTree(): Promise<SessionTreeView>;
  subscribe(listener: (event: AgentEvent) => void): () => void;
  /**
   * Manually compact model context. Optional for adapters that cannot expose
   * the Pi compaction surface.
   */
  compact?(customInstructions?: string): Promise<SessionCompactResult>;
  abortCompaction?(): void;
  getAutoCompactionEnabled?(): boolean | Promise<boolean>;
  setAutoCompactionEnabled?(enabled: boolean): void | Promise<void>;
  /**
   * True only for a product-shell session's first live prompt after recovery.
   * Continuous Pi sessions already own their native conversation context.
   */
  needsProductHistoryInjection?(): boolean;
  /** External agent backend id (ADR 0082); absent for Pi handles. */
  readonly backendAgentId?: string;
  /** Release backend process resources (external agents). Idempotent. */
  release?(): Promise<void>;
}

/** 双模 Agent Host 抽象边界接口，负责会话创建、恢复、列举、缓存失效与整体释放。 */
export interface AgentHost {
  readonly mode: HostMode;
  createSession(input: CreateSessionInput, options?: CreateSessionOptions): Promise<SessionHandle>;
  resumeSession(sessionId: string): Promise<SessionHandle>;
  /**
   * List sessions by scope or legacy project path.
   * When called with a plain string, it is treated as a project path for
   * backward compat. Use `SessionScope` for scope-based filtering.
   */
  listSessions(scopeOrProjectPath: string | SessionScope): Promise<SessionSummary[]>;
  /**
   * Invalidate the adapter's cached handle for a session. After a product
   * transcript truncate the cached Product Shell / live Pi session would still
   * hold the pre-truncation history, so callers must drop it before the next
   * prompt so the session is rebuilt from the truncated transcript only.
   */
  dropSession(sessionId: string): Promise<void>;
  dispose(): Promise<void>;
}

/** 构造 `AgentHost` 实例所需的工厂配置（运行模式、目录与 RPC 启动命令）。 */
export type AgentHostFactoryOptions = {
  mode: HostMode;
  agentDir?: string;
  piwinRoot?: string;
  rpcCommand?: string;
};

/**
 * 窗口关闭阶段的关机状态结果（如 `graceful` 正常退出、`forced` 强杀），用于确认子进程已清理。
 * E4: bounded shutdown observability for window-close evidence.
 * Contains only the non-secret lifecycle data required to prove PID cleanup.
 */
export type ShutdownDisposition = 'graceful' | 'abnormal' | 'forced' | 'unknown';

/** 关机进程快照所属平台的能力信息。 */
export type ShutdownPtyPlatform = {
  /** Platform that produced this process snapshot, for example `macos`. */
  os: string;
  /** Whether this platform/backend can report a Unix process-group leader. */
  unixProcessGroupLeaderSupported: boolean;
};

/** 关机时记录的已知子进程（sidecar / PTY / MCP 等）PID 条目。 */
export type ShutdownChildRecord = {
  /** Descriptive label (e.g. 'sidecar', 'pty', 'mcp'). */
  kind: string;
  /** Process ID only when the backing platform explicitly exposed it. */
  pid: number | null;
  /** Optional identifier (e.g. PTY id, MCP server id). */
  id?: string;
};

/** 交互式 PTY 会话在关闭前的进程快照。Pre-close snapshot of an interactive PTY session. */
export type ShutdownPtySnapshot = {
  kind: 'pty';
  id: string;
  /** Direct shell child PID as reported by portable-pty, or `null` if unavailable. */
  directChildPid: number | null;
  /** Unix PTY process-group leader, or `null` if unsupported or unavailable. */
  unixProcessGroupLeader: number | null;
  platform: ShutdownPtyPlatform;
};

/** 桌面端关闭流程的清理报告，记录 sidecar、MCP 子进程、PTY 与对话落盘/运行取消情况。 */
export type ShutdownReport = {
  /** ISO timestamp when shutdown was initiated. */
  startedAt: string;
  /** ISO timestamp when all cleanup completed. */
  completedAt: string;
  /** Wall-clock duration in milliseconds. */
  durationMs: number;
  /** Disposition of the host sidecar process. */
  sidecarDisposition: ShutdownDisposition;
  /** Sidecar PID (host serve process), or `null` if unavailable. */
  sidecarPid: number | null;
  /** Known MCP child process PIDs at shutdown. */
  mcpChildren: ShutdownChildRecord[];
  /** Pre-close interactive terminal process facts. */
  ptySessions: ShutdownPtySnapshot[];
  /**
   * Whether the sidecar explicitly confirmed transcript persistence.
   * `null` means the desktop had no verified acknowledgement.
   */
  transcriptFlushed: boolean | null;
  /**
   * Number of runs confirmed cancelled by the agent host. `null` means
   * the sidecar did not expose an authoritative active-run result.
   */
  cancelledRuns: number | null;
  /** Active agent runs from the authoritative host tracker, or `null` if unavailable. */
  activeAgentRunsAtShutdown: number | null;
};
