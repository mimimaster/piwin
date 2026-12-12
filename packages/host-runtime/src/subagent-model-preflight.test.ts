import { describe, expect, it, vi } from 'vitest';
import type { ModelProviderConfig, ModelRef, SubscriptionAccount } from '@piwin/contracts';
import { resolveChatModel } from './resolve-chat-model.js';
import {
  mapSubagentModelPreflightError,
  SubagentModelPreflights,
  unavailableSubagentModel,
} from './subagent-model-preflight.js';

const ref: ModelRef = { providerId: 'custom-openai', modelId: 'intended-model' };
const provider: ModelProviderConfig = {
  id: 'custom-openai',
  protocol: 'openai-compatible',
  name: 'Test',
  baseUrl: 'https://example.test/v1',
  models: [{ id: 'other-model' }],
};

describe('subagent model preflight', () => {
  it('shares one deterministic miss across concurrent starts and a retry until config changes', async () => {
    const resolve = vi.fn(resolveChatModel);
    const preflights = new SubagentModelPreflights(resolve);
    const start = async (providers: ModelProviderConfig[]) => {
      await Promise.resolve(); // Fresh config and auth are obtained before each lookup.
      const model = preflights.lookup({
        parentRunId: 'parent-run',
        route: 'freehand-readonly',
        config: { providers },
        accounts: { accounts: [] },
        ref,
      });
      if (!model) throw unavailableSubagentModel(ref, 'freehand-readonly');
      return model;
    };

    const results = await Promise.allSettled([start([provider]), start([provider]), start([provider])]);
    for (const result of results) {
      expect(result.status).toBe('rejected');
      if (result.status !== 'rejected') continue;
      expect(mapSubagentModelPreflightError(result.reason, 'parent-run')).toMatchObject({
        ok: false,
        code: 'subagent-model-unavailable',
        retryable: false,
        details: { modelRoute: 'freehand-readonly' },
      });
    }
    await expect(start([provider])).rejects.toMatchObject({ code: 'subagent-model-unavailable' });
    expect(resolve).toHaveBeenCalledTimes(1);
    await expect(start([
      { ...provider, models: [{ id: 'intended-model' }] },
    ])).resolves.toMatchObject({ ref });
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it('separates runs and invalidates a subscription choice after auth changes', () => {
    const resolve = vi.fn(resolveChatModel);
    const preflights = new SubagentModelPreflights(resolve);
    const subscriptionRef = { providerId: 'subscription', modelId: 'model', source: 'subscription' } as const;
    const lookup = (parentRunId: string, state: SubscriptionAccount['state']) =>
      preflights.lookup({
        parentRunId,
        route: 'explicit',
        config: { providers: [] },
        ref: subscriptionRef,
        accounts: {
          accounts: [{ providerId: 'subscription', surface: 'v1', state }],
          catalogModelIds: new Map([['subscription', ['model']]]),
        },
      });
    expect(lookup('one', 'logged-in')).toMatchObject({ ref: subscriptionRef });
    expect(lookup('one', 'logged-in')).toMatchObject({ ref: subscriptionRef });
    expect(lookup('two', 'logged-in')).toMatchObject({ ref: subscriptionRef });
    expect(lookup('one', 'logged-out')).toBeUndefined();
    expect(resolve).toHaveBeenCalledTimes(3);
  });
});
