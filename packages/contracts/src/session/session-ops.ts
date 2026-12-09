/**
 * 产品层会话操作数据结构（CE-CHAT：全文检索、截断重发、导出为 Markdown/HTML/JSON、会话交接与压缩导出）。
 * 检索索引存放在 `~/.piwin/sessions-index/` 下，与底层 Pi JSONL 文件相互独立。
 *
 * Session product operations for CE-CHAT (pin / search / truncate-resend).
 * Index projection lives under `~/.piwin/sessions-index/`.
 */
import type { SessionListLifecycle } from './session-list-page.js';

/**
 * 会话全文与标题检索的查询参数（如按关键词、项目范围、置顶状态筛选）。
 * FTS / projection search over product session index.
 */
export type SessionSearchQuery = {
  query: string;
  /** @deprecated 请改用基于 `scope` 的过滤。Use scope-based filtering. */
  projectPath?: string;
  scope?: import('../host/host.js').SessionScope;
  /** 会话归档状态筛选（`active` 或 `archived`），与分页列表保持一致。Match the same explicit lifecycle projection used by paged navigation. */
  lifecycle?: SessionListLifecycle;
  limit?: number;
  /** 为 true 时仅检索已置顶会话（前提是置顶索引可用）。When true, only pinned sessions (if pin index is available). */
  pinnedOnly?: boolean;
};

/** 单条检索命中结果（可命中会话标题/元数据，或具体某条消息正文）。 */
export type SessionSearchHit = {
  sessionId: string;
  /** @deprecated 请改用 `scope` 获取所属项目路径。Use scope to determine project path. */
  projectPath: string;
  scope?: import('../host/host.js').SessionScope;
  workingDirectory?: string;
  score?: number;
  snippet?: string;
  /** 命中具体消息正文时记录对应的消息 ID；仅命中会话标题等元数据时为空。Message id when hit is message-level rather than session metadata. */
  messageId?: string;
  name?: string;
  updatedAt?: string;
  isPinned?: boolean;
  /** 磁盘存储状态；缺省表示在本地，已冷存/非本地会话会跳过正文全文检索。Disk residency. Absent means local; body search is skipped when not local. */
  storage?: import('./session-storage.js').SessionStorageInfo;
};

/** 会话检索命令的返回结果。 */
export type SessionSearchResult = {
  hits: SessionSearchHit[];
  query: string;
};

/**
 * 产品层消息截断参数（用于编辑并重发历史消息，无需修改底层 Pi JSONL）。
 * Product-layer truncate for edit/resend (does not require Pi JSONL rewind).
 */
export type SessionTruncateFromInput = {
  sessionId: string;
  /**
   * 删除该消息及其整棵子树（包含所有后代分支，ADR 0055）；
   * 若被删子树包含当前活跃路径，活跃叶子将回退到目标消息的父节点。
   * Delete this message and its entire subtree (every descendant branch,
   * ADR 0055). When the subtree contains the active path, the session falls
   * back to the target's parent.
   */
  messageId: string;
};

/** 消息截断完成后的统计结果（删除了多少条、还剩多少条）。 */
export type SessionTruncateFromResult = {
  sessionId: string;
  removedCount: number;
  remainingCount: number;
};

/**
 * 本地会话导出格式（CE-SHARE-01：Markdown / HTML / JSON）。
 * CE-SHARE-01: local session export (MD/HTML/JSON).
 */
export type SessionExportFormat = 'md' | 'html' | 'json';

/** 会话导出目标：`file` 写入 Host 本地文件，`content` 直接在响应中返回文本内容（如供客户端下载或复制）。 */
export type SessionExportDestination = 'file' | 'content';

/** 会话导出命令的输入参数。 */
export type SessionExportInput = {
  sessionId: string;
  format?: SessionExportFormat;
  /** 为 true 时将工具卡片输出替换为占位文本，避免分享时泄露命令输出或文件内容。Replace tool card outputs with a placeholder. */
  redactTools?: boolean;
  /**
   * Host 写入导出文件的绝对路径；缺省时默认写入 `~/.piwin/sessions/<id>/exports/`。
   * Absolute path for the host to write.
   * When omitted, host writes under ~/.piwin/sessions/<id>/exports/.
   */
  outputPath?: string;
  /**
   * 默认为 `file`；指定 `content` 时仅在响应中返回渲染文档，不在 Host 侧写文件。
   * Defaults to `file`. `content` returns the rendered document in the
   * response and does not write a host-side file.
   */
  destination?: SessionExportDestination;
};

/** 会话导出命令的返回数据。 */
export type SessionExportData = {
  sessionId: string;
  format: SessionExportFormat;
  redactTools: boolean;
  /** 导出文件写入的绝对路径；`destination` 为 `content` 时省略。Absolute path of the written export file. Omitted for `content`. */
  path?: string;
  /** 渲染后的导出文档正文；仅在 `destination` 为 `content` 时存在。Rendered document. Present when `destination` is `content`. */
  content?: string;
  byteLength: number;
};

/**
 * `session/handoff` 命令的返回数据：包含新建的空白会话，以及承载源会话提炼摘要的上下文引用。
 * `session/handoff`: a new empty session plus the ref that carries the summary.
 */
export type SessionHandoffData = {
  sessionId: string;
  sourceSessionId: string;
  session: import('../host/host.js').SessionSummary;
  origin: import('./session-origin.js').HandoffSessionOrigin;
  contextRef: import('./side-chat.js').SessionHandoffContextRef;
  summaryChars: number;
};

/**
 * `session/handoff-summary` 命令的返回数据：用于预览已保存的交接摘要，不含 Host 本地路径。
 * `session/handoff-summary`: the stored summary for preview. No Host paths.
 */
export type SessionHandoffSummaryData = {
  sessionId: string;
  summary: string;
  /** 原摘要文件超出上下文引用长度上限而被截断时为 true。True when the file was longer than the context-ref cap. */
  truncated: boolean;
};

/**
 * 压缩临时会话快照并仅将摘要导出为 Markdown 文件的返回结果（含压缩前后 token 统计）。
 * Compact a temporary session snapshot and write only its summary as Markdown.
 */
export type SessionCompactExportData = {
  sessionId: string;
  format: 'md';
  /** 写入的压缩摘要文件绝对路径。Absolute path of the written compact summary. */
  path: string;
  byteLength: number;
  summary?: string;
  tokensBefore?: number;
  tokensAfter?: number;
  durationMs?: number;
};
