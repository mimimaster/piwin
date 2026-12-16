/**
 * Service bag for stateless/domain host command handlers.
 * HostRuntime fills this; handlers must not import HostRuntime.
 */
import type {
  AgentModeId,
  ExtensionUiSurfaceSnapshot,
  SessionUsageTotals,
  UsageRecord,
  HostPush,
  PermissionDecision,
  PermissionMode,
  PermissionRequestContext,
  SessionHandle,
  SessionTranscriptMessage,
  SubagentBatchRequest,
  SubagentBatchResult,
  SubagentTaskResult,
} from '@piwin/contracts';
import type { McpLifecycleManager } from '@piwin/mcp';
import type { SessionTodoStore } from '@piwin/automation';
import type { BrowserSession } from '@piwin/browser';
import type { ExtensionUiKind, ExtensionUiResponse } from '@piwin/agent-host';
import type {
  WalkthroughCommandContext,
  WalkthroughGenerationRegistry,
} from './walkthrough-commands.js';
import type { KnowledgeCommandContext } from './knowledge-commands.js';
import type { FlashcardStudyCommandContext } from './flashcard-study-commands.js';
import type { SubagentCommandContext } from './subagent-commands.js';
import type { WorkspaceWriteGate } from '../turn-changes/workspace-write-gate.js';
import type { TurnChangeRuntime } from '../turn-changes/runtime-wiring.js';

/**
 * Optional seam used by plan/execute to drive subagent-driven and inline
 * execution. HostRuntime provides it; mock/test contexts may omit it.
 */
export type PlanExecutionSeam = {
  /** Send a prompt to a session (parent inline/verify or child task). */
  promptSession: (
    sessionId: string,
    text: string,
    parentRunId?: string,
  ) => Promise<{ runId: string; finalAssistantMessageId: string }>;
  /** Abort a running session (used by plan/abort). */
  abortSession: (sessionId: string) => Promise<void>;
  /**
   * CE-SUB-ORCH: batch orchestration seam. All subagent-driven plan
   * execution routes through this (ADR 0030 Phase D).
   */
  runBatch: (request: SubagentBatchRequest, parentRunId?: string) => Promise<SubagentBatchResult>;
  /** Persist successful child summaries before parent verification. */
  mergeBatchSummaries?: (parentSessionId: string, results: SubagentTaskResult[]) => Promise<void>;
  /** RunRegistry parent for the plan execution. */
  startPlanRun?: (sessionId: string, planId: string) => { runId: string };
  finishPlanRun?: (
    runId: string,
    status: 'completed' | 'failed' | 'cancelled',
    error?: string,
  ) => void;
  cancelPlanRun?: (runId: string) => void;
};

export type HostCommandContext = {
  getPlanModeSwitchBlocker?: import('../plan-execution-selection.js').PlanModeSwitchBlocker;
  piwinRoot?: string;
  turnChangeRuntime?: TurnChangeRuntime | null;
  /** Test knob: undo/redo lock wait (default TURN_CHANGE_LOCK_WAIT_MS). */
  turnChangeLockWaitMs?: number;
  /** The caller's gesture key for this command (one click = one undo). */
  idempotencyKey?: string;
  push: (message: HostPush) => void;
  requireSession: (sessionId: string) => SessionHandle;
  /**
   * Validate a durable session without requiring a resident runtime handle.
   * Production HostRuntime provides this for media/save; small command tests
   * may omit it when they do not exercise session-backed commands.
   */
  requireDurableSession?: (sessionId: string) => Promise<void>;
  getMcpManager: () => McpLifecycleManager;
  /** Extensions compiled into the session's live runtime; undefined when not live. */
  getLoadedExtensions?: (
    sessionId: string,
  ) => import('../sessions/session-runtime-controller.js').LoadedExtensionRef[] | undefined;
  /** Content revisions any live or pending runtime generation still holds. */
  listLoadedExtensionRevisions?: () => ReadonlySet<string>;
  /** Single Host Job authority (process/* IPC adapts through this). */
  getJobController: () => import('@piwin/contracts').JobController;
  /** Browser session owned by HostRuntime; undefined when not started (ADR 0020). */
  getBrowserSession?: (sessionId?: string) => BrowserSession | undefined;
  /** Create the passive BrowserSession so panel start works before the first Pi session. */
  ensureBrowserSession?: (sessionId?: string) => Promise<BrowserSession>;
  todoStore?: SessionTodoStore | undefined;
  petStateStore?: import('../pet-state-store.js').PetStateStore | undefined;
  /** Stored health summaries and digest (ADR 0062 M2). */
  healthSummaries?: import('../health-summary-service.js').HealthSummaryService;
  runCronJob: (
    job: import('@piwin/contracts').CronJob,
  ) => Promise<{ ok: boolean; message?: string }>;
  pendingPermissions: Map<
    string,
    {
      resolve: (decision: PermissionDecision) => void;
      sessionId: string;
      runId?: string;
      projectPath?: string;
      action: string;
      detail: string;
      defaultDecision?: PermissionDecision;
      context?: PermissionRequestContext;
      sessionGrant?: import('../session-allowlist.js').SessionWorkspaceGrant;
    }
  >;
  pendingExtensionUi: Map<
    string,
    {
      resolve: (response: ExtensionUiResponse) => void;
      kind: ExtensionUiKind;
      sessionId: string;
    }
  >;
  /** Host pending native backend user-input (optional until external agents compose). */
  backendUserInputPending?: import('../backend-user-input-pending.js').BackendUserInputPendingController;
  /** ADR 0080: current extension surface snapshot of a session. */
  getExtensionUiSurface?: (sessionId: string) => ExtensionUiSurfaceSnapshot;
  /** Per-session transcript store (composer usage stats). */
  getSessionUsageTotals?: (sessionId: string) => Promise<SessionUsageTotals>;
  getBackendRequestUsage?: (from: string) => Promise<UsageRecord[]>;
  rememberProjectPermission: (
    sessionId: string,
    action: string,
    detail: string,
    scope?: 'project',
    projectPath?: string,
  ) => Promise<void>;
  /** ADR 0024 §4: record a session-scoped allow (in-memory, no persistence). */
  rememberSessionPermission: (
    sessionId: string,
    action: string,
    detail: string,
    grant?: import('../session-allowlist.js').SessionWorkspaceGrant,
  ) => void;
  /** Optional plan execution orchestration seam. */
  planExecution?: PlanExecutionSeam;
  /** Compact/truncate/delete/pack hold this; plan execute must not ACK while set. */
  isSessionBodyReserved?: (sessionId: string) => boolean;
  /** Lazy application services for notes, flashcards, and document cards. */
  knowledge?: KnowledgeCommandContext;
  /** Study-round commands. Separate from knowledge so handlers stay split. */
  flashcardStudy?: FlashcardStudyCommandContext;
  /** Durable subagent batch orchestration seam. */
  subagent?: SubagentCommandContext;
  /**
   * Per-session permission mode overrides set by agent mode (Plan/Ask).
   * When a session has an entry, the parent-owned bash/file registrations use it instead
   * of the static session-level permission mode.
   */
  sessionPermissionOverrides: Map<string, PermissionMode>;
  /** Set a per-session permission mode override (agent mode Plan/Ask floor). */
  setSessionPermissionOverride: (sessionId: string, mode: PermissionMode) => void;
  /** Clear a per-session permission mode override. */
  clearSessionPermissionOverride: (sessionId: string) => void;
  /** Injected Host-owned subscription OAuth service (tests + HostRuntime). */
  subscriptionAuth?: import('../subscription-auth-service.js').SubscriptionAuthService;
  /** Injected Host-owned subscription Quota service (tests + HostRuntime). */
  subscriptionQuota?: import('../subscription-quota-service.js').SubscriptionQuotaService;
  /** pairedDeviceId ?? stable clientId. */
  devicePrincipalId?: string;
  /** Remote Hosts force Codex device-code (no Host loopback). */
  /** Cancel Runs compiled to a subscription provider before logout. */
  cancelRunsForProvider?: (providerId: string) => Promise<void>;
  /** Exclusive in-process workspace write lock for git mutations. */
  workspaceWriteGate?: WorkspaceWriteGate;
  /** Snapshot of official feature module installation/enabled states (ADR 0106). */
  getFeatureModuleSnapshot?: () => import('@piwin/contracts').FeatureModuleSnapshot;
  /**
   * Optional walkthrough service bag (spec §11.1). Provided by HostRuntime for
   * both SDK and RPC adapters; mock/test contexts may omit it.
   */
  walkthrough?: {
    context: WalkthroughCommandContext;
    registry: WalkthroughGenerationRegistry;
  };
};
