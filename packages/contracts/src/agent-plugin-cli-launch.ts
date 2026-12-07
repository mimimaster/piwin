/**
 * 插件协议 `session/cli-launch` 返回结果的解析与安全校验（纯函数，不启动进程）。
 * 返回内容只包含外部会话 ID 和附加参数（如 `['--resume', '<id>']`），由 Host 拼到已校验的 CLI 程序与工作目录上，
 * 不允许携带可执行文件路径、工作目录或环境变量覆盖。
 */
/**
 * Pure decoder for `session/cli-launch` results.
 *
 * The descriptor names only the trusted native session id and argv tokens the
 * Host may attach to an already-verified binary under a trusted cwd. It never
 * carries executable, cwd, or env overrides, and validation never spawns.
 */

/** 插件返回的原生 CLI 启动参数（外部会话 ID + 附加命令行参数）。 */
export type AgentPluginCliLaunchResult = {
  /** 外部智能体的原生会话 ID，且必须出现在 `args` 中以确保启动目标一致。 */
  backendSessionId: string;
  /** 附加到已校验 CLI 程序后的命令行参数数组（如 `['--resume', '<backendSessionId>']`）。 */
  args: readonly string[];
};

/** `backendSessionId` 的最大长度（256 字符）。 */
export const AGENT_PLUGIN_CLI_LAUNCH_MAX_BACKEND_SESSION_ID_CHARS = 256;
/** 单个命令行参数的最大长度（4096 字符）。 */
export const AGENT_PLUGIN_CLI_LAUNCH_MAX_ARG_CHARS = 4096;
/** `args` 数组最多允许的参数个数（64 个）。 */
export const AGENT_PLUGIN_CLI_LAUNCH_MAX_ARGS = 64;
/** `args` 所有参数累计允许的最大总长度（32 KiB）。 */
export const AGENT_PLUGIN_CLI_LAUNCH_MAX_ARGS_TOTAL_CHARS = 32 * 1024;

const RESULT_KEYS = ['backendSessionId', 'args'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

/** 校验原生会话 ID 或命令行参数：必须为非空字符串、不超过 `maxChars`，且不含 `\0`/`\r`/`\n`。 */
/** Native id / argv tokens: nonempty, bounded, no control framing characters. */
export function isAgentPluginCliArgToken(value: unknown, maxChars: number): value is string {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= maxChars &&
    !/[\0\r\n]/.test(value);
}

/**
 * 解析并校验 `session/cli-launch` 返回值：
 * 检查字段白名单、长度与总数上限、参数合法性，并要求 `args` 中包含 `backendSessionId`；
 * 传入 `expectedBackendSessionId` 时，返回的 ID 必须与持久化记录完全一致。
 */
/**
 * Decode a launch descriptor. When `expectedBackendSessionId` is set, the
 * reported id must match that trusted persisted native id exactly.
 */
export function parseAgentPluginCliLaunchResult(
  value: unknown,
  expectedBackendSessionId?: string,
): AgentPluginCliLaunchResult | undefined {
  if (!isRecord(value) || !hasOnlyKeys(value, RESULT_KEYS)) {
    return undefined;
  }
  if (!isAgentPluginCliArgToken(value.backendSessionId, AGENT_PLUGIN_CLI_LAUNCH_MAX_BACKEND_SESSION_ID_CHARS)) {
    return undefined;
  }
  if (expectedBackendSessionId !== undefined && value.backendSessionId !== expectedBackendSessionId) {
    return undefined;
  }
  if (!Array.isArray(value.args) || value.args.length === 0 || value.args.length > AGENT_PLUGIN_CLI_LAUNCH_MAX_ARGS) {
    return undefined;
  }

  const args: string[] = [];
  let totalChars = 0;
  let containsNativeId = false;
  for (const entry of value.args) {
    if (!isAgentPluginCliArgToken(entry, AGENT_PLUGIN_CLI_LAUNCH_MAX_ARG_CHARS)) {
      return undefined;
    }
    totalChars += entry.length;
    if (totalChars > AGENT_PLUGIN_CLI_LAUNCH_MAX_ARGS_TOTAL_CHARS) {
      return undefined;
    }
    if (entry === value.backendSessionId) {
      containsNativeId = true;
    }
    args.push(entry);
  }
  if (!containsNativeId) {
    return undefined;
  }
  return { backendSessionId: value.backendSessionId, args };
}

/** 检查未知值是否为合法的 `AgentPluginCliLaunchResult`。 */
export function isAgentPluginCliLaunchResult(
  value: unknown,
  expectedBackendSessionId?: string,
): value is AgentPluginCliLaunchResult {
  return parseAgentPluginCliLaunchResult(value, expectedBackendSessionId) !== undefined;
}
