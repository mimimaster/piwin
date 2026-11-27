import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { registerGoogleAiPlanOauthProvider } from './register-google-ai-plan-provider.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })),
  );
});

describe('registerGoogleAiPlanOauthProvider with real Pi ModelRuntime', () => {
  it('registers all 4 Google AI Ultra models and OAuth provider on Pi ModelRuntime', async () => {
    const root = await mkdtemp(join(tmpdir(), 'piwin-google-ai-plan-'));
    roots.push(root);
    const piModule = (await import('@earendil-works/pi-coding-agent')) as unknown as {
      ModelRuntime: {
        create: (options: {
          authPath: string;
          refreshOnCreate?: boolean;
          allowModelNetwork?: boolean;
        }) => Promise<{
          registerProvider(id: string, config: object): void;
          getModel(providerId: string, modelId: string): { id: string; api: string } | undefined;
          getProvider(providerId: string): { auth?: { oauth?: { isSubscription?: boolean } } } | undefined;
        }>;
      };
    };

    const runtime = await piModule.ModelRuntime.create({
      authPath: join(root, 'auth.json'),
      refreshOnCreate: false,
      allowModelNetwork: false,
    });
    registerGoogleAiPlanOauthProvider(runtime);

    expect(runtime.getProvider('google-ai-plan')?.auth?.oauth?.isSubscription).toBe(true);
    for (const id of [
      'gemini-4-hydrogen',
      'gemini-4-neon',
      'gemini-4-carbon',
      'gemini-3.5-flash-lite',
    ]) {
      const model = runtime.getModel('google-ai-plan', id);
      expect(model).toBeDefined();
      expect(model?.api).toBe('google-interactions');
    }
  });
});
