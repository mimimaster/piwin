/**
 * 面向操作员的 Host 手机配对管理命令与状态定义（ADR 0075）。
 * 与仅限本地 sidecar 的 `mobile-access/*` IPC 不同，本组命令由持有配对表的 Host Server 直接处理，
 * 不启停网络监听端口（是否监听由 Host 启动配置决定）；已配对手机仅能查看状态，不可生成配对码或吊销设备。
 *
 * Operator-facing phone pairing on the Host a shell is connected to (ADR 0075).
 *
 * Unlike the sidecar-local `mobile-access/*` IPC, these are real HostCommands
 * served by the Host server that owns the pairing registry. They never open or
 * close a listener: whether a Host accepts phones is its startup configuration.
 * A paired device may read status but never mint codes or revoke devices.
 */
import type { MobileAccessPairingCodeData, MobileAccessDeviceListData } from '../remote/mobile-access.js';
import type { RemoteAccessStatusData } from './host-remote-access.js';
import { readRemoteAccessStatusData } from './host-remote-access.js';
import type { RemoteDeviceRole } from '../remote/remote-channel.js';
import { isRemoteDeviceRole } from '../remote/remote-channel.js';

/** Host Server 直接处理的配对管理命令名列表（如查状态、生成配对码、列举设备、吊销设备、开关配对）。 */
export const HOST_PAIRING_COMMAND_TYPES = [
  'host/pairing-status',
  'host/pairing-create-code',
  'host/pairing-list-devices',
  'host/pairing-revoke-device',
  'host/pairing-set-enabled',
] as const;

/** Host 配对管理命令名类型。 */
export type HostPairingCommandType = (typeof HOST_PAIRING_COMMAND_TYPES)[number];

/** Host 配对管理命令联合类型（查状态、生成配对码、列举设备、吊销设备、开关配对）。 */
export type HostPairingCommand =
  | { id?: string; type: 'host/pairing-status' }
  | {
      id?: string;
      type: 'host/pairing-create-code';
      advertisedEndpoint?: string;
      /** ADR 0101：待注册设备被授予的角色；省略时默认为 `member`。ADR 0101: role the enrolling device gets; absent means `member`. */
      role?: RemoteDeviceRole;
    }
  | { id?: string; type: 'host/pairing-list-devices' }
  | { id?: string; type: 'host/pairing-revoke-device'; deviceId: string }
  | {
      id?: string;
      type: 'host/pairing-set-enabled';
      enabled: boolean;
      advertisedEndpoint?: string;
    };

/** `host/pairing-status` 返回的配对与可达端点状态摘要。 */
export type HostPairingStatusData = {
  /** 是否允许已配对设备接入（默认开启；可通过 `PIWIN_HOST_PAIRING=0` 或 Desktop 开关关闭）。Paired devices are admitted (on by default; `PIWIN_HOST_PAIRING=0` or the Desktop switch turns it off). */
  enabled: boolean;
  /** 已配对手机连接时为 `false`，仅操作员连接具备配对管理权限。False for a paired phone: only operator connections manage pairing. */
  canManage: boolean;
  pairedDeviceCount: number;
  hostInstanceId: string;
  /** 写入配对码、供手机连接的 WebSocket 端点地址。WebSocket address a pairing code points phones at. */
  advertisedEndpoint?: string;
  /**
   * 当前 Host 所有可拨号地址列表（局域网接口优先，其次 Tailscale），按优先级排序，
   * 供已配对设备在宿主机切换网络或重分配 IP 后自动重连；仅当 Host 监听全接口时非空。
   * Every address this Host can currently be dialled on (LAN interfaces, then
   * Tailscale), best first. A paired device remembers them so it can find the
   * Host again after the computer changes network or its address is reassigned.
   * Empty unless the Host listens on all interfaces.
   */
  endpointCandidates?: string[];
  /** 当该 Host 启用 ADR 0101 中继/直连通道时附带的远程访问状态。ADR 0101 relay / direct channel state, when this Host has it. */
  remote?: RemoteAccessStatusData;
};

/** 配对码签发响应数据，复用 `MobileAccessPairingCodeData`。 */
export type HostPairingCodeData = MobileAccessPairingCodeData;
/** 已配对设备列表响应数据，复用 `MobileAccessDeviceListData`。 */
export type HostPairingDeviceListData = MobileAccessDeviceListData;

const HOST_PAIRING_COMMAND_TYPE_SET = new Set<string>(HOST_PAIRING_COMMAND_TYPES);
const MAX_DEVICE_ID_LENGTH = 256;
/** A Host has a handful of interfaces; anything longer is not a real answer. */
const MAX_ENDPOINT_CANDIDATES = 8;

/** 判断值是否为合法的 Host 配对命令名（`HOST_PAIRING_COMMAND_TYPES` 之一）。 */
export function isHostPairingCommandType(value: unknown): value is HostPairingCommandType {
  return typeof value === 'string' && HOST_PAIRING_COMMAND_TYPE_SET.has(value);
}

/**
 * 校验经网络收到的原始配对命令对象（检查命令名、设备 ID 长度、角色字段合法性等）。
 * Payload check for commands arriving from the wire.
 */
export function isHostPairingCommand(value: unknown): value is HostPairingCommand {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (!isHostPairingCommandType(record.type)) {
    return false;
  }
  if (record.type === 'host/pairing-revoke-device') {
    const deviceId = record.deviceId;
    return (
      typeof deviceId === 'string' &&
      deviceId.trim().length > 0 &&
      deviceId.length <= MAX_DEVICE_ID_LENGTH
    );
  }
  const advertised = record.advertisedEndpoint;
  const advertisedValid = advertised === undefined || typeof advertised === 'string';
  if (record.type === 'host/pairing-set-enabled') {
    return typeof record.enabled === 'boolean' && advertisedValid;
  }
  if (record.type === 'host/pairing-create-code') {
    return advertisedValid && (record.role === undefined || isRemoteDeviceRole(record.role));
  }
  return true;
}

/** 从原始响应对象安全解析 `HostPairingStatusData`，并将 `endpointCandidates` 截断到最多 8 条；格式不合法时返回 `undefined`。 */
export function readHostPairingStatusData(value: unknown): HostPairingStatusData | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.enabled !== 'boolean' ||
    typeof record.canManage !== 'boolean' ||
    typeof record.pairedDeviceCount !== 'number' ||
    typeof record.hostInstanceId !== 'string'
  ) {
    return undefined;
  }
  const status: HostPairingStatusData = {
    enabled: record.enabled,
    canManage: record.canManage,
    pairedDeviceCount: record.pairedDeviceCount,
    hostInstanceId: record.hostInstanceId,
  };
  if (typeof record.advertisedEndpoint === 'string' && record.advertisedEndpoint.length > 0) {
    status.advertisedEndpoint = record.advertisedEndpoint;
  }
  if (Array.isArray(record.endpointCandidates)) {
    const candidates = record.endpointCandidates.filter(
      (item): item is string => typeof item === 'string' && item.length > 0,
    );
    if (candidates.length > 0) {
      status.endpointCandidates = candidates.slice(0, MAX_ENDPOINT_CANDIDATES);
    }
  }
  const remote = readRemoteAccessStatusData(record.remote);
  if (remote !== undefined) {
    status.remote = remote;
  }
  return status;
}
