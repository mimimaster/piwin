/**
 * MCP 配置草稿的环境变量占位补全工具。
 *
 * 在保存来自注册表或集市的本地 stdio MCP 草稿前，将必需但未填写的环境变量以空字符串占位写入 `env`
 * （如 `requiredEnv: ['GITHUB_TOKEN']` 时补入 `{ GITHUB_TOKEN: '' }`），方便用户在界面直接填写；
 * 已有值不会被覆盖，使用 `headers` 鉴权的远程 MCP 服务则原样跳过。
 */
import { isRemoteMcpServerConfig, type McpServerConfig } from './mcp.js';

/**
 * 为本地 stdio MCP 草稿补齐缺失的必需环境变量空占位（`''`），已有值优先保留。
 * 如 `requiredEnv` 为 `['GITHUB_TOKEN']` 且草稿未配置该键，则在 `env` 中填入 `GITHUB_TOKEN: ''`；
 * 若 `requiredEnv` 为空或目标是远程 MCP 服务，则原样返回。
 */
/**
 * Adds required-but-unknown env vars to an MCP draft as empty entries, so the
 * saved config shows the user exactly what to fill in. Existing values win.
 * Remote servers take credentials through `headers`, so they are left as is.
 */
export function withMcpEnvPlaceholders(
  draft: McpServerConfig,
  requiredEnv: readonly string[] | undefined,
): McpServerConfig {
  if (!requiredEnv || requiredEnv.length === 0 || isRemoteMcpServerConfig(draft)) return draft;
  return {
    ...draft,
    env: { ...Object.fromEntries(requiredEnv.map((name) => [name, ''])), ...draft.env },
  };
}
