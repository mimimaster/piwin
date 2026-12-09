import type { WebSocket } from 'ws';
import type { RelayEnrollToken } from './relay-enroll-token.js';
import type { RelayLimits } from './relay-limits.js';
import type { RelayLogger } from './relay-log.js';
import type { RelayRooms } from './relay-rooms.js';
import type { RelayUserRegistry } from './relay-user-registry.js';

/**
 * @file relay-context.ts
 * @description
 * 中继服务器的共享上下文：把用户注册表、房间表、限流配置、日志器等
 * 打包成一个对象，传给每一个 Host 会话和客户端会话（relay-host-session /
 * relay-peer-session），避免它们各自重复持有同一份全局状态。
 * 类似于一个“全局配置包”，由 relay-server.ts 创建并唯一拥有。
 */

/** 所有中继会话共享读取的状态；由 relay-server.ts 创建并持有。 */
export type RelayContext = {
  /** 用户授权注册表：查用户是否登记/被禁用、Host 是否被封禁。 */
  registry: RelayUserRegistry;
  /** 房间表：记录哪台 Host 在线、房间里有哪些客户端（见 relay-rooms.ts）。 */
  rooms: RelayRooms<WebSocket>;
  /** 风控参数（帧大小、连接数、认证超时等，见 relay-limits.ts）。 */
  limits: RelayLimits;
  /** 自助注册令牌；undefined 表示关闭自助注册，新用户只能手工添加。 */
  enrollToken: RelayEnrollToken | undefined;
  /** 把注册表写回磁盘的回调（自助注册成功后必须持久化，重启不丢）。 */
  persistRegistry: () => Promise<void>;
  /** 日志器，所有会话共用同一个。 */
  log: RelayLogger;
};

/**
 * 一条连接的路由信息：挂在哪个用户（userId）名下的哪台 Host（hostId）。
 * 从 WebSocket 升级请求的 URL 路径和查询参数里解析出来。
 */
export type RelayRoute = { userId: string; hostId: string };

/** WebSocket 的 readyState === 1 表示连接已就绪、可以收发数据。 */
const OPEN = 1;

/**
 * 在发送预算内向目标发送一帧数据。
 *
 * 安全设计：如果目标方的“未发送积压”（bufferedAmount，还没发出去的字节数）
 * 超过上限，就干脆把这个连接关掉而不是继续堆数据 —— 因为中继是“盲转发”，
 * 不缓存任何内容；断开重连后，客户端会通过 Host 的回放（replay）机制补齐错过的消息。
 */
export function sendWithinBudget(
  context: RelayContext,
  target: WebSocket,
  data: Uint8Array | string,
): void {
  if (target.readyState !== OPEN) {
    return;
  }
  if (target.bufferedAmount > context.limits.maxSendBufferBytes) {
    target.close(4429, 'send buffer exceeded');
    return;
  }
  target.send(data);
}

export function toBytes(data: Buffer | ArrayBuffer | Buffer[]): Uint8Array {
  if (Array.isArray(data)) {
    return Buffer.concat(data);
  }
  return data instanceof ArrayBuffer ? new Uint8Array(data) : data;
}
