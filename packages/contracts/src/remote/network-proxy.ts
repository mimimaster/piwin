/**
 * Host 出站 HTTP 代理配置与解析工具（ADR 0091）。
 *
 * 代理地址显式保存在 `~/.piwin/config.json`（如 `http://127.0.0.1:7890` 或 `direct`），
 * 不会暗中读取系统代理；仅在用户主动点击探测时读取操作系统代理供设置页一键填入。
 */
/**
 * Host outbound proxy setting (ADR 0091).
 *
 * Mirrors Pi's `httpProxy` setting and CLIProxyAPI's `proxy-url`: the proxy is
 * an explicit choice in `~/.piwin/config.json`, never read from the OS behind
 * the user's back. The OS proxy is only *detected* on request so a settings UI
 * can offer it as a one-click fill.
 */

/** Host 网络出站配置节（写入 `~/.piwin/config.json`）。 */
export type NetworkConfig = {
  /**
   * 出站代理地址：留空表示继承启动环境中的 `HTTP(S)_PROXY`；
   * 设为 `direct`（或兼容别名 `none`）表示强制直连并忽略环境变量；
   * 否则填 `http://` 或 `https://` 代理 URL（如 `http://127.0.0.1:7890`）。
   */
  /**
   * Omitted or empty: inherit `HTTP(S)_PROXY` from the Host's launch
   * environment. `direct`: ignore every proxy variable. Otherwise an
   * `http://` or `https://` proxy URL used for all Host outbound requests.
   */
  proxyUrl?: string;
};

/** 在 {@link NetworkConfig.proxyUrl} 中用于强制直连、忽略环境变量的保留取值。 */
/** Value of {@link NetworkConfig.proxyUrl} that forces direct connections. */
export const NETWORK_PROXY_DIRECT = 'direct';

/** 解析后的代理运行模式（`inherit` 继承环境、`direct` 直连、`proxy` 使用指定代理、`invalid` 配置非法）。 */
export type NetworkProxySetting =
  | { mode: 'inherit' }
  | { mode: 'direct' }
  | { mode: 'proxy'; url: string }
  | { mode: 'invalid'; reason: string };

/**
 * 解析原始 `proxyUrl` 字符串为结构化的 {@link NetworkProxySetting}。
 * 支持 `none` 作为 `direct` 别名；底层 `undici` 仅支持 HTTP CONNECT，因此会拒绝 `socks5://`、PAC 及缺主机名的 URL。
 */
/**
 * Interpret a configured proxy value. `none` is accepted as an alias for
 * `direct` (CLIProxyAPI spelling). SOCKS and PAC are rejected because the
 * Host's fetch (undici) only speaks HTTP CONNECT.
 */
export function parseNetworkProxySetting(raw: string | undefined): NetworkProxySetting {
  const trimmed = raw?.trim() ?? '';
  if (trimmed.length === 0) return { mode: 'inherit' };
  const lowered = trimmed.toLowerCase();
  if (lowered === NETWORK_PROXY_DIRECT || lowered === 'none') return { mode: 'direct' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { mode: 'invalid', reason: 'proxyUrl is not a valid URL' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      mode: 'invalid',
      reason: `proxyUrl must use http:// or https:// (got ${parsed.protocol}); SOCKS and PAC are not supported`,
    };
  }
  if (parsed.hostname.length === 0) {
    return { mode: 'invalid', reason: 'proxyUrl is missing a host' };
  }
  return { mode: 'proxy', url: trimmed };
}

/**
 * 归一化持久化配置中的 `network` 对象，仅做类型收窄与首尾空白裁剪。
 * 刻意不在此处丢弃非法 URL，将其交由 {@link validateNetworkConfig} 报错，防止保存时静默丢失用户输入。
 */
/** Keep the trimmed value; validation (not normalization) rejects bad URLs so a save never drops them silently. */
export function normalizeNetworkConfig(value: unknown): NetworkConfig | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const proxyUrl = (value as Record<string, unknown>).proxyUrl;
  if (typeof proxyUrl !== 'string' || proxyUrl.trim().length === 0) return undefined;
  return { proxyUrl: proxyUrl.trim() };
}

/** 网络配置校验失败时的单条诊断信息（含配置字段路径与原因）。 */
export type NetworkConfigIssue = { path: string; message: string };

/** 校验 `NetworkConfig` 中的代理设置是否合法，返回全部配置问题列表（空数组表示通过）。 */
export function validateNetworkConfig(config: NetworkConfig | undefined): NetworkConfigIssue[] {
  const setting = parseNetworkProxySetting(config?.proxyUrl);
  return setting.mode === 'invalid' ? [{ path: 'network.proxyUrl', message: setting.reason }] : [];
}

/** `network/detect-system-proxy` 命令的返回结构，用于在设置界面提供操作系统代理一键填入。 */
/** Response of `network/detect-system-proxy`. */
export type SystemProxyDetection = {
  /** 当前平台是否支持读取系统代理（目前仅 macOS 支持）。 */
  /** False on platforms the Host cannot read (only macOS today). */
  supported: boolean;
  /** 检测到的代理地址（优先 HTTPS 代理，其次 HTTP 代理）；系统未配置时缺省。 */
  /** HTTPS proxy when set, else the HTTP proxy; absent when the OS has none. */
  proxyUrl?: string;
  /** 读取操作系统代理配置失败时的错误原因。 */
  /** Why reading the OS proxy failed. */
  error?: string;
};
