/**
 * 个人远程网关的类型定义与默认策略（ADR 0027，仅含类型与纯函数）。
 * 包含远程配置、设备配对凭据、推送接收端（{@link PushSink}）与远程命令权限子集；
 * 网关进程、传输层、端到端加密和配对界面均不在本文件实现。
 *
 * ADR 0027: Personal remote gateway — contracts seams (types only).
 *
 * This module is the leaf contract surface for the future W4 remote gateway.
 * It holds *types only*: device pairing, sink identity, the remote command
 * policy (W4 §3 capability subset), and the {@link PushSink} interface the
 * host runtime exposes to multiple consumers. No implementation lives here;
 * the gateway process, transport, E2EE, and pairing UI remain W4 future work.
 *
 * Design references (Cindy / `makecindy/cindy`) are recorded in ADR 0027. They
 * are *not* adopted here — only the shapes the future implementer will need.
 */

import type { HostPush } from '../ipc/ipc.js';

/**
 * 个人远程网关配置（保存在 `~/.piwin/config.json` 的 `remote` 字段）。
 * 默认关闭；关闭时桌面端不监听端口也不主动外连网关。
 *
 * Product config section for the personal remote gateway (ADR 0027).
 *
 * Stored under `~/.piwin/config.json` as `remote`. Defaults to off — the
 * desktop opens no ports and dials no gateway unless `enabled` is true. This
 * shape matches W4 spec §6.
 */
export type RemoteConfig = {
  /** 总开关，默认 false；关闭时桌面端保持完全离线。Master switch. Default false; desktop stays fully offline when off. */
  enabled: boolean;
  /** 用户自建远程网关地址，桌面端主动外连（如 `wss://gw.example`）。User-operated gateway URL the desktop dials out to (e.g. `wss://gw.example`). */
  gatewayUrl?: string;
  /** 外连鉴权 Bearer Token 的密钥引用，由 Host 侧密钥解析器解析。Secret ref (resolved by host secret-resolver) for the dial-out bearer token. */
  tokenRef?: string;
  /** 是否允许远程交互式 PTY，默认 false（受限于 ipc R10）。Allow interactive PTY over remote. Default false (ipc R10). */
  allowPtyRemote?: boolean;
  /** 是否允许远程 CE-TUN 隧道能力，默认 false。Allow the CE-TUN tunnel surface over remote. Default false. */
  allowTunnel?: boolean;
  /** 是否在远程链路启用端到端加密，默认 false（仅公网场景需要）。Opt into E2EE on the remote path. Default false; only needed on public internet. */
  e2ee?: boolean;
  /** 远程命令权限的局部覆盖，未填项由 {@link createDefaultRemoteCommandPolicy} 补齐。Per-remote-command policy override; defaults via {@link createDefaultRemoteCommandPolicy}. */
  policy?: Partial<RemoteCommandPolicy>;
};

/**
 * 挂载到 Host 的推送接收端 ID（如本地 sidecar 固定为 {@link LEGACY_LOCAL_SINK_ID}，远程网关连接器各自使用独立 ID），
 * 让 Host 无需感知网关即可向多个客户端广播推送。
 *
 * Stable identifier for a push sink attached to the host runtime.
 *
 * The legacy single-`onPush` sidecar is registered under
 * {@link LEGACY_LOCAL_SINK_ID}. A future gateway connector attaches under its
 * own id so the host can fan out without knowing what a "gateway" is.
 */
export type RemoteSinkId = string;

/** 保留给本地 sidecar（stdin/stdout JSONL 通道）的固定推送端标识。Sink id reserved for the local sidecar (stdin/stdout JSONL). */
export const LEGACY_LOCAL_SINK_ID = 'local-sidecar' as const;

/**
 * {@link HostPush} 推送帧的接收端接口。
 * 设为 `sequenced: true` 时，传输层会附加 `seq`/`eventId` 并支持断线后通过 `host/replay` 补发；
 * 未开启时（如本地 sidecar）保持无序号直推。
 *
 * A consumer of {@link HostPush} frames.
 *
 * The host runtime calls `push` for every frame. `sequenced` opts the sink into
 * transport-level `seq`/`eventId` tagging and reconnect replay via
 * `host/replay`; a non-sequenced sink (the legacy local sidecar by default)
 * receives frames as before, without seq fields.
 */
export interface PushSink {
  /** 推送接收端唯一标识。 */
  readonly id: RemoteSinkId;
  /** 为 true 时要求每帧携带 `seq`/`eventId` 并启用回放支持。True when the sink wants `seq`/`eventId` on each push and replay support. */
  readonly sequenced?: boolean;
  /** 接收一条 Host 推送帧。 */
  push(message: HostPush): void;
}

/**
 * Host 为新远程设备签发的一次性配对令牌。
 * 短 TTL，仅用于未认证通道上的配对握手；Host 侧只持久化设备密钥的哈希，不落盘明文密钥。
 *
 * A one-use pairing token minted by the host for a new remote device.
 *
 * Reference: Cindy's `PairingTokenManager` — random token, short TTL, only
 * usable for the pair/auth handshake on an unauthenticated channel. The host
 * stores the *hash* of the secret the device later presents, never the secret
 * itself.
 */
export type PairingToken = {
  /** 桌面端展示给用户的不透明配对令牌（例如编码进二维码）。Opaque token string the desktop displays (e.g. inside a QR). */
  token: string;
  /** 令牌过期时间戳（毫秒），建议默认 10 分钟。Epoch ms when the token expires. Suggested default: 10 min. */
  expiresAt: number;
  /** 可选的 Host 侧质询串，设备注册时需响应验证。Host-side challenge the device must answer to register. */
  challenge?: string;
};

/**
 * 配对完成后的受信任远程设备公开视图（不包含明文密钥）。
 * 按 `secretHash` 去重，支持吊销/移除，并在每次认证时刷新 `lastSeenAt`。
 *
 * Public view of a trusted remote device, after pairing completes.
 *
 * Reference: Cindy's `TrustedDeviceStore` — dedup by `secretHash`, support
 * revoke/remove, update `lastSeenAt` on each auth. The secret itself never
 * leaves the device; only its hash is persisted.
 */
export type TrustedDevicePublic = {
  /** 设备唯一标识。 */
  id: string;
  /** 设备展示名称。 */
  name: string;
  /** 设备密钥的哈希值，绝不存储明文密钥。Hash of the device secret; never the raw secret. */
  secretHash: string;
  /** 首次配对时间（ISO 字符串）。 */
  createdAt: string;
  /** 最近一次成功认证时间（ISO 字符串）。 */
  lastSeenAt: string;
  /** 吊销时间（ISO 字符串）；存在即表示该设备已被撤销信任。 */
  revokedAt?: string;
  /**
   * 客户端安装实例在 hello 握手中声明的 `clientId`；同一安装重新配对时会替换原记录而非重复入表。
   * The installation's hello `clientId`. A later pairing from the same
   * installation replaces this record instead of listing the device twice.
   */
  clientId?: string;
  /**
   * 设备在 Noise 握手中证明的 base64url X25519 静态公钥（ADR 0101）。
   * 仅在通道配对或迁移阶段由握手结果写入，绝不采信消息体字段。
   * ADR 0101: base64url X25519 static key the device proved in its Noise
   * handshake. Set at channel pairing or migration; never from a message field.
   */
  channelPublicKey?: string;
  /** 设备角色（ADR 0101）；缺省等价于 `member`。ADR 0101: absent means `member`. */
  role?: 'member' | 'operator';
  /** 历史设备绑定通道公钥的迁移时间（ADR 0101）。ADR 0101: when a legacy device bound its channel key. */
  migratedAt?: string;
};

/**
 * 消费一次性配对令牌时仅返回一次的设备凭据。
 * 设备在后续 hello 握手中提交明文 `deviceSecret`；Host 严禁持久化该明文或暴露在公开设备列表中。
 *
 * Credential returned exactly once when a pairing token is consumed. The raw
 * secret is presented on later hellos. The Host must never persist it or
 * include it in a public device listing.
 */
export type TrustedDeviceCredential = {
  /** 已注册的设备标识。 */
  deviceId: string;
  /** 仅下发一次的设备明文密钥。 */
  deviceSecret: string;
};

/** 一次性配对注册成功后的完整返回结果（含一次性凭据与公开设备记录）。Result of a successful one-use pairing enrollment. */
export type PairingCompletion = {
  credential: TrustedDeviceCredential;
  device: TrustedDevicePublic;
};

/**
 * 校验未知输入是否为合法的 {@link TrustedDeviceCredential}（要求 `deviceId` 和 `deviceSecret` 均为非空字符串）。
 */
export function isTrustedDeviceCredential(value: unknown): value is TrustedDeviceCredential {
  return (
    typeof value === 'object' &&
    value !== null &&
    'deviceId' in value &&
    'deviceSecret' in value &&
    typeof value.deviceId === 'string' &&
    value.deviceId.trim().length > 0 &&
    typeof value.deviceSecret === 'string' &&
    value.deviceSecret.trim().length > 0
  );
}

/**
 * 远程客户端的命令权限白名单策略（W4 §3）。
 * 破坏性或高危操作（如远程删记忆、启新进程、改密钥）默认关闭，并由 Host 在命令入口强制校验。
 *
 * The W4 §3 "WebUI capability subset" — what a remote client may do.
 *
 * Default-deny surfaces stay false; the host enforces this policy at the
 * command boundary so the gateway relay cannot bypass it. This is the
 * contract-level shape; the host-side enforcement is W4 implementation.
 */
export type RemoteCommandPolicy = {
  /** 允许会话列表/创建/发送提示词/中止及查看计划，默认 true。Session list/create/prompt/abort, plan view. Default true. */
  allowSessionControl: boolean;
  /** 允许远程审批权限请求，默认 true。Resolve permission requests from remote. Default true. */
  allowPermissionResolve: boolean;
  /** 允许只读检索记忆与笔记，默认 true。Read-only memory/notes search. Default true. */
  allowMemoryRead: boolean;
  /** 允许远程删除记忆与笔记，默认 false。Delete memory/notes from remote. Default false. */
  allowMemoryDelete: boolean;
  /** 允许查看托管进程列表/日志/停止进程，默认 true。Process list/logs/stop. Default true. */
  allowProcessObserve: boolean;
  /** 允许远程启动新的托管进程，默认 false。Start a new managed process from remote. Default false. */
  allowProcessStart: boolean;
  /** 允许远程交互式 PTY，默认 false（ipc R10 需独立安全设计）。Interactive PTY over remote. Default false (ipc R10: needs its own design). */
  allowPtyRemote: boolean;
  /** 允许远程安装/卸载扩展或插件，默认 false。Install/uninstall extensions or plugins from remote. Default false. */
  allowExtensionInstall: boolean;
  /** 允许远程修改原始密钥，默认 false。Edit raw secrets from remote. Default false. */
  allowSecretEdit: boolean;
};

/**
 * 生成默认远程命令策略：仅开放会话控制、权限审批、只读记忆检索和进程查看，其余写/高危能力一律默认关闭。
 */
export function createDefaultRemoteCommandPolicy(): RemoteCommandPolicy {
  return {
    allowSessionControl: true,
    allowPermissionResolve: true,
    allowMemoryRead: true,
    allowMemoryDelete: false,
    allowProcessObserve: true,
    allowProcessStart: false,
    allowPtyRemote: false,
    allowExtensionInstall: false,
    allowSecretEdit: false,
  };
}

/**
 * 远程客户端从 `host/status` 读取的能力标志，用于按实际能力开启或关闭功能（而非假定客户端与 Host 版本一致）。
 *
 * Capability handshake fields a remote client reads from `host/status` to gate
 * features (ipc-transport-discipline R6: gate on capability, not "same repo").
 */
export type RemoteCapabilityFlags = {
  /** Host 已具备远程网关推送端接入能力（ADR 0027）。Host accepts remote gateway sinks (ADR 0027 seams present). */
  remoteGateway: boolean;
  /** Host 支持为推送帧附加 seq/eventId 并提供 `host/replay` 回放。Host tags pushes with seq/eventId and supports host/replay. */
  pushSequencing: boolean;
};
