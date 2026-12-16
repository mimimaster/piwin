/**
 * 客户端（Desktop/CLI/移动端/Web）与 Host 之间的远程通信协议定义。
 * 涵盖握手消息（`client/hello` / `host/hello`）、双边能力协商、命令/响应/推送/补发/全量状态快照帧与错误帧，
 * 以及脱敏后的项目、会话、消息和媒体数据结构（防止宿主机绝对路径与凭据泄漏到远端）。
 */
import type {
  AgentMessageRole,
  HostMode,
  MediaAttachmentRef,
  ModelRef,
  PermissionDecision,
  PermissionRequestContext,
  ToolPresentation,
} from '../host/host.js';
import type { HostOsFamily, HostPathStyle } from '../host/host-platform.js';
import type { AttachmentContentKind } from '../artifact/attachment.js';
import type { HostCommand, HostPush, HostPushBatchFrame, HostResponse } from '../ipc/ipc.js';
import type { QueuedTurnRecord } from '../session/queued-turn.js';
import type { TrustedDeviceCredential } from './remote.js';
import type { HostEndpointsData } from './remote-channel.js';
import type { SessionListPageResult } from '../session/session-list-page.js';
import type {
  ClientToolCancelFrame,
  ClientToolCapabilitiesFrame,
  ClientToolCapabilityAdvertisement,
  ClientToolRequestFrame,
  ClientToolResultFrame,
} from '../tools/client-tool.js';

/** 客户端与 Host 通信协议主版本号（v1）；客户端工具等新功能通过可选字段向后兼容协商。 */
/**
 * The first version of the private shell-to-host wire protocol.
 * Client-tool frames are additive optional fields/types under version 1:
 * they are sent only after bilateral capability negotiation. Changing frame
 * meaning or authentication requires a new protocol version.
 */
export const HOST_PROTOCOL_VERSION = 1 as const;

/** 通信协议版本号字面量类型（固定为 `1`）。 */
export type HostProtocolVersion = typeof HOST_PROTOCOL_VERSION;

/** 连接 Host 的客户端类型（如 `desktop`、`cli`、`mobile`、`web`）。 */
export type HostClientType = 'mobile' | 'desktop' | 'cli' | 'web';

/** 客户端在 `client/hello` 中上报的可选协议能力（如批量推送、按会话过滤、二进制浏览器截图通道）。 */
/** Capabilities a client advertises before the server selects batch framing. */
export type HostClientCapabilities = {
  pushBatching?: boolean;
  cursorBatches?: boolean;
  boundedReplay?: boolean;
  hydration?: boolean;
  /**
   * Client will send `client/subscriptions` and accepts filtered live
   * session streams. Absent on old clients (full fan-out).
   */
  liveSubscriptions?: boolean;
  /** Bounded device-tool advertisements. Absent on old clients. */
  clientTools?: readonly ClientToolCapabilityAdvertisement[];
  /**
   * Client can receive the out-of-band binary browser-frame channel
   * (`version + headerLength + JSON header + JPEG`). Absent on old clients,
   * which receive an explicit unavailable payload instead of `[redacted]`.
   */
  browserFrameBinary?: true;
};

/** 客户端连接后发送的首帧握手消息，携带协议版本、断线续传序号 `lastSeq`、能力列表及鉴权/配对凭据。 */
export type HostClientHello = {
  type: 'client/hello';
  protocolVersion: HostProtocolVersion;
  clientType: HostClientType;
  clientVersion: string;
  clientId: string;
  lastSeq: number;
  /** Host identity associated with lastSeq; absent for legacy clients. */
  lastHostInstanceId?: string;
  capabilities?: HostClientCapabilities;
  /** Optional bounded session set the client wants included in hydration. */
  subscriptions?: HostClientSubscriptions;
  authToken?: string;
  /** One-use enrollment material; accepted only by a Host with pairing enabled. */
  pairingToken?: string;
  /** Host-issued credential for a previously paired device. */
  deviceCredential?: TrustedDeviceCredential;
  /** Human-readable device name used only during pairing enrollment. */
  deviceName?: string;
};

/** 客户端实时推送的过滤列表（仅接收指定 `sessionIds` 的会话流，以及按需开启日志流的 `jobIds`）。 */
export type HostClientSubscriptions = {
  sessionIds?: string[];
  /**
   * Opted-in `job/log` monitors. Absent/empty means the client receives no
   * `job/log` pushes at all (job lifecycle pushes stay global); a client that
   * wants a job's live log stream must list it here and can catch up through
   * the `job/logs` pull command.
   */
  jobIds?: string[];
};

/** 历史保留的远程允许命令回退白名单；若 `host/hello` 未返回 `allowedCommands`，则表示操作者角色开放全部命令。 */
/**
 * Historical subset kept for tests that still name it. Hello that omits
 * `allowedCommands` means the admitted client is the operator: every command
 * is on. A present list is still honored as an explicit ceiling.
 */
export const FALLBACK_REMOTE_ALLOWED_COMMANDS = [
  'host/ping',
  'host/status',
  'modules/list',
  'modules/set-enabled',
  'modules/install',
  'modules/uninstall',
  'activity/summary',
  'project/list',
  'project/remove',
  'session/list',
  'session/list-page',
  'session/create',
  'session/resume',
  'session/backend-get',
  'session/backend-set',
  'agents/sessions-sync',
  'agents/status',
  'agents/cli-open',
  'agents/cli-sync',
  'agents/cli-snapshot',
  'agents/cli-status',
  'tui/open',
  'pty/write',
  'pty/resize',
  'pty/close',
  'session/backend-input-respond',
  'agents/list',
  'agents/install',
  'agents/set-enabled',
  'agents/uninstall',
  'agents/select-runtime',
  'agents/confirm-binding-migration',
  'agents/mcp-status',
  'agents/workflows',
  'agents/workflow-report',
  'session/user-message-index',
  'session/transcript-page',
  'session/transcript-window',
  'session/messages',
  'session/queued-turn-submit',
  'session/queued-turn-list',
  'session/queued-turn-edit',
  'session/queued-turn-cancel',
  'session/queued-turn-reorder',
  'session/replace-run',
  'session/model-context-summary',
  'session/context-get',
  'session/resources',
  'models/configured',
  'auth/status',
  'auth/login',
  'auth/respond',
  'auth/cancel',
  'auth/claim',
  'auth/logout',
  'auth/refresh-catalog',
  'pi-environment/detect',
  'pi-environment/preview',
  'pi-environment/apply',
  'models/discover',
  'models/test',
  'models/test-connection',
  'models/image-test',
  'models/catalog/search',
  'models/catalog/status',
  'models/catalog/sync',
  'secrets/set',
  'secrets/get',
  'web/test-search-source',
  'code-search/test-windsurf',
  'knowledge/test-connection',
  'knowledge/embedding-models/discover',
  'web/search-route-preview',
  'settings/get',
  'settings/apply',
  'session/prompt',
  'session/pause',
  'session/resume-run',
  'session/abort',
  'session/steer',
  'session/follow_up',
  'run/intervention-submit',
  'run/intervention-edit',
  'run/intervention-cancel',
  'run/idle-loop-dismiss',
  'session/runtime-status',
  'session/pin',
  'session/unpin',
  'session/rename',
  'session/set-composer-profile',
  'session/archive',
  'session/unarchive',
  'session/delete',
  'session/tool-output',
  'session/cold-storage-status',
  'session/cold-storage-plan',
  'session/cold-storage-execute',
  'session/cold-storage-restore',
  'session/cold-storage-import',
  'session/cold-storage-reconcile',
  'permission/resolve',
  'media/save',
  'media/save-begin',
  'media/save-chunk',
  'media/save-finish',
  'media/save-abort',
  'media/read',
  'media/list',
  'media/delete',
  'preview/read-trusted-text',
  'preview/resolve-path',
  'skills/read',
  'extensions/list',
  // Read-only marketplace views; installs and removals stay local-only.
  'marketplace/catalog-list',
  'marketplace/catalog-get',
  'marketplace/installed-list',
  'flashcards/study/catalog',
  'flashcards/study/start',
  'flashcards/study/get',
  'flashcards/study/claim',
  'flashcards/study/checkpoint',
  'flashcards/study/next',
  'flashcards/study/rate',
  'flashcards/study/undo',
  'flashcards/study/pause',
  'flashcards/study/resume',
  'flashcards/study/end',
  'flashcards/study/operation',
] as const satisfies readonly HostCommand['type'][];

/** 判断远端 Host 是否允许执行指定命令（如 `session/prompt`）：`allowedCommands` 未传时视为全部开放，否则检查白名单。 */
/** True when this Host advertised the command, or omitted the ceiling (operator). */
export function remoteHostSupportsCommand(
  allowedCommands: readonly HostCommand['type'][] | undefined,
  type: HostCommand['type'],
): boolean {
  if (allowedCommands === undefined) {
    return true;
  }
  return allowedCommands.includes(type);
}

/** Host 在握手中下发的远端能力摘要，包含允许的命令范围、增量补发/全量恢复能力、功能开关（如知识库、闪卡）及宿主机系统信息。 */
export type RemoteCapabilitySummary = {
  /**
   * Exact command ceiling selected by the Host for this connection.
   * Omitted means the admitted client is the operator (every command).
   * A present list is an explicit ceiling; the Host still enforces payload
   * checks independently.
   */
  allowedCommands?: readonly HostCommand['type'][];
  pushSequencing: boolean;
  replay: boolean;
  snapshot: boolean;
  sessionRead: boolean;
  sessionControl: boolean;
  sessionPause?: boolean;
  permissionResolve: boolean;
  mediaUpload: boolean;
  /** Remote-safe media vault byte fetch by logical asset id (ADR 0052). */
  mediaRead?: boolean;
  /** Remote-safe config-root text preview by relative path (ADR 0052 Slice 3). */
  trustedTextPreview?: boolean;
  /**
   * Host interprets a raw clicked path and answers with a logical
   * `DocumentTargetRef` (ADR 0052 §6). Host-absolute targets are refused here.
   */
  documentPathResolve?: boolean;
  pushBatching?: boolean;
  cursorBatches?: boolean;
  boundedReplay?: boolean;
  hydration?: boolean;
  /** Remote-safe logical Skill preview (sessionId + skillId only). */
  skillPreview?: boolean;
  /** Bounded persisted tool output snapshot recovery. */
  toolOutputRead?: boolean;
  /** Host maintains a bounded user-message navigation index. */
  sessionUserMessageIndex?: boolean;
  /** Host supports bounded transcript windows around an anchor message. */
  sessionTranscriptSeek?: boolean;
  /** Assembly-only model context summaries (M1). */
  contextSummary?: boolean;
  /** Host exposes live context occupancy snapshots (ADR 0067). */
  contextTelemetryVersion?: 1;
  runInterventions?: boolean;
  queuedTurns?: boolean;
  /** Host honors session/prompt.foreground admission (if-idle / replace-run). */
  foregroundRunAdmission?: boolean;
  /** Host accepts path-free session/list.scopeRef (projectId / all-authorized). */
  logicalProjectRefs?: boolean;
  /** Host can hydrate activity/run state for reconnecting shells. */
  activityHydration?: boolean;
  /** Host carries live browser JPEG on the out-of-band binary channel. */
  browserFrameBinary?: boolean;
  /**
   * Host will send targeted client-tool request/cancel frames to this
   * connection. Absent on old Hosts; never implied by protocol version alone.
   */
  clientToolRequests?: boolean;
  /** Host accepts `client/subscriptions` and filters high-rate session pushes. */
  liveSubscriptions?: boolean;
  /** Host exposes `flashcards/study/*`. Absent on old Hosts — shells show 需要更新 Host. */
  flashcardStudy?: boolean;
  /** Host exposes `knowledge/*` bases, search, and session mounts. Absent on old Hosts. */
  knowledgeBases?: boolean;
  /** Host exposes `knowledge/collections/*` (knowledge workspace, ADR 0103). */
  knowledgeWorkspace?: boolean;
  /** Host exposes `knowledge/documents/*` and `knowledge/document/read` (stage 2). */
  knowledgeDocuments?: boolean;
  /**
   * OS family of the Host process (`process.platform`). Shells use this for
   * Host-path placeholders and joins — never the client OS.
   */
  platform?: HostOsFamily;
  /** Filesystem path style on the Host. Derived from `platform`. */
  pathStyle?: HostPathStyle;
  /** Host home directory. Used as the folder-picker start path. */
  homeDirectory?: string;
  /** Host accepts `host/list-dir` for the workspace folder picker. */
  hostListDir?: boolean;
  /** Host accepts exclusive file/folder creation from the workspace picker. */
  hostCreateEntry?: boolean;
  /** ADR 0102: Host runs the terminal shell for this connection (`tui/open`). Absent on older Hosts. */
  embeddedTui?: boolean;
  /** ADR 0106: official optional feature module availability projected for remote clients. */
  health?: boolean;
  creative?: boolean;
  browser?: boolean;
  personalization?: boolean;
  automation?: boolean;
  agentBackends?: boolean;
  /** Effective official module IDs currently active on this Host (intersected with connection access). */
  effectiveModules?: readonly import('../modules/feature-modules.js').FeatureModuleId[];
};

/** Host 返回的握手确认帧，携带实例 ID、当前事件序号、能力摘要、一次性配对凭据（仅首次配对返回）与最新连接地址。 */
export type HostHello = {
  type: 'host/hello';
  protocolVersion: HostProtocolVersion;
  hostInstanceId: string;
  currentSeq: number;
  authRequired: boolean;
  authenticated: boolean;
  capabilities: RemoteCapabilitySummary;
  /** Opaque Host build/revision for shell compatibility diagnostics. */
  hostBuildId?: string;
  /** When set, shells older than this should not keep auto-retrying. */
  minClientVersion?: string;
  /** Host-issued principal for a paired connection. */
  deviceId?: string;
  /** Returned only immediately after pairing enrollment. Never log this field. */
  deviceSecret?: string;
  /** ADR 0101: current relay/direct addresses and ids; refreshes the shell's host book. */
  endpoints?: HostEndpointsData;
};

/** Host 发给客户端的连接地址更新推送（如中继服务器地址或中继用户变更时刷新客户端本地地址簿）。 */
/** ADR 0101: Host → client when its addresses or relay user change. */
export type HostEndpointsFrame = {
  type: 'host/endpoints';
  endpoints: HostEndpointsData;
};

/** 远程客户端获取的 Host 运行状态摘要（含无仓库通用工作区的逻辑 ID `generalWorkspaceProjectId`）。 */
export type RemoteHostStatusData = {
  hostInstanceId: string;
  protocolVersion: HostProtocolVersion;
  mode: HostMode;
  ready: boolean;
  mock: boolean;
  activeSessionCount: number;
  capabilities: RemoteCapabilitySummary;
  /**
   * Opaque locator for the built-in No Repo workspace. Path stays Host-private,
   * so remote clients open and create in that folder by id.
   */
  generalWorkspaceProjectId?: string;
};

/** 远程项目摘要，以逻辑 `projectId` 标识，并附带 Git worktree 归组与分支信息。 */
export type RemoteProjectSummary = {
  projectId: string;
  displayName: string;
  /**
   * Host filesystem root. Remote shells need this for copy-absolute-path /
   * reveal; command addressing still accepts `projectId` via bindProjectLocator.
   */
  path?: string;
  trust?: 'trusted' | 'untrusted' | 'unknown';
  lastOpenedAt?: string;
  /** Opaque shared-repo id. Same for worktrees of one git repository. */
  gitRepositoryId?: string;
  isPrimaryWorktree?: boolean;
  currentBranch?: string;
  /** Git checkout root on the Host. Same for a subdirectory of one checkout. */
  gitRootPath?: string;
  /** Path is the checkout root or a symlink to it; same-root aliases fold in the sidebar. */
  isCheckoutRoot?: boolean;
  workspaceAvailability?: 'missing';
};

/** 远程会话归属类型：`general`（无仓库工作区）、`project`（具体项目）或 `unknown`。 */
export type RemoteSessionScopeKind = 'general' | 'project' | 'unknown';

/** 远程安全的会话列表项（不暴露宿主机绝对路径或适配器私有配置）。 */
export type RemoteSessionSummary = {
  sessionId: string;
  /** Durable agent identity only; native bindings and adapter options stay on the Host. */
  backend?: Pick<import('../agent/agent-backend.js').SessionBackendBinding, 'agentId'>;
  name?: string;
  scope: RemoteSessionScopeKind;
  /** Opaque id from `project/list`. Present when `scope` is `project`. */
  projectId?: string;
  kind?: string;
  updatedAt?: string;
  messageCount?: number;
  lastPreview?: string;
  pinned?: boolean;
  archived?: boolean;
  /** Knowledge bases mounted on this session; omitted when none are mounted. */
  knowledgeBaseIds?: string[];
  parentSessionId?: string;
  subagentStatus?: 'running' | 'done' | 'failed' | 'cancelled';
  task?: string;
  subagentRole?: string;
  subagentModel?: ModelRef;
  /** Last composer model of this session, so a remote shell shows the same picker as Desktop. */
  model?: ModelRef;
  thinkingLevel?: string;
  /** Remote-safe storage residency. Host pack paths are never included. */
  storage?: import('../session/session-storage.js').RemoteSessionStorageInfo;
};

/** 远程会话列表返回结果，包含截断前的总条数 `totalCount` 与截断标记 `truncated`。 */
export type RemoteSessionListData = {
  sessions: RemoteSessionSummary[];
  /** Filtered, ordered count before truncation. */
  totalCount: number;
  /** True when `sessions.length < totalCount`. */
  truncated: boolean;
};

/** 远程分页会话列表返回结果（复用通用分页结构）。 */
export type RemoteSessionListPageData = SessionListPageResult<RemoteSessionSummary>;

/** 远程消息中的单个工具调用记录（宿主机根路径已脱敏或缩略为文件名）。 */
export type RemoteTranscriptTool = {
  toolCallId: string;
  toolName: string;
  status: 'running' | 'done' | 'error';
  output: string;
  runId?: string;
  /**
   * Collapsed-row head fields. Host filesystem roots are redacted or reduced
   * to basenames; full tool output stays on `output`, not `presentation.output`.
   */
  presentation?: ToolPresentation;
};

/** 远程会话消息条目，附件路径统一改写为不透明的 `remote-asset:<id>` 引用，避免暴露宿主机路径。 */
export type RemoteTranscriptMessage = {
  id: string;
  role: AgentMessageRole;
  text: string;
  createdAt: string;
  status: 'streaming' | 'done' | 'error';
  runId?: string;
  startedAt?: string;
  endedAt?: string;
  outcome?: 'completed' | 'cancelled' | 'failed';
  terminalMessage?: string;
  /** Structured failure of a terminal assistant row: the error card's title and next step. */
  failure?: import('../agent/agent-failure.js').AgentFailure;
  thinking?: string;
  /** Immutable generation-time identity used by shells after history reload. */
  model?: ModelRef;
  tools?: RemoteTranscriptTool[];
  /**
   * Count kept for older clients / hydration size budgeting. Prefer
   * `attachments` (paths rewritten to `remote-asset:<id>`) for rendering.
   */
  attachmentCount?: number;
  /**
   * Media rows for transcript thumbs. Host absolute paths are rewritten to
   * opaque `remote-asset:<id>` refs; clients load bytes via `media/read`.
   */
  attachments?: MediaAttachmentRef[];
  instructionDelivery?: import('../session/session-transcript.js').SessionTranscriptMessage['instructionDelivery'];
};

/** 远程安全的媒体文件元信息（不含宿主机本地路径）。 */
/** Remote-safe media projection; Host filesystem paths never cross this boundary. */
export type RemoteMediaAsset = {
  id: string;
  mimeType: string;
  byteSize: number;
  name?: string;
  contentKind?: AttachmentContentKind;
  width?: number;
  height?: number;
};

/** 远程媒体保存接口的返回结果。 */
export type RemoteMediaSaveData = {
  asset: RemoteMediaAsset;
};

/** 远程拉取会话消息列表的返回结果。 */
export type RemoteSessionMessagesData = {
  sessionId: string;
  messages: RemoteTranscriptMessage[];
};

/** 远程消息分页元信息（含版本号、消息起止下标、字节大小与向前翻页游标 `olderCursor`）。 */
export type RemoteSessionTranscriptPageInfo = {
  turnSummaries?: import('../session/session-transcript-page.js').SessionTurnSummary[];
  revision: string;
  totalCount: number;
  startIndex: number;
  endIndex: number;
  /** See `SessionTranscriptPageInfo.userOrdinalStart`. */
  userOrdinalStart?: number;
  messageBytes: number;
  truncatedMessageIds?: string[];
  olderCursor?: string;
};

/** 远程消息分页返回结果：正常返回一页消息，或提示游标过期并给出最新 `currentRevision`。 */
export type RemoteSessionTranscriptPageData =
  | {
      status: 'page';
      messages: RemoteTranscriptMessage[];
      page: RemoteSessionTranscriptPageInfo;
    }
  | {
      status: 'stale-cursor';
      currentRevision: string;
    };

/** 远程会话大纲中的单条消息预览（如用于侧边目录快速跳转）。 */
export type RemoteSessionOutlineNode = {
  id: string;
  role: AgentMessageRole;
  preview: string;
  createdAt: string;
};

/** 远程恢复会话（`session/resume`）的返回结果，包含消息窗口、当前模型、编排方案与上下文占用快照。 */
export type RemoteSessionResumeData = {
  sessionId: string;
  live: boolean;
  messages: RemoteTranscriptMessage[];
  transcriptPage?: RemoteSessionTranscriptPageInfo;
  scope: RemoteSessionScopeKind;
  name?: string;
  model?: ModelRef;
  thinkingLevel?: string;
  /** Mirrors `SessionResumeData`: the conversation's own scheme; absent means freehand. */
  orchestrationSchemeId?: string;
  systemPromptPresetId?: string;
  delegationDisabled?: boolean;
  contextUsage?: import('../model/usage.js').ContextUsageSnapshot;
  contextSnapshot: import('../model/context-telemetry.js').SessionContextSnapshot;
  lastRequestUsage: import('../model/assistant-usage.js').AssistantUsageMeasurement | null;
  outline?: RemoteSessionOutlineNode[];
  /** Mirrors `SessionResumeData.nativeHistory`. */
  nativeHistory?: 'unsynced';
};

/** 客户端发给 Host 的命令请求帧，通过 `requestId` 匹配响应，写操作可附带 `idempotencyKey`。 */
export type HostCommandFrame = {
  type: 'command';
  requestId: string;
  command: HostCommand;
  idempotencyKey?: string;
};

/** 单条连接最多同时订阅实时推送的会话数（8 个，与桌面端 8 分屏工作区上限一致）。 */
/** One Desktop Conversation workspace may keep all eight visible panes live. */
export const LIVE_SUBSCRIPTION_MAX_SESSION_IDS = 8 as const;

/** 单条连接最多同时订阅 `job/log` 实时日志的任务数（16 个）。 */
/** Job log monitors are heavyweight per append; keep the opt-in list small. */
export const LIVE_JOB_LOG_MAX_IDS = 16 as const;

/** 客户端发给 Host 的订阅过滤更新帧，用递增的 `revision` 标识新旧顺序。 */
export type HostClientSubscriptionsFrame = {
  type: 'client/subscriptions';
  requestId: string;
  revision: number;
  subscriptions: HostClientSubscriptions;
};

/** Host 发给客户端的订阅生效确认帧：序号大于 `fenceSeq` 的推送将按新过滤集下发。 */
export type HostSubscriptionsAppliedFrame = {
  type: 'subscriptions/applied';
  requestId: string;
  revision: number;
  fenceSeq: number;
};

/** Host 发给客户端的命令响应帧。 */
export type HostResponseFrame = {
  type: 'response';
  requestId: string;
  response: HostResponse;
};

/** Host 发给客户端的单条有序推送事件帧（携带全局递增 `seq` 与唯一 `eventId`）。 */
export type HostPushFrame = {
  type: 'push';
  seq: number;
  eventId: string;
  push: HostPush;
};

/** 客户端断线重连后发给 Host 的增量事件补发请求帧（从 `sinceSeq` 之后开始补发）。 */
export type HostReplayFrame = {
  type: 'replay';
  requestId: string;
  sinceSeq: number;
};

/** Host 发给客户端的补发结束帧，告知实际补发的序号区间（`fromSeq`–`toSeq`）以及是否完整覆盖。 */
export type HostReplayDoneFrame = {
  type: 'replay/done';
  requestId: string;
  fromSeq: number;
  toSeq: number;
  currentSeq: number;
  complete: boolean;
};

/** Host 发给客户端的轻量状态快照帧（补发游标过旧或客户端主动请求时下发）。 */
export type HostSnapshotFrame = {
  type: 'snapshot';
  requestId?: string;
  reason: 'replay-too-old' | 'requested';
  currentSeq: number;
  status: RemoteHostStatusData;
};

/** 当断线时间过长无法增量补发时，用于全量替换客户端状态的有界快照（不含宿主机本地路径）。 */
/** Bounded, host-path-free state replacement used after replay continuity is lost. */
export type HostHydrationSnapshot = {
  snapshotId: string;
  hostInstanceId: string;
  snapshotSeq: number;
  status: RemoteHostStatusData;
  sessions: RemoteSessionSummary[];
  messagesBySession: Record<string, RemoteTranscriptMessage[]>;
  queuedTurnsBySession?: Record<string, QueuedTurnRecord[]>;
  pendingPermissions?: RemotePendingPermission[];
  truncatedSessionIds: string[];
};

/** 全量状态快照中携带的待处理权限请求，保留完整风险上下文（如外部 Agent 的可选项），以便新接入客户端正常审批。 */
export type RemotePendingPermission = {
  sessionId: string;
  requestId: string;
  action: string;
  detail: string;
  defaultDecision: PermissionDecision;
  /**
   * Structured risk facts, as on the live `permission/request` push. A shell
   * that joins late needs them for the same question: external-agent choices
   * (`backendOptions`) exist only here, and answering without one is refused.
   */
  context?: PermissionRequestContext;
  runId?: string;
};

/** Host 发给客户端的全量状态恢复帧（触发原因：补发游标过旧、Host 实例重启或客户端主动请求）。 */
export type HostHydrationFrame = {
  type: 'hydration';
  reason: 'replay-too-old' | 'host-instance-changed' | 'requested';
  snapshot: HostHydrationSnapshot;
};

/** 通信协议层错误码（如 `protocol-mismatch` 版本不匹配、`not-authenticated` 未鉴权），区别于业务命令报错。 */
export type HostWireErrorCode =
  | 'bad-message'
  | 'protocol-mismatch'
  | 'authentication-required'
  | 'not-authenticated'
  | 'command-not-allowed'
  | 'request-failed'
  | 'replay-failed';

/**
 * Host 拒绝 `client/hello` 握手的结构化原因码（如 `pairing-token-invalid`、`device-credential-revoked`），
 * 客户端直接按原因码映射本地化提示，不解析英文报错原文。
 */
/**
 * Why the Host turned a hello away. `message` stays Host-authored English for
 * logs; shells localize from this so the wording is not part of the protocol.
 */
export const HOST_HELLO_REJECT_REASONS = [
  'protocol-mismatch',
  'client-version-too-old',
  'multiple-admission-keys',
  'access-token-required',
  'pairing-required',
  'pairing-disabled',
  'pairing-token-invalid',
  'device-capacity-full',
  'device-credential-revoked',
  'authentication-failed',
  /** ADR 0101: this listener only accepts the end-to-end channel now. */
  'secure-channel-required',
] as const;

/** Host 握手拒绝原因码联合类型。 */
export type HostHelloRejectReason = (typeof HOST_HELLO_REJECT_REASONS)[number];

/** 校验输入是否为已知的握手拒绝原因码（{@link HostHelloRejectReason}）。 */
export function isHostHelloRejectReason(value: unknown): value is HostHelloRejectReason {
  return (
    typeof value === 'string' && (HOST_HELLO_REJECT_REASONS as readonly string[]).includes(value)
  );
}

/** Host 发给客户端的协议级错误帧，握手被拒时附带结构化 `reason`。 */
export type HostErrorFrame = {
  type: 'error';
  requestId?: string;
  code: HostWireErrorCode;
  message: string;
  /** Present on hello rejections from Hosts that classify them. */
  reason?: HostHelloRejectReason;
};

/** 客户端与 Host 之间收发的全部协议帧类型集合。 */
export type HostWireMessage =
  | HostClientHello
  | HostHello
  | HostEndpointsFrame
  | HostCommandFrame
  | HostResponseFrame
  | HostPushFrame
  | HostPushBatchFrame
  | HostReplayFrame
  | HostReplayDoneFrame
  | HostSnapshotFrame
  | HostHydrationFrame
  | HostErrorFrame
  | HostClientSubscriptionsFrame
  | HostSubscriptionsAppliedFrame
  | ClientToolRequestFrame
  | ClientToolResultFrame
  | ClientToolCancelFrame
  | ClientToolCapabilitiesFrame;

/**
 * 仅允许客户端发给 Host 的出站帧集合（如命令、补发请求、订阅更新），
 * 在类型层排除 Host 下行指令帧，防止客户端误发。
 */
/**
 * Frames a client transport may send. Host-to-client request/cancel are
 * intentionally absent so the client outbound API cannot express them.
 */
export type HostClientOutboundFrame =
  | HostCommandFrame
  | HostReplayFrame
  | HostClientSubscriptionsFrame
  | ClientToolResultFrame
  | ClientToolCapabilitiesFrame;
