/**
 * @file relay-host-session.ts
 * @description
 * “家里的 Host”那条 WebSocket 连接的完整生命周期处理（ADR 0101 §4）。
 *
 * 一次连接的流程：
 *  1. 中继先发一个随机挑战值（challenge nonce）给 Host；
 *  2. Host 用自己的私钥对（nonce + 路由信息）做 Ed25519 签名回传；
 *  3. 中继用注册表里的公钥验签，并检查该 Host 是否被封禁、用户是否被禁用；
 *  4. 新用户可凭注册令牌自助注册（见 relay-enroll-token.ts）；
 *  5. 一切通过后，这个连接就正式登记进房间表（RelayRooms），开始盲转发。
 *
 * 之后 Host 发来的每个二进制帧都会被解出“目标 peer 编号”，
 * 转给房间里对应的客户端；不发任何文本帧（唯一的例外是主动踢掉某个客户端）。
 */

import {
  decodeRelayControlFrame,
  REMOTE_CHANNEL_CLOSE,
  type RelayHostAuthFrame,
} from '@piwin/contracts';
import {
  createRelayChallengeNonce,
  normalizeRemoteDisplayName,
  unpackRelayFrame,
  verifyRelayHostAuth,
} from '@piwin/host-transport';
import type { RawData, WebSocket } from 'ws';
import { sendWithinBudget, toBytes, type RelayContext, type RelayRoute } from './relay-context.js';
import { effectiveUserLimits } from './relay-limits.js';
import { shortId } from './relay-log.js';

/**
 * 处理一个 Host 连接：挑战→验签→登记→转发，直到连接关闭。
 *
 * @param context 中继全局共享状态（注册表、房间表、限流参数等）
 * @param socket  这条 Host 的 WebSocket 连接
 * @param route   路由信息：URL 里解析出的 userId 和 hostId
 */
export function runRelayHostSession(
  context: RelayContext,
  socket: WebSocket,
  route: RelayRoute,
): void {
  const nonce = createRelayChallengeNonce();
  let authStarted = false;
  let ready = false;
  /** 认证超时定时器：超时未完成验签就断开，防止恶意连接占用资源。 */
  const authTimer = setTimeout(
    () => reject(REMOTE_CHANNEL_CLOSE.hostAuthFailed, 'auth timeout'),
    context.limits.hostAuthTimeoutMs,
  );

  socket.send(JSON.stringify({ t: 'challenge', nonce }));

  socket.on('message', (data: RawData, isBinary: boolean) => {
    if (!ready) {
      if (authStarted) {
        socket.close(REMOTE_CHANNEL_CLOSE.badRequest, 'message before ready');
        return;
      }
      authStarted = true;
      void authenticate(data, isBinary);
      return;
    }
    if (!isBinary) {
      closePeerOnRequest(toBytes(data).toString());
      return;
    }
    routeHostFrame(toBytes(data));
  });

  socket.on('close', (code) => {
    clearTimeout(authTimer);
    if (!ready) return;
    const peers = context.rooms.detachHost(route.userId, route.hostId, socket);
    for (const peer of peers) {
      peer.close(REMOTE_CHANNEL_CLOSE.unavailable, 'host offline');
    }
    context.log({ kind: 'host-closed', userId: route.userId, hostId: route.hostId, code });
  });

  /**
   * 第一步：验签与准入检查。
   * 校验签名、封禁状态、自助注册、用户配额；全部通过后把本连接登记进房间表。
   * 若同 id 的旧 Host 连接已存在，旧连接会被替换并通知其所有客户端重连。
   */
  async function authenticate(data: RawData, isBinary: boolean): Promise<void> {
    clearTimeout(authTimer);
    const frame = isBinary ? undefined : decodeRelayControlFrame(toBytes(data).toString());
    if (frame?.t !== 'auth') {
      reject(REMOTE_CHANNEL_CLOSE.badRequest, 'expected auth');
      return;
    }
    const verdict = verifyRelayHostAuth(frame, { nonce, ...route });
    if (!verdict.ok) {
      reject(REMOTE_CHANNEL_CLOSE.hostAuthFailed, verdict.reason);
      return;
    }
    if (context.registry.isHostDenied(route.hostId)) {
      reject(REMOTE_CHANNEL_CLOSE.forbidden, 'host denied');
      return;
    }
    if (!(await ensureUser(frame))) {
      return;
    }
    const user = context.registry.find(route.userId);
    if (user === undefined || user.disabled) {
      reject(REMOTE_CHANNEL_CLOSE.forbidden, 'user disabled');
      return;
    }
    const replacing = context.rooms.findHost(route.userId, route.hostId) !== undefined;
    if (
      !replacing &&
      context.rooms.hostCount(route.userId) >= effectiveUserLimits(context.limits, user).maxHosts
    ) {
      reject(REMOTE_CHANNEL_CLOSE.limited, 'too many hosts');
      return;
    }
    if (socket.readyState !== socket.OPEN) {
      return;
    }
    const previous = context.rooms.attachHost(route.userId, route.hostId, socket);
    ready = true;
    if (previous !== undefined) {
      previous.send(JSON.stringify({ t: 'host-replaced' }));
      previous.close(REMOTE_CHANNEL_CLOSE.replaced, 'host replaced');
      // Their channels were with the old socket's sessions; they re-handshake.
      for (const peer of context.rooms.dropPeers(route.userId, route.hostId)) {
        peer.close(REMOTE_CHANNEL_CLOSE.unavailable, 'host reconnected');
      }
    }
    socket.send(JSON.stringify({ t: 'ready' }));
    context.log({ kind: 'host-ready', ...route, replaced: previous !== undefined });
  }

  /** Unknown user: self-enroll with a valid token, otherwise refuse like a bad signature. */
  /**
   * 未知用户的自助注册：
   * - Host 带的 enrollToken 必须和中继预设的令牌哈希一致；
   * - 注册成功后立即持久化，写盘失败会回滚内存并拒绝连接（保证“名单”与磁盘一致）；
   * - 没配令牌时，未知用户被拒绝的报错和签名错误完全一样，不泄露注册表状态。
   */
  async function ensureUser(frame: RelayHostAuthFrame): Promise<boolean> {
    if (context.registry.find(route.userId) !== undefined) {
      return true;
    }
    if (context.enrollToken === undefined || !context.enrollToken.matches(frame.enrollToken)) {
      reject(REMOTE_CHANNEL_CLOSE.hostAuthFailed, 'user not registered');
      return false;
    }
    const name =
      normalizeRemoteDisplayName(frame.userName ?? '') ?? `user-${shortId(route.userId)}`;
    context.registry.addUser({ userId: route.userId, publicKey: frame.userPub, name });
    try {
      await context.persistRegistry();
    } catch (error) {
      context.registry.removeUser(route.userId);
      context.log({
        kind: 'registry-error',
        detail: error instanceof Error ? error.message : 'save failed',
      });
      reject(REMOTE_CHANNEL_CLOSE.hostAuthFailed, 'enrollment not saved');
      return false;
    }
    context.log({ kind: 'user-enrolled', userId: route.userId });
    return true;
  }

  /**
   * 转发 Host 的一帧二进制数据：
   * 校验大小 → 解出目标 peer 编号（peer 0 被保留作广播，禁止使用）→ 定点转发。
   */
  function routeHostFrame(bytes: Uint8Array): void {
    if (bytes.length > context.limits.maxFrameBytes) {
      socket.close(REMOTE_CHANNEL_CLOSE.frameTooLarge, 'frame too large');
      return;
    }
    const frame = unpackRelayFrame(bytes);
    // Peer 0 would be a broadcast; every peer has its own keys, so there is none.
    if (frame === undefined || frame.peer === 0) {
      socket.close(REMOTE_CHANNEL_CLOSE.badRequest, 'invalid frame');
      return;
    }
    const target = context.rooms.findPeer(route.userId, route.hostId, frame.peer);
    if (target !== undefined) {
      sendWithinBudget(context, target, bytes);
    }
  }

  /** The only text a ready Host may send: close one of its own clients. */
  /** Host 就绪后唯一允许发的文本：踢掉自己房间里的某个客户端。 */
  function closePeerOnRequest(text: string): void {
    const frame = decodeRelayControlFrame(text);
    if (frame?.t !== 'peer-close') {
      socket.close(REMOTE_CHANNEL_CLOSE.badRequest, 'unexpected text');
      return;
    }
    context.rooms
      .findPeer(route.userId, route.hostId, frame.peer)
      ?.close(frame.code, frame.reason ?? 'closed by host');
  }

  function reject(code: number, detail: string): void {
    context.log({ kind: 'host-rejected', ...route, code, detail });
    socket.close(code, code === REMOTE_CHANNEL_CLOSE.hostAuthFailed ? 'host auth failed' : detail);
  }
}
