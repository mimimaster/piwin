/**
 * 产品层会话聊天记录（Transcript）数据结构（独立于 Pi 内部 JSONL 格式）。
 *
 * 定义消息行、工具调用卡片、子代理活动卡片、`session/resume` 恢复数据、
 * 线性大纲分页与按需工具输出快照等结构，供 Desktop、CLI 与 Host 共用。
 *
 * Product-side chat transcript (not Pi JSONL internals).
 */

import type {
  AgentMessageRole,
  MediaAttachmentRef,
  ModelRef,
  SessionRunOutcome,
  SessionRunPhase,
  ToolPresentation,
} from '../host/host.js';
import type { SearchEvidence } from '../tools/web.js';
import type { PromptContextRef } from './side-chat.js';
import type { QueuedTurnStatus } from './queued-turn.js';
import type { RunInterventionStatus } from '../run/run-intervention.js';
import type { ReplyWriterAttribution } from '../prompts/reply-writer.js';
import type { AgentFailure } from '../agent/agent-failure.js';
import type { AgentPromptStopReason } from '../agent/agent-prompt-outcome.js';
import type { ExecutionRunRecord } from '../run/run.js';
import type { RunIdleLoopNotice } from '../run/run-idle-loop.js';

/**
 * 导入旧版 `transcript.json` 消息行使用的保留实例命名空间（ADR 0040 §9），
 * 让历史消息保留原有 ID 可定位，且不会与后续实时运行实例产生的事件冲突。
 *
 * Reserved generation namespace for legacy transcript rows (ADR 0040 §9).
 * Legacy `transcript.json` imports keep their existing ids addressable
 * without colliding with events from a later live runtime generation.
 */
export const LEGACY_IMPORT_GENERATION = 'legacy-import-v1';

/**
 * 用户发起消息行专用的保留实例命名空间（对应 `clientMessageId` 来源）。
 *
 * Reserved generation namespace for user-authored transcript rows
 * (clientMessageId provenance).
 */
export const USER_AUTHORED_GENERATION = 'user-authored';

/** 挂载在助手消息下的单个工具调用卡片（如执行命令、搜索网页），包含状态、输出文本与展示信息。 */
export type SessionToolCardView = {
  toolCallId: string;
  toolName: string;
  status: 'running' | 'done' | 'error';
  output: string;
  runId?: string;
  /**
   * 发出该工具调用的助手响应消息 ID（可用时填充）。
   *
   * Assistant response that emitted this tool when available.
   */
  responseMessageId?: string;
  /**
   * 工具结果的结构化展示元数据（如原生搜索诊断、知识库引用等）。
   *
   * Includes bounded native-search diagnostics when supplied by the AgentEvent.
   */
  presentation?: ToolPresentation;
};

/**
 * 父会话 transcript 中子代理活动卡片的生命周期状态（PSR D5）。
 *
 * Parent-transcript subagent lifecycle card (PSR D5).
 */
export type SubagentActivityState =
  'started' | 'running' | 'completed' | 'failed' | 'cancelled' | 'merged';

/** 嵌入父会话记录中的子代理活动视图，用于渲染子代理执行进度与工作树路径。 */
export type SubagentActivityView = {
  childSessionId: string;
  displayName: string;
  taskSummary: string;
  state: SubagentActivityState;
  worktreePath?: string;
  updatedAt: string;
};

/**
 * 产品层单条会话消息行，涵盖用户提问、助手回复、工具卡片、思考过程、
 * 工作区文件改动记录、改写来源及运行实例溯源。
 */
export type SessionTranscriptMessage = {
  id: string;
  role: AgentMessageRole;
  text: string;
  createdAt: string;
  status: 'streaming' | 'done' | 'error';
  runId?: string;
  phaseHistory?: Array<{ phase: SessionRunPhase; at: string; detail?: string }>;
  startedAt?: string;
  endedAt?: string;
  /** First observed reasoning delta for this Assistant response. */
  thinkingStartedAt?: string;
  /** Boundary where this response moved from reasoning to answer/tool work. */
  thinkingEndedAt?: string;
  outcome?: SessionRunOutcome;
  terminalMessage?: string;
  /** Structured Agent failure for a terminal assistant row; null clears a prior value. */
  failure?: AgentFailure | null;
  /** Native Agent stop reason stamped at Run terminalization. */
  agentStopReason?: AgentPromptStopReason;
  /** Run idle-loop notice stamped at Run terminalization (detection only). */
  idleLoop?: RunIdleLoopNotice;
  thinking?: string;
  tools?: SessionToolCardView[];
  /** Legacy read-only citations from retired main-session native search; see {@link SearchEvidence}. */
  searchEvidence?: SearchEvidence;
  attachments?: MediaAttachmentRef[];
  /** When set, UI renders a SubagentActivityCard instead of plain system text. */
  subagentActivity?: SubagentActivityView;
  /**
   * Original structured context references for a user-authored prompt.
   * Host resolves these only for model-facing preparation; the product
   * transcript keeps the refs themselves and never rewrites user text with
   * resolved file or message bodies.
   */
  contextRefs?: PromptContextRef[];
  /**
   * Explicit Skill selected for this user turn (`PromptInput.skillId`).
   * Absent on assistant rows and on user rows written before this field.
   */
  skillId?: string;
  /**
   * How this user row entered the transcript. Omitted on assistant rows
   * and on user rows written before this field existed.
   */
  source?: 'user' | 'resume' | 'queued-turn' | 'voice-delegation' | 'continuation';
  /** Product Live call id when `source` is `voice-delegation`. */
  voiceCallId?: string;
  /** Host-owned delivery state for durable user instructions. */
  instructionDelivery?: {
    kind: 'run-intervention' | 'queued-turn';
    instructionId: string;
    status: RunInterventionStatus | QueuedTurnStatus;
    targetRunId?: string;
    revision: number;
  };
  /**
   * Model snapshot used to produce this Assistant message (spec §7.3).
   * Only set for Assistant messages; legacy transcripts may omit it.
   */
  model?: ModelRef;
  /**
   * Present when Host rewrote the visible text through Reply Writer.
   * `text` is the writer output; `replyWriter.sourceText` is the worker draft.
   */
  replyWriter?: ReplyWriterAttribution;
  /**
   * Runtime generation that created this row (ADR 0040 §7). Present on
   * Assistant rows persisted after cold activation. Replay idempotency
   * requires a matching normalized product id AND this provenance; a naked
   * id collision from a different generation must never mutate the older row.
   */
  runtimeGenerationId?: string;
  /**
   * Doc Cards sequence pointer (ids only). UI reads CardStore; never persist
   * front/back here.
   */
  docCardSequence?: import('../knowledge/doc-rag-v2.js').DocCardSequenceView;
  /**
   * Files this assistant turn mutated (ADR 0055 write-boundary).
   * Absent on user rows and on turns that only read.
   */
  workspaceWrites?: import('../workspace/workspace-writes.js').WorkspaceWrites;
  /**
   * Writes observed on a discarded retry attempt for this user turn.
   * Kept on the user row so evidence survives `truncateFrom` of the
   * failed assistant sibling (strengthened P0 write-boundary honesty).
   */
  discardedAttemptWrites?: import('../workspace/workspace-writes.js').WorkspaceWrites;
};

/**
 * 持久化 v1 会话 transcript 文档结构（导出/迁移/文件级快照格式）。
 */
export type SessionTranscriptDocument = {
  version: 1;
  sessionId: string;
  /**
   * 遗留项目路径字段；v1 记录默认 scope 恒为 project，新记录会同时携带 `scope` 与 `workingDirectory`。
   *
   * Legacy project path. For v1 transcripts, scope is always project.
   * New transcripts carry `scope` and `workingDirectory` alongside this field.
   */
  projectPath: string;
  /**
   * 会话范围（v2 记录存在；v1 缺省时默认为 `project`）。
   *
   * Session scope. Present for v2 transcripts; absent for v1 (defaults to project).
   */
  scope?: import('../host/host.js').SessionScope;
  /**
   * 会话创建时解析得到的工作目录。
   *
   * Resolved working directory at session creation time.
   */
  workingDirectory?: string;
  messages: SessionTranscriptMessage[];
  updatedAt: string;
};

/**
 * `session/resume` 命令的返回数据，提供恢复会话界面所需的初始信息：
 * 最新一页消息、正在进行的运行态、输入框模型与策略、上下文用量、暂停检查点及后端能力。
 */
export type SessionResumeData = {
  sessionId: string;
  /** True when a live host handle is bound and can accept prompts. */
  live: boolean;
  /** Active foreground turn at resume time, used to reconcile run chrome without flicker. */
  activeRun?: ExecutionRunRecord;
  /** Bounded newest transcript page; never the complete durable transcript. */
  messages: SessionTranscriptMessage[];
  /** Present for page-aware Hosts; absent on legacy resume responses. */
  transcriptPage?: import('./session-transcript-page.js').SessionTranscriptPageInfo;
  scope?: import('../host/host.js').SessionScope;
  workingDirectory?: string;
  projectPath?: string;
  name?: string;
  /** Last composer model for this session (index or transcript recovery). */
  model?: ModelRef;
  /** Last composer thinking level for this session when known. */
  thinkingLevel?: import('../host/host.js').ThinkingLevel;
  /** Composer orchestration scheme stored on the session; absent means freehand. */
  orchestrationSchemeId?: string;
  /** Session-level custom system prompt preset id (`__builtin__` opts out of defaults). */
  systemPromptPresetId?: string;
  /** Present (true) when the session's composer has delegation disabled. */
  delegationDisabled?: boolean;
  /** Last authoritative context usage restored by the Host. */
  contextUsage?: import('../model/usage.js').ContextUsageSnapshot;
  /** Always present; unknown occupancy is explicit. */
  contextSnapshot: import('../model/context-telemetry.js').SessionContextSnapshot;
  /** Always present; null means no finalized request measurement on the active path. */
  lastRequestUsage: import('../model/assistant-usage.js').AssistantUsageMeasurement | null;
  /** Active resumable checkpoint, when the last foreground turn was paused. */
  pauseCheckpoint?: import('./session-pause.js').SessionPauseCheckpoint;
  /** Linear message outline for jump-scroll UI (not a multi-branch Pi tree). */
  outline?: SessionOutlineNode[];
  /** ADR 0082: capabilities of the session backend; absent means Pi (all supported). */
  backendCapabilities?: import('../agent/agent-backend-capabilities.js').SessionBackendCapabilities;
  /** ADR 0082: backend-owned composer options (models, efforts, modes, commands). */
  backendOptions?: import('../agent/agent-backend-capabilities.js').SessionBackendOptions;
  /**
   * ADR 0082: the external agent holds history this transcript does not show
   * yet (a session imported from its catalog, or continued in its own TUI).
   * A client that wants it requests `agents/cli-snapshot`, then resumes again.
   */
  nativeHistory?: 'unsynced';
};

/**
 * 从产品 transcript 提取的轻量线性大纲节点（如展示每条消息的简短预览，供会话内快速跳转）。
 *
 * Lightweight linear outline derived from product transcript.
 */
export type SessionOutlineNode = {
  id: string;
  role: AgentMessageRole;
  preview: string;
  createdAt: string;
};

/**
 * 按需拉取的工具输出快照（如在文档预览中恢复历史工具输出），区分可读取（`ready`）与不可用原因（`unavailable`）。
 *
 * Bounded on-demand tool output snapshot (Doc Preview historical recovery).
 */
export type SessionToolOutputData =
  | {
      status: 'ready';
      output: string;
      truncated: boolean;
      redacted: boolean;
      provenance: 'tool-snapshot';
    }
  | {
      status: 'unavailable';
      reason: 'not-found' | 'not-readable-tool' | 'snapshot-unavailable';
    };

/**
 * 大纲分页查询参数（ADR 0040 §9）。
 * `session/resume` 不再一次性返回全部大纲，更早的大纲节点需通过本命令分页拉取。
 *
 * Bounded outline page query (ADR 0040 §9).
 *
 * `session/resume` stops returning a complete outline; older outline data is
 * available through this additive command. `beforeCursor` is the opaque
 * cursor from a previous response (or omitted for the newest page).
 */
export type SessionOutlinePageQuery = {
  sessionId: string;
  /**
   * 上一页返回的不透明游标；省略表示获取最新一页大纲。
   *
   * Opaque cursor returned by the previous page; omit for the newest page.
   */
  beforeCursor?: string;
  /**
   * 请求返回的最大大纲节点数，Host 会按策略上限进行钳制。
   *
   * Maximum outline nodes to return. Host clamps to a policy ceiling.
   */
  limit: number;
};

/**
 * 有界大纲分页响应结构（ADR 0040 §9）。
 *
 * Bounded outline page response (ADR 0040 §9).
 */
export type SessionOutlinePageData = {
  sessionId: string;
  nodes: SessionOutlineNode[];
  /** Cursor to pass as `beforeCursor` for the older page, when present. */
  olderCursor?: string;
  /** True when an older page exists beyond this response. */
  hasOlder: boolean;
  /** Bounded recent outline window for the newest page. */
  recent: boolean;
};
