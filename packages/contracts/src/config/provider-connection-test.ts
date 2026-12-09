/**
 * 模型提供商连通性测试（`models/test-connection`）的结果定义。
 * 将探测结论归类为明确的状态（{@link ProviderConnectionTestOutcome}），前端直接按状态映射图标与提示文案，
 * 不必从报错文本里猜测 404 是“未提供 `/models` 列表”还是“接口路径填错”。
 */
/**
 * Structured verdict for a provider row's "Test connection" (`models/test-connection`).
 *
 * The command itself succeeds whenever the Host could run the probe; the
 * *outcome* says what the provider answered. Shells map outcomes to tone and
 * copy — they never parse error strings to guess whether "404" meant "no
 * catalog" (harmless) or "wrong URL" (real failure).
 */
import type { ModelProviderConfig, ProviderChatApi } from './config.js';

/**
 * 连通性探测结果分类（如 `chat-ok` 生成测试通过、`auth-failed` 401/403 鉴权失败、`unreachable` 网络超时或 DNS 失败）。
 */
/**
 * - `chat-ok` — a real minimal generation request to a configured model succeeded.
 * - `catalog-ok` — no model to chat with yet; `/models` answered with a list.
 * - `catalog-unavailable` — no model yet; endpoint reachable but exposes no
 *   usable `/models` (404/405/non-list). Add model IDs manually, then re-test.
 * - `auth-failed` — 401/403 from the provider.
 * - `model-rejected` — the chat request reached the provider but was refused
 *   (404 path/model, 400 body, 429, 5xx…). `httpStatus` + `detail` explain.
 * - `unreachable` — DNS/TLS/connect failure or timeout.
 * - `invalid-config` — the row cannot be probed (no/invalid Base URL…).
 */
export type ProviderConnectionTestOutcome =
  | 'chat-ok'
  | 'catalog-ok'
  | 'catalog-unavailable'
  | 'auth-failed'
  | 'model-rejected'
  | 'unreachable'
  | 'invalid-config';

/** 产生该结果的探测方式：`model-test`（发送最小生成请求）或 `discovery`（拉取 `/models` 列表）。 */
/** Which probe produced the verdict. */
export type ProviderConnectionTestMethod = 'model-test' | 'discovery';

/** 单次提供商连通性测试的返回数据，包含耗时、协议、HTTP 状态码（如 401）及不含凭据的请求地址。 */
export type ProviderConnectionTestResult = {
  providerId: string;
  protocol: ModelProviderConfig['protocol'];
  outcome: ProviderConnectionTestOutcome;
  method: ProviderConnectionTestMethod;
  durationMs: number;
  /** Chat transport the probe mirrored (only for `method: 'model-test'`). */
  chatApi?: ProviderChatApi;
  /** Model used for `model-test`. */
  modelId?: string;
  /** Models returned by `discovery` when `catalog-ok`. */
  modelCount?: number;
  /** Provider HTTP status when the provider answered. */
  httpStatus?: number;
  /** URL the probe hit (never carries credentials). */
  endpoint?: string;
  /** Short provider/transport message for non-ok outcomes. */
  detail?: string;
};

/** 判断探测结果是否表示当前提供商配置可用（仅 `chat-ok` 和 `catalog-ok` 返回 `true`）。 */
/** Outcomes that mean "this row can be used as configured". */
export function isProviderConnectionUsable(outcome: ProviderConnectionTestOutcome): boolean {
  return outcome === 'chat-ok' || outcome === 'catalog-ok';
}
