/**
 * OpenAI-compatible 协议下系统提示词的角色配置与解析（ADR 0082）。
 * 默认沿用 Pi 的 `developer` 角色；对于不支持 `developer` 而返回 400 的旧式兼容端点
 * （如部分 DashScope / Qwen 部署），用户可在 Provider 或单个模型上显式切为 `system`。
 * 本模块绝不根据 `baseUrl` 猜测角色。
 *
 * System prompt role on OpenAI-compatible wires (ADR 0082).
 *
 * `developer` is the default, as Pi sends it. Some endpoints (e.g. older
 * DashScope/Qwen deployments) still reject `developer` with a 400; the user
 * opts such a provider or model into `system`. Nothing is inferred from the
 * base URL.
 */
import type { ModelConfigEntry, ModelProviderConfig } from '../config/config.js';
import { resolveModelEndpoint } from '../model/model-endpoint.js';
import { isSubscriptionProvider } from '../model/subscription-oauth.js';

/** OpenAI-compatible 请求中系统提示词使用的消息角色（`developer` 或 `system`）。 */
export type SystemPromptRoleMode = 'developer' | 'system';

/** 所有合法的系统提示词角色选项，供配置校验与设置界面下拉框使用。 */
export const SYSTEM_PROMPT_ROLE_MODES: readonly SystemPromptRoleMode[] = ['developer', 'system'];

/** 判断未知值是否为合法的 {@link SystemPromptRoleMode}（`'developer'` 或 `'system'`）。 */
export function isSystemPromptRoleMode(value: unknown): value is SystemPromptRoleMode {
  return (
    typeof value === 'string' && (SYSTEM_PROMPT_ROLE_MODES as readonly string[]).includes(value)
  );
}

/**
 * 解析发往目标模型的请求是否显式启用 `developer` 角色（模型级设置优先于 Provider 级设置）。
 * 订阅 Provider、非 `openai-compatible` 协议或两级均未配置时返回 `undefined`，交由后端使用默认值。
 *
 * Explicit `developer`-role decision for requests to `model`. `undefined`
 * means nothing was chosen (or the setting does not apply: non-OpenAI wire,
 * subscription provider) and the backend keeps its own default.
 */
export function resolveSupportsDeveloperRole(
  provider: ModelProviderConfig,
  model: Pick<ModelConfigEntry, 'protocol' | 'systemPromptRole'> | undefined,
): boolean | undefined {
  if (isSubscriptionProvider(provider)) return undefined;
  if (resolveModelEndpoint(provider, model).protocol !== 'openai-compatible') return undefined;
  const providerMode =
    provider.protocol === 'openai-compatible' ? provider.systemPromptRole : undefined;
  const mode = model?.systemPromptRole ?? providerMode;
  if (mode === undefined) return undefined;
  return mode === 'developer';
}
