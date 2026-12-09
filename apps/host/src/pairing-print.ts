/**
 * @file pairing-print.ts
 * @description
 * 配对宣告的本地组装：把“地址 + 一次性配对令牌 + Host 实例 id + 过期时间”
 * 打包成手机可扫的配对二维码负载（PairingQrPayload）和人读的文本输出。
 *
 * 注意：令牌铸出后约 10 分钟过期，且只能在同一个 Host 进程内使用，
 * 泄露窗口极小。
 */

import {
  createPairingQrPayload,
  pairingQrUri,
  type PairingQrPayload,
} from '@piwin/host-server';

/**
 * 决定手机扫码后应连往哪个地址：显式设了 PIWIN_HOST_ADVERTISED_URL 就用它
 * （反代/穿透场景，公网地址和本机监听地址不同）；否则退回本机实际监听地址。
 *
 * @param advertisedUrl PIWIN_HOST_ADVERTISED_URL 的值（可为空）
 * @param bindUrl       Host 实际监听地址（server.start() 返回的 url）
 */
export function resolveAdvertisedEndpoint(
  advertisedUrl: string | undefined,
  bindUrl: string,
): string {
  const advertised = advertisedUrl?.trim();
  return advertised !== undefined && advertised.length > 0 ? advertised : bindUrl;
}

/**
 * 组装启动时的配对宣告：二维码负载 JSON + 可渲染成二维码的 URI。
 * @param input.advertisedEndpoint 手机扫码后连往的地址
 * @param input.pairingToken 一次性配对令牌（约 10 分钟过期）
 * @param input.hostInstanceId    Host 实例 id（防止配对到另一台 Host）
 * @param input.expiresAt         令牌过期时间戳（毫秒）
 */
export function createHostPairingAnnouncement(input: {
  advertisedEndpoint: string;
  pairingToken: string;
  hostInstanceId: string;
  expiresAt: number;
}): { payload: PairingQrPayload; text: string } {
  const payload = createPairingQrPayload({
    advertisedEndpoint: input.advertisedEndpoint,
    pairingToken: input.pairingToken,
    hostInstanceId: input.hostInstanceId,
    expiresAt: input.expiresAt,
  });
  return {
    payload,
    text: [
      '[piwin-host] pairing (one-time, ~10 min). Scan from the same Host process.',
      JSON.stringify(payload),
      pairingQrUri(payload),
    ].join('\n'),
  };
}
