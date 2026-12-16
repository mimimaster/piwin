/**
 * @module ipc-host-responses
 * Host 下行响应封包、服务端消息合集及各类命令的返回数据类型（`*Data`）。
 * 涵盖 Host 状态与功能开关表、运行时内存与并发指标（ADR 0040）、
 * 会话创建/压缩/列表/导出/置顶/搜索/截断、配置、Skills/Extensions/Prompts、MCP、Git 与主题等返回结构。
 *
 * HostResponse, server messages, and command result payloads.
 */

import type { HostMode, SessionSummary } from '../host/host.js';
import type { PiwinConfig } from '../config/config.js';
import type { SkillSummary } from '../extensions/skills.js';
import type { ExtensionSummary } from '../extensions/extensions.js';
import type { PromptTemplateSummary } from '../prompts/prompts.js';
import type {
  McpConfigApplyReport,
  McpConfigDocument,
  McpServerHealth,
  McpToolSummary,
} from '../tools/mcp.js';
import type {
  GitBranchList,
  GitCommitGraph,
  GitDiffSummary,
  GitMutationResult,
  GitStatusSnapshot,
} from '../workspace/git.js';
import type { ThemeManifest, ThemeSummary } from '../config/theme.js';
import type {
  SessionSearchResult,
  SessionTruncateFromResult,
  SessionExportData,
  SessionCompactExportData,
} from '../session/session-ops.js';
import type {
  HostHydrationFrame,
  HostSnapshotFrame,
  HostSubscriptionsAppliedFrame,
} from '../remote/remote-protocol.js';
import type { HostProblem } from '../host/host-problem.js';
import type { FeatureModuleSnapshot } from '../modules/feature-modules.js';
import type { HostPush, HostPushBatchFrame } from './ipc-host-push.js';

/**
 * Host 对客户端命令的统一响应格式（Host → UI / 外部客户端）。
 * Host → UI / external client (responses + push)
 */
export type HostResponse =
  | { id?: string; type: 'response'; command: string; success: true; data?: unknown }
  | {
      id?: string;
      type: 'response';
      command: string;
      success: false;
      /**
       * 面向用户的可读错误描述；失败响应必传。
       * Human-readable failure text; always present for failed responses.
       */
      error: string;
      /**
       * 可选结构化错误对象（如版本冲突、会话繁忙）；不替代 `error` 文本字段。
       * Optional structured problem; does not replace `error`.
       */
      problem?: HostProblem;
    };

/** Host 发往客户端的全部服务端消息类型（命令响应、实时推送、批量帧、初始数据/快照与订阅确认帧）。 */
export type HostServerMessage =
  | HostResponse
  | HostPush
  | HostPushBatchFrame
  | HostHydrationFrame
  | HostSnapshotFrame
  | HostSubscriptionsAppliedFrame;

/** `host/status` 返回的 Host 运行状态、工作区路径与已启用的功能开关（如是否支持 PTY、知识库、子代理工作树）。 */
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
  /**
   * Opaque locator for the built-in No Repo workspace. Remote projections drop
   * `generalWorkspacePath`, so remote clients address that folder by id.
   */
  generalWorkspaceProjectId?: string;
  activeSessionIds: string[];
  /**
   * Resident runtimes in `resident-busy` (a turn or other protected operation
   * is running). Desktop asks before an in-app update restarts this Host
   * (ADR 0097). Absent on older Hosts.
   */
  busySessionCount?: number;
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
    /**
     * ADR 0102: `tui/open` starts the terminal shell on the Host's machine, for
     * shells that cannot open a terminal themselves. Absent on older Hosts.
     */
    embeddedTui?: boolean;
    /** CE-SUB worktree isolation. */
    subagentWorktree?: boolean;
    subagentDeliveryV1?: boolean;
    subagentResultReviewV1?: boolean;
    /** Reviewed-delivery loop persistence and model tools. Absent on old Hosts. */
    subagentReviewLoopV1?: boolean;
    turnChangeUndoV1?: boolean;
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
    /** Host exposes `flashcards/study/*` rounds. Absent on old Hosts. */
    flashcardStudy?: boolean;
    /** Host exposes `knowledge/*` bases, search, and session mounts. Absent on old Hosts. */
    knowledgeBases?: boolean;
    /** Host exposes `knowledge/collections/*` (knowledge workspace, ADR 0103). */
    knowledgeWorkspace?: boolean;
    /** Host exposes `knowledge/documents/*` and `knowledge/document/read` (stage 2). */
    knowledgeDocuments?: boolean;
    /** ADR 0067: live context occupancy snapshots. */
    contextTelemetryVersion?: 1;
    /** ADR 0106: official optional feature module effective capability booleans. */
    health?: boolean;
    creative?: boolean;
    browser?: boolean;
    personalization?: boolean;
    agentBackends?: boolean;
  };
  /** ADR 0106: effective state of all 8 official optional feature modules. */
  modules?: FeatureModuleSnapshot;
};

/**
 * 并发运行上限被压低的原因：`execution-config`（受用户并发配置限制）或 `runtime-residency`（受运行时驻留配额限制，ADR 0040）。
 *
 * Query-only aggregate residency/resource metrics (ADR 0040 §8).
 *
 * Returned by `host/runtime-resources`. Metrics are aggregate; per-process
 * secrets/PIDs are never exposed. Worker samples may be incomplete.
 */
export type ExecutionLimitingReason = 'execution-config' | 'runtime-residency';

/**
 * 单次运行（Run）的并发占用与排队状态；仅统计实际执行中的运行槽位，不计入空闲会话数。
 * Leaf-run execution admission snapshot. Sessions are not counted here.
 */
export type ExecutionResourceStatus = {
  /** 配置的最大并发运行数。 */
  configuredMaxConcurrentRuns: number;
  /** 综合驻留配额后实际生效的最大并发运行数。 */
  effectiveMaxConcurrentRuns: number;
  /** 当前活跃运行总数（前台 + 子代理）。 */
  activeRuns: number;
  /** 当前排队等待准入的运行总数。 */
  waitingRuns: number;
  /** 当前活跃前台运行数。 */
  activeForegroundRuns: number;
  /** 当前排队等待的前台运行数。 */
  waitingForegroundRuns: number;
  /** 当前活跃子代理运行数。 */
  activeSubagentRuns: number;
  /** 当前排队等待的子代理运行数。 */
  waitingSubagentRuns: number;
  /** 子代理并发配额上限。 */
  subagentMaxConcurrency: number;
  /** 当实际生效上限低于配置值时，标明受限原因。 */
  limitingReason?: ExecutionLimitingReason;
};

/**
 * `host/runtime-resources` 返回的只读聚合驻留与资源指标（ADR 0040 §8）。
 * 仅暴露聚合数值，绝不泄露单进程 PID 或密钥；Worker 采样可能不完整。
 */
export type HostRuntimeResourcesData = {
  /** Resident runtimes by residency state. */
  counts: {
    resident: number;
    idle: number;
    busy: number;
    activating: number;
    suspending: number;
  };
  /** Activations queued for capacity (FIFO waiters). */
  waiterCount: number;
  /** Effective policy budgets. */
  budget: {
    maxResidentRuntimes: number;
    maxIdleRuntimes: number;
    memoryHighWaterMiB: number;
    memoryLowWaterMiB: number;
  };
  /** Aggregate RSS in MiB. Incomplete when worker samples are missing/stale. */
  memory: {
    hostRssMiB: number;
    workerRssMiB?: number;
    /** True when every expected worker sample is fresh. */
    sampleCompleteness: 'complete' | 'partial' | 'missing';
  };
  /** Cumulative eviction/failure counters by reason. */
  counters: {
    evictedByIdleTtl: number;
    evictedByMaxIdle: number;
    evictedByMaxResident: number;
    evictedByMemoryPressure: number;
    memoryPressureFailures: number;
  };
  /** Worker process pool (all Pi workers: foreground + subagent + starting). Absent in mock mode. */
  workers?: {
    /** Normal pool ceiling = deriveWorkerPoolSize(subagents.maxConcurrency). Shown to users. */
    pool: number;
    /** Supervisor process cap = pool + WORKER_REPLACEMENT_HEADROOM (replacement headroom, not shown as pool). */
    max: number;
    /** Live worker processes. */
    active: number;
    /** Workers still starting; counted against max. */
    starting: number;
    /** Task-scoped (subagent) runtimes among active. */
    subagent: number;
    /** Effective subagent quota = deriveSubagentQuota(subagents.maxConcurrency). */
    subagentMax: number;
    /** Subagent tasks waiting on quota. Pool waits are in top-level waiterCount. */
    subagentWaiting: number;
  };
  /** Leaf-run execution admission. Independent of Session count and Worker count. */
  execution: ExecutionResourceStatus;
};

/** `session/create` 返回的新建会话标识。 */
export type SessionCreateData = {
  sessionId: string;
};

/** `session/compact` 返回的上下文压缩执行结果与前后 Token 统计。 */
export type SessionCompactData = {
  ok: boolean;
  /**
   * 当前工作集已满足目标预算而跳过压缩时为 `false`。
   * False when the current working set already fit the requested target.
   */
  compacted?: boolean;
  /**
   * Host 计算出的目标模型输入 Token 上限，用于校验压缩后是否放得下。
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

/** `session/compaction-settings` 返回的会话自动压缩生效状态及继承来源。 */
export type SessionCompactionSettingsData = {
  autoCompactionEnabled: boolean;
  supported: boolean;
  /**
   * 生效的自动压缩开关来源（会话级覆盖 / 项目默认 / 全局默认 / 未知）。
   * Where the effective auto-compact value came from.
   */
  source?: 'session' | 'project' | 'global' | 'unknown';
  globalDefault?: boolean;
  projectDefault?: boolean;
};

/** `session/list` 返回的会话摘要列表，以及总数和是否截断标记。 */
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

/** `config/get` 返回的全局配置对象及 `~/.piwin` 配置根目录。 */
export type ConfigGetData = {
  config: PiwinConfig;
  root: string;
};

/** `skills/list` 返回的可用技能摘要列表。 */
export type SkillsListData = {
  skills: SkillSummary[];
};

/** `extensions/list` 返回的已发现扩展摘要列表。 */
export type ExtensionsListData = {
  extensions: ExtensionSummary[];
};

/** `extensions/set_enabled` 返回的扩展开关结果与最新禁用列表。 */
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

/** `extensions/install` 返回的扩展安装路径与版本号。 */
export type ExtensionsInstallData = {
  extensionId: string;
  targetPath: string;
  packageRoot?: string;
  contentRevision?: string;
  registryRevision?: string;
  configuredEnabled?: boolean;
};

/** `extensions/apply` 返回的扩展集热应用/延迟应用部署状态。 */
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

/** `mcp/validate` 返回的配置校验结果（合法文档或字段级错误列表）。 */
export type McpValidateData =
  | { valid: true; document: McpConfigDocument }
  | { valid: false; issues: Array<{ path: string; message: string }> };

/** `mcp/save` 返回的持久化结果与可选热生效变更报告。 */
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

/** `mcp/status` 返回全部 MCP 服务的健康状态列表。 */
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

/** 会话级 MCP 服务禁用列表更新结果。 */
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

/** Git 写操作（stage/unstage/commit/checkout 等）的统一变更结果。 */
export type GitMutationData = {
  result: GitMutationResult;
};

/** `theme/list` 返回的可用主题列表及当前激活主题 ID。 */
export type ThemeListData = {
  themes: ThemeSummary[];
  activeThemeId: string;
};

/** `theme/get-active` / `theme/set-active` 返回的当前激活主题清单。 */
export type ThemeActiveData = {
  theme: ThemeManifest;
};

/** `theme/install-local` 返回的本地主题安装结果。 */
export type ThemeInstallData = {
  themeId: string;
  path: string;
};

/** `skills/install` 返回的技能安装目标路径。 */
export type SkillsInstallData = {
  skillId: string;
  targetPath: string;
};

/** `skills/update` 返回的技能更新前后提交哈希及是否有变更标记。 */
export type SkillsUpdateData = {
  skillId: string;
  previousCommit?: string;
  commit?: string;
  /**
   * 远端源无新提交时为 `false`。
   * false when the source had no new commit.
   */
  changed: boolean;
};

/** `skills/uninstall` 返回的已卸载技能 ID。 */
export type SkillsUninstallData = {
  skillId: string;
};

export type {
  FlashcardStudyCatalogPage as FlashcardStudyCatalogData,
  FlashcardStudyOperationResult as FlashcardStudyOperationLookupData,
  FlashcardStudySnapshot as FlashcardStudySnapshotData,
} from '../knowledge/flashcard-study.js';

/**
 * `session/pin` 返回的会话置顶结果（CE-CHAT）。
 * CE-CHAT pin / search / truncate payloads.
 */
export type SessionPinData = {
  sessionId: string;
  isPinned: true;
  pinnedAt: string;
};

/** `session/unpin` 返回的会话取消置顶结果。 */
export type SessionUnpinData = {
  sessionId: string;
  isPinned: false;
};

/** `session/search` 返回的全文检索结果别名。 */
export type SessionSearchData = SessionSearchResult;

/** `session/truncate-from` 返回的分支子树截断结果别名。 */
export type SessionTruncateFromData = SessionTruncateFromResult;
