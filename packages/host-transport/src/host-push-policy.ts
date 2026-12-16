import type { AgentEvent, HostPushVariant } from '@piwin/contracts';

/** Collision-safe identity for one append, projection, or barrier scope. */
export type HostDeliveryKey = readonly [namespace: string, ...parts: string[]];

export type HostPushPolicy =
  | {
      kind: 'control';
      barrierKeys: HostDeliveryKey[];
      runBarrierId?: string;
      journal?: false;
    }
  | {
      kind: 'append';
      key: HostDeliveryKey;
      runId?: string;
      journal?: false;
    }
  | {
      kind: 'projection';
      key: HostDeliveryKey;
      runId?: string;
      journal?: false;
    }
  | {
      kind: 'diagnostic';
      key: HostDeliveryKey;
      journal?: false;
    };

/** Classify a semantic push before it reaches any transport. */
export function classifyHostPush(push: HostPushVariant): HostPushPolicy {
  switch (push.type) {
    case 'event':
      return classifyAgentEvent(deliveryKey('session', push.sessionId), push.event);
    case 'session/name-updated':
      return projection(deliveryKey('session', push.sessionId, 'name'));
    case 'session/index-updated':
      return projection(deliveryKey('session', push.sessionId, 'index'));
    case 'settings/updated':
      return projection(deliveryKey('settings', 'document'));
    case 'plan/updated':
      return projection(deliveryKey('session', push.sessionId, 'plan'));
    case 'plan/execution-updated':
      return projection(
        deliveryKey('session', push.state.sessionId, 'plan-execution', push.state.planId),
        push.state.runId,
      );
    case 'subagent/updated':
      return projection(deliveryKey('subagent', push.parentSessionId, push.child.id));
    case 'subagent/invocation-updated':
      return projection(
        deliveryKey('subagent', push.parentSessionId, 'invocation', push.invocation.id),
        push.invocation.parentRunId,
      );
    case 'subagent/merged':
      return control([deliveryKey('subagent', push.parentSessionId, push.childSessionId)]);
    case 'subagent/batch-updated':
      return projection(deliveryKey('run', push.runId, 'subagent-batch'), push.runId);
    case 'subagent/task-updated':
      return projection(
        deliveryKey('run', push.runId, 'subagent-task', push.result.taskId),
        push.runId,
      );
    case 'subagent/result-updated':
      return projection(
        deliveryKey('subagent', push.parentSessionId, 'result', push.result.resultId),
      );
    case 'turn-changes/updated':
      return control([deliveryKey('workspace', push.workspaceId, 'turn-change', push.changeSetId)]);
    case 'turn-changes/operation-updated':
      return projection(
        deliveryKey('workspace', push.workspaceId, 'turn-change-operation', push.operationId),
      );
    case 'workspace-files-updated':
      return projection(deliveryKey('workspace', push.workspaceId, 'files'));
    case 'subagent/stream':
      return classifyAgentEvent(
        deliveryKey('subagent', push.parentSessionId, push.childSessionId),
        push.event,
      );
    case 'session/runtime-updated':
      return projection(deliveryKey('session', push.status.sessionId, 'runtime'));
    case 'session/backend-updated':
      // Full option snapshot: latest wins.
      return projection(deliveryKey('session', push.sessionId, 'backend'));
    case 'agents/status-updated':
      return projection(deliveryKey('agents', 'status', push.status.agentId));
    case 'session/context-updated':
      // Occupancy projection. Compaction/branch/invalidation stay barriers
      // on their own events; live context-updated emission waits for WP3.
      return projection(deliveryKey('session', push.sessionId, 'context'));
    case 'transcript/append':
      return append(deliveryKey('session', push.sessionId, 'transcript', push.message.id));
    case 'reply-writer/updated':
      return projection(deliveryKey('session', push.sessionId, 'reply-writer', push.messageId));
    case 'permission/request':
      return control([], push.runId);
    case 'permission/resolved':
      return control([], push.runId);
    case 'host/status':
      return control([deliveryKey('host', 'status')]);
    case 'host/log':
      return diagnostic(deliveryKey('host', 'log'));
    case 'pty/output':
      return append(deliveryKey('pty', push.ptyId, 'output'));
    case 'pty/exit':
      return control([deliveryKey('pty', push.ptyId, 'output'), deliveryKey('pty', push.ptyId)]);
    case 'agents/cli-ownership':
      return projection(deliveryKey('session', push.ownership.sessionId, 'cli-ownership'));
    case 'session/backend-input-request':
      return control([deliveryKey('session', push.sessionId, 'backend-input', push.requestId)]);
    case 'session/backend-input-settled':
      return control([deliveryKey('session', push.sessionId, 'backend-input', push.requestId)]);
    case 'todo/updated':
      return projection(deliveryKey('session', push.sessionId, 'todo'));
    case 'automation/cron_finished':
      return control([deliveryKey('automation', 'cron', push.jobId)]);
    case 'extension/ui_request':
      return control([deliveryKey('session', push.sessionId, 'extension', push.requestId)]);
    case 'extension/ui_surface':
      // Full snapshot per session: the latest one replaces older ones.
      return projection(deliveryKey('session', push.snapshot.sessionId, 'extension-surface'));
    case 'extension/ui_notice':
      return append(deliveryKey('session', push.sessionId, 'extension-notice'));
    case 'extension/catalog-updated':
      return projection(deliveryKey('extensions', 'catalog'));
    case 'marketplace/inventory-updated':
      // Latest revision wins; clients re-read the inventory on receipt.
      return projection(deliveryKey('marketplace', 'inventory'));
    case 'extension/deployment-updated': {
      const key = deliveryKey('extensions', 'deployment', push.deployment.deploymentId);
      if (
        push.deployment.phase === 'active' ||
        push.deployment.phase === 'failed' ||
        push.deployment.phase === 'rolled-back' ||
        push.deployment.phase === 'restart-required' ||
        push.deployment.phase === 'superseded'
      ) {
        return control([key]);
      }
      return projection(key);
    }
    case 'pet/state':
      return projection(deliveryKey('pet', 'state'));
    case 'browser/frame':
      return projection(browserDeliveryKey(push.sessionId, 'frame'));
    case 'browser/state':
      return projection(browserDeliveryKey(push.sessionId, 'state'));
    case 'browser/picked':
      return control([browserDeliveryKey(push.sessionId, 'picked')]);
    case 'browser/console':
      return diagnostic(browserDeliveryKey(push.sessionId, 'console'));
    case 'browser/network':
      return diagnostic(browserDeliveryKey(push.sessionId, 'network'));
    case 'browser/controller':
      return control([browserDeliveryKey(push.sessionId, 'controller')]);
    case 'walkthrough/updated':
      return projection(
        deliveryKey('session', push.sessionId, 'walkthrough', push.artifact.messageId),
      );
    case 'host/replay-done':
      return control([]);
    case 'agent/context-summary':
      return projection(
        deliveryKey(
          'session',
          push.sessionId,
          'model-context',
          push.runId,
          String(push.requestOrdinal),
        ),
        push.runId,
      );
    case 'job/started':
    case 'job/ready':
      return control([deliveryKey('job', push.job.jobId)]);
    case 'job/updated':
      return projection(deliveryKey('job', push.job.jobId));
    case 'job/log':
      return append(deliveryKey('job', push.chunk.jobId, 'log'));
    case 'job/exited':
      return control(
        [deliveryKey('job', push.job.jobId, 'log'), deliveryKey('job', push.job.jobId)],
        push.job.ownerRunId,
      );
    case 'run/updated':
      return projection(deliveryKey('run', push.run.runId), push.run.runId);
    case 'run/intervention-updated':
      return projection(
        deliveryKey(
          'run',
          push.intervention.runId,
          'intervention',
          push.intervention.interventionId,
        ),
        push.intervention.runId,
      );
    case 'session/branch-updated':
      // Latest-wins leaf pointer: a newer push fully supersedes older ones.
      return projection(deliveryKey('session', push.sessionId, 'branch'));
    case 'session/queued-turn-updated': {
      const key = deliveryKey(
        'session',
        push.queuedTurn.sessionId,
        'queued-turn',
        push.queuedTurn.queuedTurnId,
      );
      // A started queued turn is emitted after its new Run has been
      // admitted. It must precede that Run's first events, so do not use
      // startedRunId as a barrier here. Only a pending Replace projection
      // may use its old target Run to flush the latest queue state before
      // that target's terminal barrier.
      const runId = push.queuedTurn.status === 'pending' ? push.queuedTurn.replaceRunId : undefined;
      return push.queuedTurn.status === 'pending' || push.queuedTurn.status === 'starting'
        ? projection(key, runId)
        : control([key], runId);
    }
    case 'run/terminal':
      return control([deliveryKey('run', push.run.runId)], push.run.runId);
    case 'doccards/index-progress':
      return projection(deliveryKey('doccards', 'index', push.job.folderKey));
    case 'doccards/index-terminal':
      return control([deliveryKey('doccards', 'index', push.job.folderKey)]);
    case 'doccards/generation-progress':
      return projection(deliveryKey('doccards', 'generation', push.job.folderKey));
    case 'doccards/generation-terminal':
      return control([deliveryKey('doccards', 'generation', push.job.folderKey)]);
    case 'auth/prompt':
      return { kind: 'control', barrierKeys: [], journal: false };
    case 'auth/login-finished':
      return {
        kind: 'control',
        barrierKeys: [deliveryKey('auth', 'login', push.result.loginId)],
        journal: false,
      };
    case 'auth/updated':
      return projection(deliveryKey('auth', 'accounts'));
    case 'auth/quota-updated':
      return projection(deliveryKey('auth', 'quota', push.quota.providerId));
    case 'voice/live-updated':
      return {
        kind: 'projection',
        key: deliveryKey('voice', 'live', push.call?.callId ?? 'none'),
        journal: false,
      };
    case 'voice/live-owner-action':
      return {
        kind: 'control',
        barrierKeys: [deliveryKey('voice', 'live', push.callId, 'owner-action')],
        journal: false,
      };
    case 'flashcards/study/changed':
      return projection(deliveryKey('flashcards', 'study', push.roundId));
    case 'knowledge/bases-changed':
      // Full-list snapshot: only the latest one matters.
      return projection(deliveryKey('knowledge', 'bases'));
    case 'desktop/memory-observability':
      // Latest diagnostics snapshot wins; nothing to replay.
      return projection(deliveryKey('desktop', 'memory-observability'));
    case 'modules/updated':
      // Latest official feature module snapshot wins.
      return projection(deliveryKey('modules', 'snapshot'));
    default:
      return assertNever(push);
  }
}

function classifyAgentEvent(scope: HostDeliveryKey, event: AgentEvent): HostPushPolicy {
  const runId = 'runId' in event ? event.runId : undefined;
  const runPart = runId ?? 'legacy';
  switch (event.type) {
    case 'message/text_delta':
      return append(
        deliveryKey(...scope, 'run', runPart, 'message', event.messageId, 'text'),
        runId,
      );
    case 'message/thinking_delta':
      return append(
        deliveryKey(...scope, 'run', runPart, 'message', event.messageId, 'thinking'),
        runId,
      );
    case 'message/tool_args_progress':
      return projection(
        deliveryKey(...scope, 'run', runPart, 'message', event.messageId, 'tool-args'),
        runId,
      );
    case 'tool/update':
      return append(
        deliveryKey(...scope, 'run', runPart, 'tool', event.toolCallId, 'output'),
        runId,
      );
    case 'message/text_snapshot':
      return projection(
        deliveryKey(...scope, 'run', runPart, 'message', event.messageId, 'text-snapshot'),
        runId,
      );
    case 'usage/update':
      return projection(deliveryKey(...scope, 'usage'));
    case 'context/measurement':
      return diagnostic(deliveryKey(...scope, 'context-measurement'));
    case 'usage/finalized':
      return projection(deliveryKey(...scope, 'usage-finalized'));
    case 'message/end':
      return control(
        [
          deliveryKey(...scope, 'run', runPart, 'message', event.messageId, 'text'),
          deliveryKey(...scope, 'run', runPart, 'message', event.messageId, 'thinking'),
          deliveryKey(...scope, 'run', runPart, 'message', event.messageId, 'search-evidence'),
          deliveryKey(...scope, 'run', runPart, 'message', event.messageId, 'text-snapshot'),
          deliveryKey(...scope, 'run', runPart, 'message', event.messageId, 'tool-args'),
        ],
        runId,
      );
    case 'tool/end':
      return control(
        [deliveryKey(...scope, 'run', runPart, 'tool', event.toolCallId, 'output')],
        runId,
      );
    case 'session/aborted':
      return control([deliveryKey(...scope, 'lifecycle')], runId);
    case 'session/started':
    case 'session/ended':
      return control([deliveryKey(...scope, 'lifecycle')]);
    case 'message/start':
    case 'tool/start':
      return control([]);
    case 'permission/request':
    case 'permission/resolved':
      return control([], runId);
    case 'model/retry':
      return projection(deliveryKey(...scope, 'run', runPart, 'model-retry'), runId);
    case 'compaction/start':
    case 'compaction/end':
      return control([deliveryKey(...scope, 'lifecycle')], runId);
    case 'error':
      return control(
        runId ? [deliveryKey('run', runId)] : [deliveryKey(...scope, 'lifecycle')],
        runId,
      );
    case 'memory/extraction_start':
    case 'memory/extraction_end':
      return control([deliveryKey(...scope, 'lifecycle')]);
    case 'message/native_context':
      // Host-runtime strips native context copies before egress
      // (spec: session-conversation-tree §4.3); classify defensively only.
      return control([], runId);
    default:
      return assertNever(event);
  }
}

function append(key: HostDeliveryKey, runId?: string): HostPushPolicy {
  return runId === undefined ? { kind: 'append', key } : { kind: 'append', key, runId };
}

function projection(key: HostDeliveryKey, runId?: string): HostPushPolicy {
  return runId === undefined ? { kind: 'projection', key } : { kind: 'projection', key, runId };
}

function control(barrierKeys: HostDeliveryKey[], runId?: string): HostPushPolicy {
  return runId === undefined
    ? { kind: 'control', barrierKeys }
    : { kind: 'control', barrierKeys, runBarrierId: runId };
}

function diagnostic(key: HostDeliveryKey): HostPushPolicy {
  return { kind: 'diagnostic', key };
}

function deliveryKey(namespace: string, ...parts: string[]): HostDeliveryKey {
  return [namespace, ...parts];
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Host push variant: ${JSON.stringify(value)}`);
}

function browserDeliveryKey(sessionId: string | undefined, channel: string): HostDeliveryKey {
  return sessionId === undefined ? deliveryKey('browser', channel) : deliveryKey('browser', sessionId, channel);
}
