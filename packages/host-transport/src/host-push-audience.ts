import type { HostPushVariant } from '@piwin/contracts';

export type HostPushAudience =
  | { kind: 'global' }
  | { kind: 'inbox' }
  | { kind: 'owner' }
  | { kind: 'session'; sessionId: string }
  | { kind: 'job'; jobId: string };

export type LiveSessionFilter =
  | 'all'
  | { sessionIds: ReadonlySet<string>; jobIds?: ReadonlySet<string> };

/** Exhaustive audience for live delivery. A new HostPush variant must land here. */
export function classifyHostPushAudience(push: HostPushVariant): HostPushAudience {
  switch (push.type) {
    case 'host/status':
    case 'host/log':
    case 'host/replay-done':
    case 'settings/updated':
    case 'session/name-updated':
    case 'session/index-updated':
    case 'extension/catalog-updated':
    case 'extension/deployment-updated':
    case 'marketplace/inventory-updated':
    case 'pet/state':
    case 'job/started':
    case 'job/ready':
    case 'job/updated':
    case 'job/exited':
    case 'doccards/index-progress':
    case 'doccards/index-terminal':
    case 'doccards/generation-progress':
    case 'doccards/generation-terminal':
    case 'flashcards/study/changed':
    case 'knowledge/bases-changed':
    case 'automation/cron_finished':
    case 'pty/output':
    case 'pty/exit':
    case 'agents/cli-ownership':
      return { kind: 'global' };
    case 'browser/frame':
    case 'browser/state':
    case 'browser/picked':
    case 'browser/console':
    case 'browser/network':
    case 'browser/controller':
      return push.sessionId === undefined ? { kind: 'global' } : session(push.sessionId);
    case 'permission/request':
    case 'permission/resolved':
    case 'extension/ui_request':
    case 'session/backend-input-request':
    case 'session/backend-input-settled':
    case 'auth/prompt':
    case 'auth/login-finished':
      return { kind: 'inbox' };
    case 'auth/updated':
    case 'auth/quota-updated':
      return { kind: 'global' };
    case 'voice/live-updated':
      return { kind: 'global' };
    case 'voice/live-owner-action':
      return { kind: 'owner' };
    case 'event':
    case 'plan/updated':
    case 'transcript/append':
    case 'reply-writer/updated':
    case 'todo/updated':
    case 'extension/ui_notice':
    case 'walkthrough/updated':
    case 'session/branch-updated':
    case 'agent/context-summary':
      return session(push.sessionId);
    case 'plan/execution-updated':
      return session(push.state.sessionId);
    case 'subagent/updated':
    case 'subagent/invocation-updated':
    case 'subagent/merged':
    case 'subagent/stream':
      return session(push.parentSessionId);
    case 'subagent/batch-updated':
    case 'subagent/task-updated':
    case 'subagent/result-updated':
      return session(push.parentSessionId);
    case 'turn-changes/updated':
    case 'turn-changes/operation-updated':
    case 'workspace-files-updated':
      return { kind: 'global' };
    case 'session/runtime-updated':
      return session(push.status.sessionId);
    case 'session/context-updated':
      return session(push.sessionId);
    case 'extension/ui_surface':
      return session(push.snapshot.sessionId);
    case 'run/updated':
    case 'run/terminal':
      // Foreground turn lifecycle also drives background sidebar status.
      // It must survive switching transcript subscriptions; internal Runs
      // and high-rate message/tool streams remain session-scoped.
      return push.run.kind === 'session-turn' ? { kind: 'global' } : session(push.run.sessionId);
    case 'run/intervention-updated':
      return session(push.intervention.sessionId);
    case 'session/queued-turn-updated':
      return session(push.queuedTurn.sessionId);
    case 'session/backend-updated':
      return session(push.sessionId);
    case 'agents/status-updated':
      return { kind: 'global' };
    case 'desktop/memory-observability':
      // Diagnostics: fan out to every attached shell, not one session view.
      return { kind: 'global' };
    case 'modules/updated':
      return { kind: 'global' };
    case 'job/log':
      // Log appends are the heavy feed: only opted-in job monitors get them.
      return { kind: 'job', jobId: push.chunk.jobId };
    default:
      return assertNever(push);
  }
}

export function hostPushPassesLiveFilter(
  audience: HostPushAudience,
  filter: LiveSessionFilter,
): boolean {
  if (audience.kind === 'owner') {
    return filter === 'all';
  }
  if (filter === 'all') {
    return true;
  }
  if (audience.kind === 'job') {
    // A filter without a jobIds set means no monitor opted in at all.
    return filter.jobIds !== undefined && filter.jobIds.size > 0
      ? filter.jobIds.has(audience.jobId)
      : false;
  }
  if (audience.kind !== 'session') {
    return true;
  }
  return filter.sessionIds.has(audience.sessionId);
}

function session(sessionId: string): HostPushAudience {
  return { kind: 'session', sessionId };
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Host push audience: ${JSON.stringify(value)}`);
}
