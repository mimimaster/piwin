/**
 * @file allowed-origins.ts
 * @description
 * 浏览器版壳（Web Shell）的来源白名单（Origin Allowlist）解析与校验。
 *
 * 背景知识：Origin = 协议 + 域名 + 端口（如 https://ui.example.com），
 * 浏览器发起 WebSocket 跨域连接时服务器可以用它来决定放行谁。
 *
 * 规则：
 * - 未设置 / 空字符串 → 返回 undefined = 用默认值：只允许回环地址和 tauri://localhost；
 * - `*` → 允许任意浏览器来源，只适合“运维已经信任的内网”；
 * - 逗号分隔列表 → 只允许列出的那些精确 Origin；
 * - 数量超过 32 个、单项超过 256 字符、或格式不像 Origin → 报错拒启。
 */

const MAX_ORIGIN_ENTRIES = 32;
const MAX_ORIGIN_LENGTH = 256;

/**
 * 解析 PIWIN_HOST_ALLOWED_ORIGINS 环境变量。
 * @param raw 环境变量原始值（可能未设置）
 * @returns 白名单数组；未设置时返回 undefined；配置非法时抛错（启动即失败）
 */
export function parseHostAllowedOrigins(
  raw: string | undefined,
): readonly string[] | undefined {
  const trimmed = raw?.trim() ?? '';
  if (trimmed.length === 0) {
    return undefined;
  }
  if (trimmed === '*') {
    return ['*'];
  }
  const origins = trimmed
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  if (origins.length === 0 || origins.length > MAX_ORIGIN_ENTRIES) {
    throw new Error(
      'PIWIN_HOST_ALLOWED_ORIGINS must list 1–32 Origins, or be *',
    );
  }
  // 逐项校验：必须是“纯 Origin”——http/https 协议、不带用户名密码、
  // 没有路径/查询/锚点。像 https://x.com/evil 这样的带路径值会被拒。
  for (const origin of origins) {
    if (origin.length > MAX_ORIGIN_LENGTH || !isOrigin(origin)) {
      throw new Error(
        `PIWIN_HOST_ALLOWED_ORIGINS entry is not an Origin: ${origin}`,
      );
    }
  }
  return origins;
}

/**
 * 判断一个字符串是否是严格意义上的 Origin。
 * 用 URL 解析器反向检查：协议必须是 http/https、不能携带凭据、
 * 路径必须是根 `/`、不能有 query 和 hash。
 */
function isOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.username.length === 0 &&
      url.password.length === 0 &&
      url.pathname === '/' &&
      url.search.length === 0 &&
      url.hash.length === 0
    );
  } catch {
    return false;
  }
}
