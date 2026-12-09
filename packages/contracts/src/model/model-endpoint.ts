/**
 * 按模型覆写请求协议与端点的统一计算工具（ADR 0079）。
 *
 * 在多协议聚合网关下，同一个供应商配置里可能同时挂着 OpenAI、Anthropic、Gemini 等不同格式的模型。
 * 本模块统一计算单模型的生效协议、重写版本后缀后的 `baseUrl`、`chatApi` 及合并后的请求头
 * （模型级请求头按大小写不敏感规则覆盖供应商级请求头）。
 */
/**
 * Per-model request protocol (ADR 0079).
 *
 * A model may speak a different wire format than its provider row (one
 * multi-format gateway, several formats). This module is the only place that
 * derives a model's effective protocol, base URL, chat transport and request
 * headers (provider headers overlaid by the model's own); Host
 * lookups hand consumers the resulting provider-shaped view.
 */
import type { ModelConfigEntry, ModelProviderConfig, ProviderChatApi } from '../config/config.js';
import { isCloudCredentialProtocol } from '../config/config.js';
import { isSubscriptionProvider } from './subscription-oauth.js';

type ProviderProtocol = ModelProviderConfig['protocol'];

const PROVIDER_PROTOCOLS: readonly ProviderProtocol[] = [
  'openai-compatible',
  'anthropic-compatible',
  'google-gemini',
  'google-vertex',
  'amazon-bedrock',
];

/** 判断未知值是否为受支持的供应商请求协议（如 `openai-compatible`、`anthropic-compatible`、`google-gemini`）。 */
export function isProviderProtocol(value: unknown): value is ProviderProtocol {
  return typeof value === 'string' && (PROVIDER_PROTOCOLS as readonly string[]).includes(value);
}

/**
 * 判断该供应商下的模型是否允许单独覆写请求协议。
 * 订阅制渠道固定走自有传输通道，云凭证平台（Vertex AI、Bedrock）绑定独立鉴权与端点，
 * 均不支持通过共享网关 URL 切换到其他协议。
 */
/**
 * Whether models on this provider may pick their own request protocol.
 * Subscriptions keep their fixed wire. Cloud platforms (Vertex AI, Bedrock)
 * carry their own auth and endpoint, so a per-model hop into or out of them
 * through a shared gateway URL is not meaningful.
 */
export function supportsModelProtocolOverride(
  provider: Pick<ModelProviderConfig, 'protocol' | 'source'>,
): boolean {
  return !isSubscriptionProvider(provider) && !isCloudCredentialProtocol(provider.protocol);
}

/**
 * 解析模型最终生效的请求协议。
 * 若模型覆写值缺失、非法、指向云凭证协议，或所属供应商不支持覆写，则回退为供应商默认协议。
 */
/** The protocol this model's requests use (see {@link supportsModelProtocolOverride}). */
export function resolveModelProtocol(
  provider: Pick<ModelProviderConfig, 'protocol' | 'source'>,
  model: Pick<ModelConfigEntry, 'protocol'> | undefined,
): ProviderProtocol {
  const override = model?.protocol;
  if (
    !override ||
    !isProviderProtocol(override) ||
    isCloudCredentialProtocol(override) ||
    !supportsModelProtocolOverride(provider)
  ) {
    return provider.protocol;
  }
  return override;
}

/**
 * 合并供应商级与模型级 HTTP 请求头，模型级优先。
 * 请求头名按大小写不敏感覆盖（如模型级 `x-api-key` 会替换供应商级 `X-API-Key`）；双方都未配置时返回 `undefined`。
 */
/**
 * Provider headers overlaid by the model's own. HTTP header names are
 * case-insensitive, so a model header replaces any provider header of the
 * same name regardless of spelling. Undefined when neither sets any.
 */
export function resolveModelHeaders(
  provider: Pick<ModelProviderConfig, 'headers'>,
  model: Pick<ModelConfigEntry, 'headers'> | undefined,
): Record<string, string> | undefined {
  const own = model?.headers;
  if (!own || Object.keys(own).length === 0) return provider.headers;
  const merged: Record<string, string> = { ...provider.headers };
  for (const [name, value] of Object.entries(own)) {
    const lower = name.toLowerCase();
    for (const existing of Object.keys(merged)) {
      if (existing.toLowerCase() === lower) delete merged[existing];
    }
    merged[name] = value;
  }
  return merged;
}

/**
 * 生成以指定模型视角看到的供应商配置视图：包含生效协议、重设版本后缀后的 `baseUrl`、
 * 与该协议匹配的 `chatApi`（仅在未切换协议时继承），以及合并后的请求头。
 * 当模型既未覆写协议也未覆写请求头时，直接返回原 `provider` 引用。
 */
/**
 * Provider-shaped view of `provider` as seen by `model`: effective protocol,
 * base URL re-versioned for that protocol, a chat transport that belongs to
 * it, and the merged request headers. Returns `provider` itself when the
 * model inherits both its protocol and its headers.
 */
export function resolveModelEndpoint(
  provider: ModelProviderConfig,
  model: Pick<ModelConfigEntry, 'protocol' | 'headers'> | undefined,
): ModelProviderConfig {
  const view = resolveModelProtocolView(provider, model);
  const headers = resolveModelHeaders(provider, model);
  if (headers === provider.headers) return view;
  return headers ? { ...view, headers } : view;
}

function resolveModelProtocolView(
  provider: ModelProviderConfig,
  model: Pick<ModelConfigEntry, 'protocol'> | undefined,
): ModelProviderConfig {
  const protocol = resolveModelProtocol(provider, model);
  if (protocol === provider.protocol) {
    return provider;
  }
  const { chatApi: _providerChatApi, ...rest } = provider;
  const baseUrl = rebaseForProtocol(provider.baseUrl, protocol);
  switch (protocol) {
    case 'openai-compatible':
      return { ...rest, protocol, baseUrl };
    case 'anthropic-compatible':
      return { ...rest, protocol, baseUrl };
    case 'google-gemini':
      return { ...rest, protocol, baseUrl };
    // Unreachable: resolveModelProtocol never yields a cloud override.
    case 'google-vertex':
    case 'amazon-bedrock':
      return provider;
  }
}

/**
 * 按模型 ID 查找并调用 {@link resolveModelEndpoint} 生成该模型的端点视图；
 * 若 `modelId` 未在 `provider.models` 中声明，则回退返回原供应商配置。
 */
/** {@link resolveModelEndpoint} for a model id on `provider` (unknown id → provider). */
export function resolveModelEndpointById(
  provider: ModelProviderConfig,
  modelId: string,
): ModelProviderConfig {
  return resolveModelEndpoint(
    provider,
    provider.models.find((model) => model.id === modelId),
  );
}

/**
 * 解析模型生效的聊天传输方式（`chatApi`）。
 * 仅当模型继承供应商原有协议时保留 `provider.chatApi`，发生跨协议覆写时清空以免错配。
 */
/** Effective chat transport for a model (provider `chatApi` only when inherited). */
export function resolveModelChatApi(
  provider: ModelProviderConfig,
  model: Pick<ModelConfigEntry, 'protocol'> | undefined,
): ProviderChatApi | undefined {
  return resolveModelProtocolView(provider, model).chatApi;
}

const VERSION_SUFFIX = /\/v1(?:beta|alpha)?$/iu;

/**
 * 按目标协议重写网关 `baseUrl` 的版本路径后缀：先去掉末尾的 `/v1`、`/v1beta` 或 `/v1alpha`，
 * 再按目标客户端约定追加后缀（如 `https://gw.example.com/v1` 转 Gemini 得 `https://gw.example.com/v1beta`，
 * 转 Anthropic 得 `https://gw.example.com`）。
 */
/**
 * Re-version a gateway base URL for another wire format: drop a trailing
 * `/v1`, `/v1beta` or `/v1alpha`, then append what the target client expects.
 * The Anthropic client appends `/v1/messages` itself, so it gets the root.
 */
export function rebaseForProtocol(baseUrl: string, protocol: ProviderProtocol): string {
  const root = baseUrl.trim().replace(/\/+$/u, '').replace(VERSION_SUFFIX, '');
  switch (protocol) {
    case 'openai-compatible':
      return `${root}/v1`;
    case 'google-gemini':
      return `${root}/v1beta`;
    case 'anthropic-compatible':
    case 'google-vertex':
    case 'amazon-bedrock':
      return root;
  }
}
