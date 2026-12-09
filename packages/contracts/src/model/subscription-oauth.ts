/**
 * Pi 原生订阅与厂商 OAuth 账号管理、登录交互及命名避让工具。
 * 订阅账号凭据存在 `{PIWIN_ROOT}/pi-agent/auth.json`，BYOK 通道仍存在 `config.providers[]`。
 * 本模块定义内置订阅白名单（如 `openai-codex`、`anthropic`、`xai`）、多端登录命令与推送结构、
 * 鉴权错误码、扩展免登录 Provider 声明解析，以及不冲突的 Provider ID/名称分配函数。
 *
 * Pi-native subscription / vendor OAuth.
 * Accounts live in {PIWIN_ROOT}/pi-agent/auth.json; channels stay in config.providers[].
 * Allowlist is Pi subscription OAuth (isSubscription), not every Pi oauth helper.
 * OpenRouter is a BYOK key channel. Radius is a gateway helper. Antigravity is not in Pi.
 */

/** V1 标准订阅卡片支持的内置 OAuth Provider ID 白名单（如 `openai-codex`、`anthropic`、`xai`）。 */
export const V1_SUBSCRIPTION_PROVIDER_IDS = [
  'kimi-coding',
  'openai-codex',
  'anthropic',
  'xai',
  'github-copilot',
  'devin',
  'google-ai-plan',
] as const;

/** V1 标准订阅 Provider ID 类型。 */
export type V1SubscriptionProviderId = (typeof V1_SUBSCRIPTION_PROVIDER_IDS)[number];

/**
 * Claude Code 专用 OAuth Provider ID，与 V1 的 `anthropic`（按 extra usage 计费）分开维护，
 * 拥有独立的 `auth.json` 键与套餐额度路径。
 * Claude Code / pi-anthropic-auth path — plan-quota shaping, independent of
 * the v1 `anthropic` extra-usage card. Own auth.json key + Models provider.
 */
export const CLAUDE_CODE_OAUTH_PROVIDER_ID = 'anthropic-claude-code' as const;
/** Claude Code OAuth Provider ID 字面量类型。 */
export type ClaudeCodeOauthProviderId = typeof CLAUDE_CODE_OAUTH_PROVIDER_ID;

/**
 * 所有由 Host 托管的内置订阅 OAuth Provider ID（包含 V1 列表与 `anthropic-claude-code`）。
 * Every Host-managed subscription OAuth id (v1 cards + Claude Code card).
 */
export const SUBSCRIPTION_OAUTH_PROVIDER_IDS = [
  ...V1_SUBSCRIPTION_PROVIDER_IDS,
  CLAUDE_CODE_OAUTH_PROVIDER_ID,
] as const;

/** Host 托管的内置订阅 OAuth Provider ID 类型。 */
export type SubscriptionOauthProviderId = (typeof SUBSCRIPTION_OAUTH_PROVIDER_IDS)[number];

/**
 * 仅在诊断命令（`doctor`）里列出、不展示为订阅账号卡片的额外 OAuth ID 列表。
 * Extra stored oauth we may list in doctor but never put on a card.
 */
export const IGNORED_SUBSCRIPTION_PROVIDER_IDS: readonly string[] = [];

/** 仅诊断可见、不展示卡片的订阅 Provider ID 类型。 */
export type IgnoredSubscriptionProviderId = string;

/** 默认订阅回退顺序（与 V1 列表顺序一致）。 */
export const SUBSCRIPTION_DEFAULT_FALLBACK_ORDER = V1_SUBSCRIPTION_PROVIDER_IDS;

/** 订阅账号当前状态：未登录（`logged-out`）、登录中（`logging-in`）、已登录（`logged-in`）、需重登（`needs-reauth`）、同步失败（`sync-error`）。 */
export type SubscriptionAccountState =
  | 'logged-out'
  | 'logging-in'
  | 'logged-in'
  | 'needs-reauth'
  | 'sync-error';

/** 订阅账号的展示位置：`v1` 显示为标准卡片，`ignored` 仅在诊断输出中可见。 */
export type SubscriptionSurface = 'v1' | 'ignored';

/** 模型配置来源：用户自配通道（`channel`）、订阅 OAuth（`subscription`）或扩展提供（`extension`）。 */
export type ModelSource = 'channel' | 'subscription' | 'extension';

/** 已配置对话模型在前端分组列表中的归属类别。 */
export type ConfiguredChatModelGroup = 'subscription' | 'channel' | 'extension';

/**
 * 由已启用扩展（而非 Pi/piwin 内置）提供的订阅账号展示信息，客户端据此动态渲染卡片标题。
 * Present when an enabled managed extension (not Pi/piwin) owns this account.
 * Shells render such cards from this metadata instead of a built-in copy table.
 */
export type SubscriptionAccountExtension = {
  displayName: string;
};

/** 单个订阅账号的状态快照；若与已有 BYOK 通道 ID 重名，会通过 `collidingChannelId` 标出。 */
export type SubscriptionAccount = {
  providerId: string;
  surface: SubscriptionSurface;
  state: SubscriptionAccountState;
  collidingChannelId?: string;
  extension?: SubscriptionAccountExtension;
};

/** OAuth 登录过程中 Host 发给客户端的交互提示类型（如 `auth_url` 打开授权页、`device_code` 展示设备码、`manual_code` 粘贴回调链接）。 */
export type AuthPromptKind =
  | 'info'
  | 'progress'
  | 'auth_url'
  | 'device_code'
  | 'select'
  | 'text'
  | 'secret'
  | 'manual_code'
  | 'prompt-cancelled';

/** `select` 类型登录提示中的单个选项（如选择组织或工作区）。 */
export type AuthPromptOption = {
  id: string;
  label: string;
  description?: string;
};

/** 登录提示中附带的可点击外部链接。 */
export type AuthPromptLink = {
  url: string;
  label?: string;
};

/** 登录交互提示数据，统一承载授权链接、设备码、选项列表及是否需要用户提交回复。 */
export type AuthPromptPayload = {
  loginId: string;
  promptId: string;
  providerId: string;
  kind: AuthPromptKind;
  message?: string;
  url?: string;
  instructions?: string;
  links?: readonly AuthPromptLink[];
  userCode?: string;
  verificationUri?: string;
  intervalSeconds?: number;
  expiresInSeconds?: number;
  options?: readonly AuthPromptOption[];
  placeholder?: string;
  expectsResponse?: boolean;
};

/**
 * 脱敏后的进行中登录状态（供客户端重连后继续显示），绝不包含用户之前提交过的密钥或验证码。
 * Sanitized in-flight login for reconnect. Never includes respond values.
 */
export type ActiveLoginStatus = {
  loginId: string;
  providerId: string;
  ownerDeviceId: string;
  ownerConnected: boolean;
  startedAt: string;
  currentPrompt?: AuthPromptPayload;
  authUrl?: AuthPromptPayload;
};

/** `auth/status` 命令返回结果：所有订阅账号状态及当前进行中的登录（如有）。 */
export type AuthStatusData = {
  accounts: SubscriptionAccount[];
  activeLogin?: ActiveLoginStatus;
};

/** `auth/login` 命令参数：指定目标订阅方、发起设备 ID 及本地回调/浏览器打开选项。 */
export type AuthLoginInput = {
  providerId: string;
  ownerDeviceId: string;
  relocateChannelId?: string;
  /** Codex/Claude use the browser + paste-callback flow. Device code is not the default. */
  preferLoopback?: boolean;
  /**
   * Host opens the verification URL in the system browser.
   * Desktop opens the URL itself; pass false so Grok/Codex do not get two tabs.
   * Omit (CLI) to keep Host opening.
   */
  openAuthUrlOnHost?: boolean;
};

/** `auth/login` 受理后返回的登录会话 ID。 */
export type AuthLoginData = {
  loginId: string;
};

/**
 * `auth/refresh-catalog` 成功后的返回数据（刷新模型目录数量）；拉取失败时走 Host 错误响应。
 * Successful `auth/refresh-catalog` payload. Overlay pull failed uses the Host error response.
 */
export type AuthRefreshCatalogData = {
  modelCount: number;
};


/** `auth/respond` 命令参数：向指定登录提示提交用户输入（如手动粘贴的回调 URL 或验证码）。 */
export type AuthRespondInput = {
  loginId: string;
  promptId: string;
  value: string;
  ownerDeviceId?: string;
};

/** `auth/claim` 命令参数：由另一台已连接设备接管进行中的登录会话。 */
export type AuthClaimInput = {
  loginId: string;
  ownerDeviceId?: string;
};

/** `auth/logout` 命令参数：注销指定订阅 Provider 的本地 OAuth 凭据。 */
export type AuthLogoutInput = {
  providerId: string;
};

/**
 * 新登录成功后由 Host 顺带自动启用的关联能力（如登录 Devin 后自动开启 `code-search` 和 `web-search-source`），
 * 供客户端向用户展示提示。
 * What the Host set up because a new sign-in now backs it (e.g. Devin's token
 * powering code_search and a web-search source), for the client to report.
 */
export type SubscriptionLoginFollowUp = {
  /** Features switched on by this sign-in; empty when the user had set them up already. */
  enabled: Array<'code-search' | 'web-search-source'>;
  /** Web search still prefers model-native search, so the new source would rarely run. */
  suggestExternalSearchPriority?: boolean;
};

/** `auth/login-finished` 推送数据：报告登录是否成功、错误码、被改名迁移的冲突通道 ID 及连带启用的功能。 */
export type AuthLoginFinishedData = {
  loginId: string;
  providerId: string;
  ok: boolean;
  errorCode?: string;
  newChannelId?: string;
  followUp?: SubscriptionLoginFollowUp;
};

/** `auth/updated` 推送数据：广播最新的订阅账号列表。 */
export type AuthUpdatedData = {
  accounts: SubscriptionAccount[];
};

import type {
  AuthQuotaInput,
  AuthResetQuotaInput,
  SubscriptionAccountQuota,
} from './subscription-quota.js';

/** 订阅鉴权与配额相关的全部 Host 命令（登录、回复、取消、接管、注销、查配额、刷新目录）。 */
export type SubscriptionAuthCommand =
  | { id?: string; type: 'auth/status' }
  | { id?: string; type: 'auth/login'; input: AuthLoginInput }
  | { id?: string; type: 'auth/respond'; input: AuthRespondInput }
  | { id?: string; type: 'auth/cancel'; loginId: string; ownerDeviceId?: string }
  | { id?: string; type: 'auth/claim'; input: AuthClaimInput }
  | { id?: string; type: 'auth/logout'; input: AuthLogoutInput }
  | { id?: string; type: 'auth/quota'; input: AuthQuotaInput }
  | { id?: string; type: 'auth/reset-quota'; input: AuthResetQuotaInput }
  | { id?: string; type: 'auth/refresh-catalog' };

/** Host 向客户端广播的订阅鉴权与配额推送事件。 */
export type SubscriptionAuthPush =
  | { type: 'auth/prompt'; prompt: AuthPromptPayload }
  | { type: 'auth/updated'; accounts: SubscriptionAccount[] }
  | { type: 'auth/login-finished'; result: AuthLoginFinishedData }
  | { type: 'auth/quota-updated'; quota: SubscriptionAccountQuota };

/** Host 定义的标准订阅鉴权错误码列表，与前端 `subscription-login-failure.ts` 的提示文案一一对应。 */
export const AUTH_PROBLEM_CODES = [
  'unsupported-subscription-provider',
  'auth-busy',
  'auth-not-owner',
  'ticket-consumed',
  'collision',
  'credential-sync-failed',
  'oauth-callback-port-busy',
  'oauth-network',
  'auth-store-unreadable',
  'provider-authentication',
] as const;

/** 标准订阅鉴权错误码类型。 */
export type AuthProblemCode = (typeof AUTH_PROBLEM_CODES)[number];

/** 单次登录会话无交互时的超时时间（15 分钟）。 */
export const AUTH_LOGIN_IDLE_MS = 15 * 60 * 1000;
/** `auth.json` 文件变动后触发 `auth/updated` 广播的防抖间隔（100ms）。 */
export const AUTH_UPDATED_DEBOUNCE_MS = 100;
/** Codex OAuth 本地回调监听端口（1455）。 */
export const CODEX_OAUTH_CALLBACK_PORT = 1455;
/** Devin OAuth 本地回调监听端口（59653）。 */
export const DEVIN_OAUTH_CALLBACK_PORT = 59653;

/** V1 订阅 Provider 的展示名与 `oauth://` 标识映射（如 `xai` → `Grok` / `oauth://xai`）。 */
export const V1_SUBSCRIPTION_PROVIDER_META: Record<
  V1SubscriptionProviderId,
  { readonly name: string; readonly oauthOrigin: string }
> = {
  'kimi-coding': { name: 'Kimi Code', oauthOrigin: 'oauth://kimi-coding' },
  'openai-codex': { name: 'ChatGPT Codex', oauthOrigin: 'oauth://openai-codex' },
  anthropic: { name: 'Claude', oauthOrigin: 'oauth://anthropic' },
  xai: { name: 'Grok', oauthOrigin: 'oauth://xai' },
  'github-copilot': { name: 'GitHub Copilot', oauthOrigin: 'oauth://github-copilot' },
  devin: { name: 'Devin', oauthOrigin: 'oauth://devin' },
  'google-ai-plan': { name: 'Google AI Ultra', oauthOrigin: 'oauth://google-ai-plan' },
};

/** Claude Code 订阅 Provider 的展示名与 `oauth://` 标识。 */
export const CLAUDE_CODE_OAUTH_PROVIDER_META = {
  name: 'Claude Code',
  oauthOrigin: 'oauth://anthropic-claude-code',
} as const;

/** 所有 Host 托管订阅 Provider（V1 + Claude Code）的展示信息总表。 */
export const SUBSCRIPTION_OAUTH_PROVIDER_META: Record<
  SubscriptionOauthProviderId,
  { readonly name: string; readonly oauthOrigin: string }
> = {
  ...V1_SUBSCRIPTION_PROVIDER_META,
  [CLAUDE_CODE_OAUTH_PROVIDER_ID]: CLAUDE_CODE_OAUTH_PROVIDER_META,
};

/** 判断 `providerId` 是否为 V1 标准订阅 Provider（如 `'openai-codex'`）。 */
export function isV1SubscriptionProviderId(providerId: string): providerId is V1SubscriptionProviderId {
  return (V1_SUBSCRIPTION_PROVIDER_IDS as readonly string[]).includes(providerId);
}

/** 判断 `providerId` 是否为 Claude Code 专用订阅 Provider（`'anthropic-claude-code'`）。 */
export function isClaudeCodeOauthProviderId(
  providerId: string,
): providerId is ClaudeCodeOauthProviderId {
  return providerId === CLAUDE_CODE_OAUTH_PROVIDER_ID;
}

/** 判断 `providerId` 是否为任意 Host 托管的内置订阅 OAuth Provider（含 V1 与 Claude Code）。 */
export function isSubscriptionOauthProviderId(
  providerId: string,
): providerId is SubscriptionOauthProviderId {
  return (SUBSCRIPTION_OAUTH_PROVIDER_IDS as readonly string[]).includes(providerId);
}

/**
 * 将产品侧订阅 ID 映射为 Pi 底层执行 OAuth 登录所用的 ID
 * （如 `'anthropic-claude-code'` 复用 Pi 原生的 `'anthropic'` 登录流程，其余原样返回）。
 * Pi login id used to obtain tokens (Claude Code reuses native anthropic OAuth).
 */
export function piOauthLoginProviderId(providerId: string): string {
  return isClaudeCodeOauthProviderId(providerId) ? 'anthropic' : providerId;
}

/**
 * 判断 Provider 配置是否来自订阅 OAuth 账号（`source === 'subscription'`，非 BYOK 通道）。
 * Models-page provider seeded from a v1 OAuth account. Not a BYOK channel.
 */
export function isSubscriptionProvider(provider: { source?: string }): boolean {
  return provider.source === 'subscription';
}

/**
 * 判断 Provider 配置是否为 BYOK / CPA / 自定义通道（未填 `source` 时默认按通道处理）。
 * BYOK / CPA / custom channel. Omitted `source` is a channel.
 */
export function isChannelProvider(provider: { source?: string }): boolean {
  return provider.source === undefined || provider.source === 'channel';
}

/** 判断给定 Provider ID 是否属于仅诊断可见、不渲染卡片的忽略列表。 */
export function isIgnoredSubscriptionProviderId(providerId: string): boolean {
  return IGNORED_SUBSCRIPTION_PROVIDER_IDS.includes(providerId);
}

/**
 * Provider ids an extension may claim via `piwin.json` `authProvider`.
 * Lowercase slug so the id is safe as an auth.json key, config provider id,
 * and `oauth://` origin. Built-in Host subscription ids stay reserved.
 */
const EXTENSION_AUTH_PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** 校验扩展在 `piwin.json` 中声明的 `authProvider` ID（须为小写字母/数字/短横线，且不能占用内置订阅 ID）。 */
export function isValidExtensionAuthProviderId(providerId: string): boolean {
  return (
    EXTENSION_AUTH_PROVIDER_ID_PATTERN.test(providerId) &&
    !isSubscriptionOauthProviderId(providerId)
  );
}

/**
 * 扩展在清单中声明的免登录公共模型 Provider（`auth: 'none'`），不走 OAuth 登录流程。
 * Public no-login provider contribution; never an OAuth account.
 */
export type ExtensionModelProviderClaim = {
  readonly id: string;
  readonly name?: string;
  /** Plain-text availability guidance owned by the extension. */
  readonly notice?: string;
  readonly auth: 'none';
};

/** 判断 Provider 配置是否来自扩展声明（`source === 'extension'`）。 */
export function isExtensionProvider(provider: { source?: string }): boolean {
  return provider.source === 'extension';
}

/**
 * 解析并校验扩展清单里的 `modelProvider` 字段：
 * 未声明返回 `undefined`；与 `authProvider` 同时存在或字段不合法（如 `notice` 超过 4096 字符）返回 `'invalid'`。
 */
export function parseExtensionModelProviderClaim(
  manifest: Record<string, unknown>,
): ExtensionModelProviderClaim | 'invalid' | undefined {
  const raw = manifest['modelProvider'];
  if (raw === undefined) return undefined;
  if (manifest['authProvider'] !== undefined || !raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return 'invalid';
  }
  const record = raw as Record<string, unknown>;
  if (typeof record.id !== 'string' || !isValidExtensionAuthProviderId(record.id) || record.auth !== 'none') {
    return 'invalid';
  }
  if (record.name !== undefined && (typeof record.name !== 'string' || !record.name.trim())) {
    return 'invalid';
  }
  if (record.notice !== undefined && (typeof record.notice !== 'string' || !record.notice.trim() || record.notice.length > 4096)) {
    return 'invalid';
  }
  return {
    id: record.id,
    auth: 'none',
    ...(typeof record.name === 'string' ? { name: record.name.trim() } : {}),
    ...(typeof record.notice === 'string' ? { notice: record.notice.trim() } : {}),
  };
}

/** 构造扩展模型 Provider 的来源标识（如 `'my-ext'` → `'extension://my-ext'`）。 */
export function extensionModelProviderOrigin(providerId: string): string {
  return `extension://${providerId}`;
}

/** CLI 帮助文本中展示的可选登录 Provider ID 拼接串（如 `kimi-coding|openai-codex|...|<extension-provider>`）。 */
export const AUTH_CLI_PROVIDER_IDS = [
  ...V1_SUBSCRIPTION_PROVIDER_IDS,
  '<extension-provider>',
].join('|');

/**
 * 生成不与 `existingIds` 冲突的 Provider ID：优先用 `preferredId`，重名时依次追加 `-2`、`-3`（如 `openai-codex-2`）。
 * Prefer the base id; if taken, allocate base-2, base-3, ...
 */
export function allocateUniqueProviderId(
  preferredId: string,
  existingIds: Iterable<string>,
): string {
  const baseId = preferredId.trim() || 'provider';
  const taken = new Set(
    [...existingIds]
      .map((id) => id.trim())
      .filter((id) => id.length > 0),
  );
  if (!taken.has(baseId)) {
    return baseId;
  }
  let suffix = 2;
  while (taken.has(`${baseId}-${suffix}`)) {
    suffix += 1;
  }
  return `${baseId}-${suffix}`;
}

/**
 * 生成不与 `existingNames` 重名（忽略大小写）的展示名称：冲突时依次追加 `" 2"`、`" 3"`（如 `"Claude 2"`）。
 * Prefer the base name; if taken, allocate "Name 2", "Name 3", ...
 */
export function allocateUniqueProviderName(
  preferredName: string,
  existingNames: Iterable<string>,
): string {
  const baseName = preferredName.trim() || 'Provider';
  const taken = new Set(
    [...existingNames]
      .map((name) => name.trim().toLowerCase())
      .filter((name) => name.length > 0),
  );
  if (!taken.has(baseName.toLowerCase())) {
    return baseName;
  }
  let suffix = 2;
  while (taken.has(`${baseName} ${suffix}`.toLowerCase())) {
    suffix += 1;
  }
  return `${baseName} ${suffix}`;
}

/** 当订阅账号与已有 BYOK 通道 ID 重名时，为旧通道生成带 `-api` 后缀的新 ID（如 `anthropic` → `anthropic-api`）。 */
export function allocateRelocateChannelId(
  oldId: string,
  existingIds: Iterable<string>,
): string {
  return allocateUniqueProviderId(`${oldId.trim() || 'provider'}-api`, existingIds);
}
