/**
 * 中继优先端到端加密通道（Remote Channel）的协议格式与校验函数（ADR 0101）。
 * 供 Host、远程客户端（Desktop/CLI/移动端）和自托管中继网关（`apps/gateway`）共用，
 * 涵盖路径格式、WebSocket 关闭码、中继文本控制帧、v3 配对链接、本地 Host 地址簿与旧通道迁移数据。
 */
/**
 * ADR 0101: relay-first remote access over one end-to-end channel.
 *
 * Wire shapes shared by the Host, every remote shell and the self-hosted relay
 * (`apps/gateway`). Types, constants and pure validators only — framing,
 * Noise and routing live in `@piwin/host-transport`, `@piwin/host-server` and
 * the relay.
 */

/** 端到端通道协议主版本号；仅在不兼容升级必须互相拒绝时递增。 */
/** Bumped only when old and new peers must refuse each other. */
export const REMOTE_CHANNEL_PROTOCOL = 1;

/** 中继通道路由前缀（按中继用户 ID 隔离，如 `/v1/u/<userId>/host`）。 */
/** Every channel route is scoped by a relay user: `/v1/u/<userId>/…`. */
export const REMOTE_CHANNEL_PATH_PREFIX = '/v1/u/';

/** 单个中继二进制帧的最大字节数（4 字节 peer 前缀 + 1 条 Noise 密文，上限 70 KiB）。 */
/** One relay frame: 4-byte peer prefix plus one Noise transport message. */
export const REMOTE_CHANNEL_MAX_FRAME_BYTES = 70 * 1024;

/** 远程实体 ID（`userId` 或 `hostId`）的固定长度：域分离 SHA-256 前 16 字节的 Base64url 编码（22 字符）。 */
/** Base64url of the first 16 bytes of a domain-separated SHA-256 (ADR 0101 §2). */
export const REMOTE_ID_LENGTH = 22;

/** 用户与 Host 展示名称的最大字符数（64 字符，仅用于界面显示，不参与路由）。 */
/** Display labels for users and Hosts; never used for routing. */
export const REMOTE_DISPLAY_NAME_MAX_LENGTH = 64;

/**
 * 中继与直连通道的 WebSocket 应用关闭码（4400–4429）。
 * 其中 `unavailable`（4404）刻意合并了“用户不存在 / Host 离线 / ID 不匹配”等情况，避免跨用户探测 Host 是否在线。
 */
/**
 * Close codes on relay and direct channel sockets. `unavailable` is
 * deliberately ambiguous (unknown user, unknown Host, offline Host, or IDs
 * that do not belong together) so one user cannot probe another's Hosts.
 */
export const REMOTE_CHANNEL_CLOSE = {
  badRequest: 4400,
  hostAuthFailed: 4401,
  forbidden: 4403,
  unavailable: 4404,
  replaced: 4409,
  frameTooLarge: 4413,
  limited: 4429,
} as const;

/** 端到端通道可用的 WebSocket 应用关闭码联合类型（如 4401、4404）。 */
export type RemoteChannelCloseCode =
  (typeof REMOTE_CHANNEL_CLOSE)[keyof typeof REMOTE_CHANNEL_CLOSE];

/** 通道路由端点：`host`（Host 注册接入）或 `connect`（远程客户端发起连接）。 */
export type RemoteChannelRoute = 'host' | 'connect';

/** 解析后的中继通道路径（包含所属用户 ID 与 `host`/`connect` 端点）。 */
export type RemoteChannelPath = {
  userId: string;
  route: RemoteChannelRoute;
};

/** 已配对设备的权限角色：`member`（受限成员）或 `operator`（拥有完整操作权限的运维者）。 */
export type RemoteDeviceRole = 'member' | 'operator';

const REMOTE_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;

/** 校验输入是否为合法的 22 位 Base64url 远程 ID（如 `userId` 或 `hostId`）。 */
export function isRemoteId(value: unknown): value is string {
  return typeof value === 'string' && REMOTE_ID_PATTERN.test(value);
}

/** 校验输入是否为合法的设备角色（`member` 或 `operator`）。 */
export function isRemoteDeviceRole(value: unknown): value is RemoteDeviceRole {
  return value === 'member' || value === 'operator';
}

/** 拼接规范的中继通道路径（如 `/v1/u/<userId>/host`）；`userId` 格式非法时抛出异常。 */
export function remoteChannelPath(userId: string, route: RemoteChannelRoute): string {
  if (!isRemoteId(userId)) {
    throw new Error('Remote channel path requires a valid user id');
  }
  return `${REMOTE_CHANNEL_PATH_PREFIX}${userId}/${route}`;
}

/** 解析不含查询串的请求路径；仅当严格匹配 `/v1/u/<validUserId>/(host|connect)` 且无多余路径段时返回结果。 */
/** Parses a request pathname (no query); anything else under the prefix is not a route. */
export function parseRemoteChannelPath(pathname: string): RemoteChannelPath | undefined {
  if (!pathname.startsWith(REMOTE_CHANNEL_PATH_PREFIX)) {
    return undefined;
  }
  const [userId, route, ...rest] = pathname.slice(REMOTE_CHANNEL_PATH_PREFIX.length).split('/');
  if (rest.length > 0 || !isRemoteId(userId)) {
    return undefined;
  }
  return route === 'host' || route === 'connect' ? { userId, route } : undefined;
}

/** 判断 WebSocket 升级路径是否以 `/v1/u/` 开头；命中后一律由新通道处理，不回退到旧版路由。 */
/** True for any upgrade path the channel owns, valid or not; it never falls back to the legacy route. */
export function isRemoteChannelPathname(pathname: string): boolean {
  return pathname.startsWith(REMOTE_CHANNEL_PATH_PREFIX);
}

// ---------------------------------------------------------------------------
// Relay control frames (TEXT). Host auth runs before any binary frame; after
// auth only the relay sends text.
// ---------------------------------------------------------------------------

/** 中继发给 Host 的鉴权挑战帧，携带一次性随机 `nonce`。 */
export type RelayHostChallengeFrame = { t: 'challenge'; nonce: string };

/** Host 发给中继的鉴权响应帧，携带 Ed25519 公钥与挑战签名；首次接入时可附带 `enrollToken` 完成自注册。 */
export type RelayHostAuthFrame = {
  t: 'auth';
  /** Base64url Ed25519 Host signing key; `hostId` must derive from it. */
  hostPub: string;
  /** Base64url Ed25519 relay user key; `userId` must derive from it. */
  userPub: string;
  hostSig: string;
  userSig: string;
  /** First-auth self-enrollment against the relay's enroll token. */
  enrollToken?: string;
  /** Display name recorded when the relay self-enrolls this user. Label only. */
  userName?: string;
};

/** 中继发给 Host 的就绪帧，表示鉴权通过，后续开始转发二进制帧。 */
export type RelayHostReadyFrame = { t: 'ready' };
/** 中继发给 Host 的客户端接入通知，分配当前连接内唯一的正整数 `peer` 编号。 */
export type RelayPeerJoinedFrame = { t: 'peer-joined'; peer: number };
/** 中继发给 Host 的客户端断开通知。 */
export type RelayPeerLeftFrame = { t: 'peer-left'; peer: number };
/** 中继发给旧 Host 连接的通知，表示同一 `hostId` 已被新连接顶替。 */
export type RelayHostReplacedFrame = { t: 'host-replaced' };
/**
 * Host 发给中继的定向断开指令（如撤销设备或 Noise 握手失败时踢出单个客户端）；
 * `code` 必须在 WebSocket 应用关闭码区间 4000–4999 内。
 */
/**
 * Host → relay after ready: close one client (revocation, failed handshake).
 * `code` must be an application close code (4000–4999).
 */
export type RelayPeerCloseFrame = { t: 'peer-close'; peer: number; code: number; reason?: string };

/** 中继与 Host 之间交互的所有文本控制帧（如 `challenge`、`auth`、`peer-joined`）。 */
export type RelayControlFrame =
  | RelayHostChallengeFrame
  | RelayHostAuthFrame
  | RelayHostReadyFrame
  | RelayPeerJoinedFrame
  | RelayPeerLeftFrame
  | RelayHostReplacedFrame
  | RelayPeerCloseFrame;

const MAX_PEER_ID = 0xffff_ffff;
const MAX_CONTROL_FIELD_LENGTH = 512;

/**
 * 解析并校验中继文本控制帧 JSON（检查字段类型、长度上限、peer 整数范围与关闭码 4000–4999）；
 * 格式非法或越界时返回 `undefined`。
 */
/** Returns undefined for anything that is not a well-formed control frame. */
export function decodeRelayControlFrame(text: string): RelayControlFrame | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  switch (record.t) {
    case 'challenge':
      return isBoundedString(record.nonce) ? { t: 'challenge', nonce: record.nonce } : undefined;
    case 'auth': {
      const { hostPub, userPub, hostSig, userSig, enrollToken, userName } = record;
      if (
        !isBoundedString(hostPub) ||
        !isBoundedString(userPub) ||
        !isBoundedString(hostSig) ||
        !isBoundedString(userSig) ||
        (enrollToken !== undefined && !isBoundedString(enrollToken)) ||
        (userName !== undefined && !isBoundedString(userName))
      ) {
        return undefined;
      }
      return {
        t: 'auth',
        hostPub,
        userPub,
        hostSig,
        userSig,
        ...(enrollToken === undefined ? {} : { enrollToken }),
        ...(userName === undefined ? {} : { userName }),
      };
    }
    case 'ready':
      return { t: 'ready' };
    case 'host-replaced':
      return { t: 'host-replaced' };
    case 'peer-close': {
      const { peer, code, reason } = record;
      if (
        !isPeerId(peer) ||
        typeof code !== 'number' ||
        !Number.isInteger(code) ||
        code < 4000 ||
        code > 4999 ||
        (reason !== undefined && (typeof reason !== 'string' || reason.length > 120))
      ) {
        return undefined;
      }
      return { t: 'peer-close', peer, code, ...(reason === undefined ? {} : { reason }) };
    }
    case 'peer-joined':
    case 'peer-left':
      return isPeerId(record.peer) ? { t: record.t, peer: record.peer } : undefined;
    default:
      return undefined;
  }
}

function isBoundedString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_CONTROL_FIELD_LENGTH;
}

function isPeerId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= MAX_PEER_ID;
}

// ---------------------------------------------------------------------------
// Pairing, host book, relay users, migration (data shapes).
// ---------------------------------------------------------------------------

/** v3 配对链接数据：客户端据此固定 Host 的 X25519 公钥，并至少配置 `relayUrl` 或 `directUrl` 之一。 */
/** Pairing link v3 payload (ADR 0101 §6); at least one of `relayUrl` / `directUrl`. */
export type PairingLinkV3 = {
  v: 3;
  userId: string;
  userName: string;
  hostId: string;
  hostName: string;
  /** Base64url X25519 Host static key; pinned by the client. */
  hostKey: string;
  relayUrl?: string;
  directUrl?: string;
  pairingToken: string;
  role: RemoteDeviceRole;
  expiresAt: number;
};

/**
 * Host 通知已配对客户端的最新连接地址（随 `host/hello` 或 `host/endpoints` 下发，用于跟进中继迁移）。
 * 刻意不包含 `hostKey`：客户端在配对时固定公钥，绝不通过在线消息覆盖。
 */
/**
 * Where a paired shell reaches this Host (ADR 0101 §6). Sent on every
 * `host/hello` and pushed as `host/endpoints` when it changes, so a shell's
 * host book follows a relay move or a new relay user. The Host key is not
 * here: shells pin it at pairing and never take a new one from the wire.
 */
export type HostEndpointsData = {
  userId: string;
  userName: string;
  hostId: string;
  hostName: string;
  relayUrl?: string;
  directUrl?: string;
};

const MAX_ENDPOINT_TEXT = 2_048;

/** 校验并提取未知对象中的 {@link HostEndpointsData}（核对 ID 格式与字段长度上限），不合法时返回 `undefined`。 */
export function readHostEndpointsData(value: unknown): HostEndpointsData | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const { userId, userName, hostId, hostName, relayUrl, directUrl } = record;
  const text = (item: unknown): item is string =>
    typeof item === 'string' && item.length > 0 && item.length <= MAX_ENDPOINT_TEXT;
  if (
    !isRemoteId(userId) ||
    !isRemoteId(hostId) ||
    !text(userName) ||
    !text(hostName) ||
    (relayUrl !== undefined && !text(relayUrl)) ||
    (directUrl !== undefined && !text(directUrl))
  ) {
    return undefined;
  }
  return {
    userId,
    userName,
    hostId,
    hostName,
    ...(relayUrl === undefined ? {} : { relayUrl }),
    ...(directUrl === undefined ? {} : { directUrl }),
  };
}

/** 中继用户的公开身份信息（包含 `userId` 与 Ed25519 公钥，私钥始终仅留在本地）。 */
/** Public identity of a relay user; the private key never leaves its owner. */
export type RelayUserPublic = {
  userId: string;
  /** Base64url Ed25519 public key. */
  publicKey: string;
  name: string;
};

/** 客户端本地地址簿（host book）中的单条已配对 Host 记录，支持设置别名（如 `piwin hosts use work`）。 */
/** One paired Host as a remote shell remembers it. One entry = one connection target. */
export type HostBookEntry = {
  userId: string;
  userName: string;
  hostId: string;
  hostName: string;
  hostKey: string;
  relayUrl?: string;
  directUrl?: string;
  role: RemoteDeviceRole;
  /** Shell-chosen local alias (`piwin hosts use <alias>`). */
  alias?: string;
  pairedAt: string;
};

/** `host/channel-migrate` 请求参数：旧版连接迁移到端到端通道时上报客户端的 X25519 公钥。 */
/** `host/channel-migrate` request: sent once over the legacy path (ADR 0101 §10). */
export type ChannelMigrateRequest = {
  /** Base64url X25519 client static key to bind to the device record. */
  channelPublicKey: string;
  clientId: string;
  deviceName?: string;
};

/** `host/channel-migrate` 响应数据，返回新通道地址、固定 Host 公钥，以及（按需签发的）新设备凭据。 */
export type ChannelMigrateResult = {
  userId: string;
  userName: string;
  hostId: string;
  hostName: string;
  hostKey: string;
  relayUrl?: string;
  directUrl?: string;
  /** Only when the Host created a new record (token callers). */
  credential?: { deviceId: string; deviceSecret: string };
  role: RemoteDeviceRole;
};
