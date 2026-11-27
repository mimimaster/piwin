/**
 * Cross-layer wire contract for Desktop recyclable content units (Phase 2+).
 *
 * Host remains the authority for transcript history, runs, jobs, and
 * permissions. Native Desktop owns physical child WebView creation, final
 * teardown authorization, process retirement receipts, and termination
 * detection. This leaf module defines the shared data shapes and pure
 * validation helpers with zero runtime dependencies.
 */

/** Which product surface kind a recyclable content unit hosts. */
export type ContentUnitKind = 'transcript' | 'browser' | 'artifact' | 'terminal';

/** Authoritative lifecycle state of one physical content unit. */
export type ContentUnitLifecycleState =
  | 'visible'
  | 'paused'
  | 'releasing'
  | 'released'
  | 'restoring'
  | 'failed';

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

/** Logical bounds of a child WebView inside its host native window. */
export type ContentUnitBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** Stored reading position included in a versioned recovery checkpoint. */
export type ContentUnitReadingAnchor = {
  followTail: boolean;
  messageId: string | null;
  offsetPx: number;
};

export const CONTENT_UNIT_CHECKPOINT_VERSION = 1 as const;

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

/** Terminal outcome of a native teardown request for a content unit. */
export type ContentUnitTeardownOutcome =
  | 'retired'
  | 'cancelled'
  | 'protected'
  | 'cooldown'
  | 'shared-process-kept'
  | 'exit-timeout'
  | 'error';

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

/** Terminal outcome of recreating and restoring a content unit generation. */
export type ContentUnitRestoreOutcome = 'ready' | 'offline-projection' | 'timeout' | 'error';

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

/** True when `next` is a legal lifecycle transition from `current`. */
export function canTransitionContentUnit(
  current: ContentUnitLifecycleState,
  next: ContentUnitLifecycleState,
): boolean {
  if (current === next) return true;
  return ALLOWED_TRANSITIONS[current].includes(next);
}

/** True when any protection reason currently blocks tearing down this content unit. */
export function isContentUnitProtected(
  reasons: readonly ContentUnitProtectionReason[],
): boolean {
  return reasons.length > 0;
}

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
