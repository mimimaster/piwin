import type { Api, Model, OAuthCredentials, OAuthLoginCallbacks } from '@earendil-works/pi-ai';
import type { SerializableProviderRuntime } from '../rpc/serializable-blueprint.js';
import { loginGoogleAiPlan, refreshGoogleAiPlanCredentials } from './oauth.js';
import {
  GOOGLE_AI_PLAN_BASE_URL,
  GOOGLE_AI_PLAN_CONTEXT_WINDOW,
  GOOGLE_AI_PLAN_MAX_TOKENS,
  GOOGLE_AI_PLAN_MODELS,
  GOOGLE_AI_PLAN_PROVIDER_ID,
  GOOGLE_INTERACTIONS_API,
} from './protocol.js';
import { streamGoogleInteractions } from './stream.js';

export type GoogleAiPlanModelRuntime = {
  registerProvider(id: string, config: object): void;
};

/**
 * Register the `google-ai-plan` (Google AI Ultra) OAuth provider on a Pi `ModelRuntime`.
 * Mirrors `registerDevinOauthProvider`: Pi 0.84.2 does not ship `google-ai-plan` or the
 * `google-interactions` wire API, so both OAuth (PKCE + DPoP) and SSE transport live here.
 */
export function registerGoogleAiPlanOauthProvider(
  runtime: GoogleAiPlanModelRuntime,
  provider?: Pick<SerializableProviderRuntime, 'models'>,
): void {
  runtime.registerProvider(GOOGLE_AI_PLAN_PROVIDER_ID, {
    name: 'Google AI Ultra',
    api: GOOGLE_INTERACTIONS_API,
    baseUrl: GOOGLE_AI_PLAN_BASE_URL,
    authHeader: true,
    models: mergeGoogleAiPlanModels(provider?.models ?? []),
    oauth: {
      name: 'Google AI Ultra plan',
      isSubscription: true,
      login: (callbacks: OAuthLoginCallbacks) => loginGoogleAiPlan(callbacks),
      refreshToken: (credentials: OAuthCredentials) => refreshGoogleAiPlanCredentials(credentials),
      getApiKey: (credentials: OAuthCredentials) => credentials.access,
    },
    streamSimple: streamGoogleInteractions,
  });
}

export function mergeGoogleAiPlanModels(
  catalog: SerializableProviderRuntime['models'],
): Model<Api>[] {
  if (catalog.length === 0) {
    return [...GOOGLE_AI_PLAN_MODELS];
  }
  const byId = new Map(GOOGLE_AI_PLAN_MODELS.map((model) => [model.id, model]));
  const merged: Model<Api>[] = catalog.map((model) => {
    const base = byId.get(model.id);
    if (base) {
      return {
        ...base,
        ...(model.label?.trim() ? { name: model.label.trim() } : {}),
        ...(model.contextWindow !== undefined ? { contextWindow: model.contextWindow } : {}),
        ...(model.maxOutputTokens !== undefined ? { maxTokens: model.maxOutputTokens } : {}),
      };
    }
    const contextWindow = model.contextWindow ?? GOOGLE_AI_PLAN_CONTEXT_WINDOW;
    return {
      id: model.id,
      name: model.label?.trim() || model.id,
      api: GOOGLE_INTERACTIONS_API,
      provider: GOOGLE_AI_PLAN_PROVIDER_ID,
      baseUrl: GOOGLE_AI_PLAN_BASE_URL,
      reasoning: model.reasoning ?? true,
      input: model.input ? [...model.input] : ['text', 'image'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow,
      maxTokens: model.maxOutputTokens ?? Math.min(contextWindow, GOOGLE_AI_PLAN_MAX_TOKENS),
    };
  });
  const seen = new Set(merged.map((model) => model.id));
  return [...merged, ...GOOGLE_AI_PLAN_MODELS.filter((model) => !seen.has(model.id))];
}
