// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createDefaultWalkthroughConfig, type PiwinConfig } from '@piwin/contracts';
import { PiwinUiProvider } from '@piwin/ui-kit';
import { PIWIN_APPEARANCE_DARK } from '../../theme/appearance-tokens.js';
import { DesktopLocaleProvider } from '../../i18n/desktop-locale-context.js';
import { SettingsProvider, type SettingsContextValue } from '../settings-context.js';
import { OauthPage } from './oauth-page.js';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function baseConfig(): PiwinConfig {
  return {
    hostMode: 'sdk',
    providers: [],
    media: { maxPasteBytes: 1024, allowedMimeTypes: [] },
    artifact: {
      enabled: true,
      triggerMode: 'automatic',
      decisionPrompt: { mode: 'default', customPrompt: '' },
      maxBytes: 1024,
    },
    walkthrough: createDefaultWalkthroughConfig(),
  };
}


function extensionListOk(command: { type: string }) {
  if (command.type === 'extensions/ensure-bundled') {
    return {
      type: 'response' as const,
      command: command.type,
      success: true as const,
      data: { installed: ['pi-anthropic-auth'] },
    };
  }
  if (command.type === 'extensions/list') {
    return {
      type: 'response' as const,
      command: command.type,
      success: true as const,
      data: {
        extensions: [
          {
            id: 'pi-anthropic-auth',
            name: 'pi-anthropic-auth',
            description: 'Anthropic OAuth',
            source: 'bundled' as const,
            path: '/tmp/pi-anthropic-auth',
            enabled: true,
            configuredEnabled: true,
          },
        ],
      },
    };
  }
  return null;
}

describe('OauthPage & SubscriptionAccountsPanel', () => {
  let root: Root | null = null;
  let container: HTMLElement | null = null;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    root = null;
    container = null;
  });

  it('renders subscription providers including Devin plus separate Claude Code card', async () => {
    const mockRequest = vi.fn(async (command) => {
      const ext = extensionListOk(command);
      if (ext) return ext;
      if (command.type === 'pi-environment/detect') {
        return {
          type: 'response' as const,
          command: command.type,
          success: true as const,
          data: { available: false },
        };
      }
      if (command.type === 'auth/status') {
        return {
          type: 'response' as const,
          command: command.type,
          success: true as const,
          data: {
            accounts: [
              { providerId: 'kimi-coding', surface: 'v1', state: 'logged-out' },
              { providerId: 'openai-codex', surface: 'v1', state: 'logged-in' },
              { providerId: 'anthropic', surface: 'v1', state: 'logged-out' },
              { providerId: 'xai', surface: 'v1', state: 'logged-out' },
              { providerId: 'github-copilot', surface: 'v1', state: 'logged-out' },
              { providerId: 'devin', surface: 'v1', state: 'logged-out' },
            ],
          },
        };
      }
      return { type: 'response' as const, command: command.type, success: true as const, data: {} };
    });

    const hostClient = {
      request: mockRequest,
      subscribe: vi.fn(() => () => {}),
      getTransport: () => 'local',
    };

    const contextValue = {
      config: baseConfig(),
      hostClient,
      setError: vi.fn(),
      setInfo: vi.fn(),
    } as unknown as SettingsContextValue;

    await act(async () => {
      root!.render(
        <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
          <DesktopLocaleProvider locale="zh-CN" onLocaleChange={() => {}}>
            <SettingsProvider value={contextValue}>
              <OauthPage />
            </SettingsProvider>
          </DesktopLocaleProvider>
        </PiwinUiProvider>,
      );
    });

    expect(container!.querySelector('[data-testid="settings-oauth"]')).toBeTruthy();
    expect(container!.querySelector('[data-testid="subscription-accounts"]')).toBeTruthy();

    for (const id of ['kimi-coding', 'openai-codex', 'anthropic', 'anthropic-claude-code', 'xai', 'github-copilot', 'devin', 'google-ai-plan']) {
      const card = container!.querySelector(`[data-testid="subscription-account-${id}"]`);
      expect(card).toBeTruthy();
      const stateBadge = container!.querySelector(`[data-testid="subscription-account-state-${id}"]`);
      expect(stateBadge).toBeTruthy();
    }
    // Extension-path Claude sits under plain Claude in the same official list.
    const devinCard = container!.querySelector('[data-testid="subscription-account-devin"]');
    expect(devinCard?.textContent).toContain('Devin');
    expect(devinCard?.textContent).toContain('非官方接口，账号风险自负');
    expect(devinCard?.textContent).toContain('登录后可免费使用 web_search 和 code_search');

    expect(container!.querySelector('[data-testid="claude-extension-oauth"]')).toBeNull();
    expect(
      container!.querySelector(
        '[data-testid="subscription-account-anthropic-claude-code"] [data-testid="claude-extension-pill"]',
      ),
    ).toBeTruthy();
    expect(
      container!.querySelector(
        '[data-testid="subscription-account-anthropic"] [data-testid="claude-extension-pill"]',
      ),
    ).toBeNull();

    const refreshBtn = container!.querySelector('[data-testid="subscription-refresh-catalog"]') as HTMLButtonElement;
    expect(refreshBtn).toBeTruthy();
    expect(refreshBtn.textContent).toMatch(/刷新模型/);

    await act(async () => {
      refreshBtn.click();
      await Promise.resolve();
    });
    expect(mockRequest).toHaveBeenCalledWith({ type: 'auth/refresh-catalog' });

    const codexState = container!.querySelector('[data-testid="subscription-account-state-openai-codex"]');
    expect(codexState?.textContent).toContain('已连接');
    expect(
      container!.querySelector(
        '[data-testid="subscription-account-anthropic"] [data-testid="subscription-billing-notice"]',
      ),
    ).toBeNull();
  });

  it('renders an extension-owned account card from Host metadata without a quota toggle', async () => {
    const mockRequest = vi.fn(async (command) => {
      const ext = extensionListOk(command);
      if (ext) return ext;
      if (command.type === 'auth/status') {
        return {
          type: 'response' as const,
          command: command.type,
          success: true as const,
          data: {
            accounts: [
              {
                providerId: 'acme-cloud',
                surface: 'v1',
                state: 'logged-in',
                extension: { displayName: 'Acme Cloud' },
              },
            ],
          },
        };
      }
      return { type: 'response' as const, command: command.type, success: true as const, data: {} };
    });
    const contextValue = {
      config: baseConfig(),
      hostClient: { request: mockRequest, subscribe: vi.fn(() => () => {}), getTransport: () => 'local' },
      setError: vi.fn(),
      setInfo: vi.fn(),
    } as unknown as SettingsContextValue;

    await act(async () => {
      root!.render(
        <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
          <DesktopLocaleProvider locale="zh-CN" onLocaleChange={() => {}}>
            <SettingsProvider value={contextValue}>
              <OauthPage />
            </SettingsProvider>
          </DesktopLocaleProvider>
        </PiwinUiProvider>,
      );
    });

    const card = container!.querySelector('[data-testid="subscription-account-acme-cloud"]');
    expect(card?.textContent).toContain('Acme Cloud');
    expect(card?.textContent).toContain('社区扩展');
    expect(
      container!.querySelector('[data-testid="subscription-account-state-acme-cloud"]')?.textContent,
    ).toContain('已连接');
    expect(container!.querySelector('[data-testid="subscription-quota-toggle-acme-cloud"]')).toBeNull();
  });

  it('toasts the extra-usage warning after Claude OAuth login finishes', async () => {
    let push: ((message: { type: string; result?: { loginId: string; providerId: string; ok: boolean } }) => void) | undefined;
    const setInfo = vi.fn();
    const mockRequest = vi.fn(async (command) => {
      const ext = extensionListOk(command);
      if (ext) return ext;
      if (command.type === 'auth/status') {
        return {
          type: 'response' as const,
          command: command.type,
          success: true as const,
          data: {
            accounts: [{ providerId: 'anthropic', surface: 'v1', state: 'logged-in' }],
          },
        };
      }
      return { type: 'response' as const, command: command.type, success: true as const, data: {} };
    });
    const hostClient = {
      request: mockRequest,
      subscribe: vi.fn((handler) => {
        push = handler;
        return () => {};
      }),
      getTransport: () => 'local',
    };
    const contextValue = {
      config: baseConfig(),
      hostClient,
      setError: vi.fn(),
      setInfo,
    } as unknown as SettingsContextValue;

    await act(async () => {
      root!.render(
        <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
          <DesktopLocaleProvider locale="zh-CN" onLocaleChange={() => {}}>
            <SettingsProvider value={contextValue}>
              <OauthPage />
            </SettingsProvider>
          </DesktopLocaleProvider>
        </PiwinUiProvider>,
      );
    });

    await act(async () => {
      push?.({
        type: 'auth/login-finished',
        result: { loginId: 'login-1', providerId: 'anthropic', ok: true },
      });
    });
    expect(setInfo).toHaveBeenCalledWith(expect.stringContaining('extra usage'), 'warning');
  });

  it('toasts a failed Codex sign-in instead of closing silently', async () => {
    let push: ((message: unknown) => void) | undefined;
    const setError = vi.fn();
    const mockRequest = vi.fn(async (command) => {
      const ext = extensionListOk(command);
      if (ext) return ext;
      if (command.type === 'auth/status') {
        return {
          type: 'response' as const,
          command: command.type,
          success: true as const,
          data: {
            accounts: [{ providerId: 'openai-codex', surface: 'v1', state: 'logged-out' }],
          },
        };
      }
      return { type: 'response' as const, command: command.type, success: true as const, data: {} };
    });
    const hostClient = {
      request: mockRequest,
      subscribe: vi.fn((handler) => {
        push = handler;
        return () => {};
      }),
      getTransport: () => 'local',
    };
    const contextValue = {
      config: baseConfig(),
      hostClient,
      setError,
      setInfo: vi.fn(),
    } as unknown as SettingsContextValue;

    await act(async () => {
      root!.render(
        <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
          <DesktopLocaleProvider locale="zh-CN" onLocaleChange={() => {}}>
            <SettingsProvider value={contextValue}>
              <OauthPage />
            </SettingsProvider>
          </DesktopLocaleProvider>
        </PiwinUiProvider>,
      );
    });

    await act(async () => {
      push?.({
        type: 'auth/prompt',
        prompt: {
          loginId: 'login-1',
          promptId: 'prompt-1',
          providerId: 'openai-codex',
          kind: 'auth_url',
          url: 'https://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback',
        },
      });
    });
    await act(async () => {
      push?.({
        type: 'auth/login-finished',
        result: {
          loginId: 'login-1',
          providerId: 'openai-codex',
          ok: false,
          errorCode: 'provider-authentication',
        },
      });
    });

    // Pi shows the browser success page before exchanging the code, so the panel
    // must say why sign-in failed — and keep the callback field open.
    const shown = setError.mock.calls.map((call) => String(call[0])).join('\n');
    expect(shown).toContain('登录未完成');
    expect(shown).not.toContain('provider-authentication');
    expect(container!.textContent).toContain('回调 URL');
  });

  it('closes a failed Grok device-code sign-in without a callback field', async () => {
    let push: ((message: unknown) => void) | undefined;
    const setError = vi.fn();
    const mockRequest = vi.fn(async (command) => {
      const ext = extensionListOk(command);
      if (ext) return ext;
      if (command.type === 'auth/status') {
        return {
          type: 'response' as const,
          command: command.type,
          success: true as const,
          data: { accounts: [{ providerId: 'xai', surface: 'v1', state: 'logged-out' }] },
        };
      }
      return { type: 'response' as const, command: command.type, success: true as const, data: {} };
    });
    const hostClient = {
      request: mockRequest,
      subscribe: vi.fn((handler) => {
        push = handler;
        return () => {};
      }),
      getTransport: () => 'local',
    };
    const contextValue = {
      config: baseConfig(),
      hostClient,
      setError,
      setInfo: vi.fn(),
    } as unknown as SettingsContextValue;

    await act(async () => {
      root!.render(
        <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
          <DesktopLocaleProvider locale="zh-CN" onLocaleChange={() => {}}>
            <SettingsProvider value={contextValue}>
              <OauthPage />
            </SettingsProvider>
          </DesktopLocaleProvider>
        </PiwinUiProvider>,
      );
    });

    await act(async () => {
      push?.({
        type: 'auth/login-finished',
        result: { loginId: 'login-1', providerId: 'xai', ok: false, errorCode: 'oauth-network' },
      });
    });

    const shown = setError.mock.calls.map((call) => String(call[0])).join('\n');
    expect(shown).toContain('连不上该平台的登录服务');
    expect(shown).not.toContain('浏览器已授权');
    expect(container!.querySelector('[data-testid="subscription-inline-drawer-xai"]')).toBeNull();
    expect(container!.textContent).not.toContain('回调 URL');
  });

  it('sends auth/login with a caller-owned idempotency key', async () => {
    const mockRequest = vi.fn(async (command) => {
      const ext = extensionListOk(command);
      if (ext) return ext;
      if (command.type === 'auth/status') {
        return {
          type: 'response' as const,
          command: command.type,
          success: true as const,
          data: { accounts: [] },
        };
      }
      return {
        type: 'response' as const,
        command: command.type,
        success: true as const,
        data: { loginId: 'login-1' },
      };
    });
    const hostClient = {
      request: mockRequest,
      subscribe: vi.fn(() => () => {}),
      getTransport: () => 'remote' as const,
      getRemoteTarget: () => ({ endpoint: 'ws://127.0.0.1:8787' }),
    };
    const contextValue = {
      config: baseConfig(),
      hostClient,
      setError: vi.fn(),
      setInfo: vi.fn(),
    } as unknown as SettingsContextValue;

    await act(async () => {
      root!.render(
        <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
          <DesktopLocaleProvider locale="zh-CN" onLocaleChange={() => {}}>
            <SettingsProvider value={contextValue}>
              <OauthPage />
            </SettingsProvider>
          </DesktopLocaleProvider>
        </PiwinUiProvider>,
      );
    });

    const login = container!.querySelector(
      '[data-testid="subscription-account-kimi-coding"] button',
    );
    expect(login).toBeTruthy();
    await act(async () => {
      login!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const loginCall = mockRequest.mock.calls.find(
      (call) => (call[0] as { type?: string }).type === 'auth/login',
    ) as [unknown, { idempotencyKey: string } | undefined] | undefined;
    expect(loginCall?.[0]).toMatchObject({
      type: 'auth/login',
      input: { providerId: 'kimi-coding', preferLoopback: true, openAuthUrlOnHost: false },
    });
    expect(loginCall?.[1]).toEqual({
      idempotencyKey: expect.any(String),
    });
  });

  it('renders device code prompt dialog with copyable user code and verification link', async () => {
    const mockRequest = vi.fn(async (command) => {
      const ext = extensionListOk(command);
      if (ext) return ext;
      if (command.type === 'auth/status') {
        return {
          type: 'response' as const,
          command: command.type,
          success: true as const,
          data: {
            accounts: [
              { providerId: 'xai', surface: 'v1', state: 'logging-in' },
            ],
            activeLogin: {
              loginId: 'login-123',
              providerId: 'xai',
              ownerDeviceId: 'device-1',
              ownerConnected: true,
              startedAt: new Date().toISOString(),
              currentPrompt: {
                loginId: 'login-123',
                promptId: 'prompt-1',
                providerId: 'xai',
                kind: 'device_code',
                userCode: 'ABCD-1234',
                verificationUri: 'https://x.ai/verify',
                expiresInSeconds: 600,
              },
            },
          },
        };
      }
      return { type: 'response' as const, command: command.type, success: true as const, data: {} };
    });

    const hostClient = {
      request: mockRequest,
      subscribe: vi.fn(() => () => {}),
      getTransport: () => 'local',
    };

    const contextValue = {
      config: baseConfig(),
      hostClient,
      setError: vi.fn(),
      setInfo: vi.fn(),
    } as unknown as SettingsContextValue;

    await act(async () => {
      root!.render(
        <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
          <DesktopLocaleProvider locale="zh-CN" onLocaleChange={() => {}}>
            <SettingsProvider value={contextValue}>
              <OauthPage />
            </SettingsProvider>
          </DesktopLocaleProvider>
        </PiwinUiProvider>,
      );
    });

    expect(container!.querySelector('[data-testid="subscription-inline-drawer-xai"]')).toBeTruthy();
    const prompt = container!.querySelector('[data-testid="subscription-login-prompt"]');
    expect(prompt).toBeTruthy();
    const code = container!.querySelector('[data-testid="subscription-device-code"]');
    expect(code?.textContent).toBe('ABCD-1234');
    expect(prompt?.textContent).toContain('打开验证页面');
    expect(prompt?.textContent).toContain('复制链接');
  });

  it('toggles quota drawer and displays heterogeneous quota windows on connected cards', async () => {
    const mockRequest = vi.fn(async (command) => {
      const ext = extensionListOk(command);
      if (ext) return ext;
      if (command.type === 'auth/status') {
        return {
          type: 'response' as const,
          command: command.type,
          success: true as const,
          data: {
            accounts: [
              { providerId: 'openai-codex', surface: 'v1', state: 'logged-in' },
            ],
          },
        };
      }
      if (command.type === 'auth/quota') {
        return {
          type: 'response' as const,
          command: command.type,
          success: true as const,
          data: {
            quota: {
              providerId: 'openai-codex',
              accountEmailOrId: 'codex@example.com',
              planType: 'Plus',
              activeResets: {
                count: 2,
                slots: [{ index: 1, label: '第 1 次', expiresText: '10/04 09:10' }],
                canTriggerReset: true,
              },
              groups: [
                {
                  windows: [
                    {
                      label: '5 小时限额',
                      type: 'used',
                      percentage: 37,
                      valueText: '已用 37%',
                      colorTone: 'amber',
                    },
                  ],
                },
              ],
              lastUpdated: new Date().toISOString(),
            },
          },
        };
      }
      return { type: 'response' as const, command: command.type, success: true as const, data: {} };
    });

    const hostClient = {
      request: mockRequest,
      subscribe: vi.fn(() => () => {}),
      getTransport: () => 'local',
    };

    const contextValue = {
      config: baseConfig(),
      hostClient,
      setError: vi.fn(),
      setInfo: vi.fn(),
    } as unknown as SettingsContextValue;

    await act(async () => {
      root!.render(
        <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
          <DesktopLocaleProvider locale="zh-CN" onLocaleChange={() => {}}>
            <SettingsProvider value={contextValue}>
              <OauthPage />
            </SettingsProvider>
          </DesktopLocaleProvider>
        </PiwinUiProvider>,
      );
    });

    const toggleBtn = container!.querySelector('[data-testid="subscription-quota-toggle-openai-codex"]') as HTMLButtonElement;
    expect(toggleBtn).toBeTruthy();

    // Click toggle to fetch and open drawer
    await act(async () => {
      toggleBtn.click();
    });

    expect(mockRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'auth/quota',
        input: { providerId: 'openai-codex', forceRefresh: false },
      }),
    );

    const drawer = container!.querySelector('[data-testid="subscription-quota-drawer-openai-codex"]');
    expect(drawer).toBeTruthy();
    expect(drawer?.textContent).toContain('codex@example.com');
    expect(drawer?.textContent).toContain('5 小时限额');
    expect(drawer?.textContent).toContain('已用 37%');
    expect(drawer?.textContent).toContain('主动重置可用次数');
  });

  it('labels Claude quota windows as official-only and highlights extra usage', async () => {
    const mockRequest = vi.fn(async (command) => {
      const ext = extensionListOk(command);
      if (ext) return ext;
      if (command.type === 'auth/status') {
        return {
          type: 'response' as const,
          command: command.type,
          success: true as const,
          data: {
            accounts: [{ providerId: 'anthropic', surface: 'v1', state: 'logged-in' }],
          },
        };
      }
      if (command.type === 'auth/quota') {
        return {
          type: 'response' as const,
          command: command.type,
          success: true as const,
          data: {
            quota: {
              providerId: 'anthropic',
              planType: 'Max',
              groups: [
                {
                  windows: [
                    { label: '5 小时限额', type: 'used', percentage: 10, valueText: '已用 10%' },
                  ],
                },
              ],
              payg: { enabled: false, usedText: 'US$0.00 / US$0.00' },
              lastUpdated: new Date().toISOString(),
            },
          },
        };
      }
      return { type: 'response' as const, command: command.type, success: true as const, data: {} };
    });
    const hostClient = {
      request: mockRequest,
      subscribe: vi.fn(() => () => {}),
      getTransport: () => 'local',
    };
    const contextValue = {
      config: baseConfig(),
      hostClient,
      setError: vi.fn(),
      setInfo: vi.fn(),
    } as unknown as SettingsContextValue;

    await act(async () => {
      root!.render(
        <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
          <DesktopLocaleProvider locale="zh-CN" onLocaleChange={() => {}}>
            <SettingsProvider value={contextValue}>
              <OauthPage />
            </SettingsProvider>
          </DesktopLocaleProvider>
        </PiwinUiProvider>,
      );
    });

    const toggleBtn = container!.querySelector(
      '[data-testid="subscription-quota-toggle-anthropic"]',
    ) as HTMLButtonElement;
    await act(async () => {
      toggleBtn.click();
    });

    const drawer = container!.querySelector('[data-testid="subscription-quota-drawer-anthropic"]');
    expect(drawer?.textContent).toContain('官方客户端');
    expect(container!.querySelector('[data-testid="subscription-extra-usage-card"]')?.textContent).toContain(
      'Extra usage',
    );
  });

  it('shows vendor error text in the drawer instead of a settings toast', async () => {
    const setError = vi.fn();
    const mockRequest = vi.fn(async (command) => {
      const ext = extensionListOk(command);
      if (ext) return ext;
      if (command.type === 'auth/status') {
        return {
          type: 'response' as const,
          command: command.type,
          success: true as const,
          data: {
            accounts: [{ providerId: 'xai', surface: 'v1', state: 'logged-in' }],
          },
        };
      }
      if (command.type === 'auth/quota') {
        return {
          type: 'response' as const,
          command: command.type,
          success: false as const,
          error: 'Unhandled command',
        };
      }
      return { type: 'response' as const, command: command.type, success: true as const, data: {} };
    });

    const hostClient = {
      request: mockRequest,
      subscribe: vi.fn(() => () => {}),
      getTransport: () => 'local',
    };

    const contextValue = {
      config: baseConfig(),
      hostClient,
      setError,
      setInfo: vi.fn(),
    } as unknown as SettingsContextValue;

    await act(async () => {
      root!.render(
        <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
          <DesktopLocaleProvider locale="zh-CN" onLocaleChange={() => {}}>
            <SettingsProvider value={contextValue}>
              <OauthPage />
            </SettingsProvider>
          </DesktopLocaleProvider>
        </PiwinUiProvider>,
      );
    });

    const toggleBtn = container!.querySelector('[data-testid="subscription-quota-toggle-xai"]') as HTMLButtonElement;
    await act(async () => {
      toggleBtn.click();
    });

    expect(setError).not.toHaveBeenCalled();
    const empty = container!.querySelector('[data-testid="subscription-quota-empty"]');
    expect(empty?.textContent).toContain('Unhandled command');
  });

  it('shows a recommended ingest button and applies after confirm', async () => {
    const mockRequest = vi.fn(async (command) => {
      const ext = extensionListOk(command);
      if (ext) return ext;
      if (command.type === 'pi-environment/detect') {
        return {
          type: 'response' as const,
          command: command.type,
          success: true as const,
          data: { available: true, piAgentDir: '/home/user/.pi/agent' },
        };
      }
      if (command.type === 'pi-environment/preview') {
        return {
          type: 'response' as const,
          command: command.type,
          success: true as const,
          data: {
            available: true,
            sourcePath: '/home/user/.pi/agent',
            missingProviderIds: ['openai-codex', 'xai'],
            followedExtensionCount: 2,
            followedSkillCount: 1,
          },
        };
      }
      if (command.type === 'pi-environment/apply') {
        return {
          type: 'response' as const,
          command: command.type,
          success: true as const,
          data: {
            ok: true,
            skipped: false,
            copiedProviderIds: ['openai-codex', 'xai'],
          },
        };
      }
      if (command.type === 'auth/status') {
        return {
          type: 'response' as const,
          command: command.type,
          success: true as const,
          data: { accounts: [] },
        };
      }
      return { type: 'response' as const, command: command.type, success: true as const, data: {} };
    });
    const hostClient = {
      request: mockRequest,
      subscribe: vi.fn(() => () => {}),
      getTransport: () => 'local',
    };
    const setInfo = vi.fn();
    const contextValue = {
      config: baseConfig(),
      hostClient,
      setError: vi.fn(),
      setInfo,
    } as unknown as SettingsContextValue;

    await act(async () => {
      root!.render(
        <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
          <DesktopLocaleProvider locale="zh-CN" onLocaleChange={() => {}}>
            <SettingsProvider value={contextValue}>
              <OauthPage />
            </SettingsProvider>
          </DesktopLocaleProvider>
        </PiwinUiProvider>,
      );
    });

    const button = container!.querySelector(
      '[data-testid="pi-environment-ingest-button"]',
    ) as HTMLButtonElement;
    expect(button).toBeTruthy();
    expect(button.textContent).toContain('接入本机 Pi 配置');
    await act(async () => {
      button.click();
    });
    const confirm = document.querySelector(
      '[data-testid="confirm-dialog-confirm"]',
    ) as HTMLButtonElement;
    expect(confirm).toBeTruthy();
    expect(document.body.textContent).toContain('openai-codex');
    await act(async () => {
      confirm.click();
    });
    expect(mockRequest.mock.calls.some((call) => (call[0] as { type?: string }).type === 'pi-environment/apply')).toBe(
      true,
    );
  });
});
