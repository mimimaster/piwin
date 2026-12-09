import { REMOTE_CHANNEL_CLOSE } from '@piwin/contracts';
import { RELAY_PEER_PREFIX_BYTES, rewriteRelayFramePeer } from '@piwin/host-transport';
import type { RawData, WebSocket } from 'ws';
import { sendWithinBudget, toBytes, type RelayContext, type RelayRoute } from './relay-context.js';
import { effectiveUserLimits } from './relay-limits.js';

/**
 * @file relay-peer-session.ts
 * @description
 * “外面的客户端”（手机 / 远程桌面 / CLI）那条 WebSocket 连接的处理。
 *
 * 与 Host 端不同，客户端无需在此签名认证 —— 真正的身份认证
 * 在后续的端到端加密握手（Noise IK，见 host-transport 包）里完成，
 * 中继只负责把客户端接进正确的房间并分配一个 peer 编号。
 *
 * 防探测设计：未知用户、被禁用用户、被封禁 Host、Host 不在线，
 * 全部用同一个 4404 错误码拒绝 —— 客户端无法通过错误差异探测到
 * “某个用户是否存在”或“某台 Host 是否在线”。
 */

/**
 * 处理一个客户端连接：入房→分配 peer 编号→双向盲转发，直到断开。
 *
 * @param context 中继全局共享状态
 * @param socket  这条客户端的 WebSocket 连接
 * @param route   路由信息：URL 里解析出的 userId 和 hostId
 */
export function runRelayPeerSession(
  context: RelayContext,
  socket: WebSocket,
  route: RelayRoute,
): void {
  const user = context.registry.find(route.userId);
  if (user === undefined || user.disabled || context.registry.isHostDenied(route.hostId)) {
    unavailable();
    return;
  }
  const host = context.rooms.findHost(route.userId, route.hostId);
  if (host === undefined) {
    unavailable();
    return;
  }
  const joined = context.rooms.joinPeer(
    route.userId,
    route.hostId,
    socket,
    effectiveUserLimits(context.limits, user).maxPeersPerHost,
  );
  if (joined === undefined) {
    context.log({ kind: 'peer-rejected', code: REMOTE_CHANNEL_CLOSE.limited });
    socket.close(REMOTE_CHANNEL_CLOSE.limited, 'too many devices');
    return;
  }
  const { peer } = joined;
  sendWithinBudget(context, joined.host, JSON.stringify({ t: 'peer-joined', peer }));
  context.log({
    kind: 'peer-joined',
    ...route,
    peer,
    peers: context.rooms.peerCount(route.userId, route.hostId),
  });

  socket.on('message', (data: RawData, isBinary: boolean) => {
    if (!isBinary) {
      socket.close(REMOTE_CHANNEL_CLOSE.badRequest, 'clients send binary only');
      return;
    }
    const bytes = toBytes(data);
    if (bytes.length > context.limits.maxFrameBytes) {
      socket.close(REMOTE_CHANNEL_CLOSE.frameTooLarge, 'frame too large');
      return;
    }
    if (bytes.length < RELAY_PEER_PREFIX_BYTES) {
      socket.close(REMOTE_CHANNEL_CLOSE.badRequest, 'invalid frame');
      return;
    }
    const target = context.rooms.findHost(route.userId, route.hostId);
    if (target === undefined) {
      socket.close(REMOTE_CHANNEL_CLOSE.unavailable, 'host offline');
      return;
    }
    // 客户端发来的每一帧必须先改写帧头里的 peer 编号：
    // 不管客户端自己写的是什么，Host 看到的永远是中继分配的那个编号，
    // 这样客户端无法伪装成其他设备。客户端只准发二进制帧，文本帧直接断开。
    sendWithinBudget(context, target, rewriteRelayFramePeer(bytes, peer));
  });

  socket.on('close', (code) => {
    if (!context.rooms.leavePeer(route.userId, route.hostId, peer, socket)) {
      return;
    }
    const current = context.rooms.findHost(route.userId, route.hostId);
    if (current !== undefined) {
      sendWithinBudget(context, current, JSON.stringify({ t: 'peer-left', peer }));
    }
    context.log({ kind: 'peer-left', ...route, peer, code });
  });

  /** 统一的拒绝入口：所有不可用情况都用同一个错误码，不区分原因。 */
  function unavailable(): void {
    context.log({ kind: 'peer-rejected', code: REMOTE_CHANNEL_CLOSE.unavailable });
    socket.close(REMOTE_CHANNEL_CLOSE.unavailable, 'unavailable');
  }
}
