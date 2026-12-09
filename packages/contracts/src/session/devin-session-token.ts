/**
 * @module devin-session-token
 * Devin（Windsurf）会话令牌前缀补全工具。
 * OAuth 接口仅返回裸 JWT，而 Windsurf 鉴权要求带 `devin-session-token$` 前缀（如 `devin-session-token$eyJ...`），本模块提供幂等的转换函数。
 */
/**
 * Devin (Windsurf) API clients authenticate with `devin-session-token$<jwt>`.
 * The OAuth exchange (`POST /auth/cli/token`) returns only the JWT part, so
 * every Windsurf-protocol caller that reuses the Devin sign-in must add the
 * prefix. Pure and idempotent: an already prefixed token is returned as is.
 */
/** Windsurf 协议要求的 Devin 会话令牌固定前缀。 */
export const DEVIN_SESSION_TOKEN_PREFIX = 'devin-session-token$';

/**
 * 将裸 JWT 或已带前缀的令牌转为 Windsurf 要求的 `devin-session-token$<jwt>` 格式（如 `eyJ...` → `devin-session-token$eyJ...`）。
 * 幂等：已带前缀时原样返回，不会重复拼接。
 */
export function toDevinSessionToken(token: string): string {
  return token.startsWith(DEVIN_SESSION_TOKEN_PREFIX) ? token : `${DEVIN_SESSION_TOKEN_PREFIX}${token}`;
}
