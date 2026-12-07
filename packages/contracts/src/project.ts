/**
 * 项目工作区、信任状态与文件树访问类型定义（配置存放在 `~/.piwin/projects.json`）。
 *
 * 包含项目信任等级、项目级网络/命令/写文件白名单、Git worktree 折叠标识与侧边栏隐藏记录，
 * 以及目录列表、文件只读预览（含大图分片传输大小常量）和文件名搜索结果结构。
 */
/** Project trust + workspace records under ~/.piwin */

/** 项目信任等级（`trusted` / `untrusted`）：未信任项目会禁止 `yolo` 模式绕过权限检查。 */
export type ProjectTrustLevel = 'untrusted' | 'trusted';

/** 项目级网络访问白名单，记录用户点击“记住允许”后保存的域名（如 `docs.github.com`）与搜索授权。 */
/** Project-scoped network allowlist (remembered after explicit user allow). */
export type ProjectNetworkPolicy = {
  /** Hostnames allowed for web_fetch without re-prompt (lowercase). */
  allowedFetchHosts: string[];
  /** When true, web_search does not re-prompt for this project. */
  allowWebSearch: boolean;
};

/** 单个已注册项目的完整记录（合并了持久化配置与实时 Git 状态），包含信任策略、白名单及 Git worktree 身份信息。 */
export type ProjectRecord = {
  path: string;
  trust: ProjectTrustLevel;
  displayName?: string;
  lastOpenedAt: string;
  createdAt: string;
  networkPolicy?: ProjectNetworkPolicy;
  /** Project-scoped bash command patterns allowed without prompting (ADR 0019). */
  bashAllowlist?: string[];
  /** Project-scoped file write paths allowed without prompting (ADR 0019). */
  fileWriteAllowlist?: string[];
  /**
   * Opaque id of the shared git dir. Same for every worktree of one repo.
   * Remembered checkout identity, retained if the directory disappears.
   */
  gitRepositoryId?: string;
  /** True when this path is the primary (non-linked) worktree. */
  isPrimaryWorktree?: boolean;
  /** Live listing status: current branch, or a detached HEAD short label. */
  currentBranch?: string;
  /**
   * Git checkout root (`rev-parse --show-toplevel`). Same for a remembered
   * subdirectory of one checkout; different for linked worktrees.
   * Remembered checkout identity; the Host refreshes it while the path exists.
   */
  gitRootPath?: string;
  /**
   * True when `path` is the checkout root itself or a symlink to it (not a
   * subdirectory). Two records sharing `gitRootPath` that are both checkout
   * roots are aliases of one directory, so the sidebar folds them.
   */
  isCheckoutRoot?: boolean;
  /** Host listing state; missing paths retain their session history in the sidebar. */
  workspaceAvailability?: 'missing';
};

/** 从已注册仓库发现的单个 Git worktree 条目（无论是否曾在 piwin 中打开过）。 */
/** A Git checkout discovered from a registered repository, opened or not. */
export type ProjectWorktreeListing = {
  gitRepositoryId: string;
  path: string;
  branch: string | null;
  isPrimary: boolean;
};

/** `~/.piwin/projects.json` 文件结构（v1），保存已注册项目列表与用户从侧边栏移除的隐藏路径。 */
export type ProjectStoreDocument = {
  version: 1;
  projects: ProjectRecord[];
  /**
   * Sidebar-only removal tombstones. Paths the user explicitly removed stay
   * out of `project/list` discovered worktrees until reopened. Optional for
   * legacy `projects.json` documents; never deletes files or Git worktrees.
   */
  hiddenProjectPaths?: string[];
};

/** `project/list` 命令返回结果：按最近打开时间倒序排列，并附带同仓库发现的 worktree 及异步探测未完成标志。 */
/** Response for `project/list`; ordered by most recently opened first. */
export type ProjectListData = {
  projects: ProjectRecord[];
  /** Existing user worktrees in repositories containing a registered project. */
  worktrees?: ProjectWorktreeListing[];
  /**
   * A checkout probe or worktree inventory missed the Host's budget; list
   * again shortly to complete the sidebar snapshot.
   */
  gitWorkspacePending?: true;
};

/** 创建默认关闭的项目级网络白名单策略（空域名列表、`allowWebSearch: false`）。 */
export function createEmptyNetworkPolicy(): ProjectNetworkPolicy {
  return {
    allowedFetchHosts: [],
    allowWebSearch: false,
  };
}

/**
 * 供设置页展示与撤销的项目已记忆权限条目，`key` 为固定撤销键（如 `network:web_search`、`network:fetch:example.com`）。
 */
/**
 * Flattened view of project-remembered tool permissions for Settings UI.
 * `key` is stable for revoke (e.g. network:web_search, network:fetch:example.com).
 */
export type RememberedPermission = {
  key: string;
  action: string;
  detail: string;
  createdAt?: string;
};

/** `project/permissions-list` 命令返回结果。 */
export type ProjectPermissionsListData = {
  projectPath: string;
  permissions: RememberedPermission[];
};

/** `project/permissions-revoke` 命令返回结果。 */
export type ProjectPermissionsRevokeData = {
  projectPath: string;
  key: string;
  ok: true;
};

/** 工作区文件树的单个目录项（文件或子目录）。 */
/** Single directory entry for the workspace file tree. */
export type ProjectDirEntry = {
  name: string;
  /** Relative path from project root (posix-style, no leading slash). */
  relativePath: string;
  kind: 'file' | 'directory';
  /** Bytes when known for files; omitted for directories. */
  sizeBytes?: number;
};

/** `project/list-dir` 命令返回结果。 */
/** Response for `project/list-dir`. */
export type ProjectListDirData = {
  projectPath: string;
  /** Relative directory listed (empty string = root). */
  relativePath: string;
  entries: ProjectDirEntry[];
};

/**
 * `project/read-file` 命令返回结果：支持 UTF-8 文本预览以及图片内联/分片 Data URL 预览（超过单帧大小时降级为缩略图 + 分片拉取）。
 */
/** Response for `project/read-file` (text preview; images may include a data URL). */
export type ProjectReadFileData = {
  projectPath: string;
  relativePath: string;
  /** Absolute path under project root. */
  absolutePath: string;
  /** UTF-8 text (may be truncated). Empty when `isBinary` and no text decode. */
  content: string;
  byteSize: number;
  truncated: boolean;
  /** When true, host refused to decode as text (binary/too large). */
  isBinary: boolean;
  mimeHint?: string;
  /**
   * Inline media preview for image files under the project root.
   * Set when the host can safely base64-encode the bytes for the Desktop
   * file-tree viewer (asset protocol cannot scope arbitrary project paths).
   */
  previewDataUrl?: string;
  /**
   * Set instead of `previewDataUrl` when the inline data URL would not fit in
   * one Host wire frame. The client fetches `previewRange` slices of this raw
   * size and concatenates their base64 into the data URL.
   */
  previewChunkBytes?: number;
  /**
   * Downscaled WebP sent alongside `previewChunkBytes` so the viewer paints
   * in one round trip while the full-resolution slices load.
   */
  previewThumbDataUrl?: string;
  /** Present on a `previewRange` read: base64 of the requested raw slice. */
  previewChunk?: { offset: number; base64Data: string };
};

/**
 * 分片图片预览的单块原始字节大小（384 KiB）；取 3 的倍数使非末片 base64 无 `=` 填充，可直接拼接为合法 Data URL。
 */
/**
 * Raw bytes per ranged image-preview slice. Same wire budget as media reads;
 * a multiple of 3 so every non-final slice base64-encodes without padding and
 * slices concatenate into one valid data URL.
 */
export const PROJECT_PREVIEW_CHUNK_BYTES = 384 * 1024;

/**
 * `project/read-file` 单帧内联预览的编码字节上限（900 KiB），为 1 MiB 传输帧预留封包余量。
 */
/**
 * Encoded bytes a `project/read-file` response may spend on inline preview
 * payload (data URL + text content) before switching to ranged slices. Stays
 * under the 1 MiB Host wire frame with envelope headroom.
 */
export const PROJECT_PREVIEW_INLINE_WIRE_BYTES = 900 * 1024;

/** 分片大图加载期间占位 WebP 缩略图的最长边像素上限（1024px）。 */
/** Longest edge of the placeholder preview for a ranged image. */
export const PROJECT_PREVIEW_THUMB_EDGE_PX = 1024;

/**
 * `project/find-file` 命中的单个文件记录（如 `src/index.ts`）；始终使用项目相对路径，避免向远程端暴露宿主机绝对路径。
 */
/**
 * One file the Host matched for a name/relative-path query.
 * Paths stay project-root-relative so a remote client never learns a Host
 * absolute path it did not already have.
 */
export type ProjectFileMatch = {
  /** Relative path from project root (posix-style, no leading slash). */
  relativePath: string;
  /** Bytes when the Host could stat the match. */
  sizeBytes?: number;
};

/**
 * `project/find-file` 返回结果；当 `truncated` 为 `true` 时表示扫描触及上限，调用方不能把单条命中当作唯一匹配。
 */
/**
 * Response for `project/find-file`.
 *
 * Desktop path chips carry whatever text the agent wrote in the message, which
 * is often only a file name (`shot.png`) while the file lives in a subfolder.
 * This bounded search lets the client resolve that miss instead of reporting a
 * file that plainly exists as "not found".
 */
export type ProjectFindFileData = {
  projectPath: string;
  /** Normalized query the Host searched for (posix-style). */
  query: string;
  /** Bounded matches, shallowest first. */
  matches: ProjectFileMatch[];
  /**
   * True when the walk stopped at its budget, so the list may be incomplete.
   * Callers must not treat "one match + truncated" as a unique candidate.
   */
  truncated: boolean;
};

/** `project/find-file` 返回匹配条数的硬上限（20 条）。 */
/** Hard cap on matches returned by `project/find-file`. */
export const PROJECT_FIND_FILE_MAX_MATCHES = 20;

/** `project/find-file` 目录遍历允许访问的最大条目数（20,000），防止大仓扫描失控。 */
/**
 * Entries the walk may visit before giving up. Keeps a click on a stray file
 * name from turning into an unbounded scan of a monorepo.
 */
export const PROJECT_FIND_FILE_MAX_VISITED = 20_000;
