/**
 * Host 启动子进程（如 Worker、Hook）时保留的安全环境变量白名单与提取工具。
 * 在清理父进程密钥的同时，保留 Windows 必需的系统变量和网络代理变量，避免子进程出现 DNS 失败、找不到命令或代理请求超时。
 */

/**
 * Windows 下子进程运行必需的系统环境变量白名单（均不含密钥，如 `SystemRoot`、`COMSPEC`）。
 * 缺少 `SystemRoot` 会导致 Node 丢失 DNS 与 `tmpdir()`，缺少 `COMSPEC`/`PATHEXT` 会导致无法解析可执行文件。
 */
/**
 * Minimal environment a Host-spawned child process needs on Windows.
 *
 * Workers and hooks run with a hand-trimmed env (no secrets). Windows
 * children still need these system variables to function at all: without
 * `SystemRoot` Node loses DNS and `tmpdir()`, without `COMSPEC`/`PATHEXT`
 * executables do not resolve. None of them carry secrets.
 */
export const WINDOWS_CHILD_SYSTEM_ENV_KEYS = [
  'SystemRoot',
  'SystemDrive',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'COMSPEC',
  'PATHEXT',
] as const;

/** 从 `source` 中提取 Windows 必需的系统环境变量；在 macOS/Linux 等非 `win32` 平台上固定返回空对象。 */
/**
 * Pick the Windows system variables from `source`. Returns an empty record on
 * any other platform so POSIX child environments stay unchanged.
 */
export function pickWindowsChildSystemEnv(
  platform: string,
  source: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const picked: Record<string, string> = {};
  if (platform !== 'win32') return picked;
  for (const key of WINDOWS_CHILD_SYSTEM_ENV_KEYS) {
    const value = source[key];
    if (value !== undefined) picked[key] = value;
  }
  return picked;
}

/**
 * 需要透传给子进程的代理环境变量白名单（同时覆盖大小写，如 `HTTPS_PROXY`、`https_proxy`）。
 * 确保子进程沿用 Host 的网络代理，避免 Worker 发起模型请求时绕过代理超时。
 */
/**
 * Proxy variables a Host-spawned child needs to reach the network the same
 * way the Host does. The Host writes them from its `network.proxyUrl` setting
 * (or keeps the launch environment's); trimmed child environments must carry
 * them forward or model calls from workers bypass the proxy and time out.
 */
export const CHILD_PROXY_ENV_KEYS = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
] as const;

/** 从 `source` 中提取非空的代理环境变量（忽略纯空白值），供子进程合并到裁剪后的 `env` 中。 */
/** Pick the non-empty proxy variables from `source`. */
export function pickChildProxyEnv(
  source: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const key of CHILD_PROXY_ENV_KEYS) {
    const value = source[key];
    if (value !== undefined && value.trim().length > 0) picked[key] = value;
  }
  return picked;
}
