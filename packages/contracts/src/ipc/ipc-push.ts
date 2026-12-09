/**
 * @module ipc-push
 * Host 主动发往客户端的下行推送消息与传输层序号定义（ADR 0027）。
 * 供 `ipc-envelope.ts` 等模块引用，按 `type` 字段区分各类推送（如 `event`、`session/index-updated`、`permission/request`），并附带可选 `seq`/`eventId`。
 */

import type { SessionTodoList } from '../config/automation.js';
import type {
  BrowserControllerPush,
  BrowserFramePush,
  BrowserStatePush,
  WebElementPickResult,
} from '../browser/browser.js';
import type { GenerationJob, IngestionJob } from '../knowledge/doc-rag-v2.js';
import type { ExtensionUiKind } from '../extensions/extension-ui.js';
import type { ExtensionDeploymentRecord, ExtensionSummary } from '../extensions/extensions.js';
import type { MarketplaceCapabilityKind } from '../extensions/marketplace.js';
import type {
  AgentEvent,
  AgentEventEnvelope,
  HostMode,
  PermissionDecision,
  SessionSummary,
} from '../host/host.js';
import type { JobHostPush } from '../run/job.js';
import type { ContextSummaryPush } from '../model/model-context.js';
import type { PetRuntimeSnapshot } from '../config/pet.js';
import type { SessionPlan } from '../run/plan.js';
import type { PlanExecutionState } from '../run/plan-execution.js';
import type { QueuedTurnRecord } from '../session/queued-turn.js';
import type { RunHostPush } from '../run/run.js';
import type { RunInterventionRecord } from '../run/run-intervention.js';
import type { SessionRuntimeStatus } from '../session/session-runtime.js';
import type {
  SubagentBatchProjection,
  SubagentInvocation,
  SubagentTaskResult,
} from '../subagent/subagent-orchestration.js';
import type { SubagentResultSummary } from '../subagent/subagent-result.js';
import type { SubscriptionAuthPush } from '../model/subscription-oauth.js';
import type { TurnChangeSummary } from '../session/turn-change.js';
import type { LiveOwnerActionPush, LiveUpdatedPush } from '../live/voice-live.js';
import type { WalkthroughArtifact } from '../run/walkthrough-artifact.js';

/**
 * 传输层推送排序与去重字段（ADR 0027）。
 * 连接启用有序通道时由 Host 附加在每条推送上；通过交叉类型附加，保持按 `type` 收窄类型的写法不变。
 *
 * ADR 0027: transport-level sequencing fields attached to every push when a
 * sequenced sink is attached. Optional on every variant; existing consumers
 * ignore them. Applied via intersection below so the discriminated union on
 * `type` stays intact.
 */
export type HostPushSequencing = {
  /**
   * Host 进程内递增的全局序号（非按会话独立编号），供 `host/replay` 断线补发使用。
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
 * 涵盖 Agent 事件流、会话列表/命名/分支/消息增量、设置、Plan、Subagent、权限审批、PTY、浏览器、扩展与 Job/Run 状态推送。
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
  | { type: 'pty/output'; ptyId: string; data: string; at: string }
  | { type: 'pty/exit'; ptyId: string; exitCode?: number | null }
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
  | {
      type: 'desktop/memory-observability';
      snapshot: import('../artifact/desktop-memory.js').DesktopMemoryObservabilitySnapshot;
    };

/**
 * 完整的 Host 下行推送类型：业务推送消息加上可选的传输层序号和去重 ID（ADR 0027）。
 * ADR 0027: HostPush is the variant union plus optional transport sequencing.
 */
export type HostPush = HostPushVariant & HostPushSequencing;
