/**
 * 侧边对话（Side Chat）与通用上下文引用（ContextRef）数据结构（SIDE spec §7–§8, ADR 0032）。
 *
 * Side Chat 是绑定到主会话的持久化、只读上下文派生会话（如选中主会话某条回复点“在 Side Chat 讨论”），
 * 创建时抓取一份主会话上下文快照，后续支持手动同步，不会复用子代理 `parentSessionId` 或分叉（fork）来源。
 * 同时定义了各界面共用的结构化上下文引用（如文件、Diff、终端输出、报错、知识库），由 UI 传标识，Host 在发给模型前安全读取。
 *
 * Side Chat product contracts (SIDE spec §7–§8, ADR 0032).
 *
 * Side Chat is a persistent, read-only product session bound to a main
 * session. It inherits a bounded context snapshot at creation and supports
 * explicit sync later. It must never be expressed as a subagent
 * parentSessionId or as a fork origin.
 */

import type { SessionSummary } from '../host/host.js';
import type { ConnectedSourceContextRef } from '../health/apple-health.js';
import type { KnowledgeContextRef } from '../knowledge/knowledge-library.js';

/**
 * 将 Side Chat 绑定到来源主会话的关系信息（§7.1），记录同步版本号与主会话状态（活跃、已归档或已删除）。
 *
 * Product relation binding a side chat to its source main session (§7.1).
 */
export type SideChatRelation = {
  kind: 'side-chat';
  sourceSessionId: string;
  sourceMessageId?: string;
  sourceCapturedAt: string;
  contextVersion: number;
  sourceState: 'active' | 'archived' | 'missing';
};

/**
 * 打开或同步 Side Chat 时从主会话截取的上下文快照（§7.2），包含截断后的对话文本、工作区信息与附加引用。
 *
 * Bounded inherited context captured when a side chat opens or syncs (§7.2).
 */
export type SideChatContextSnapshot = {
  version: number;
  capturedAt: string;
  sourceSessionId: string;
  throughMessageId?: string;
  conversation: {
    messageIds: string[];
    formattedText: string;
    truncated: boolean;
  };
  workspace: {
    scope: 'general' | 'project';
    projectPath?: string;
    workingDirectory: string;
    instructionRevision?: string;
  };
  refs: SideChatContextRef[];
};

/**
 * 可从主会话界面创建的上下文引用（如“在 Side Chat 讨论”或右键上下文菜单）。
 * Host 会在提示词准备阶段解析这些引用，UI 自身绝不直接读取本地文件。
 *
 * 当 Host 无法（或不适合）重新读取精确文件行区间时，使用此有界 UI 选区快照引用。
 *
 * Refs creatable from main-session surfaces ("在 Side Chat 讨论").
 * Host resolves these during prompt preparation; the UI never reads files.
 *
 * Also used as general prompt context refs (CM context-menu surfaces):
 * `selection` for text without a reliable file range, `folder` for one-level
 * directory listings. Prefer `file` + line range when path truth is available.
 */
/** Bounded UI selection snapshot when Host cannot (or should not) re-read a file range. */
export type SelectionContextRef = {
  kind: 'selection';
  projectPath?: string;
  relativePath?: string;
  lineStart?: number;
  lineEnd?: number;
  /**
   * UI 已预先截断的选区文本快照；Host 在注入模型前仍会再次做长度边界校验。
   *
   * Already-bounded UI text; Host re-bounds again.
   */
  snapshotText: string;
  label: string;
};

/**
 * 单层目录列表引用；Host 解析时仅列出直接子项名称，不递归展开文件内容。
 *
 * One-level folder listing ref; Host lists names only (no recursive file bodies).
 */
export type FolderContextRef = {
  kind: 'folder';
  projectPath: string;
  /**
   * 相对项目根目录的路径；空字符串表示项目根目录本身。
   *
   * Empty string means project root.
   */
  relativePath: string;
  label: string;
};

/**
 * 随新会话存储的交接摘要引用。仅包含会话 ID，确保远程客户端不接触 Host 本地路径；
 * Host 仅在为该新会话准备提示词时解析对应摘要。
 *
 * Handoff summary stored with the new session. Ids only, so remote clients
 * never see Host paths; the Host resolves it for that session's prompts only.
 */
export type SessionHandoffContextRef = {
  kind: 'session-handoff';
  /**
   * 持有该交接摘要的目标新会话 ID。
   *
   * The new session that owns the stored summary.
   */
  sessionId: string;
  sourceSessionId: string;
  label: string;
};

/** 主会话及工作区界面可产生的上下文引用联合类型（如 `main-message` 主会话消息、`file` 文件行区间、`diff` 代码变更、`terminal-output` 终端输出、`error` 报错、选区、目录及外部连接源）。 */
export type MainContextRef =
  | {
      kind: 'main-message';
      sourceSessionId: string;
      messageId: string;
      label: string;
    }
  | {
      kind: 'file';
      projectPath: string;
      relativePath: string;
      lineStart?: number;
      lineEnd?: number;
      label: string;
    }
  | {
      kind: 'diff';
      projectPath: string;
      relativePaths?: string[];
      snapshotText: string;
      label: string;
    }
  | {
      kind: 'terminal-output';
      snapshotText: string;
      label: string;
    }
  | {
      kind: 'error';
      title: string;
      detail: string;
      label: string;
    }
  | SelectionContextRef
  | FolderContextRef
  | ConnectedSourceContextRef;

/**
 * 引用某条 Side Chat 回复消息的上下文引用，用于将侧边讨论结论带回主会话输入框。
 *
 * Ref referencing a side chat response for handoff back to the main Composer.
 */
export type SideChatOnlyContextRef = {
  kind: 'side-chat-message';
  sideChatSessionId: string;
  messageId: string;
  label: string;
};

/**
 * Side Chat 相关命令可用的完整上下文引用联合类型（§7.3）。
 *
 * Full context ref union available to side chat commands (§7.3).
 */
export type SideChatContextRef = MainContextRef | SideChatOnlyContextRef;

/**
 * `session/prompt` 接受的所有上下文引用联合类型（含 Side Chat、主界面、会话交接与知识库引用，§8.2）。
 *
 * Context refs accepted by session/prompt (handoff path, §8.2).
 */
export type PromptContextRef =
  | SideChatContextRef
  | MainContextRef
  | SessionHandoffContextRef
  | KnowledgeContextRef;

/**
 * `side-chat/open` 命令的返回数据（§8.1），包含侧边会话摘要、绑定关系及初始上下文快照。
 *
 * side-chat/open response payload (§8.1).
 */
export type SideChatOpenData = {
  sideChatSessionId: string;
  session: SessionSummary;
  relation: SideChatRelation;
  context: SideChatContextSnapshot;
};

/**
 * `side-chat/sync` 命令的返回数据（§7.5），包含更新后的关系版本与最新主会话上下文快照。
 *
 * side-chat/sync response payload (§7.5).
 */
export type SideChatSyncData = {
  sideChatSessionId: string;
  relation: SideChatRelation;
  context: SideChatContextSnapshot;
};

/**
 * `side-chat/list` 命令的返回数据（§11.2），列出归属于指定主会话的所有侧边对话。
 *
 * side-chat/list response payload (§11.2).
 */
export type SideChatListData = {
  sourceSessionId: string;
  sessions: SessionSummary[];
};
