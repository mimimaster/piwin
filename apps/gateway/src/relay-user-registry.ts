/**
 * @file relay-user-registry.ts
 * @description
 * 中继网关的用户授权注册表（users.json 的内存版 + 校验逻辑）。
 *
 * 核心思想：这个文件决定了“谁能连进这个中继”。
 * - RelayUserRecord：一个用户的记录 —— 由 Ed25519 公钥派生出的 userId、
 *   展示名、是否禁用，以及个性化限额（最多几台 Host、每台最多几个客户端）。
 * - parseRelayRegistry：把磁盘上的 JSON 严格校验一遍才敢用。最关键的一条是
 *   “每个 userId 必须能从它附带的公钥重新推导出来” —— 这样手工篡改文件
 *   也无法把 A 的流量路由到 B 的名下。
 * - RelayUserRegistry：运行时内存注册表，Host 每次认证、客户端每次连接都要查它。
 */

import { isRemoteId, type RelayUserPublic } from '@piwin/contracts';
import { decodeBase64Url, deriveUserId, normalizeRemoteDisplayName } from '@piwin/host-transport';

export type RelayUserLimits = { maxHosts: number; maxPeersPerHost: number };

export type RelayUserRecord = {
  /** 用户唯一标识：由公钥推导出来的不可变 id（不是用户名，改不了）。 */
  userId: string;
  /** Base64url 编码的 Ed25519 公钥；userId 必须能从它推导出来（防篡改锚点）。 */
  publicKey: string;
  /** 展示名，仅用于管理命令 list 的输出，不参与鉴权。 */
  name: string;
  /** true = 该用户被停用，其 Host 和客户端都拒绝接入。 */
  disabled: boolean;
  /** 该用户的个性化限额（maxHosts / maxPeersPerHost），不配则用全局默认值。 */
  limits?: Partial<RelayUserLimits>;
};

/** 磁盘上 users.json 的结构（ADR 0101 §3）：用户列表 + 被封禁的 Host 名单。 */
export type RelayRegistryState = {
  version: 1;
  users: RelayUserRecord[];
  deniedHosts: string[];
};

export class RelayRegistryError extends Error {
  public readonly name = 'RelayRegistryError';
}

const MAX_USERS = 1_000;
const MAX_DENIED_HOSTS = 10_000;
const MAX_LIMIT = 1_000;

export function emptyRelayRegistry(): RelayRegistryState {
  return { version: 1, users: [], deniedHosts: [] };
}

/**
 * Validates a registry document. Every `userId` is re-derived from its key, so
 * a hand-edited file cannot route one user's traffic under another's id.
 */
/**
 * 校验并解析一份注册表文档（手工编辑的文件也会走这条路径，所以必须严格）。
 */
export function parseRelayRegistry(value: unknown): RelayRegistryState {
  if (!isRecord(value) || value.version !== 1) {
    throw new RelayRegistryError('users.json must be an object with "version": 1');
  }
  const users = value.users ?? [];
  const deniedHosts = value.deniedHosts ?? [];
  if (!Array.isArray(users) || users.length > MAX_USERS) {
    throw new RelayRegistryError('users.json "users" must be an array');
  }
  if (!Array.isArray(deniedHosts) || deniedHosts.length > MAX_DENIED_HOSTS) {
    throw new RelayRegistryError('users.json "deniedHosts" must be an array');
  }
  const seen = new Set<string>();
  const parsedUsers = users.map((entry, index) => {
    const user = parseUser(entry, index);
    if (seen.has(user.userId)) {
      throw new RelayRegistryError(`users[${index}] repeats user ${user.userId}`);
    }
    seen.add(user.userId);
    return user;
  });
  const parsedDenied = deniedHosts.map((hostId, index) => {
    if (!isRemoteId(hostId)) {
      throw new RelayRegistryError(`deniedHosts[${index}] is not a host id`);
    }
    return hostId;
  });
  return { version: 1, users: parsedUsers, deniedHosts: [...new Set(parsedDenied)] };
}

/** In-memory registry the relay consults on every Host auth and client connect. */
/** 运行时内存注册表：Host 每次认证、客户端每次连接都会查询它。 */
export class RelayUserRegistry {
  private users = new Map<string, RelayUserRecord>();
  private deniedHosts = new Set<string>();

  public constructor(state: RelayRegistryState = emptyRelayRegistry()) {
    this.replace(state);
  }

  public replace(state: RelayRegistryState): void {
    this.users = new Map(state.users.map((user) => [user.userId, { ...user }]));
    this.deniedHosts = new Set(state.deniedHosts);
  }

  public find(userId: string): RelayUserRecord | undefined {
    const user = this.users.get(userId);
    return user === undefined ? undefined : { ...user };
  }

  public list(): RelayUserRecord[] {
    return [...this.users.values()].map((user) => ({ ...user }));
  }

  public isHostDenied(hostId: string): boolean {
    return this.deniedHosts.has(hostId);
  }

  /** 添加用户；已存在的用户保持原记录（同一 id 下的公钥不允许更换）。 */
  public addUser(user: RelayUserPublic, limits?: Partial<RelayUserLimits>): 'added' | 'exists' {
    const record = parseUser({ ...user, disabled: false, ...(limits ? { limits } : {}) }, 0);
    if (this.users.has(record.userId)) {
      return 'exists';
    }
    if (this.users.size >= MAX_USERS) {
      throw new RelayRegistryError('Relay user registry is full');
    }
    this.users.set(record.userId, record);
    return 'added';
  }

  public setDisabled(userId: string, disabled: boolean): boolean {
    const user = this.users.get(userId);
    if (user === undefined) return false;
    user.disabled = disabled;
    return true;
  }

  public removeUser(userId: string): boolean {
    return this.users.delete(userId);
  }

  public setHostDenied(hostId: string, denied: boolean): boolean {
    if (!isRemoteId(hostId)) {
      throw new RelayRegistryError('Not a host id');
    }
    const had = this.deniedHosts.has(hostId);
    if (denied) this.deniedHosts.add(hostId);
    else this.deniedHosts.delete(hostId);
    return had !== denied;
  }

  public snapshot(): RelayRegistryState {
    return {
      version: 1,
      users: this.list().sort((left, right) => left.name.localeCompare(right.name)),
      deniedHosts: [...this.deniedHosts].sort(),
    };
  }
}

function parseUser(entry: unknown, index: number): RelayUserRecord {
  if (!isRecord(entry)) {
    throw new RelayRegistryError(`users[${index}] must be an object`);
  }
  const { userId, publicKey, name, disabled, limits } = entry;
  const key = typeof publicKey === 'string' ? decodeBase64Url(publicKey) : undefined;
  if (typeof publicKey !== 'string' || key === undefined || key.length !== 32) {
    throw new RelayRegistryError(`users[${index}].publicKey is not an Ed25519 key`);
  }
  if (typeof userId !== 'string' || deriveUserId(key) !== userId) {
    throw new RelayRegistryError(`users[${index}].userId does not match its public key`);
  }
  const normalizedName = typeof name === 'string' ? normalizeRemoteDisplayName(name) : undefined;
  if (normalizedName === undefined) {
    throw new RelayRegistryError(`users[${index}].name is empty`);
  }
  if (disabled !== undefined && typeof disabled !== 'boolean') {
    throw new RelayRegistryError(`users[${index}].disabled must be a boolean`);
  }
  const parsedLimits = parseLimits(limits, index);
  return {
    userId,
    publicKey,
    name: normalizedName,
    disabled: disabled ?? false,
    ...(parsedLimits === undefined ? {} : { limits: parsedLimits }),
  };
}

function parseLimits(value: unknown, index: number): Partial<RelayUserLimits> | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    throw new RelayRegistryError(`users[${index}].limits must be an object`);
  }
  const limits: Partial<RelayUserLimits> = {};
  for (const field of ['maxHosts', 'maxPeersPerHost'] as const) {
    const limit = value[field];
    if (limit === undefined) continue;
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      throw new RelayRegistryError(`users[${index}].limits.${field} must be 1..${MAX_LIMIT}`);
    }
    limits[field] = limit;
  }
  return limits;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
