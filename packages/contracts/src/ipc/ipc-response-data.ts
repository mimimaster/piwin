/**
 * @module ipc-response-data
 * Host IPC 命令的返回数据结构（`*Data`）及媒体附件引用转换函数。
 * 覆盖媒体保存、Host 运行状态与能力开关、会话操作（如创建、压缩、列表、置顶、搜索、截断）、
 * 配置、Skills/Extensions/Prompts、MCP、Git 与主题等接口的返回格式。
 */

import type { PiwinConfig } from '../config/config.js';
import type { ExtensionSummary } from '../extensions/extensions.js';
import type {
  GitBranchList,
  GitCommitGraph,
  GitDiffSummary,
  GitMutationResult,
  GitStatusSnapshot,
} from '../workspace/git.js';
import type { HostMode, MediaAttachmentRef, SessionSummary } from '../host/host.js';
import type {
  McpConfigApplyReport,
  McpConfigDocument,
  McpServerHealth,
  McpToolSummary,
} from '../tools/mcp.js';
import type { SaveMediaInput, SavedMediaAsset } from '../artifact/media.js';
import type { PromptTemplateSummary } from '../prompts/prompts.js';
import type {
  SessionCompactExportData,
  SessionExportData,
  SessionSearchResult,
  SessionTruncateFromResult,
} from '../session/session-ops.js';
import type { SkillSummary } from '../extensions/skills.js';
import type { ThemeManifest, ThemeSummary } from '../config/theme.js';

/** `media/save` 的返回数据，包含已落盘的媒体文件信息（如 id、路径、MIME 类型）。 */
export type MediaSaveData = {
  asset: SavedMediaAsset;
};

/** `host/status` 的返回数据，描述 Host 当前运行模式、数据根目录与各功能开关。 */
export type HostStatusData = {
  mode: HostMode;
  ready: boolean;
  mock: boolean;
  piwinRoot: string;
  /**
   * Product-owned General Chat workspace (`~/.piwin/workspace`). Not a
   * registered user project. Desktop uses this as the file-browse root when
   * no project is open so generated files can still be previewed.
   */
  generalWorkspacePath: string;
  activeSessionIds: string[];
  /**
   * Capability flags so clients never assume RPC has custom tools.
   * Stock `pi --mode rpc` does not support host-owned MCP/web tool injection.
   */
  capabilities: {
    customTools: boolean;
    mcpLifecycle: boolean;
    productTranscript: boolean;
    /** True when active sessions can invoke Pi compact(). */
    compaction: boolean;
    /** Pi Extensions mapped via ResourceLoader (SDK or RPC→SDK fallback). */
    extensions: boolean;
    /** Prompt templates under ~/.piwin/prompts. */
    prompts: boolean;
    /** Extension confirm/select/input routed to Desktop (D-EXT-04). */
    extensionUiBridge?: boolean;
    /** CE-PROC: managed process tools / IPC available. Default false until wired. */
    process?: boolean;
    /** CE-JOB: unified job control (start/list/get/logs/wait/stop) available. */
    jobs?: boolean;
    /** CE-CHAT: product session FTS search available. */
    sessionSearch?: boolean;
    /** CE-CHAT: session pin/unpin available. */
    sessionPin?: boolean;
    /** PD-SESS: rename / archive / delete / duplicate (product index). */
    sessionLifecycle?: boolean;
    /**
     * True interactive PTY (Tauri + xterm). false until ADR 0013 ships.
     * When false, desktop exposes Shell preview (line-oriented piped shell) only.
     */
    pty?: boolean;
    /** CE-SUB worktree isolation. */
    subagentWorktree?: boolean;
    /** CE-HUB registry browse. */
    marketplaceHub?: boolean;
    /** CE-CRON/HOOK automation. */
    automation?: boolean;
    /** CE-OBS: usage/update events emitted. */
    usage?: boolean;
    /** CE-SHARE-01: local session export MD/HTML. */
    sessionExport?: boolean;
    /** Resumable cooperative pause checkpoints for foreground turns. */
    sessionPause?: boolean;
    /** Host-owned, exact-Run intervention lifecycle. */
    runInterventions?: boolean;
    /** Host-owned durable next-turn queue and Replace Run workflow. */
    queuedTurns?: boolean;
    /** ADR 0027: host accepts remote gateway push sinks. */
    remoteGateway?: boolean;
    /** ADR 0027: host tags pushes with seq/eventId and supports host/replay. */
    pushSequencing?: boolean;
    /** ADR 0040: host owns session runtime residency (TTL/LRU/memory budgets). */
    runtimeResidency?: boolean;
    /** ADR 0040 §9: host supports bounded `session/outline-page` paging. */
    sessionOutlinePage?: boolean;
    /** Host maintains a bounded index of user-authored transcript messages. */
    sessionUserMessageIndex?: boolean;
    /** Host can seek to a user-message anchor and return a bounded transcript window. */
    sessionTranscriptSeek?: boolean;
    /** Delivery-intent / result-ref Host surface. Default false until W5+. */
    subagentDeliveryV1?: boolean;
    /** Result review / apply / cleanup Host surface. Default false until W5+. */
    subagentResultReviewV1?: boolean;
    /** Reviewed-delivery loop persistence and model tools. Absent on old Hosts. */
    subagentReviewLoopV1?: boolean;
    /** Turn-change undo Host surface. Default false until turn-change infra lands. */
    turnChangeUndoV1?: boolean;
  };
};

/**
 * Canonical runtime-resources types live in `ipc-host-responses.ts`.
 * Re-exported here so this file does not grow a third copy.
 */
export type {
  ExecutionLimitingReason,
  ExecutionResourceStatus,
  HostRuntimeResourcesData,
} from './ipc-host-responses.js';

/** `session/create` 返回的新建会话 ID。 */
export type SessionCreateData = {
  sessionId: string;
};

/** `session/compact` 返回的上下文压缩结果，含压缩前后的 Token 数量与耗时。 */
export type SessionCompactData = {
  ok: boolean;
  /**
   * 当前对话上下文已满足目标模型输入预算、无需执行压缩时为 `false`。
   * False when the current working set already fit the requested target.
   */
  compacted?: boolean;
  /**
   * Host 计算出的目标输入 Token 上限（如按目标模型上下文窗口折算后的预算）。
   * Host-authoritative input budget used for target validation.
   */
  targetInputBudget?: number;
  message?: string;
  summary?: string;
  tokensBefore?: number;
  tokensAfter?: number;
  durationMs?: number;
  fileOps?: import('../session/compaction-fileops.js').CompactionFileOps;
};

/** `session/compaction-settings` 返回的自动压缩生效状态及配置来源（如会话级覆盖或全局默认）。 */
export type SessionCompactionSettingsData = {
  autoCompactionEnabled: boolean;
  supported: boolean;
  /**
   * 当前生效开关的来源层级（`session` 会话覆盖、`project` 项目默认、`global` 全局默认或 `unknown`）。
   * Where the effective auto-compact value came from.
   */
  source?: 'session' | 'project' | 'global' | 'unknown';
  globalDefault?: boolean;
  projectDefault?: boolean;
};

/** `session/list` 返回的会话摘要列表，以及排序截断前的总数信息。 */
export type SessionListData = {
  sessions: SessionSummary[];
  /**
   * Size of the filtered, ordered Host projection before truncation.
   * Older Hosts may omit this field; clients fall back to `sessions.length`.
   */
  totalCount?: number;
  /**
   * True when `sessions.length < totalCount`.
   * Older Hosts may omit this field; clients fall back to `false`.
   */
  truncated?: boolean;
};

/** Alias for CE-SHARE-01 export response payload. */
export type SessionExportResultData = SessionExportData;

/** Cold Storage R1 pack command result aliases. */
export type {
  SessionPackCreateResultData,
  SessionPackVerifyResultData,
  SessionPackListData,
  SessionPackListItem,
  SessionPackManifestV1,
} from '../session/session-pack.js';

/** Cold Storage R1 plan / execute / restore / reconcile result aliases. */
export type {
  SessionColdStorageExecuteResult,
  SessionColdStoragePlan,
  SessionColdStorageReconcileResult,
  SessionColdStorageRestoreResult,
  SessionColdStorageStatus,
} from '../session/session-cold-storage.js';

/** Result payload for the compact-summary Markdown export command. */
export type SessionCompactExportResultData = SessionCompactExportData;

/** `config/get` 返回的全局配置与 `~/.piwin` 根目录路径。 */
export type ConfigGetData = {
  config: PiwinConfig;
  root: string;
};

/**
 * 远程媒体附件的引用前缀（格式为 `remote-asset:<id>`）。
 * 远程 `media/save` 会隐藏宿主机绝对路径，客户端提交附件时使用该前缀，由 Host 在执行前还原为本地路径。
 *
 * Remote `media/save` strips Host filesystem paths. Prompt attachments must
 * then use the opaque `remote-asset:<id>` ref the Host already remaps.
 */
export const REMOTE_MEDIA_ASSET_PREFIX = 'remote-asset:';

/**
 * 可转为 Prompt 附件的媒体信息子集：既支持本地落盘结果（含 `absolutePath`），也支持远程返回的精简结果（仅含 `id`）。
 * Local save (has `absolutePath`) or remote projection (id only).
 */
export type MediaSaveAssetForPrompt = Pick<SavedMediaAsset, 'id' | 'mimeType' | 'byteSize'> &
  Partial<Pick<SavedMediaAsset, 'absolutePath' | 'name' | 'contentKind' | 'width' | 'height'>>;

/**
 * 将媒体保存结果转换为 `PromptInput.attachments` 所需的 `MediaAttachmentRef`。
 * 当 `absolutePath` 为空或缺失时自动拼装 `remote-asset:<id>`（如 `remote-asset:abc123`），其余可选元数据原样保留。
 *
 * The UI-facing form of a saved asset accepted by PromptInput.attachments.
 */
export function toMediaAttachmentRef(
  asset: MediaSaveAssetForPrompt,
  source: SaveMediaInput['source'],
): MediaAttachmentRef {
  const hostPath = asset.absolutePath?.trim();
  const path =
    hostPath !== undefined && hostPath.length > 0
      ? hostPath
      : `${REMOTE_MEDIA_ASSET_PREFIX}${asset.id}`;
  const attachment: MediaAttachmentRef = {
    id: asset.id,
    kind: 'media',
    path,
    mimeType: asset.mimeType,
    byteSize: asset.byteSize,
    source,
  };
  if (asset.name !== undefined) {
    attachment.name = asset.name;
  }
  if (asset.contentKind !== undefined) {
    attachment.contentKind = asset.contentKind;
  }
  if (asset.width !== undefined) {
    attachment.width = asset.width;
  }
  if (asset.height !== undefined) {
    attachment.height = asset.height;
  }
  return attachment;
}

/** `skills/list` 返回的可用技能摘要列表。 */
export type SkillsListData = {
  skills: SkillSummary[];
};

/** `extensions/list` 返回的扩展摘要列表。 */
export type ExtensionsListData = {
  extensions: ExtensionSummary[];
};

/** `extensions/set_enabled` 返回的扩展开关结果，以及更新后的禁用列表。 */
export type ExtensionsSetEnabledData = {
  extensionId: string;
  enabled: boolean;
  disabledIds: string[];
  managed?: boolean;
  registryRevision?: string;
};

/** `extensions/ensure-bundled` 返回本次补装的内置扩展 ID 列表。 */
export type ExtensionsEnsureBundledData = {
  installed: string[];
};

/** `extensions/install` 返回的安装落盘路径与版本信息。 */
export type ExtensionsInstallData = {
  extensionId: string;
  targetPath: string;
  packageRoot?: string;
  contentRevision?: string;
  registryRevision?: string;
  configuredEnabled?: boolean;
};

/** `extensions/apply` 返回的扩展生效状态（如 `now` 立即生效或 `after-current-run` 等当前回合结束）。 */
export type ExtensionsApplyData = {
  sessionId: string;
  deploymentId: string;
  state: 'active' | 'pending' | 'waiting-current-run' | 'new-sessions-only';
  when: 'now' | 'after-current-run' | 'new-sessions-only';
  registryRevision: string;
  generationId?: string;
  settingsRevision?: string;
  extensionSetRevision?: string;
};

/** `prompts/list` 返回的提示词模板摘要列表。 */
export type PromptsListData = {
  prompts: PromptTemplateSummary[];
};

/** `prompts/set_enabled` 返回的提示词模板开关结果。 */
export type PromptsSetEnabledData = {
  promptId: string;
  enabled: boolean;
  disabledIds: string[];
};

/** `skills/set_enabled` 返回的技能开关结果。 */
export type SkillsSetEnabledData = {
  skillId: string;
  enabled: boolean;
  disabledIds: string[];
};

/** `mcp/get` 返回的 MCP 配置文档与落盘路径。 */
export type McpGetData = {
  document: McpConfigDocument;
  path: string;
};

/** `mcp/validate` 返回的校验结果：通过时带规范化配置，失败时返回具体字段报错列表。 */
export type McpValidateData =
  | { valid: true; document: McpConfigDocument }
  | { valid: false; issues: Array<{ path: string; message: string }> };

/** `mcp/save` 返回的保存路径、配置内容及可选的热生效报告。 */
export type McpSaveData = {
  path: string;
  document: McpConfigDocument;
  report?: McpConfigApplyReport;
};

/** `mcp/list_tools` 返回指定 MCP 服务暴露的工具摘要列表。 */
export type McpListToolsData = {
  serverId: string;
  tools: McpToolSummary[];
};

/** `mcp/status` 返回全部 MCP 服务的健康状态快照。 */
export type McpStatusData = {
  servers: McpServerHealth[];
};

/** `mcp/start` 返回启动后的单个 MCP 服务健康状态。 */
export type McpStartData = {
  health: McpServerHealth;
};

/** `mcp/stop` 返回停止后的单个 MCP 服务健康状态。 */
export type McpStopData = {
  health: McpServerHealth;
};

/** `session/set-mcp-servers` 返回的会话级 MCP 禁用服务列表。 */
export type SessionSetMcpServersData = {
  sessionId: string;
  disabledServerIds: string[];
};

/** `git/status` 返回的仓库状态快照。 */
export type GitStatusData = {
  snapshot: GitStatusSnapshot;
};

/** `git/branch-list` 返回的分支列表。 */
export type GitBranchListData = {
  branches: GitBranchList;
};

/** `git/diff-summary` 返回的变更摘要。 */
export type GitDiffSummaryData = {
  summary: GitDiffSummary;
};

/** `git/log-graph` 返回的提交历史图谱。 */
export type GitLogGraphData = {
  graph: GitCommitGraph;
};

/** Git 写操作的统一变更结果。 */
export type GitMutationData = {
  result: GitMutationResult;
};

/** `theme/list` 返回的可用主题摘要与当前激活主题 ID。 */
export type ThemeListData = {
  themes: ThemeSummary[];
  activeThemeId: string;
};

/** `theme/get-active` / `theme/set-active` 返回的激活主题清单。 */
export type ThemeActiveData = {
  theme: ThemeManifest;
};

/** `theme/install-local` 返回的本地主题安装结果。 */
export type ThemeInstallData = {
  themeId: string;
  path: string;
};

/** `skills/install` 返回的技能安装路径。 */
export type SkillsInstallData = {
  skillId: string;
  targetPath: string;
};

/** `skills/uninstall` 返回的已卸载技能 ID。 */
export type SkillsUninstallData = {
  skillId: string;
};

/**
 * `session/pin` 返回的置顶状态与置顶时间（CE-CHAT）。
 * CE-CHAT pin / search / truncate payloads.
 */
export type SessionPinData = {
  sessionId: string;
  isPinned: true;
  pinnedAt: string;
};

/** `session/unpin` 返回的取消置顶结果。 */
export type SessionUnpinData = {
  sessionId: string;
  isPinned: false;
};

/** `session/search` 返回的全文搜索结果。 */
export type SessionSearchData = SessionSearchResult;

/** `session/truncate-from` 返回的从指定消息截断后续分支的结果。 */
export type SessionTruncateFromData = SessionTruncateFromResult;
