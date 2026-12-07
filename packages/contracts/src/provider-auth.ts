/**
 * 模型提供商鉴权方式定义（用于 Host 与后端适配层之间传递凭据来源）。
 *
 * - 支持环境变量（`env`，如 `OPENAI_API_KEY`）、一次性内存引用（`bootstrap`）、进程内 SDK 内联密钥（`inline`）、无鉴权（`none`）、`oauth` 与扩展鉴权（`extension`）。
 * - {@link WorkerProviderAuthDescriptor} 在类型层排除了 `inline`，确保跨 Worker JSONL 协议永不传输明文 API Key。
 * - {@link EphemeralProviderSecret} 仅限内存短期持有，严禁序列化、写盘或输出到日志与环境变量。
 */
/**
 * Provider authentication descriptors shared across the Host/backend seam.
 *
 * `bootstrap` is deliberately only an opaque reference. The corresponding
 * raw value lives in an in-memory, one-shot worker bootstrap channel and must
 * never be placed in a JSONL request, persisted blueprint, log, or argv/env.
 */
export type ProviderAuthDescriptor =
  | { readonly kind: 'env'; readonly envName: string }
  | { readonly kind: 'bootstrap'; readonly secretId: string }
  | { readonly kind: 'inline'; readonly apiKey: string }
  | { readonly kind: 'none' }
  | { readonly kind: 'oauth'; readonly providerId: string }
  | { readonly kind: 'extension'; readonly providerId: string };

/**
 * 允许跨越 Worker JSONL 协议边界的鉴权方式；排除了仅限进程内 SDK 使用的 `inline` 明文密钥。
 */
/**
 * Authentication modes allowed to cross the worker JSONL boundary. Inline
 * keys are SDK-only and are excluded here so the protocol cannot represent a
 * raw provider credential.
 */
export type WorkerProviderAuthDescriptor = Exclude<
  ProviderAuthDescriptor,
  { readonly kind: 'inline'; readonly apiKey: string }
>;

/**
 * 与 `bootstrap` 鉴权引用配对的一次性内存密钥（按 `secretId` 领取）；仅限进程内短期持有，禁止持久化或序列化传输。
 */
/**
 * Ephemeral secret material paired with a `ProviderAuthDescriptor` bootstrap
 * reference. This type is intentionally in-memory only; callers must not
 * serialize or persist values of it.
 */
export type EphemeralProviderSecret = {
  readonly secretId: string;
  readonly value: string;
};
