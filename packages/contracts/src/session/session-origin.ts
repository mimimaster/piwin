/**
 * 产品层会话来源与分支关系定义（SF-* 规范）。
 *
 * 用于记录用户主动发起的会话派生操作——复制（Duplicate）、分叉（Fork）、交接（Handoff），
 * 与以下机制相互独立：
 * - Pi 原生 `SessionTreeView`（底层 JSONL 树）
 * - 子代理 `parentSessionId`（模型委派任务形成的父子关系）
 * - 消息大纲 `SessionOutlineNode[]`（会话内的线性跳转目录）
 * - Git 分支/worktree（可选的文件系统隔离方式）
 *
 * Product-level session origin and lineage types (SF-* spec).
 *
 * These types model user-initiated conversation branching (Duplicate / Fork)
 * as an explicit product-layer concept. They are intentionally separate from:
 * - Pi native `SessionTreeView` (deferred JSONL tree projection)
 * - Subagent `parentSessionId` (model-created task relationship)
 * - Transcript `SessionOutlineNode[]` (linear jump navigation)
 * - Git branch/worktree (optional filesystem isolation)
 */

/**
 * 通过完整复制另一会话创建的来源记录（如复制历史会话继续尝试其他思路）。
 * Origin metadata for a session created by duplicating another session.
 */
export type DuplicateSessionOrigin = {
  kind: 'duplicate';
  sourceSessionId: string;
  sourceSessionNameSnapshot?: string;
  createdAt: string;
};

/**
 * 从某条助手回复分叉创建新会话时的来源记录。
 * Origin metadata for a session created by forking from a specific response.
 */
export type ForkSessionOrigin = {
  kind: 'fork';
  /** 整个分叉树的根会话 ID（首次分叉时与 `sourceSessionId` 相同）。Root of the branch tree (may equal sourceSessionId for first-level forks). */
  rootSessionId: string;
  /** 本次分叉的直接来源会话 ID。Immediate source session this fork was created from. */
  sourceSessionId: string;
  sourceSessionNameSnapshot?: string;
  /** 分叉切入点对应的助手消息 ID（该消息包含在新会话的消息记录中）。The assistant response this fork branches from (inclusive in the new transcript). */
  sourceMessageId: string;
  sourceMessageRole: 'assistant';
  sourceMessagePreview: string;
  sourceMessageCreatedAt: string;
  /** 新会话工作区策略：`shared` 共用原目录，`worktree` 新建独立 Git worktree。 */
  workspaceStrategy: 'shared' | 'worktree';
  /** 创建分叉时的 Git HEAD 提交哈希（worktree 模式下已知时记录）。Git HEAD at fork creation time, when known (worktree mode). */
  sourceGitHead?: string;
  /** 创建分叉时源工作区是否存在未提交改动。Whether the source workspace had uncommitted changes at fork time. */
  sourceWorkspaceWasDirty?: boolean;
  createdAt: string;
};

/**
 * 通过“交接（Handoff）”开启新会话时的来源记录：新会话初始为空，仅携带源会话提炼后的摘要。
 *
 * Origin metadata for a session started by handing off another session: it
 * starts empty and carries only a distilled summary of the source.
 */
export type HandoffSessionOrigin = {
  kind: 'handoff';
  sourceSessionId: string;
  sourceSessionNameSnapshot?: string;
  createdAt: string;
};

/** 产品层会话来源联合类型（`duplicate` 复制、`fork` 分叉、`handoff` 交接）。Discriminated union for product session origin. */
export type ProductSessionOrigin = DuplicateSessionOrigin | ForkSessionOrigin | HandoffSessionOrigin;

/**
 * 会话分支关系视图中的单个会话节点摘要。
 * A node in a product session lineage view.
 */
export type ProductSessionLineageNode = {
  sessionId: string;
  name?: string;
  origin?: ProductSessionOrigin;
  isArchived: boolean;
  updatedAt: string;
};

/**
 * 某个会话及其所属派生分支的完整关系视图（如用于在侧边栏展示同源分叉树）。
 * Complete lineage view for a session and its branch family.
 */
export type ProductSessionLineageView = {
  rootSessionId: string;
  activeSessionId: string;
  /** 当根会话已被永久删除但派生分叉仍存活时为 true。True when the root session was permanently deleted but forks survive. */
  rootMissing: boolean;
  nodes: ProductSessionLineageNode[];
};

/**
 * Host 执行 Duplicate（复制）或 Fork（分叉）命令后返回的派生会话数据。
 * Response data for Duplicate and Fork host commands.
 */
export type DerivedSessionResponseData = {
  sessionId: string;
  sourceSessionId: string;
  session: import('../host/host.js').SessionSummary;
  messages: import('./session-transcript.js').SessionTranscriptMessage[];
  origin: ProductSessionOrigin;
};
