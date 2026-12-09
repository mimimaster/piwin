/**
 * 产品侧轻量会话索引结构（独立于 Pi 内部 JSONL 存储）。
 * 保存会话列表元数据、标题来源、上次选用的模型与思考深度、子代理/旁路会话关联、置顶归档和冷存储位置。
 *
 * Lightweight session index (product-side, not Pi JSONL internals).
 */

import type { ModelRef, SessionPresentation, SessionScope, ThinkingLevel } from '../host/host.js';
import type { SubagentRuntimeSnapshot } from '../subagent/subagent-profile.js';
import type { SubagentLifecycleState } from '../subagent/subagent-lifecycle.js';
import type { ProductSessionOrigin } from './session-origin.js';
import type { SessionStorageInfo } from './session-storage.js';
import type { SessionBackendBinding } from '../agent/agent-backend.js';

/** 子代理会话的顶层执行状态（运行中、完成、失败、已取消）。 */
export type SubagentStatus = 'running' | 'done' | 'failed' | 'cancelled';

/** 产品侧会话索引中的单条会话持久化记录。 */
export type SessionIndexRecord = {
  id: string;
  /**
   * 历史项目路径字段（v1 记录必填）；v2 记录应以 `scope` 为准判断所属项目。
   * Legacy project path (always set for v1 records). For v2 records, use
   * `scope` to determine the project path.
   * @deprecated Use `scope` field instead.
   */
  projectPath: string;
  /** 会话作用域；v1 文档中缺省，加载时自动规范化补齐。Session scope. Absent in v1 documents; normalized on load. */
  scope?: SessionScope;
  /** 会话创建时解析得到的工作目录。Resolved working directory at session creation time. */
  workingDirectory?: string;
  name?: string;
  /**
   * 会话名称来源，用于控制自动命名是否可覆盖：
   * - `default`：占位名 `session-<id>`，允许自动命名覆盖；
   * - `text`：Host 文本回退名，后续回合完成后仍可升级为 LLM 标题；
   * - `llm`：模型生成的标题，自动命名终态，不再重复触发；
   * - `user`：用户手动重命名，绝不被自动命名覆盖。
   * 历史记录缺省时按 `default` 处理。
   *
   * Origin of the session name. Controls auto-naming overwrite policy:
   * - `default`: placeholder `session-<id>`; eligible for auto-naming.
   * - `text`: host text-fallback name; may still be upgraded to an LLM title
   *   on a later completed exchange.
   * - `llm`: LLM-generated title; terminal for auto-naming (never re-run).
   * - `user`: set via manual rename; never overwritten by auto-naming.
   * Defaults to `default` when absent (legacy records).
   */
  nameSource?: 'default' | 'text' | 'llm' | 'user';
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  lastPreview?: string;
  /**
   * 该会话上次在输入框使用的模型（产品索引侧，非 Pi JSONL）。
   * 恢复会话时优先沿用，避免切换会话时回退到桌面端全局默认模型；旧记录缺省时可从最后一条助手消息快照恢复。
   *
   * Last composer model used for this session (product index, not Pi JSONL).
   * Restored on resume so switching sessions does not fall back to the global
   * desktop default. Absent on legacy records — resume may recover from the
   * last assistant transcript message model snapshot instead.
   */
  model?: ModelRef;
  /** 与 `model` 配套记录的上次思考深度档位。Last composer thinking level used with `model` for this session. */
  thinkingLevel?: ThinkingLevel;
  /**
   * 会话当前选用的编排方案 ID；缺省表示自由模式（`off`），Host 从不落盘 `off` 字面值。
   * Composer orchestration scheme this conversation is on. Absent means
   * freehand (`off`); the Host never stores `off` itself.
   */
  orchestrationSchemeId?: string;
  /** 会话级自定义系统提示词预设 ID（`__builtin__` 表示显式退出默认预设）。Session-level custom system prompt preset id (`__builtin__` opts out of defaults). */
  systemPromptPresetId?: string;
  /** 输入框“禁用委派”开关；缺省表示允许委派子代理。Composer "Delegation disabled" toggle. Absent means delegation is available. */
  delegationDisabled?: boolean;
  /** 挂载到本会话的知识库 ID 列表，会同步到 `SessionSummary.knowledgeBaseIds`。Knowledge bases mounted on this session. Projected to `SessionSummary.knowledgeBaseIds`. */
  knowledgeBaseIds?: string[];
  /**
   * 本会话单独禁用的全局 MCP 服务 ID 列表，在组装运行时生效并同步到 `SessionSummary.disabledMcpServerIds`。
   * Globally enabled MCP servers this session opted out of. Applied when the
   * session's runtime is composed. Projected to `SessionSummary.disabledMcpServerIds`.
   */
  disabledMcpServerIds?: string[];
  /** 已知时记录对应的 Pi 原生会话文件路径。Optional path to Pi session file when known */
  piSessionFile?: string;
  /** 产品层子代理对应的父会话 ID。Parent session when this is a product-layer sub-agent. */
  parentSessionId?: string;
  /** 会话层级深度：0 表示主会话，1 表示子代理（当前最大深度）。0 = main, 1 = sub-agent (max depth). */
  depth?: number;
  kind?: 'main' | 'subagent' | 'side-chat';
  /** 旁路会话与源主会话之间的绑定关系。SIDE: relation binding a side chat to its source main session. */
  sideChatRelation?: import('./side-chat.js').SideChatRelation;
  /** 旁路会话继承的有界上下文快照（JSON 安全，随索引持久化）。SIDE: bounded inherited context snapshot (JSON-safe; persisted with index). */
  sideChatContext?: import('./side-chat.js').SideChatContextSnapshot;
  subagentStatus?: SubagentStatus;
  /** 子代理的简短任务描述。Brief task description for sub-agents. */
  task?: string;
  /** 创建该子会话的委派调用在 Host 侧的稳定标识。Stable Host identity for the delegation invocation that created this child. */
  subagentInvocationId?: string;
  /** 子代理所属批次内的任务标识。Task identity within the owning subagent batch. */
  subagentTaskId?: string;
  /** 发起本次委派的父前台 Run ID。Parent foreground Run that emitted the delegation. */
  subagentParentRunId?: string;
  /**
   * 当前或最近一次驱动该子代理的批次 Run ID；追问会开启新批次，前端借此区分不同批次的完成状态。
   * Run of the subagent batch that drives this child now, or drove it last.
   * A follow-up is a new batch, so a shell tells its completion apart from
   * the previous one by this id.
   */
  subagentBatchRunId?: string;
  /** 规范化后的父工具调用 ID，用于在父会话消息流中锚定内联子代理卡片。Generation-normalized parent tool call anchoring the inline block. */
  subagentParentToolCallId?: string;
  /** 子代理结果摘要合并回父产品消息流的时间。When set, child summary was merged into parent product transcript. */
  mergedAt?: string;
  /** 父消息流中对应合并卡片的消息 ID（用于幂等去重）。Parent transcript message id for the merge card (idempotency). */
  mergeMessageId?: string;
  /** 列表卡片展示用的简短抽取式摘要。Short extractive summary for list cards. */
  summaryPreview?: string;
  /** 会话置顶标记与时间（仅存于产品索引）。CE-CHAT pin fields (product index; not Pi JSONL). */
  isPinned?: boolean;
  pinnedAt?: string;
  /** 归档优先生命周期的软隐藏标记（从默认列表折叠）。PD-SESS: soft-hide from default list (archive-first lifecycle). */
  isArchived?: boolean;
  archivedAt?: string;
  /** 子会话隔离模式（只读或独立 git worktree）。CE-SUB isolation mode for child sessions. */
  subagentMode?: 'readonly' | 'worktree';
  subagentApplyPolicy?: 'none' | 'auto' | 'explicit';
  subagentAllowedOutputPaths?: string[];
  subagentRetainWorktree?: boolean;
  subagentRole?: string;
  worktreePath?: string;
  worktreeBranch?: string;
  /**
   * 子代理创建时冻结的运行时快照（恢复子代理时以此为准，不受后续全局设置改动影响）；
   * 旧版扁平 CE-SUB 字段继续作为向后兼容副本保留。
   * CE-SUB-PROF: immutable runtime snapshot captured at child creation.
   * Source of truth for resume; Settings edits never silently change an
   * existing child. Legacy flat CE-SUB fields remain as a backward-compatible
   * projection while new records write the snapshot.
   */
  subagentRuntime?: SubagentRuntimeSnapshot;
  /** 子代理在执行/摘要/集成三个正交维度上的生命周期状态。CE-SUB-LIFE: orthogonal execution/summary/integration state axes. */
  subagentLifecycle?: SubagentLifecycleState;
  /** 产品级会话来源信息（复制或分叉）；旧记录缺省。SF-*: product-level session origin (duplicate or fork). Absent on legacy records. */
  origin?: ProductSessionOrigin;
  /** 文档审阅卡片呈现模式；存在时写入类工具在会话全生命周期保持禁用。Doc Cards review session: write tools stay off for the life of this record. */
  presentation?: SessionPresentation;
  /**
   * 会话数据当前的存储位置（本地或冷存储归档包）；缺省表示本地，以兼容历史数据。
   * 打包或恢复过程中的中间状态不得写入本字段。
   * Disk residency of the recoverable session payload. Absent means local
   * (legacy-compatible). Intermediate packing/restoring states must not be
   * persisted here.
   */
  storage?: SessionStorageInfo;
  /** 外部 Agent 后端绑定（ADR 0082）；缺省表示使用 Pi。External agent backend binding (ADR 0082). Absent means Pi. */
  backend?: SessionBackendBinding;
};

/**
 * 产品会话索引文档根结构。
 * v1 无 `scope` 字段，加载时按 `projectPath` 规范化为 `{ kind: 'project', projectPath }`；
 * v2 携带可选 `scope` 与 `workingDirectory`，加载器在读取时统一将 v1 规范化为 v2。
 *
 * Product session index document.
 *
 * v1 (no scope): every record has a required `projectPath`; scope defaults to
 *   `{ kind: 'project', projectPath }` on load.
 * v2 (scope): records carry optional `scope` and `workingDirectory` in addition
 *   to the legacy `projectPath`. Loaders normalize v1 → v2 on read.
 */
export type SessionIndexDocument = {
  version: 1 | 2;
  sessions: SessionIndexRecord[];
};
