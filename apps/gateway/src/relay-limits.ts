/**
 * @file relay-limits.ts
 * @description
 * 中继网关的风控与限流配置。
 *
 * 这里的所有参数都是为了防滥用：单个 IP 疯狂建连、超大帧占满带宽、
 * 恶意客户端把发送缓冲区撑爆等。默认值定义在 DEFAULT_RELAY_LIMITS，
 * 每个用户还可以在 users.json 里覆盖自己专属的上限（maxHosts / maxPeers）。
 */

import { REMOTE_CHANNEL_MAX_FRAME_BYTES } from '@piwin/contracts';
import type { RelayUserLimits, RelayUserRecord } from './relay-user-registry.js';

/**
 * 中继网关的风控参数。所有时间单位都是毫秒，所有大小单位都是字节。
 */
export type RelayLimits = {
  /** 单个 WebSocket 帧的最大字节数；超大的帧直接断开（4408），防止占满带宽。 */
  maxFrameBytes: number;
  /** 一个用户默认最多同时挂几台 Host；可在 users.json 里按用户覆盖。 */
  defaultMaxHosts: number;
  /** 一台 Host 默认最多接几个客户端（手机/桌面/CLI 各算一个）。 */
  defaultMaxPeersPerHost: number;
  /** 发送缓冲区上限：某个连接积压超过这个字节数就直接踢掉，靠 Host 回放补齐。 */
  maxSendBufferBytes: number;
  /** 同一个客户端 IP 在一个时间窗口内最多发起几次 WebSocket 升级。 */
  connectionsPerIpPerWindow: number;
  /** 限流窗口的时长（毫秒），配合上面的连接数使用，默认 60 秒。 */
  rateWindowMs: number;
  /** Host 连上后必须在这么多毫秒内完成挑战-验签，超时断开。 */
  hostAuthTimeoutMs: number;
  /** 心跳 ping 的间隔；连续两次没回应 pong 的连接会被判定死连接并断开。 */
  pingIntervalMs: number;
};

/** 默认限流参数：1MB 帧、每用户 8 台 Host、每 Host 32 个客户端、每 IP 每分钟 60 次连接。 */
export const DEFAULT_RELAY_LIMITS: RelayLimits = {
  maxFrameBytes: REMOTE_CHANNEL_MAX_FRAME_BYTES,
  defaultMaxHosts: 8,
  defaultMaxPeersPerHost: 32,
  maxSendBufferBytes: 4 * 1024 * 1024,
  connectionsPerIpPerWindow: 60,
  rateWindowMs: 60_000,
  hostAuthTimeoutMs: 10_000,
  pingIntervalMs: 25_000,
};

/**
 * 计算某个用户实际生效的限额：优先用 users.json 里给这个用户单独配的值，
 * 没配就用全局默认值。
 */
export function effectiveUserLimits(limits: RelayLimits, user: RelayUserRecord): RelayUserLimits {
  return {
    maxHosts: user.limits?.maxHosts ?? limits.defaultMaxHosts,
    maxPeersPerHost: user.limits?.maxPeersPerHost ?? limits.defaultMaxPeersPerHost,
  };
}

/**
 * 固定窗口限流器（Fixed-Window Rate Limiter）。
 *
 * 规则：同一个 key（通常是客户端 IP）在一个时间窗口（如 60 秒）内最多
 * 允许 maxPerWindow 次请求（如 60 次 WebSocket 升级），超出就拒绝。
 * 过期的旧窗口采用“懒惰清理”方式丢弃，而不是定时器轮询，简单高效。
 */
export class RelayRateLimiter {
  private readonly windows = new Map<string, { startedAt: number; count: number }>();

  public constructor(
    private readonly maxPerWindow: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  public tryAcquire(key: string): boolean {
    const now = this.now();
    const window = this.windows.get(key);
    if (window === undefined || now - window.startedAt >= this.windowMs) {
      this.windows.set(key, { startedAt: now, count: 1 });
      this.prune(now);
      return true;
    }
    if (window.count >= this.maxPerWindow) {
      return false;
    }
    window.count += 1;
    return true;
  }

  private prune(now: number): void {
    if (this.windows.size < 10_000) return;
    for (const [key, window] of this.windows) {
      if (now - window.startedAt >= this.windowMs) this.windows.delete(key);
    }
  }
}
