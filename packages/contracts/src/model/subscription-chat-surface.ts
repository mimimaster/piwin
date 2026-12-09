/**
 * 订阅 OAuth Provider 的 Host 直连 HTTPS 对话入口映射。
 * Pi 主对话走内置 `oauth://<id>` 适配，但 Host 侧的辅助请求（如 `code_search` 模型后端、
 * 原生 `web_search` 子请求）必须向真实 HTTPS 地址发 POST（如 Grok 复用 `https://api.x.ai/v1`）。
 * 未列在此表的订阅（如 Codex、Claude Code、Kiro）没有 Host 直连地址，因此无法执行原生 `web_search`。
 *
 * Host-reachable HTTPS chat surfaces for subscription OAuth providers.
 *
 * Pi chat compiles `oauth://<id>`; Host-side requests that register their own
 * provider (code_search model backend, native `web_search`) must POST a real
 * URL. Grok reuses the inference host and CLI token headers of its image/video
 * APIs (`api.x.ai`). A subscription without an entry here — Codex, Claude
 * Code, extension subscriptions such as Kiro — has no Host-reachable surface,
 * so it can never run a native `web_search` sub-request.
 */
import type { ModelProviderConfig } from '../config/config.js';
import type { NativeSearchVendor } from '../tools/native-search-adapters.js';
import { isSubscriptionProvider, isV1SubscriptionProviderId } from './subscription-oauth.js';

/** 支持 Host 直接发起 HTTPS 对话请求的 V1 订阅映射表（记录真实 `baseUrl` 与原生搜索厂商，如 `xai` → `https://api.x.ai/v1`）。 */
export const SUBSCRIPTION_CHAT_SURFACES: Readonly<
  Record<string, { baseUrl: string; vendor: NativeSearchVendor }>
> = {
  xai: { baseUrl: 'https://api.x.ai/v1', vendor: 'xai' },
};

/** 查询指定订阅 Provider 的 Host 直连 HTTPS 基地址（如 `'xai'` 返回 `'https://api.x.ai/v1'`）；无直连入口时返回 `undefined`。 */
export function subscriptionChatBaseUrl(providerId: string): string | undefined {
  if (!isV1SubscriptionProviderId(providerId)) {
    return undefined;
  }
  return SUBSCRIPTION_CHAT_SURFACES[providerId]?.baseUrl;
}

/** 判断某 Provider 是否为订阅来源且具备 Host 可直连的 HTTPS 对话地址。 */
export function providerUsesSubscriptionChat(provider: { id: string; source?: string }): boolean {
  return isSubscriptionProvider(provider) && subscriptionChatBaseUrl(provider.id) !== undefined;
}

/**
 * 返回该 Provider 无法运行原生 `web_search` 子请求的原因（如 Bedrock 无托管搜索、订阅无 Host 直连地址）；
 * 支持时返回 `undefined`。Host 就绪度检查与模型编辑器共用此判断，确保前后端一致。
 *
 * Why this provider can never run a native `web_search` sub-request, or
 * undefined when it can. Shared by Host readiness and the model editor.
 */
export function nativeSearchProviderBlocker(provider: {
  id: string;
  source?: string;
  protocol?: ModelProviderConfig['protocol'];
}): string | undefined {
  // Bedrock Converse exposes no hosted web search (Vertex grounds through Google Search).
  if (provider.protocol === 'amazon-bedrock') {
    return `amazon-bedrock provider ${provider.id} has no hosted web search`;
  }
  if (!isSubscriptionProvider(provider) || subscriptionChatBaseUrl(provider.id) !== undefined) {
    return undefined;
  }
  return `subscription provider ${provider.id} has no Host-reachable endpoint for native web search`;
}
