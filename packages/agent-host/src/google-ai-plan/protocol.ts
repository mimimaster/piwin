import type { Api, Model, ThinkingLevelMap } from '@earendil-works/pi-ai';

export const GOOGLE_AI_PLAN_PROVIDER_ID = 'google-ai-plan' as const;
export const GOOGLE_INTERACTIONS_API = 'google-interactions' as const;
export const GOOGLE_AI_PLAN_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

export interface GoogleAiPlanClient {
  readonly clientId: string;
  readonly clientSecret: string;
}

/**
 * Pi's Google `Desktop app` OAuth client for the Google AI Ultra plan
 * (ported from upstream PR earendil-works/pi#12614 for private local use).
 * Optional env overrides allow supplying your own approved client.
 */
export const PI_GOOGLE_AI_PLAN_CLIENT: GoogleAiPlanClient = {
  clientId: '1023131902207-qip7ip8p3hl0hi4cptjkv2dkigkt03om.apps.googleusercontent.com',
  clientSecret: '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',
};

export function resolveGoogleAiPlanClient(
  env: Readonly<Record<string, string | undefined>> = process.env,
): GoogleAiPlanClient {
  const clientId = env.PIWIN_GOOGLE_AI_PLAN_CLIENT_ID?.trim();
  const clientSecret = env.PIWIN_GOOGLE_AI_PLAN_CLIENT_SECRET?.trim();
  if (clientId && clientSecret) {
    return { clientId, clientSecret };
  }
  return PI_GOOGLE_AI_PLAN_CLIENT;
}

const GEMINI_4_XHIGH_MAP: ThinkingLevelMap = {
  off: null,
  minimal: null,
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  max: null,
};

const GEMINI_4_MAP: ThinkingLevelMap = {
  off: null,
  minimal: null,
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: null,
  max: null,
};

const FLASH_LITE_MAP: ThinkingLevelMap = {
  off: null,
  minimal: 'minimal',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: null,
  max: null,
};

const FIXED_MODEL_SPECS: ReadonlyArray<{
  readonly id: string;
  readonly name: string;
  readonly thinkingLevelMap: ThinkingLevelMap;
}> = [
  { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', thinkingLevelMap: GEMINI_4_XHIGH_MAP },
  { id: 'gemini-4-neon', name: 'Gemini 4 Neon', thinkingLevelMap: GEMINI_4_XHIGH_MAP },
  { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', thinkingLevelMap: GEMINI_4_MAP },
  { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', thinkingLevelMap: FLASH_LITE_MAP },
];

export const GOOGLE_AI_PLAN_CONTEXT_WINDOW = 1_048_576;
export const GOOGLE_AI_PLAN_MAX_TOKENS = 65_536;

export const GOOGLE_AI_PLAN_MODELS: readonly Model<Api>[] = FIXED_MODEL_SPECS.map(
  ({ id, name, thinkingLevelMap }) => ({
    id,
    name,
    api: GOOGLE_INTERACTIONS_API,
    provider: GOOGLE_AI_PLAN_PROVIDER_ID,
    baseUrl: GOOGLE_AI_PLAN_BASE_URL,
    reasoning: true,
    thinkingLevelMap,
    input: ['text', 'image'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: GOOGLE_AI_PLAN_CONTEXT_WINDOW,
    maxTokens: GOOGLE_AI_PLAN_MAX_TOKENS,
  }),
);
