/**
 * @module desktop-content-unit
 * 桌面端可回收内容单元（子 WebView）的跨层数据结构与状态校验工具。
 * Host 负责对话历史、Run、Job 和权限；Desktop 原生层负责子 WebView 的创建、卸载放行、进程退出核验与崩溃检测。
 * 本模块无运行时依赖，提供共享状态流转检查与过期回调过滤。
 */
/**
 * Cross-layer wire contract for Desktop recyclable content units (Phase 2+).
 *
 * Host remains the authority for transcript history, runs, jobs, and
 * permissions. Native Desktop owns physical child WebView creation, final
 * teardown authorization, process retirement receipts, and termination
 * detection. This leaf module defines the shared data shapes and pure
 * validation helpers with zero runtime dependencies.
 */

/** 可回收内容单元承载的界面类型：对话流 `transcript`、内置浏览器 `browser`、Artifact 预览 `artifact` 或终端 `terminal`。 */
/** Which product surface kind a recyclable content unit hosts. */
export type ContentUnitKind = 'transcript' | 'browser' | 'artifact' | 'terminal';

/** 单个物理内容单元的生命周期状态（如 `visible`、`paused`、`releasing`、`released`、`restoring`、`failed`）。 */
/** Authoritative lifecycle state of one physical content unit. */
export type ContentUnitLifecycleState =
  | 'visible'
  | 'paused'
  | 'releasing'
  | 'released'
  | 'restoring'
  | 'failed';

/** 阻止内容单元当前被回收卸载的原因（如正在显示 `visible`、输入法组字 `ime-composing`、有未落盘草稿 `draft-writing`、活跃终端 `active-pty`）。 */
/** Machine-readable reasons why a content unit cannot be torn down right now. */
export type ContentUnitProtectionReason =
  | 'visible'
  | 'focused'
  | 'active-input'
  | 'ime-composing'
  | 'draft-writing'
  | 'draft-unpersistable'
  | 'attachment-unrecoverable'
  | 'active-run-confirmation'
  | 'recording'
  | 'active-pty'
  | 'restoring'
  | 'shared-webcontent-protected';

/** 子 WebView 在宿主原生窗口坐标系内的逻辑矩形边界。 */
/** Logical bounds of a child WebView inside its host native window. */
export type ContentUnitBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** 随版本化恢复检查点持久化保存的阅读滚动锚点。 */
/** Stored reading position included in a versioned recovery checkpoint. */
export type ContentUnitReadingAnchor = {
  /** 是否处于紧跟消息流尾部自动滚动模式。 */
  followTail: boolean;
  /** 当前锚定消息 ID（无锚点时为 `null`）。 */
  messageId: string | null;
  /** 相对锚点消息顶部的像素偏移量。 */
  offsetPx: number;
};

/** 内容单元恢复检查点的当前结构版本号（`1`）。 */
export const CONTENT_UNIT_CHECKPOINT_VERSION = 1 as const;

/**
 * 工作台在内容单元获准卸载前提交的恢复检查点（按本机 Host 实例与分区隔离）。
 * 只有 `draftsDurable` 为 `true` 且原生层核对 `checkpointId` 一致时，才允许卸载回收。
 */
/**
 * Versioned recovery checkpoint committed by the workbench before a content
 * unit can be eligible for teardown. Partitioned by device-local host identity.
 */
export type ContentUnitCheckpoint = {
  version: typeof CONTENT_UNIT_CHECKPOINT_VERSION;
  /** Monotonic or unique identifier matched by native final authorization. */
  checkpointId: string;
  unitId: string;
  kind: ContentUnitKind;
  hostInstanceId: string;
  partitionId: string;
  sessionId: string;
  branchHeadId?: string;
  readingAnchor: ContentUnitReadingAnchor;
  expandedMessageIds?: string[];
  /** Subscription revision & fenceSeq acknowledged by the single writer. */
  subscriptionRevision?: number;
  subscriptionFenceSeq?: number;
  /** True only when composer drafts in this partition are confirmed durable. */
  draftsDurable: boolean;
  committedAtMs: number;
};

/** 原生层卸载内容单元后的最终结果（如成功回收 `retired`、被保护拒绝 `protected`、进程退出超时 `exit-timeout`）。 */
/** Terminal outcome of a native teardown request for a content unit. */
export type ContentUnitTeardownOutcome =
  | 'retired'
  | 'cancelled'
  | 'protected'
  | 'cooldown'
  | 'shared-process-kept'
  | 'exit-timeout'
  | 'error';

/** 卸载某个实例版本（`generation`）内容单元后的原生回执，包含系统级 `(pid, startClock)` 进程退出核验结果。 */
/** Joint native receipt for tearing down an active content unit generation. */
export type ContentUnitTeardownReceipt = {
  unitId: string;
  generation: number;
  checkpointId?: string;
  requestedAtMs: number;
  unmountedAtMs?: number;
  webviewClosedAtMs?: number;
  wkCloseInvoked: boolean;
  processCacheCleared: boolean;
  oldPid?: number;
  oldStartClock?: string;
  oldFootprintBytes?: number;
  /** True iff OS-level (pid, startClock) verification confirmed process exit. */
  oldProcessExited: boolean;
  oldProcessExitedAtMs?: number;
  outcome: ContentUnitTeardownOutcome;
  protectionReasons: ContentUnitProtectionReason[];
  reason?: string;
};

/** 重建并恢复内容单元后的最终结果（如就绪 `ready`、离线缓存展示 `offline-projection`、超时 `timeout`）。 */
/** Terminal outcome of recreating and restoring a content unit generation. */
export type ContentUnitRestoreOutcome = 'ready' | 'offline-projection' | 'timeout' | 'error';

/** 记录内容单元重建、首帧渲染与 Host 订阅追平进度的恢复回执。 */
/** Joint receipt tracking recreation, first meaningful frame, and Host catch-up. */
export type ContentUnitRestoreReceipt = {
  unitId: string;
  generation: number;
  checkpointId: string;
  requestedAtMs: number;
  webviewCreatedAtMs?: number;
  firstMeaningfulFrameAtMs?: number;
  hostCaughtUpAtMs?: number;
  newPid?: number;
  newStartClock?: string;
  subscriptionRevision?: number;
  subscriptionFenceSeq?: number;
  outcome: ContentUnitRestoreOutcome;
  reason?: string;
};

/** WebKit 终止内容单元 WebContent 进程（或故障注入触发）时由原生层发出的异常终止通知。 */
/** Native notice emitted when WebKit terminates a content unit's WebContent process. */
export type ContentUnitTerminationNotice = {
  unitId: string;
  generation: number;
  webviewLabel: string;
  pid?: number;
  startClock?: string;
  detectedAtMs: number;
  reason: 'webcontent-terminated' | 'fault-injected';
};

/** 原生诊断环形缓冲区记录的轻量生命周期事件（不带业务正文，如 `mount`、`release-retired`、`terminated`），用于排查 WebView 卡死或异常回收。 */
/** Payload-free native diagnostic ring entry retained when a WebView stalls. */
export type ContentUnitDiagnosticEvent = {
  seq: number;
  timestampMs: number;
  unitId: string;
  generation: number;
  action:
    | 'mount'
    | 'bounds'
    | 'protection'
    | 'release-requested'
    | 'release-denied'
    | 'release-retired'
    | 'release-timeout'
    | 'recreate'
    | 'restore-ready'
    | 'terminated'
    | 'shutdown-close';
  detail: string;
};

/** `content_unit_snapshot` 原生命令返回的完整诊断与测试快照。 */
/** Snapshot returned by `content_unit_snapshot` for diagnostics and tests. */
export type ContentUnitNativeSnapshot = {
  unitId: string;
  kind: ContentUnitKind;
  state: ContentUnitLifecycleState;
  generation: number;
  activeWebviewLabel?: string;
  activePid?: number;
  activeStartClock?: string;
  activeFootprintBytes?: number;
  committedCheckpointId?: string;
  protectionReasons: ContentUnitProtectionReason[];
  cooldownUntilMs?: number;
  consecutiveFailures: number;
  lastTeardown?: ContentUnitTeardownReceipt;
  lastRestore?: ContentUnitRestoreReceipt;
  recentEvents: ContentUnitDiagnosticEvent[];
};

const ALLOWED_TRANSITIONS: Readonly<
  Record<ContentUnitLifecycleState, readonly ContentUnitLifecycleState[]>
> = {
  visible: ['paused', 'releasing', 'restoring', 'failed'],
  paused: ['visible', 'releasing', 'failed'],
  releasing: ['released', 'visible', 'paused', 'failed'],
  released: ['restoring', 'failed'],
  restoring: ['visible', 'released', 'failed'],
  failed: ['restoring', 'released', 'visible'],
};

/** 检查状态切换 `current -> next` 是否在允许的状态流转表内（相同状态保持不变恒返回 `true`）。 */
/** True when `next` is a legal lifecycle transition from `current`. */
export function canTransitionContentUnit(
  current: ContentUnitLifecycleState,
  next: ContentUnitLifecycleState,
): boolean {
  if (current === next) return true;
  return ALLOWED_TRANSITIONS[current].includes(next);
}

/** 判断内容单元当前是否存在任何阻止回收卸载的保护原因。 */
/** True when any protection reason currently blocks tearing down this content unit. */
export function isContentUnitProtected(
  reasons: readonly ContentUnitProtectionReason[],
): boolean {
  return reasons.length > 0;
}

/**
 * 过期回调过滤：判断异步回调是否来自旧的视图版本（`generation`）、旧 Host 实例或旧会话。
 * 返回 `true` 时调用方应丢弃该回调，避免覆盖新恢复的内容单元状态。
 */
/**
 * Generation fence helper: callbacks arriving from an older view generation or
 * from a previous Host instance must be ignored so stale responses cannot
 * overwrite a newly restored unit.
 */
export function isStaleContentUnitCallback(args: {
  expectedGeneration: number;
  callbackGeneration: number;
  expectedHostInstanceId?: string;
  callbackHostInstanceId?: string;
  expectedSessionId?: string;
  callbackSessionId?: string;
}): boolean {
  if (args.callbackGeneration !== args.expectedGeneration) {
    return true;
  }
  if (
    args.expectedHostInstanceId !== undefined &&
    args.callbackHostInstanceId !== undefined &&
    args.callbackHostInstanceId !== args.expectedHostInstanceId
  ) {
    return true;
  }
  if (
    args.expectedSessionId !== undefined &&
    args.callbackSessionId !== undefined &&
    args.callbackSessionId !== args.expectedSessionId
  ) {
    return true;
  }
  return false;
}

/** 在下发原生子 WebView 定位前校验逻辑边界是否为有限数值且宽高至少为 1px。 */
/** Validate logical bounds before dispatching to native child-WebView positioning. */
export function isValidContentUnitBounds(bounds: ContentUnitBounds): boolean {
  return (
    Number.isFinite(bounds.x) &&
    Number.isFinite(bounds.y) &&
    Number.isFinite(bounds.width) &&
    Number.isFinite(bounds.height) &&
    bounds.width >= 1 &&
    bounds.height >= 1
  );
}
