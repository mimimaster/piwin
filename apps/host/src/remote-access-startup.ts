/**
 * @file remote-access-startup.ts
 * @description
 * 独立 Host 启动时的远程访问配置（ADR 0101）。
 *
 * 两件事：
 * 1. applyRemoteAccessEnvironment：从环境变量读取中继与旧版访问配置并下发；
 *    任何配置非法都直接抛错 —— 宁可启动失败，也不能“跑起来了但离线/敞开”。
 * 2. createOperatorPairingAnnouncement：还没有任何“操作者”设备时，
 *    铸一个一次性运维配对码并打印 v3 链接，让主人完成首次绑定。
 */

import { isLegacyAccessMode } from '@piwin/contracts';
import {
  deviceRoleOf,
  type HostDevicePairing,
  type HostDevicePairingFileStore,
  type HostRemoteAccess,
} from '@piwin/host-server';

export type RemoteAccessEnvironment = {
  PIWIN_HOST_RELAY_URL?: string | undefined;
  PIWIN_RELAY_ENROLL_TOKEN?: string | undefined;
  PIWIN_HOST_LEGACY_ACCESS?: string | undefined;
};

/**
 * Applies ADR 0101 settings from the environment of a standalone Host
 * (`PIWIN_HOST_RELAY_URL`, `PIWIN_RELAY_ENROLL_TOKEN`,
 * `PIWIN_HOST_LEGACY_ACCESS`). Returns log lines; invalid values throw so a
 * misconfigured server fails at start instead of running open or offline.
 */
export async function applyRemoteAccessEnvironment(
  access: HostRemoteAccess,
  /**
   * 可识别的运维相关环境变量（其它变量不在此处理）。
   * - PIWIN_HOST_RELAY_URL：可选的自托管中继地址（apps/gateway）；
   * - PIWIN_RELAY_ENROLL_TOKEN：在该中继上自助注册用的令牌；
   * - PIWIN_HOST_LEGACY_ACCESS：旧版直连通道的存续策略（full/migrate-only/off）。
   */
  env: RemoteAccessEnvironment,
): Promise<string[]> {
  const lines: string[] = [];
  const relayUrl = env.PIWIN_HOST_RELAY_URL?.trim();
  const enrollToken = env.PIWIN_RELAY_ENROLL_TOKEN?.trim();
  // 配置了中继地址 → 打开中继通道；可选附带注册令牌（首次拨入时自助注册用户）。
  if (relayUrl !== undefined && relayUrl.length > 0) {
    await access.configure({
      type: 'host/remote-access-configure',
      relay: {
        enabled: true,
        url: relayUrl,
        ...(enrollToken === undefined || enrollToken.length === 0 ? {} : { enrollToken }),
      },
    });
    lines.push(`[piwin-host] relay: ${relayUrl}`);
  }
  // 配置了旧版通道策略 → 校验取值（full / migrate-only / off）后下发。
  const legacy = env.PIWIN_HOST_LEGACY_ACCESS?.trim();
  if (legacy !== undefined && legacy.length > 0) {
    if (!isLegacyAccessMode(legacy)) {
      throw new Error('PIWIN_HOST_LEGACY_ACCESS must be full, migrate-only or off');
    }
    await access.configure({ type: 'host/remote-access-configure', legacyAccess: legacy });
  }
  // 打印一行当前远程访问状态摘要（主机名、hostId、绑定用户、旧版策略）。
  const status = access.status();
  lines.push(
    `[piwin-host] remote access: host ${status.hostName} (${status.hostId}), user ${status.user?.name ?? '-'} (${status.user?.userId ?? '-'}), legacy ${status.legacyAccess}`,
  );
  return lines;
}

/**
 * ADR 0101 §9 bootstrap: while no operator device exists, mint an operator
 * code and print its v3 link so the owner can pair an administering shell.
 * Undefined when an operator exists or no channel path is reachable yet.
 */
/**
 * ADR 0101 §9 首次引导：还没有任何“操作者”设备时，铸一个 operator 角色
 * 的一次性配对码并打印 v3 链接（约 10 分钟有效），让主人在将要管理
 * 这台 Host 的壳上完成绑定。已有操作者或通道链路不可用时返回 undefined。
 *
 * @param input.pairing 设备配对管理器（负责铸令牌、列设备）
 * @param input.store   配对持久化存储；铸完令牌后必须落盘，重启不丢
 * @param input.access  远程访问通道（由它生成可拨入的链接）
 */
export async function createOperatorPairingAnnouncement(input: {
  pairing: HostDevicePairing;
  store: HostDevicePairingFileStore | undefined;
  access: HostRemoteAccess;
}): Promise<string | undefined> {
  // 已存在未吊销的 operator 设备 → 不再重复打印引导码。
  const hasOperator = input.pairing
    .list()
    .some((device) => device.revokedAt === undefined && deviceRoleOf(device) === 'operator');
  if (hasOperator) {
    return undefined;
  }
  // 铸一个一次性 operator 令牌；通道连链接都生成不出来时直接放弃（不落盘）。
  const minted = input.pairing.mintToken('operator');
  const links = input.access.channelLinks({
    pairingToken: minted.token,
    expiresAt: minted.expiresAt,
    role: 'operator',
  });
  if (links === undefined) {
    return undefined;
  }
  await input.store?.save(input.pairing);
  return [
    '[piwin-host] operator pairing (one-time, ~10 min): open on the shell that will administer this Host',
    links.channelUri,
    ...(links.webUri === undefined ? [] : [links.webUri]),
  ].join('\n');
}
