/**
 * @module ipc-host-push
 * Host 主动发往客户端的下行推送消息与序号定义（ADR 0027）。
 * 覆盖 Agent 事件流、会话列表/命名/分支/消息增量、设置与权限、Plan/Subagent/Job/Run 状态、
 * PTY 终端输出、浏览器画面与事件、扩展 UI、Walkthrough、知识库与闪卡变更，以及批量推送帧。
 *
 * Host → client push variants and sequencing.
 */

import type {
  AgentEvent,
  AgentEventEnvelope,
  HostMode,
  PermissionDecision,
  SessionSummary,
} from '../host/host.js';
import type {
  ExtensionUiKind,
  ExtensionUiNoticeLevel,
  ExtensionUiSurfaceSnapshot,
} from '../extensions/extension-ui.js';
import type {
  BrowserControllerPush,
  BrowserFramePush,
  BrowserStatePush,
  WebElementPickResult,
} from '../browser/browser.js';
import type { ContextSummaryPush } from '../model/model-context.js';
import type { SessionContextSnapshot } from '../model/context-telemetry.js';
import type { ExtensionDeploymentRecord, ExtensionSummary } from '../extensions/extensions.js';
import type { MarketplaceCapabilityKind } from '../extensions/marketplace.js';
import type { SessionPlan } from '../run/plan.js';
import type { PlanExecutionState } from '../run/plan-execution.js';
import type {
  SubagentBatchProjection,
  SubagentInvocation,
  SubagentTaskResult,
} from '../subagent/subagent-orchestration.js';
import type { SubagentResultSummary } from '../subagent/subagent-result.js';
import type { TurnChangeOperationProgress, TurnChangeSummary } from '../session/turn-change.js';
import type { SessionTodoList } from '../config/automation.js';
import type { GenerationJob, IngestionJob } from '../knowledge/doc-rag-v2.js';
import type { PetRuntimeSnapshot } from '../config/pet.js';
import type { WalkthroughArtifact } from '../run/walkthrough-artifact.js';
import type { JobHostPush } from '../run/job.js';
import type { RunHostPush } from '../run/run.js';
import type { QueuedTurnRecord } from '../session/queued-turn.js';
import type { RunInterventionRecord } from '../run/run-intervention.js';
import type { SessionRuntimeStatus } from '../session/session-runtime.js';
import type { SubscriptionAuthPush } from '../model/subscription-oauth.js';
import type { LiveOwnerActionPush, LiveUpdatedPush } from '../live/voice-live.js';
import type { FlashcardStudyChangedPush } from '../knowledge/flashcard-study-events.js';
import type { KnowledgeBasesChangedPush } from '../knowledge/knowledge-base.js';
import type { AgentCliOwnership } from '../agent/agent-cli.js';
import type {
  BackendUserInputRequestPush,
  BackendUserInputSettledPush,
} from '../agent/backend-user-input-host.js';

/**
 * 传输层推送排序与去重字段（ADR 0027）。
 * 连接启用有序通道时由 Host 附加在每条推送上；通过交叉类型与 `HostPushVariant` 合并，
 * 保持按 `type` 字段收窄类型的写法不变，旧客户端可直接忽略这些可选字段。
 *
 * ADR 0027: transport-level sequencing fields attached to every push when a
 * sequenced sink is attached. Optional on every variant; existing consumers
 * ignore them. Applied via intersection below so the discriminated union on
 * `type` stays intact.
 */
export type HostPushSequencing = {
  /**
   * Host 进程内递增的全局序号（非按会话独立编号），用于 `host/replay` 断线补发。
   * Monotonic per host process, not per session. Used for `host/replay`.
   */
  seq?: number;
  /**
   * 传输层事件唯一 ID，用于客户端去重（区别于 `AgentEventEnvelope.eventId`）。
   * Stable id for idempotent delivery (distinct from AgentEventEnvelope.eventId).
   */
  eventId?: string;
};

/**
 * Host 下行推送的所有业务消息类型（不含传输层序号字段）。
 * 按 `type` 区分来源，如 `event` 承载对话/工具事件，`session/index-updated` 通知会话列表变化，`permission/request` 触发权限审批弹窗。
 */
export type HostPushVariant =
  | { type: 'event'; sessionId: string; event: AgentEvent; envelope?: AgentEventEnvelope }
  | {
      type: 'session/name-updated';
      sessionId: string;
      name: string;
      nameSource: 'text' | 'llm' | 'user';
    }
  | {
      type: 'session/index-updated';
      op: 'created' | 'pinned' | 'unpinned' | 'archived' | 'unarchived' | 'deleted' | 'updated';
      sessionId: string;
      session?: import('../host/host.js').SessionSummary;
    }
  | {
      type: 'settings/updated';
      revision: string;
      runtimeRevision: string;
      changedDomains: import('../config/settings.js').SettingsDomain[];
    }
  | { type: 'plan/updated'; sessionId: string; plan: SessionPlan | null }
  | { type: 'plan/execution-updated'; state: PlanExecutionState }
  | {
      type: 'subagent/updated';
      parentSessionId: string;
      child: SessionSummary;
    }
  | {
      type: 'subagent/invocation-updated';
      parentSessionId: string;
      invocation: SubagentInvocation;
    }
  | { type: 'subagent/merged'; parentSessionId: string; childSessionId: string; messageId: string }
  | {
      type: 'subagent/batch-updated';
      runId: string;
      parentSessionId: string;
      result: SubagentBatchProjection;
    }
  | {
      type: 'subagent/task-updated';
      runId: string;
      parentSessionId: string;
      result: SubagentTaskResult;
    }
  | {
      type: 'subagent/result-updated';
      parentSessionId: string;
      result: SubagentResultSummary;
    }
  | {
      type: 'turn-changes/updated';
      workspaceId: string;
      changeSetId: string;
      revision: number;
      summary: TurnChangeSummary;
    }
  | {
      type: 'turn-changes/operation-updated';
      workspaceId: string;
      operationId: string;
      changeSetId: string;
      /** While the operation writes files; absent at start and end. */
      progress?: TurnChangeOperationProgress;
    }
  | { type: 'workspace-files-updated'; workspaceId: string }
  | {
      type: 'subagent/stream';
      parentSessionId: string;
      childSessionId: string;
      event: AgentEvent;
      envelope?: AgentEventEnvelope;
    }
  | { type: 'session/runtime-updated'; status: SessionRuntimeStatus }
  | { type: 'session/context-updated'; sessionId: string; snapshot: SessionContextSnapshot }
  /** ADR 0055: the active leaf moved (branch prompt/switch/subtree delete). */
  | {
      type: 'session/branch-updated';
      sessionId: string;
      activeLeafMessageId: string | null;
      branchPointCount: number;
    }
  | {
      type: 'transcript/append';
      sessionId: string;
      message: import('../session/session-transcript.js').SessionTranscriptMessage;
    }
  | {
      type: 'reply-writer/updated';
      sessionId: string;
      messageId: string;
      status: 'started' | 'applied' | 'failed';
      model?: import('../host/host.js').ModelRef;
      language?: import('../prompts/reply-writer.js').ReplyWriterLanguage;
      /** `applied` only: worker draft, so a live bubble can toggle back to it. */
      sourceText?: string;
    }
  | {
      type: 'permission/request';
      sessionId: string;
      requestId: string;
      action: string;
      detail: string;
      defaultDecision: PermissionDecision;
      context?: import('../host/host.js').PermissionRequestContext;
      runId?: string;
    }
  | {
      type: 'permission/resolved';
      sessionId: string;
      requestId: string;
      decision: PermissionDecision;
      runId?: string;
    }
  | {
      type: 'host/status';
      mode: HostMode;
      ready: boolean;
      mock: boolean;
      /** Why the Host is down for good (local sidecar gave up restarting); absent otherwise. */
      reason?: string;
    }
  | { type: 'host/log'; level: 'info' | 'warn' | 'error'; message: string }
  | { type: 'pty/output'; ptyId: string; data: string; at: string; sequence?: number }
  | { type: 'pty/exit'; ptyId: string; exitCode?: number | null }
  /** Host-managed Desktop/native writer ownership for one product session. */
  | { type: 'agents/cli-ownership'; ownership: AgentCliOwnership }
  | BackendUserInputRequestPush
  | BackendUserInputSettledPush
  | { type: 'todo/updated'; sessionId: string; items: SessionTodoList['items'] }
  | { type: 'automation/cron_finished'; jobId: string; ok: boolean; message?: string }
  | {
      type: 'extension/ui_request';
      sessionId: string;
      requestId: string;
      kind: ExtensionUiKind;
      title: string;
      message?: string;
      options?: string[];
      placeholder?: string;
    }
  /** ADR 0080: full extension surface of one session; idempotent for every client. */
  | { type: 'extension/ui_surface'; snapshot: ExtensionUiSurfaceSnapshot }
  /** ADR 0080: one-shot `ctx.ui.notify` from an extension. Not state. */
  | {
      type: 'extension/ui_notice';
      sessionId: string;
      message: string;
      level: ExtensionUiNoticeLevel;
    }
  | { type: 'pet/state'; pet: PetRuntimeSnapshot }
  // width/height are CSS viewport px (screencast deviceWidth/Height or
  // Playwright viewportSize), not JPEG bitmap px. The panel maps clicks
  // against these values vs img.clientWidth — never img.naturalWidth.
  | BrowserFramePush
  | BrowserStatePush
  | { type: 'browser/picked'; sessionId?: string; result: WebElementPickResult }
  | {
      type: 'browser/console';
      sessionId?: string;
      level: 'log' | 'warning' | 'error';
      text: string;
      url: string;
      ts: number;
    }
  | {
      type: 'browser/network';
      sessionId?: string;
      method: string;
      url: string;
      status: number;
      resourceType: string;
      duration: number;
      ts: number;
    }
  | BrowserControllerPush
  | {
      type: 'walkthrough/updated';
      sessionId: string;
      artifact: WalkthroughArtifact;
    }
  | { type: 'extension/catalog-updated'; registryRevision: string; extensions: ExtensionSummary[] }
  | { type: 'extension/deployment-updated'; deployment: ExtensionDeploymentRecord }
  /**
   * Installed capability inventory changed. Carries only the new revision;
   * clients re-read `marketplace/installed-list`.
   */
  | {
      type: 'marketplace/inventory-updated';
      revision: string;
      changedKinds: MarketplaceCapabilityKind[];
    }
  | {
      /** ADR 0027: replay buffer drained for a sequenced sink. */
      type: 'host/replay-done';
      sinceSeq: number;
      /** Last seq emitted by this replay, or sinceSeq if nothing was buffered. */
      lastSeq?: number;
    }
  | ContextSummaryPush
  | JobHostPush
  | RunHostPush
  | { type: 'run/intervention-updated'; intervention: RunInterventionRecord }
  | { type: 'session/queued-turn-updated'; queuedTurn: QueuedTurnRecord }
  /** ADR 0082: backend-owned session options changed (models, mode, commands). */
  | {
      type: 'session/backend-updated';
      sessionId: string;
      options: import('../agent/agent-backend-capabilities.js').SessionBackendOptions;
    }
  /** ADR 0082: external agent availability changed. */
  | { type: 'agents/status-updated'; status: import('../agent/external-agent-status.js').ExternalAgentStatus }
  | { type: 'doccards/index-progress'; job: IngestionJob }
  | { type: 'doccards/index-terminal'; job: IngestionJob }
  | { type: 'doccards/generation-progress'; job: GenerationJob }
  | {
      type: 'doccards/generation-terminal';
      job: GenerationJob;
      sessionId?: string;
      cardIds?: string[];
    }
  | SubscriptionAuthPush
  | LiveUpdatedPush
  | LiveOwnerActionPush
  | FlashcardStudyChangedPush
  | KnowledgeBasesChangedPush
  /** Desktop→Host memory observability report relayed to attached shells. */
  | {
      type: 'desktop/memory-observability';
      snapshot: import('../artifact/desktop-memory.js').DesktopMemoryObservabilitySnapshot;
    }
  /** ADR 0106: official feature modules snapshot changed (e.g. toggle/install/uninstall). */
  | {
      type: 'modules/updated';
      snapshot: import('../modules/feature-modules.js').FeatureModuleSnapshot;
    };

/**
 * 完整的 Host 下行推送类型：业务推送消息加上可选的传输层序号和去重 ID（ADR 0027）。
 * ADR 0027: HostPush is the variant union plus optional transport sequencing.
 */
export type HostPush = HostPushVariant & HostPushSequencing;

/**
 * 批量推送帧中的单条有序推送项。
 * One canonical sequenced push inside a cursor batch.
 */
export type HostSequencedPush = {
  /** Host 全局递增序号（如 101、102）。 */
  seq: number;
  /** 推送唯一 ID，用于客户端去重。 */
  eventId: string;
  /** 实际推送内容。 */
  push: HostPush;
};

/**
 * 本地与远程 Host 传输共用的批量推送帧。
 * Additive bounded batch framing for local and remote Host transports.
 */
export type HostPushBatchFrame = {
  type: 'push/batch';
  /** 当前 Host 实例 ID；变化说明 Host 重启过，客户端需重新同步快照。 */
  hostInstanceId: string;
  /**
   * 接收端在应用本帧前应已消费到的序号游标。
   * Cursor the receiver must hold before applying this frame.
   */
  afterSeq: number;
  /**
   * 本次为该客户端扫描到的最大序号。
   * Highest canonical sequence examined for this client.
   */
  throughSeq: number;
  /**
   * 落在 `(afterSeq, throughSeq]` 区间内的有序推送列表。
   * Ordered subset in (afterSeq, throughSeq].
   */
  items: HostSequencedPush[];
};
