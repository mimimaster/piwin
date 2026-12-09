/**
 * @file remote-exposure-guard.ts
 * @description
 * “远程暴露却没有门禁”的启动预检（安全护栏）。
 *
 * 威胁模型：如果 Host 向外部机器宣告了自己的地址（PIWIN_HOST_ADVERTISED_URL，
 * 比如 frp/ngrok 穿透或局域网 IP），却没有设置门禁令牌，那么任何人访问
 * 这个地址都能操作这台 Host。更隐蔽的是：即使你以为“只允本机连接”，
 * 一个在本机跑的 TCP 转发器（frp、ngrok tcp、socat）也能从 127.0.0.1
 * 发起连接且不带任何代理头，轻松绕过“看起来像本地”的判断。
 * 所以这里选择“直接拒绝启动”而不是猜。
 *
 * @returns 面向运维的错误说明文本；配置安全时返回 undefined。
 */
export function findRemoteExposureWithoutToken(input: {
  /** PIWIN_HOST_ADVERTISED_URL：对外宣告的地址（手机/客户端扫配对码用）。 */
  advertisedUrl: string | undefined;
  /** PIWIN_HOST_TOKEN：门禁令牌；设置了就视为安全。 */
  authToken: string | undefined;
}): string | undefined {
  // 三种安全情形直接放行：设了令牌；或根本没宣告地址；或宣告了但为空。
  const advertised = input.advertisedUrl?.trim();
  if (input.authToken !== undefined || advertised === undefined || advertised.length === 0) {
    return undefined;
  }
  // 宣告地址本身不是合法 URL → 配置错误，直接报。
  let hostname: string;
  try {
    hostname = new URL(advertised).hostname;
  } catch {
    return `PIWIN_HOST_ADVERTISED_URL is not a valid URL: ${advertised}`;
  }
  // 宣告的是本机回环地址（localhost / ::1 / 127.x）→ 并没有真正对外暴露，放行。
  if (hostname === 'localhost' || hostname === '[::1]' || /^127\./.test(hostname)) {
    return undefined;
  }
  // 对外宣告 + 无令牌 → 给出完整的修复指引（设置令牌；手机仍可走配对码）。
  return [
    `PIWIN_HOST_ADVERTISED_URL=${advertised} exposes this Host to other machines, but PIWIN_HOST_TOKEN is not set.`,
    'Anyone who reaches that address could operate the Host. Set PIWIN_HOST_TOKEN to a long random value',
    '(Desktop enters it in Settings → Remote Host → Token; phones keep pairing by QR without it).',
  ].join('\n');
}
