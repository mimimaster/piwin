/**
 * Git 相关数据类型，供 `@piwin/git` 服务与 Host IPC 共享。
 * 覆盖仓库与 worktree 信息、分支与工作区变更快照、单文件 diff、提交历史图，以及受权限控制的写操作入参；
 * 写操作刻意排除 `force-push`、`hard reset` 等破坏性动作。
 *
 * Git domain models for @piwin/git and host IPC.
 */

/** 单个文件在 Git 工作区或暂存区中的统一状态码（如 `modified` 已修改、`untracked` 未跟踪、`conflicted` 冲突）。 */
export type GitFileStatusCode =
  | 'untracked'
  | 'added'
  | 'modified'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'typechange'
  | 'conflicted'
  | 'unknown';

/** 工作区或暂存区中的单个变更文件记录。 */
export type GitChangedFile = {
  path: string;
  /** 重命名或复制前的原始路径（可用时提供）。Path before rename/copy when available. */
  previousPath?: string;
  status: GitFileStatusCode;
  staged: boolean;
  unstaged: boolean;
};

/** Git 仓库及当前工作树（worktree）身份信息。 */
export type GitRepositoryIdentity = {
  /** Git 工作树根目录的绝对路径。Absolute path to git work tree root. */
  rootPath: string;
  /** 当 `projectPath` 位于有效 Git 工作树内时为 `true`。True when projectPath is inside a git work tree. */
  isRepository: boolean;
  /** 共享 `.git` 目录路径（`--git-common-dir`），同一仓库的所有 worktree 共享该值。Shared git dir (`--git-common-dir`). Same for every worktree of this repo. */
  commonDir?: string;
  /** 当前工作树为主工作树（非 linked worktree）时为 `true`。True when this work tree is the primary (non-linked) worktree. */
  isPrimaryWorktree?: boolean;
};

/** 当前分支与上游跟踪状态摘要。 */
export type GitBranchStatus = {
  currentBranch: string | null;
  /** 处于游离 HEAD 状态（`currentBranch` 为 null 但存在提交）时为 `true`。Detached HEAD when currentBranch is null but commit is present. */
  isDetached: boolean;
  headCommit: string | null;
  upstreamBranch: string | null;
  ahead: number;
  behind: number;
  dirty: boolean;
};

/** 仓库状态快照，聚合仓库身份、分支状态与变更文件列表。 */
export type GitStatusSnapshot = {
  repository: GitRepositoryIdentity;
  branch: GitBranchStatus | null;
  changedFiles: GitChangedFile[];
  /** 变更集过大超过 Host 上限而被截断时为 `true`。Truncated when repository has very large change sets. */
  truncated: boolean;
  totalChangedFiles: number;
};

/**
 * 供分支切换选择器展示的单条本地分支信息。
 * One local branch row for the checkout picker.
 */
export type GitBranchListEntry = {
  name: string;
  /** 当前 HEAD 正位于该分支时为 `true`。True when this branch is the current HEAD. */
  current: boolean;
  shortHash: string | null;
  /**
   * 正在检出该分支的另一个 worktree 的绝对路径；当前 worktree 与未被占用的分支省略此字段。
   * Absolute path of another worktree that currently has this branch checked
   * out. Omitted for the current worktree and for unoccupied branches.
   */
  checkedOutWorktreePath?: string;
  /** 当 `checkedOutWorktreePath` 已登记但磁盘目录已不存在时为 `true`。True when `checkedOutWorktreePath` is registered but missing on disk. */
  checkedOutWorktreeMissing?: boolean;
};

/**
 * 会话分支切换用的本地分支只读列表响应。
 * Local branch list for session branch switching (read-only).
 */
export type GitBranchList = {
  repository: GitRepositoryIdentity;
  branches: GitBranchListEntry[];
  /** 本地分支总数超过请求上限时为 `true`。True when more local branches exist beyond the requested limit. */
  truncated: boolean;
  totalBranches: number;
};

/**
 * 单条 `git worktree list --porcelain` 解析记录。
 * One `git worktree list --porcelain` record.
 */
export type GitWorktreeEntry = {
  worktreePath: string;
  /** 本地分支名；游离 HEAD 时为 `null`。Local branch name; null when detached. */
  branch: string | null;
  headCommit: string;
  isPrimary: boolean;
  locked: boolean;
  /** worktree 路径在磁盘上缺失或非目录时为 `false`。False when the worktree path is missing or not a directory. */
  reachable: boolean;
};

/** 仓库下所有已登记 worktree 的列表响应。 */
export type GitWorktreeList = {
  repository: GitRepositoryIdentity;
  worktrees: GitWorktreeEntry[];
};

/**
 * Host 拒绝切换分支（目标分支已被其他 worktree 占用）时使用的稳定错误前缀，供客户端识别并引导处理。
 * Host error prefix when checkout is refused because another worktree holds the branch.
 */
export const BRANCH_CHECKED_OUT_IN_WORKTREE_PREFIX =
  'branch already checked out in worktree:';

/**
 * Host 拒绝切换分支（本地未提交或未跟踪改动会被覆盖）时使用的稳定错误前缀。
 * Host error prefix when checkout would overwrite uncommitted or untracked files.
 */
export const CHECKOUT_BLOCKED_BY_LOCAL_CHANGES_PREFIX =
  'checkout blocked by local changes';

/** 单个文件的差异行统计信息。 */
export type GitDiffFileStat = {
  path: string;
  status: GitFileStatusCode;
  additions: number;
  deletions: number;
};

/** 仓库级差异统计摘要，用于变更列表与增删行数总览。 */
export type GitDiffSummary = {
  repository: GitRepositoryIdentity;
  files: GitDiffFileStat[];
  totalAdditions: number;
  totalDeletions: number;
  truncated: boolean;
  totalFiles: number;
};

/**
 * 供审阅分栏视图（VS Code SCM 风格）使用的单文件 unified diff 补丁。
 * Single-file patch text for Review split view (VS Code SCM style).
 */
export type GitFileDiff = {
  repository: GitRepositoryIdentity;
  /** 相对于仓库根目录的文件路径。Path relative to repo root. */
  path: string;
  /**
   * 差异对比基准范围：`worktree`（未暂存 vs 索引/HEAD）、`staged`（索引 vs HEAD）、`combined`（工作区 vs HEAD，默认）。
   * Which tree the patch is against.
   * - `worktree`: unstaged vs index/HEAD
   * - `staged`: index vs HEAD
   * - `combined`: worktree vs HEAD (default)
   */
  scope: 'worktree' | 'staged' | 'combined';
  /** Git 将该路径判定为二进制文件时为 `true`。True when git reports binary for this path. */
  isBinary: boolean;
  /** Unified diff 补丁正文（无改动或二进制文件时可能为空）。Unified diff body (may be empty when clean / binary). */
  patch: string;
  /** 补丁体积超过 Host 上限而被截断时为 `true`。Truncated when patch exceeded host size cap. */
  truncated: boolean;
  additions?: number;
  deletions?: number;
};

/** 提交历史图中的单个提交节点。 */
export type GitCommitGraphNode = {
  hash: string;
  shortHash: string;
  subject: string;
  authorName: string;
  authorDateIso: string;
  parentHashes: string[];
};

/** 提交历史图快照。 */
export type GitCommitGraph = {
  repository: GitRepositoryIdentity;
  nodes: GitCommitGraphNode[];
  /** 存在早于请求上限的历史提交时为 `true`。True when more history exists beyond the requested limit. */
  truncated: boolean;
};

/**
 * 受 Host 权限检查的 Git 写操作类型（如 `stage` 暂存、`commit` 提交、`checkout` 切分支）；不含 `force-push` 或 `hard reset`。
 * Write operations (policy-gated at host). Never includes force-push / hard reset.
 */
export type GitMutationKind =
  | 'stage'
  | 'unstage'
  | 'commit'
  | 'branch-create'
  | 'checkout'
  | 'stash';

/** Git 写操作成功返回结果。 */
export type GitMutationResult = {
  kind: GitMutationKind;
  ok: true;
  message: string;
};

/** 暂存文件操作入参。 */
export type GitStageInput = {
  projectPath: string;
  /** 相对于仓库根的路径列表；为空数组时等效于 `git add -A` 暂存全部变更。Empty = stage all (-A). Paths relative to repo root. */
  paths: string[];
};

/** 取消暂存文件操作入参。 */
export type GitUnstageInput = {
  projectPath: string;
  paths: string[];
};

/** 提交变更操作入参。 */
export type GitCommitInput = {
  projectPath: string;
  message: string;
  /** 为 `true` 时在提交前自动暂存所有已跟踪文件的修改（`git commit -a`），默认 `false`。When true, stage all tracked modifications before commit (git commit -a). Default false. */
  allTracked?: boolean;
};

/** 创建本地分支操作入参。 */
export type GitBranchCreateInput = {
  projectPath: string;
  name: string;
  /** 创建后是否立即检出新分支，默认 `true`。Checkout after create. Default true. */
  checkout?: boolean;
};

/** 切换分支或检出引用操作入参。 */
export type GitCheckoutInput = {
  projectPath: string;
  ref: string;
};

/** 贮藏当前工作区改动（`git stash`）操作入参。 */
export type GitStashInput = {
  projectPath: string;
  message?: string;
};
