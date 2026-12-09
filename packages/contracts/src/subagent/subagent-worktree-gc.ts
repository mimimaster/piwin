/**
 * Host 管理的遗留子代理 worktree 盘点与垃圾回收（GC）类型。
 * 失败、取消、暂停或崩溃的子代理会保留 worktree 供排查；GC 依据 Host 记录的运行状态，
 * 自动跳过待合入、冲突、用户保留、未冻结快照、暂停检查点及共享 writer-slot。
 * 自动 GC 额外等待 7 天，用户手动确认清理跳过 7 天等待但保留所有安全保护与 2 分钟分配宽限期。
 *
 * Host-owned leftover worktree inventory and GC (not a skill).
 *
 * Failed, cancelled, paused, and crashed subagent runs retain their
 * worktrees for inspection. Cleanup has to see Host state the model cannot:
 * pending apply, conflict, user retain, unfrozen snapshots, and unused
 * pause checkpoints. Auto GC also waits 7 days; a confirmed UI cleanup
 * skips that wait but keeps every other guard, plus a short in-flight grace.
 */

/** 自动 GC 清理前要求的最短遗留时间（7 天，单位毫秒）。 */
export const SUBAGENT_WORKTREE_GC_AUTO_MIN_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * worktree 创建到租约写盘之间的保护窗口（2 分钟），避免 GC 误删刚分配好的目录。
 * Covers worktree create → lease persist so GC cannot race a live allocate.
 */
export const SUBAGENT_WORKTREE_GC_GRACE_MS = 2 * 60 * 1000;

/** GC 触发模式：`auto` 遵守 7 天留存期，`manual` 为用户在 UI 确认后的主动清理。 */
export type SubagentWorktreeGcMode = 'auto' | 'manual';

/** worktree 暂不可回收的保护原因（如 `running` 运行中、`conflict` 存在冲突、`writer-slot` 属于复用槽位）。 */
export type SubagentWorktreeGcKeepReason =
  | 'running'
  | 'pending-integration'
  | 'conflict'
  | 'user-retained'
  | 'unfrozen-snapshot'
  | 'pause-checkpoint'
  | 'writer-slot'
  | 'too-recent'
  | 'locked'
  | 'unsafe-path';

/** 盘点出的单条受管 worktree 记录，包含磁盘占用、孤儿标记以及是否可安全删除。 */
export type SubagentWorktreeGcEntry = {
  worktreePath: string;
  parentRepoPath?: string;
  worktreeBranch?: string;
  runId?: string;
  taskId?: string;
  parentSessionId?: string;
  bytes: number;
  mtimeMs: number;
  /** 在 Host 的运行/会话索引中是否已找不到归属记录。 */
  orphan: boolean;
  /** 仅当 `keepReasons` 为空时为 `true`，表示可以安全删除。 */
  reclaimable: boolean;
  keepReasons: SubagentWorktreeGcKeepReason[];
};

/**
 * 位于产品存储目录之外、由用户或 Agent 手动执行 `git worktree add` 创建的外部关联 worktree。
 * GC 只在预览列表中只读展示，绝不删除。
 *
 * A linked worktree of a repository the product delegates in, created by
 * someone else (the user, or an agent running `git worktree add`). The GC does
 * not own it and never removes it; it is listed so leftovers do not stay
 * invisible just because they sit outside the product's storage root.
 */
export type SubagentForeignWorktree = {
  worktreePath: string;
  /** Checked-out branch; null for a detached HEAD. */
  branch: string | null;
  parentRepoPath: string;
};

/** GC 清理前的预览汇总：包含所有受管条目、总占用字节数、可回收空间及外部 worktree 列表。 */
export type SubagentWorktreeGcPreview = {
  entries: SubagentWorktreeGcEntry[];
  totalBytes: number;
  reclaimableBytes: number;
  reclaimableCount: number;
  /** Read-only: worktrees outside the product's storage root. */
  foreign?: SubagentForeignWorktree[];
};

/** GC 执行完成后的清理结果（已删除数量、释放字节数及个别路径的失败原因）。 */
export type SubagentWorktreeGcResult = {
  removedCount: number;
  removedBytes: number;
  failed: Array<{ worktreePath: string; error: string }>;
};
