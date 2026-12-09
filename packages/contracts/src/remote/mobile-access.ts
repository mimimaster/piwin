/**
 * 移动端远程接入管理的本机 Sidecar 专用命令与解析工具（hybrid spec §4.3，ADR 0101）。
 * 如 `mobile-access/start` 开启局域网监听、`mobile-access/create-pairing-code` 生成配对码。
 *
 * 安全限制：
 * - 这些命令**不是** `HostCommand`，仅由本机 JSONL sidecar 在进入 `HostRuntime.handleCommand` 前拦截处理；
 * - `HostServer` 绝不能通过 WebSocket 向远程客户端开放这些命令。
 */
/**
 * Local-only sidecar commands for phone access (hybrid spec §4.3).
 *
 * These are **not** `HostCommand`s. The JSONL sidecar intercepts them before
 * `HostRuntime.handleCommand`. HostServer must never admit them from WebSocket
 * clients — keep them off the remote allowlist.
 */
import type { RemoteAccessStatusData } from '../host/host-remote-access.js';
import { readRemoteAccessStatusData } from '../host/host-remote-access.js';

/** 本机移动端接入控制命令列表（如 `mobile-access/start`、`mobile-access/revoke-device`）。 */
export const LOCAL_MOBILE_ACCESS_COMMAND_TYPES = [
  'mobile-access/status',
  'mobile-access/start',
  'mobile-access/stop',
  'mobile-access/create-pairing-code',
  'mobile-access/list-devices',
  'mobile-access/revoke-device',
] as const;

/** 本机移动端接入控制命令名称类型。 */
export type LocalMobileAccessCommandType = (typeof LOCAL_MOBILE_ACCESS_COMMAND_TYPES)[number];

/** 仅绑定本机回环地址的配置档 ID；手机端需经由用户自建隧道访问。 */
/** Loopback bind; the phone reaches it only through an operator tunnel. */
export const MOBILE_ACCESS_LOOPBACK_PROFILE_ID = 'loopback';
/**
 * 桌面安装包默认监听配置档 ID：监听全部网卡以便同局域网 Wi-Fi 或 Tailnet 手机扫码直连；
 * 准入仍强制要求已配对设备凭据（非回环接口禁止匿名连接）。
 */
/**
 * Default bind for the bundled app: all interfaces, so a phone on the same
 * Wi-Fi or tailnet can scan the QR and connect. Admission still requires a
 * paired device credential (no anonymous hello off loopback).
 */
export const MOBILE_ACCESS_LAN_PROFILE_ID = 'lan';

/** 本机 Sidecar 支持的移动端接入管理命令（按 `type` 区分参数，如 `start` 需传 `profileId`，`revoke-device` 需传 `deviceId`）。 */
export type LocalMobileAccessCommand =
  | { id?: string; type: 'mobile-access/status' }
  | { id?: string; type: 'mobile-access/start'; profileId: string; advertisedEndpoint?: string }
  | { id?: string; type: 'mobile-access/stop' }
  | {
      id?: string;
      type: 'mobile-access/create-pairing-code';
      /** ADR 0101：新配对设备获得的角色；缺省表示普通成员 `member`。 */
      /** ADR 0101: role the enrolling device gets; absent means `member`. */
      role?: 'member' | 'operator';
    }
  | { id?: string; type: 'mobile-access/list-devices' }
  | { id?: string; type: 'mobile-access/revoke-device'; deviceId: string };

/** 已配对移动设备的脱敏摘要（不含底层公钥或令牌）。 */
export type PairedDeviceSummary = {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string;
  revoked: boolean;
  /** ADR 0101：设备权限角色；缺省表示 `member`。 */
  /** ADR 0101: absent means `member`. */
  role?: 'member' | 'operator';
  /** ADR 0101：设备已绑定安全信道公钥时为 `true`；缺省表示旧版未迁移配对。 */
  /** ADR 0101: present (true) once the device has a bound channel key; absent = legacy. */
  secureChannel?: boolean;
  migratedAt?: string;
};

/** Sidecar 在本机网卡上探测到的手机可访问地址（如 `ws://192.168.1.8:7331`，`kind: 'lan'`，`interfaceName: 'en0'`）。 */
/** A phone-reachable address the sidecar found on this machine's interfaces. */
export type MobileAccessEndpointCandidate = {
  url: string;
  kind: 'lan' | 'tailscale';
  interfaceName: string;
};

/** `mobile-access/status` 返回的监听状态、候选地址与中继/直连状态。 */
export type MobileAccessStatusData = {
  listening: boolean;
  pairedDeviceCount: number;
  /** 持久化偏好：为 `true` 时 sidecar 启动后自动恢复监听。 */
  /** Persisted preference: the sidecar resumes listening on start when true. */
  enabled?: boolean;
  /** `auto` 表示对外宣告地址自动跟随最优探测候选，`custom` 表示用户手动指定。 */
  /** `auto` = advertised endpoint follows the best detected candidate. */
  advertisedEndpointSource?: 'auto' | 'custom';
  endpointCandidates?: MobileAccessEndpointCandidate[];
  /** 最近一次启动（含开机自动恢复）失败的错误原因。 */
  /** Why the last start (including the automatic resume) failed. */
  lastError?: string;
  profileId?: string;
  bindHost?: string;
  bindPort?: number;
  bindUrl?: string;
  advertisedEndpoint?: string;
  hostInstanceId?: string;
  /** ADR 0101：sidecar Host 的中继 / 直连远程访问通道状态。 */
  /** ADR 0101 relay / direct channel state of the sidecar Host. */
  remote?: RemoteAccessStatusData;
};

/** `mobile-access/create-pairing-code` 返回的一次性配对码与扫码链接。 */
export type MobileAccessPairingCodeData = {
  endpoint: string;
  pairingToken: string;
  hostInstanceId: string;
  protocolVersion: number;
  expiresAt: number;
  uri: string;
  /** ADR 0101 v3 安全信道配对链接（`piwin://pair?v=3…`），信道就绪时返回。 */
  /** ADR 0101 pairing link v3 (`piwin://pair?v=3…`), when the channel is set up. */
  channelUri?: string;
  /** 面向中继托管 Web Shell 的等价配对链接（`https://relay/#pair=…`）。 */
  /** The same link for the relay-served browser shell (`https://relay/#pair=…`). */
  webUri?: string;
};

/** `mobile-access/list-devices` 返回的已配对设备列表。 */
export type MobileAccessDeviceListData = {
  devices: PairedDeviceSummary[];
};

const LOCAL_MOBILE_ACCESS_COMMAND_TYPE_SET = new Set<string>(LOCAL_MOBILE_ACCESS_COMMAND_TYPES);

/** 判断字符串是否为合法的 `mobile-access/*` 命令名。 */
export function isLocalMobileAccessCommandType(
  value: unknown,
): value is LocalMobileAccessCommandType {
  return typeof value === 'string' && LOCAL_MOBILE_ACCESS_COMMAND_TYPE_SET.has(value);
}

/** 校验未知对象是否为合法的 `LocalMobileAccessCommand`（按命令类型检查必填字段，如 `start` 的 `profileId`、`revoke-device` 的 `deviceId`）。 */
export function isLocalMobileAccessCommand(value: unknown): value is LocalMobileAccessCommand {
  if (!isRecord(value) || !isLocalMobileAccessCommandType(value.type)) {
    return false;
  }
  const id = value.id;
  if (id !== undefined && (typeof id !== 'string' || id.length === 0)) {
    return false;
  }
  switch (value.type) {
    case 'mobile-access/status':
    case 'mobile-access/stop':
    case 'mobile-access/list-devices':
      return true;
    case 'mobile-access/create-pairing-code':
      return value.role === undefined || value.role === 'member' || value.role === 'operator';
    case 'mobile-access/start': {
      if (typeof value.profileId !== 'string' || value.profileId.trim().length === 0) {
        return false;
      }
      const advertised = value.advertisedEndpoint;
      return advertised === undefined || typeof advertised === 'string';
    }
    case 'mobile-access/revoke-device':
      return typeof value.deviceId === 'string' && value.deviceId.trim().length > 0;
  }
}

/** 从未知响应数据中安全解析 `MobileAccessStatusData`，校验必填字段并过滤非法候选地址，失败返回 `undefined`。 */
export function readMobileAccessStatusData(value: unknown): MobileAccessStatusData | undefined {
  if (
    !isRecord(value) ||
    typeof value.listening !== 'boolean' ||
    typeof value.pairedDeviceCount !== 'number'
  ) {
    return undefined;
  }
  const status: MobileAccessStatusData = {
    listening: value.listening,
    pairedDeviceCount: value.pairedDeviceCount,
  };
  if (typeof value.profileId === 'string' && value.profileId.length > 0) {
    status.profileId = value.profileId;
  }
  if (typeof value.bindHost === 'string' && value.bindHost.length > 0) {
    status.bindHost = value.bindHost;
  }
  if (
    typeof value.bindPort === 'number' &&
    Number.isSafeInteger(value.bindPort) &&
    value.bindPort >= 0
  ) {
    status.bindPort = value.bindPort;
  }
  if (typeof value.bindUrl === 'string' && value.bindUrl.length > 0) {
    status.bindUrl = value.bindUrl;
  }
  if (typeof value.advertisedEndpoint === 'string' && value.advertisedEndpoint.length > 0) {
    status.advertisedEndpoint = value.advertisedEndpoint;
  }
  if (typeof value.hostInstanceId === 'string' && value.hostInstanceId.length > 0) {
    status.hostInstanceId = value.hostInstanceId;
  }
  if (typeof value.enabled === 'boolean') {
    status.enabled = value.enabled;
  }
  if (value.advertisedEndpointSource === 'auto' || value.advertisedEndpointSource === 'custom') {
    status.advertisedEndpointSource = value.advertisedEndpointSource;
  }
  if (Array.isArray(value.endpointCandidates)) {
    status.endpointCandidates = value.endpointCandidates.filter(isEndpointCandidate);
  }
  if (typeof value.lastError === 'string' && value.lastError.length > 0) {
    status.lastError = value.lastError;
  }
  const remote = readRemoteAccessStatusData(value.remote);
  if (remote !== undefined) {
    status.remote = remote;
  }
  return status;
}

function isEndpointCandidate(value: unknown): value is MobileAccessEndpointCandidate {
  return (
    isRecord(value) &&
    typeof value.url === 'string' &&
    value.url.length > 0 &&
    (value.kind === 'lan' || value.kind === 'tailscale') &&
    typeof value.interfaceName === 'string'
  );
}

/** 从未知响应数据中安全解析 `MobileAccessPairingCodeData`，校验协议版本、过期时间与非空必填字段。 */
export function readMobileAccessPairingCodeData(
  value: unknown,
): MobileAccessPairingCodeData | undefined {
  if (
    !isRecord(value) ||
    typeof value.endpoint !== 'string' ||
    value.endpoint.length === 0 ||
    typeof value.pairingToken !== 'string' ||
    value.pairingToken.length === 0 ||
    typeof value.hostInstanceId !== 'string' ||
    value.hostInstanceId.length === 0 ||
    typeof value.protocolVersion !== 'number' ||
    !Number.isSafeInteger(value.protocolVersion) ||
    typeof value.expiresAt !== 'number' ||
    !Number.isFinite(value.expiresAt) ||
    typeof value.uri !== 'string' ||
    value.uri.length === 0
  ) {
    return undefined;
  }
  return {
    endpoint: value.endpoint,
    pairingToken: value.pairingToken,
    hostInstanceId: value.hostInstanceId,
    protocolVersion: value.protocolVersion,
    expiresAt: value.expiresAt,
    uri: value.uri,
    ...(typeof value.channelUri === 'string' && value.channelUri.length > 0
      ? { channelUri: value.channelUri }
      : {}),
    ...(typeof value.webUri === 'string' && value.webUri.length > 0
      ? { webUri: value.webUri }
      : {}),
  };
}

/** 从未知响应数据中安全解析 `MobileAccessDeviceListData`；任一设备项不合法时返回 `undefined`。 */
export function readMobileAccessDeviceListData(
  value: unknown,
): MobileAccessDeviceListData | undefined {
  if (!isRecord(value) || !Array.isArray(value.devices)) {
    return undefined;
  }
  const devices: PairedDeviceSummary[] = [];
  for (const candidate of value.devices) {
    const device = readPairedDeviceSummary(candidate);
    if (device === undefined) {
      return undefined;
    }
    devices.push(device);
  }
  return { devices };
}

/** 将持久化的设备记录转为面向界面的 `PairedDeviceSummary`（`revokedAt` 转为 `revoked`，`channelPublicKey` 转为 `secureChannel`，不暴露公钥）。 */
export function projectPairedDeviceSummary(input: {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string;
  revokedAt?: string;
  role?: 'member' | 'operator';
  channelPublicKey?: string;
  migratedAt?: string;
}): PairedDeviceSummary {
  return {
    id: input.id,
    name: input.name,
    createdAt: input.createdAt,
    lastSeenAt: input.lastSeenAt,
    revoked: input.revokedAt !== undefined,
    ...(input.role === undefined ? {} : { role: input.role }),
    ...(input.channelPublicKey === undefined ? {} : { secureChannel: true }),
    ...(input.migratedAt === undefined ? {} : { migratedAt: input.migratedAt }),
  };
}

function readPairedDeviceSummary(value: unknown): PairedDeviceSummary | undefined {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    value.id.length === 0 ||
    typeof value.name !== 'string' ||
    value.name.length === 0 ||
    typeof value.createdAt !== 'string' ||
    value.createdAt.length === 0 ||
    typeof value.lastSeenAt !== 'string' ||
    value.lastSeenAt.length === 0 ||
    typeof value.revoked !== 'boolean'
  ) {
    return undefined;
  }
  return {
    id: value.id,
    name: value.name,
    createdAt: value.createdAt,
    lastSeenAt: value.lastSeenAt,
    revoked: value.revoked,
    ...(value.role === 'member' || value.role === 'operator' ? { role: value.role } : {}),
    ...(typeof value.secureChannel === 'boolean' ? { secureChannel: value.secureChannel } : {}),
    ...(typeof value.migratedAt === 'string' && value.migratedAt.length > 0
      ? { migratedAt: value.migratedAt }
      : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
