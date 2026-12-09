import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CLAUDE_CODE_OAUTH_PROVIDER_ID, type HostPush, type PiwinConfig } from '@piwin/contracts';
import type { SubscriptionAuthPort } from '@piwin/agent-host';
import { createDefaultPiwinConfig } from './config-store.js';
import { SubscriptionAuthService } from './subscription-auth-service.js';

function fakePort(): SubscriptionAuthPort {
  return {
    listCredentials: async () => [],
    isUsingSubscription: () => false,
    getChatCatalog: () => [],
    login: async () => ({ kind: 'ok' }),
    logout: async () => ({ kind: 'ok' }),
    refreshProvider: async () => undefined,
    refreshLiveCatalog: async () => undefined,
    fetchQuota: async (id) => ({
      providerId: id,
      groups: [],
      lastUpdated: new Date().toISOString(),
    }),
    resetQuota: async () => ({ ok: true }),
    dispose: () => undefined,
  };
}

function loggedInXaiPort(): SubscriptionAuthPort {
  return {
    listCredentials: async () => [{ providerId: 'xai', type: 'oauth' }],
    isUsingSubscription: (providerId) => providerId === 'xai',
    getChatCatalog: (providerId) =>
      providerId === 'xai'
        ? [
            { id: 'grok-4.6', name: 'Grok 4.6' },
            { id: 'grok-4.5', name: 'Grok 4.5' },
          ]
        : [],
    login: async () => ({ kind: 'ok' }),
    logout: async () => ({ kind: 'ok' }),
    refreshProvider: async () => undefined,
    refreshLiveCatalog: async () => undefined,
    fetchQuota: async (id) => ({
      providerId: id,
      groups: [],
      lastUpdated: new Date().toISOString(),
    }),
    resetQuota: async () => ({ ok: true }),
    dispose: () => undefined,
  };
}

function grokSubscriptionProvider(
  overrides: Partial<PiwinConfig['providers'][number]> = {},
): PiwinConfig['providers'][number] {
  return {
    id: 'xai',
    name: 'Grok',
    protocol: 'openai-compatible',
    baseUrl: 'oauth://xai',
    source: 'subscription',
    models: [
      { id: 'grok-4.6', label: 'Grok 4.6', capabilities: ['chat'] },
      { id: 'grok-4.5', label: 'Grok 4.5', capabilities: ['chat'] },
    ],
    ...overrides,
  };
}

/** Login bookkeeping runs off the command; poll instead of racing a fixed sleep. */
async function waitForPush(pushes: readonly HostPush[], type: HostPush['type']): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (pushes.some((message) => message.type === type)) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('SubscriptionAuthService', () => {
  it('pushes prompt-cancelled when Pi aborts a prompt', async () => {
    const pushes: HostPush[] = [];
    const port = fakePort();
    port.login = async (_providerId, interaction) => {
      const signal = new AbortController();
      const pending = interaction.prompt({
        type: 'manual_code',
        message: 'paste code',
        signal: signal.signal,
      });
      signal.abort();
      await pending.catch(() => undefined);
      return { kind: 'ok' };
    };
    const config: PiwinConfig = createDefaultPiwinConfig();
    const service = new SubscriptionAuthService(
      { port },
      { loadConfig: async () => config, saveConfig: async () => undefined },
    );
    service.bindPush((message) => {
      pushes.push(message);
    });
    await service.login({
      providerId: 'openai-codex',
      ownerDeviceId: 'desktop-1',
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(pushes.some((message) => message.type === 'auth/prompt' && message.prompt.kind === 'prompt-cancelled')).toBe(
      true,
    );
  });

  it('auto-selects Codex browser login instead of headless device code', async () => {
    const selected: string[] = [];
    const port = fakePort();
    port.login = async (_providerId, interaction) => {
      selected.push(
        await interaction.prompt({
          type: 'select',
          message: 'Select OpenAI Codex login method:',
          options: [
            { id: 'browser', label: 'Browser login (default)' },
            { id: 'device_code', label: 'Device code login (headless)' },
          ],
        }),
      );
      interaction.notify({
        type: 'auth_url',
        url: 'https://auth.openai.com/oauth/authorize?client_id=app',
      });
      return { kind: 'ok' };
    };
    const config: PiwinConfig = createDefaultPiwinConfig();
    const service = new SubscriptionAuthService(
      { port },
      { loadConfig: async () => config, saveConfig: async () => undefined },
    );
    await service.login({
      providerId: 'openai-codex',
      ownerDeviceId: 'desktop-1',
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(selected).toEqual(['browser']);
  });

  it('auto-selects browser login when prompt asks to press Enter for browser login', async () => {
    const selected: string[] = [];
    const port = fakePort();
    port.login = async (_providerId, interaction) => {
      selected.push(
        await interaction.prompt({
          type: 'text',
          message:
            "Command Code login: press Enter for browser login, type 'key' to paste an API key, or paste the API key directly:",
        }),
      );
      interaction.notify({
        type: 'auth_url',
        url: 'https://commandcode.ai/studio/auth/cli?callback=http://localhost:5959/callback',
      });
      return { kind: 'ok' };
    };
    const config: PiwinConfig = createDefaultPiwinConfig();
    const service = new SubscriptionAuthService(
      { port },
      { loadConfig: async () => config, saveConfig: async () => undefined },
    );
    await service.login({
      providerId: 'openai-codex',
      ownerDeviceId: 'desktop-1',
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(selected).toEqual(['']);
  });

  it('opens the auth URL on the Host when Pi notifies', async () => {
    const opened: string[] = [];
    const port = fakePort();
    port.login = async (_providerId, interaction) => {
      interaction.notify({
        type: 'auth_url',
        url: 'https://chatgpt.com/connect',
        instructions: 'finish in browser',
      });
      return { kind: 'ok' };
    };
    const config: PiwinConfig = createDefaultPiwinConfig();
    const service = new SubscriptionAuthService(
      { port, openAuthUrl: (url) => opened.push(url) },
      { loadConfig: async () => config, saveConfig: async () => undefined },
    );
    await service.login({
      providerId: 'openai-codex',
      ownerDeviceId: 'desktop-1',
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(opened).toEqual(['https://chatgpt.com/connect']);
  });

  it('does not open the auth URL on the Host when the Desktop will', async () => {
    const opened: string[] = [];
    const port = fakePort();
    port.login = async (_providerId, interaction) => {
      interaction.notify({
        type: 'auth_url',
        url: 'https://accounts.x.ai/sign-in',
      });
      interaction.notify({
        type: 'device_code',
        userCode: 'ABCD-EFGH',
        verificationUri: 'https://accounts.x.ai/device',
      });
      return { kind: 'ok' };
    };
    const config: PiwinConfig = createDefaultPiwinConfig();
    const service = new SubscriptionAuthService(
      { port, openAuthUrl: (url) => opened.push(url) },
      { loadConfig: async () => config, saveConfig: async () => undefined },
    );
    await service.login({
      providerId: 'xai',
      ownerDeviceId: 'desktop-1',
      openAuthUrlOnHost: false,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(opened).toEqual([]);
  });

  it('refreshProvider forwards to the auth port', async () => {
    const refreshed: string[] = [];
    const port = fakePort();
    port.refreshProvider = async (providerId) => {
      refreshed.push(providerId);
    };
    const config: PiwinConfig = createDefaultPiwinConfig();
    const service = new SubscriptionAuthService(
      { port },
      { loadConfig: async () => config, saveConfig: async () => undefined },
    );
    await service.refreshProvider('openai-codex');
    expect(refreshed).toEqual(['openai-codex']);
  });

  it('refreshes the live catalog with network after seeding logged-in providers', async () => {
    const live: Array<{ providers?: readonly string[]; signal?: AbortSignal }> = [];
    let catalog = [{ id: 'builtin', name: 'Builtin' }];
    const port: SubscriptionAuthPort = {
      ...fakePort(),
      listCredentials: async () => [{ providerId: 'openai-codex', type: 'oauth' }],
      isUsingSubscription: (id) => id === 'openai-codex',
      getChatCatalog: () => catalog,
      refreshLiveCatalog: async (options) => {
        live.push(options ?? {});
        catalog = [{ id: 'overlay-model', name: 'Overlay' }];
      },
    };
    let saved: PiwinConfig | undefined;
    const service = new SubscriptionAuthService(
      { port },
      {
        loadConfig: async () => createDefaultPiwinConfig(),
        saveConfig: async (config) => {
          saved = config;
        },
      },
    );
    await service.ensureLoggedInProviders();
    expect(live).toHaveLength(1);
    expect(live[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(service.catalogModelIds('openai-codex')).toEqual(['overlay-model']);
    expect(saved?.providers.some((provider) => provider.id === 'openai-codex')).toBe(true);
  });

  it('keeps the builtin catalog when live refresh fails', async () => {
    const port: SubscriptionAuthPort = {
      ...fakePort(),
      listCredentials: async () => [{ providerId: 'openai-codex', type: 'oauth' }],
      isUsingSubscription: (id) => id === 'openai-codex',
      getChatCatalog: () => [{ id: 'builtin', name: 'Builtin' }],
      refreshLiveCatalog: async () => {
        throw new Error('pi.dev unreachable');
      },
    };
    const service = new SubscriptionAuthService(
      { port },
      {
        loadConfig: async () => createDefaultPiwinConfig(),
        saveConfig: async () => undefined,
      },
    );
    await expect(service.ensureLoggedInProviders()).resolves.toBeTruthy();
    expect(service.catalogModelIds('openai-codex')).toEqual(['builtin']);
  });

  it('surfaces live refresh failure on pullLiveCatalog', async () => {
    const calls: Array<{ providers?: readonly string[]; force?: boolean }> = [];
    const port: SubscriptionAuthPort = {
      ...fakePort(),
      listCredentials: async () => [{ providerId: 'openai-codex', type: 'oauth' }],
      isUsingSubscription: (id) => id === 'openai-codex',
      getChatCatalog: () => [{ id: 'builtin', name: 'Builtin' }],
      refreshLiveCatalog: async (options) => {
        calls.push({
          ...(options?.providers !== undefined ? { providers: options.providers } : {}),
          ...(options?.force !== undefined ? { force: options.force } : {}),
        });
        throw new Error('pi.dev unreachable');
      },
    };
    const service = new SubscriptionAuthService(
      { port },
      {
        loadConfig: async () => createDefaultPiwinConfig(),
        saveConfig: async () => undefined,
      },
    );
    await expect(service.pullLiveCatalog()).rejects.toThrow(/pi.dev unreachable/);
    expect(calls).toEqual([{ force: true }]);
  });

  it('does not resurrect catalog models from a disabled subscription provider', async () => {
    const config: PiwinConfig = {
      ...createDefaultPiwinConfig(),
      providers: [grokSubscriptionProvider({ enabled: false })],
    };
    const service = new SubscriptionAuthService(
      { port: loggedInXaiPort() },
      { loadConfig: async () => config, saveConfig: async () => undefined },
    );
    const merged = await service.mergeConfiguredModels({ models: [] });
    expect(merged.models).toEqual([]);
  });

  it('does not resurrect a model the user removed from a subscription provider', async () => {
    const config: PiwinConfig = {
      ...createDefaultPiwinConfig(),
      providers: [
        grokSubscriptionProvider({
          models: [{ id: 'grok-4.6', label: 'Grok 4.6', capabilities: ['chat'] }],
          removedModelIds: ['grok-4.5'],
        }),
      ],
    };
    const service = new SubscriptionAuthService(
      { port: loggedInXaiPort() },
      { loadConfig: async () => config, saveConfig: async () => undefined },
    );
    const merged = await service.mergeConfiguredModels({ models: [] });
    expect(merged.models.map((model) => model['modelId'])).toEqual(['grok-4.6']);
  });

  it('discovers subscription models via a scoped live catalog pull without seeding config', async () => {
    const live: Array<{ providers?: readonly string[] }> = [];
    const port = loggedInXaiPort();
    port.refreshLiveCatalog = async (options) => {
      live.push(options ?? {});
    };
    let saved: PiwinConfig | undefined;
    const initial: PiwinConfig = {
      ...createDefaultPiwinConfig(),
      providers: [grokSubscriptionProvider({ models: [] })],
    };
    const service = new SubscriptionAuthService(
      { port },
      {
        loadConfig: async () => saved ?? initial,
        saveConfig: async (config) => {
          saved = config;
        },
      },
    );
    const result = await service.discoverSubscriptionModels('xai');
    expect(live[0]?.providers).toEqual(['xai']);
    expect(result.providerId).toBe('xai');
    expect(result.models.find((model) => model.id === 'grok-4.6')).toMatchObject({
      capabilities: ['chat', 'native-web-search'],
      nativeSearchAdapter: 'xai-web-search-tool',
    });
    expect(result.models.find((model) => model.id === 'grok-imagine-image')).toMatchObject({
      capabilities: ['image-generation'],
      routes: { 'image-generation': { path: '/images/generations', apiStyle: 'openai' } },
    });
    expect(result.models.find((model) => model.id === 'grok-imagine-video')).toMatchObject({
      capabilities: ['video-generation'],
      routes: { 'video-generation': { path: '/videos/generations', apiStyle: 'xgrok-videos' } },
    });
    expect((saved ?? initial).providers.find((provider) => provider.id === 'xai')?.models).toEqual(
      [],
    );
  });

  it('does not resurrect a disabled model from an enabled subscription provider', async () => {
    const config: PiwinConfig = {
      ...createDefaultPiwinConfig(),
      providers: [
        grokSubscriptionProvider({
          models: [
            { id: 'grok-4.6', label: 'Grok 4.6', capabilities: ['chat'] },
            { id: 'grok-4.5', label: 'Grok 4.5', capabilities: ['chat'], enabled: false },
          ],
        }),
      ],
    };
    const service = new SubscriptionAuthService(
      { port: loggedInXaiPort() },
      { loadConfig: async () => config, saveConfig: async () => undefined },
    );
    const merged = await service.mergeConfiguredModels({ models: [] });
    expect(merged.models).toEqual([
      {
        providerId: 'xai',
        // Catalog-only rows carry the provider display name for the picker badge.
        providerName: 'Grok',
        modelId: 'grok-4.6',
        label: 'Grok 4.6',
        source: 'subscription',
        group: 'subscription',
      },
    ]);
  });

  it('overlays catalog thinkingLevels onto already projected subscription models', async () => {
    const port = loggedInXaiPort();
    port.getChatCatalog = (providerId) =>
      providerId === 'xai'
        ? [
            {
              id: 'grok-4.5',
              name: 'Grok 4.5',
              reasoning: true,
              thinkingLevels: ['low', 'medium', 'high'],
            },
          ]
        : [];
    const config: PiwinConfig = {
      ...createDefaultPiwinConfig(),
      providers: [grokSubscriptionProvider()],
    };
    const service = new SubscriptionAuthService(
      { port },
      { loadConfig: async () => config, saveConfig: async () => undefined },
    );
    const merged = await service.mergeConfiguredModels({
      models: [
        {
          providerId: 'xai',
          modelId: 'grok-4.5',
          label: 'Grok 4.5',
          thinkingLevels: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
        },
      ],
    });
    expect(merged.models.find((model) => model['modelId'] === 'grok-4.5')?.['thinkingLevels']).toEqual([
      'low',
      'medium',
      'high',
    ]);
  });

  it('keeps a user-narrowed thinkingLevels subset when overlaying the catalog', async () => {
    const port = loggedInXaiPort();
    port.getChatCatalog = (providerId) =>
      providerId === 'xai'
        ? [
            {
              id: 'grok-4.5',
              name: 'Grok 4.5',
              reasoning: true,
              thinkingLevels: ['low', 'medium', 'high'],
            },
          ]
        : [];
    const config: PiwinConfig = {
      ...createDefaultPiwinConfig(),
      providers: [grokSubscriptionProvider()],
    };
    const service = new SubscriptionAuthService(
      { port },
      { loadConfig: async () => config, saveConfig: async () => undefined },
    );
    const merged = await service.mergeConfiguredModels({
      models: [
        {
          providerId: 'xai',
          modelId: 'grok-4.5',
          label: 'Grok 4.5',
          thinkingLevels: ['low', 'high'],
        },
      ],
    });
    expect(merged.models.find((model) => model['modelId'] === 'grok-4.5')?.['thinkingLevels']).toEqual([
      'low',
      'high',
    ]);
  });

  it('keeps a user-narrowed thinkingLevels subset after live catalog refresh', async () => {
    const port = loggedInXaiPort();
    port.getChatCatalog = (providerId) =>
      providerId === 'xai'
        ? [
            {
              id: 'grok-4.5',
              name: 'Grok 4.5',
              reasoning: true,
              thinkingLevels: ['low', 'medium', 'high'],
            },
          ]
        : [];
    const config: PiwinConfig = {
      ...createDefaultPiwinConfig(),
      providers: [
        grokSubscriptionProvider({
          models: [
            {
              id: 'grok-4.5',
              label: 'Grok 4.5',
              capabilities: ['chat'],
              thinkingLevels: ['low', 'high'],
              thinkingLevel: 'high',
            },
          ],
        }),
      ],
    };
    let saved: PiwinConfig | undefined;
    const service = new SubscriptionAuthService(
      { port },
      {
        loadConfig: async () => config,
        saveConfig: async (next) => {
          saved = next;
        },
      },
    );
    const next = await service.ensureLoggedInProviders();
    const model = (saved ?? next).providers
      .find((provider) => provider.id === 'xai')
      ?.models.find((entry) => entry.id === 'grok-4.5');
    expect(model?.thinkingLevels).toEqual(['low', 'high']);
    expect(model?.thinkingLevel).toBe('high');
  });

  it('removes subscription providers from config on logout', async () => {
    let credentials: Array<{ providerId: string; type: 'oauth' }> = [{ providerId: 'xai', type: 'oauth' }];
    const port = loggedInXaiPort();
    port.listCredentials = async () => credentials;
    port.logout = async () => {
      credentials = [];
      return { kind: 'ok' };
    };
    const agentDir = await mkdtemp(join(tmpdir(), 'piwin-auth-logout-'));
    await writeFile(join(agentDir, 'auth.json'), '{}\n', 'utf8');
    let config: PiwinConfig = {
      ...createDefaultPiwinConfig(),
      defaultProviderId: 'xai',
      defaultModelId: 'grok-4.6',
      providers: [
        grokSubscriptionProvider(),
        {
          id: 'custom-openai',
          name: 'Local',
          protocol: 'openai-compatible',
          baseUrl: 'http://127.0.0.1:11434/v1',
          models: [{ id: 'llama' }],
        },
      ],
    };
    const service = new SubscriptionAuthService(
      { port, piAgentDir: agentDir },
      {
        loadConfig: async () => config,
        saveConfig: async (next) => {
          config = next;
        },
      },
    );
    await service.logout('xai');
    expect(config.providers.map((provider) => provider.id)).toEqual(['custom-openai']);
    expect(config.defaultProviderId).toBeUndefined();
    expect(config.defaultModelId).toBeUndefined();
  });

  it('creates an empty Claude Code provider when the isolated credential is api_key and exposes user-added models', async () => {
    const agentDir = await mkdtemp(join(tmpdir(), 'piwin-claude-code-auth-'));
    await writeFile(
      join(agentDir, 'auth.json'),
      `${JSON.stringify({
        [CLAUDE_CODE_OAUTH_PROVIDER_ID]: {
          type: 'api_key',
          key: 'sk-ant-oat-plan',
        },
      })}\n`,
      'utf8',
    );
    const port = fakePort();
    port.listCredentials = async () => [
      { providerId: CLAUDE_CODE_OAUTH_PROVIDER_ID, type: 'api_key' },
    ];
    port.getChatCatalog = (providerId) =>
      providerId === 'anthropic'
        ? [{ id: 'claude-sonnet-4', name: 'Claude Sonnet 4' }]
        : [];
    let saved: PiwinConfig = createDefaultPiwinConfig();
    const service = new SubscriptionAuthService(
      { port, piAgentDir: agentDir },
      {
        loadConfig: async () => saved,
        saveConfig: async (next) => {
          saved = next;
        },
      },
    );
    const status = await service.status();
    expect(
      status.accounts.find((account) => account.providerId === CLAUDE_CODE_OAUTH_PROVIDER_ID)?.state,
    ).toBe('logged-in');
    await service.ensureLoggedInProviders();
    expect(saved.providers.find((provider) => provider.id === CLAUDE_CODE_OAUTH_PROVIDER_ID)).toMatchObject({
      id: CLAUDE_CODE_OAUTH_PROVIDER_ID,
      source: 'subscription',
      models: [],
    });
    expect((await service.mergeConfiguredModels({ models: [] })).models).toEqual([]);

    // Once the user adds a model manually, mergeConfiguredModels overlays it.
    saved = {
      ...saved,
      providers: saved.providers.map((provider) =>
        provider.id === CLAUDE_CODE_OAUTH_PROVIDER_ID
          ? { ...provider, models: [{ id: 'claude-sonnet-4', label: 'Claude Sonnet 4', capabilities: ['chat'] }] }
          : provider,
      ),
    };
    const merged = await service.mergeConfiguredModels({ models: [] });
    expect(merged.models).toEqual([
      {
        providerId: CLAUDE_CODE_OAUTH_PROVIDER_ID,
        providerName: 'Claude Code',
        modelId: 'claude-sonnet-4',
        label: 'Claude Sonnet 4',
        source: 'subscription',
        group: 'subscription',
      },
    ]);
  });

  it('does not treat an existing subscription provider as a channel collision', async () => {
    const config: PiwinConfig = {
      ...createDefaultPiwinConfig(),
      providers: [grokSubscriptionProvider({ id: 'openai-codex', name: 'ChatGPT Codex' })],
    };
    const service = new SubscriptionAuthService(
      { port: fakePort() },
      { loadConfig: async () => config, saveConfig: async () => undefined },
    );
    const result = await service.login({
      providerId: 'openai-codex',
      ownerDeviceId: 'desktop-1',
    });
    expect(result).toEqual(expect.objectContaining({ loginId: expect.any(String) }));
    expect(result).not.toEqual(expect.objectContaining({ code: 'collision' }));
  });

  it('refuses login when a BYOK channel occupies the subscription id', async () => {
    const config: PiwinConfig = {
      ...createDefaultPiwinConfig(),
      providers: [
        {
          id: 'openai-codex',
          name: 'Codex Key',
          protocol: 'openai-compatible',
          baseUrl: 'https://api.openai.com/v1',
          models: [{ id: 'gpt-5', label: 'GPT-5', capabilities: ['chat'] }],
        },
      ],
    };
    const service = new SubscriptionAuthService(
      { port: fakePort() },
      { loadConfig: async () => config, saveConfig: async () => undefined },
    );
    await expect(
      service.login({
        providerId: 'openai-codex',
        ownerDeviceId: 'desktop-1',
      }),
    ).resolves.toEqual({
      error: 'Channel id "openai-codex" collides with a subscription account.',
      code: 'collision',
    });
  });

  it('relocates a colliding BYOK channel when relocateChannelId matches', async () => {
    let config: PiwinConfig = {
      ...createDefaultPiwinConfig(),
      providers: [
        {
          id: 'openai-codex',
          name: 'Codex Key',
          protocol: 'openai-compatible',
          baseUrl: 'https://api.openai.com/v1',
          models: [{ id: 'gpt-5', label: 'GPT-5', capabilities: ['chat'] }],
        },
      ],
    };
    const service = new SubscriptionAuthService(
      { port: fakePort() },
      {
        loadConfig: async () => config,
        saveConfig: async (next) => {
          config = next;
        },
      },
    );
    const result = await service.login({
      providerId: 'openai-codex',
      ownerDeviceId: 'desktop-1',
      relocateChannelId: 'openai-codex',
    });
    expect(result).toEqual(expect.objectContaining({ loginId: expect.any(String) }));
    expect(config.providers.map((provider) => provider.id)).toEqual(['openai-codex-api']);
    expect(config.providers[0]?.name).toBe('Codex Key（API Key）');
  });

  it('clears the login gate and reports a failure when the auth port cannot be created', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const pushes: HostPush[] = [];
      const config: PiwinConfig = createDefaultPiwinConfig();
      const service = new SubscriptionAuthService(
        {},
        {
          createPort: async () => {
            throw new Error('pi runtime unavailable');
          },
          loadConfig: async () => config,
          saveConfig: async () => undefined,
        },
      );
      service.bindPush((message) => {
        pushes.push(message);
      });
      await expect(
        service.login({ providerId: 'xai', ownerDeviceId: 'desktop-1' }),
      ).resolves.toEqual(expect.objectContaining({ loginId: expect.any(String) }));
      await waitForPush(pushes, 'auth/login-finished');
      expect(
        pushes.find((message) => message.type === 'auth/login-finished'),
      ).toMatchObject({
        result: { providerId: 'xai', ok: false, errorCode: 'login-failed' },
      });
      // The gate must be open again, otherwise every later attempt is auth-busy.
      await expect(
        service.login({ providerId: 'xai', ownerDeviceId: 'desktop-1' }),
      ).resolves.toEqual(expect.objectContaining({ loginId: expect.any(String) }));
    } finally {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it('keeps a stored credential usable when post-login bookkeeping throws', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const pushes: HostPush[] = [];
      const config: PiwinConfig = createDefaultPiwinConfig();
      const service = new SubscriptionAuthService(
        { port: loggedInXaiPort() },
        {
          loadConfig: async () => config,
          saveConfig: async () => {
            throw new Error('config write failed');
          },
        },
      );
      service.bindPush((message) => {
        pushes.push(message);
      });
      await service.login({ providerId: 'xai', ownerDeviceId: 'desktop-1' });
      await waitForPush(pushes, 'auth/login-finished');
      expect(
        pushes.find((message) => message.type === 'auth/login-finished'),
      ).toMatchObject({ result: { providerId: 'xai', ok: true } });
      // Credential is on disk: the account must not read as logged-out.
      const status = await service.status();
      expect(status.accounts.find((account) => account.providerId === 'xai')?.state).toBe(
        'sync-error',
      );
    } finally {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it('creates an empty subscription provider row on login without seeding models or defaults', async () => {
    const pushes: HostPush[] = [];
    let config: PiwinConfig = createDefaultPiwinConfig();
    const service = new SubscriptionAuthService(
      { port: loggedInXaiPort() },
      {
        loadConfig: async () => config,
        saveConfig: async (next) => {
          config = next;
        },
      },
    );
    service.bindPush((message) => {
      pushes.push(message);
    });
    await service.login({ providerId: 'xai', ownerDeviceId: 'desktop-1' });
    await waitForPush(pushes, 'auth/login-finished');
    expect(pushes.find((message) => message.type === 'auth/login-finished')).toMatchObject({
      result: { providerId: 'xai', ok: true },
    });
    expect(config.providers).toEqual([
      {
        id: 'xai',
        name: 'Grok',
        protocol: 'openai-compatible',
        baseUrl: 'oauth://xai',
        source: 'subscription',
        category: 'package',
        models: [],
      },
    ]);
    expect(config.defaultProviderId).toBeUndefined();
    expect(config.defaultModelId).toBeUndefined();
  });

  it('returns no subscription models from mergeConfiguredModels when the provider is unconfigured or empty', async () => {
    const serviceMissingRow = new SubscriptionAuthService(
      { port: loggedInXaiPort() },
      { loadConfig: async () => createDefaultPiwinConfig(), saveConfig: async () => undefined },
    );
    expect((await serviceMissingRow.mergeConfiguredModels({ models: [] })).models).toEqual([]);

    const serviceEmptyRow = new SubscriptionAuthService(
      { port: loggedInXaiPort() },
      {
        loadConfig: async () => ({
          ...createDefaultPiwinConfig(),
          providers: [grokSubscriptionProvider({ models: [] })],
        }),
        saveConfig: async () => undefined,
      },
    );
    expect((await serviceEmptyRow.mergeConfiguredModels({ models: [] })).models).toEqual([]);
  });
});
