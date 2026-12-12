/**
 * Model selection against a fresh local configuration/auth snapshot.
 * Memoization is scoped to one parent run and versioned by the inputs that
 * determine local resolution. Credentials and provider calls are never cached.
 */
import { createHash } from 'node:crypto';
import {
  PiwinError,
  type ModelProviderConfig,
  type ModelRef,
  type ToolResult,
} from '@piwin/contracts';
import {
  resolveChatModel,
  type ResolveChatModelAccounts,
  type ResolvedChatModel,
} from './resolve-chat-model.js';
import { redactPersistedMessage } from './persisted-error-redaction.js';

export type SubagentPreflightCode =
  | 'subagent-model-unavailable'
  | 'subagent-credentials-unavailable';

export type SubagentModelRoute = 'freehand-readonly' | 'explicit' | 'role-bound' | 'parent-or-default';

export class SubagentModelPreflightError extends PiwinError {
  declare readonly code: SubagentPreflightCode;

  constructor(
    code: SubagentPreflightCode,
    message: string,
    readonly route: SubagentModelRoute,
    readonly fallback?: 'main' | 'none',
  ) {
    const action = fallback === 'main'
      ? ' Continue the work in the main session instead.'
      : fallback === 'none'
        ? ' This role has no fallback.'
        : '';
    super(code, redactPersistedMessage(message + action), { category: 'config', retryable: false });
  }
}

export function unavailableSubagentModel(ref: ModelRef, route: SubagentModelRoute): SubagentModelPreflightError {
  const label = route === 'freehand-readonly' ? 'freehand read-only subagent model' : 'subagent model';
  return new SubagentModelPreflightError(
    'subagent-model-unavailable',
    `${label} "${ref.providerId}/${ref.modelId}" is unavailable; choose an enabled chat model in Settings. Do not retry unchanged.`,
    route,
  );
}

export function isSubagentPreflightCode(code: string | undefined): code is SubagentPreflightCode {
  return code === 'subagent-model-unavailable' || code === 'subagent-credentials-unavailable';
}

export function mapSubagentModelPreflightError(error: unknown, runId: string): ToolResult | undefined {
  if (!(error instanceof SubagentModelPreflightError)) return undefined;
  return {
    ok: false,
    code: error.code,
    message: error.message,
    details: { runId, modelRoute: error.route, ...(error.fallback ? { fallback: error.fallback } : {}) },
    retryable: false,
  };
}

type ProviderSnapshot = {
  providers: readonly ModelProviderConfig[];
};

/** Simple bounded LRU across parent runs, with no reference to auth payloads. */
export class SubagentModelPreflights {
  private readonly byRun = new Map<string, Map<string, ResolvedChatModel | null>>();

  constructor(private readonly resolve = resolveChatModel) {}

  lookup(input: {
    parentRunId?: string | undefined;
    route: SubagentModelRoute;
    config: ProviderSnapshot;
    accounts: ResolveChatModelAccounts;
    ref: ModelRef;
  }): ResolvedChatModel | undefined {
    const { parentRunId, route, config, accounts, ref } = input;
    if (!parentRunId) return this.resolve(config, ref, accounts);
    let cache = this.byRun.get(parentRunId);
    if (!cache) cache = new Map();
    this.byRun.delete(parentRunId);
    this.byRun.set(parentRunId, cache);
    if (this.byRun.size > 32) {
      const first = this.byRun.keys().next().value;
      if (first !== undefined) this.byRun.delete(first);
    }
    const key = createHash('sha256').update(JSON.stringify([
      route, ref, config.providers,
      accounts.accounts.map((account) => [
        account.providerId, account.surface, account.state, account.collidingChannelId,
      ]),
      accounts.catalogModelIds ? [...accounts.catalogModelIds.entries()] : undefined,
      accounts.publicModelProviders?.map((provider) => provider.providerId),
    ])).digest('hex');
    // Resolution is synchronous: concurrent callers with the same fresh inputs
    // cannot enter it twice, and deterministic misses are shared with retries.
    const existing = cache.get(key);
    if (existing !== undefined) return existing ?? undefined;
    const model = this.resolve(config, ref, accounts);
    if (cache.size >= 64) {
      const first = cache.keys().next().value;
      if (first !== undefined) cache.delete(first);
    }
    cache.set(key, model ?? null);
    return model;
  }
}

// The Host options/kernel identity becomes a weak key, so destroying the Host
// cannot retain its cache. Do not use a process-global map keyed by model IDs.
const hostModelPreflights = new WeakMap<object, SubagentModelPreflights>();

export function subagentModelPreflightsFor(hostIdentity: object): SubagentModelPreflights {
  let cache = hostModelPreflights.get(hostIdentity);
  if (!cache) {
    cache = new SubagentModelPreflights();
    hostModelPreflights.set(hostIdentity, cache);
  }
  return cache;
}
