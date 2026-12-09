/**
 * 会话存储位置与冷存储状态定义（Cold Storage R1 PR2）。
 *
 * 与归档（archive）和内存驻留（residency）相互独立，专门表示会话正文与媒体当前在本地磁盘还是已移入外部备份包：
 * - `local`：消息记录与媒体保存在本地 Host；
 * - `offloaded`：正文已打包卸载到外部备份包，本地索引仅保留轻量占位；
 * - `missing-pack`：索引标记为已卸载，但对应的备份包缺失或不可读。
 *
 * 旧记录缺少 `storage` 字段时默认视为 `local`。
 *
 * Session storage residency (Cold Storage R1 PR2).
 *
 * Orthogonal to archive lifecycle and runtime memory residency:
 * - `local` — transcript/media payload is on the Host
 * - `offloaded` — payload lives in a verified external pack; index keeps a stub
 * - `missing-pack` — stub says offloaded but the pack is not readable
 *
 * Missing `storage` on a record means local (legacy-compatible).
 */

import { PiwinError } from '../host/piwin-error.js';

/** 所有合法的会话存储状态（`local`、`offloaded`、`missing-pack`）。 */
export const SESSION_STORAGE_STATES = ['local', 'offloaded', 'missing-pack'] as const;
/** 会话存储状态联合类型。 */
export type SessionStorageState = (typeof SESSION_STORAGE_STATES)[number];

/** Host 侧保存的完整会话存储元数据（含本地备份包路径与各层 SHA-256 校验值）。 */
export type SessionStorageInfo = {
  state: SessionStorageState;
  packId?: string;
  /** 仅限 Host 内部使用的备份包文件路径；严禁直接下发给远程客户端。 */
  packPath?: string;
  packArchiveSha256?: string;
  transcriptSha256?: string;
  mediaTreeSha256?: string;
  offloadedAt?: string;
  offloadedBytes?: number;
  /** 卸载后保留的冷存储预览摘要，供列表展示。 */
  coldPreview?: string;
};

/**
 * 面向远程客户端的安全存储信息：去掉 `packPath` 等 Host 本地路径与内部校验哈希，仅保留展示所需字段。
 *
 * Remote-safe storage projection: Host pack paths never cross this boundary.
 */
export type RemoteSessionStorageInfo = {
  state: SessionStorageState;
  packId?: string;
  offloadedAt?: string;
  offloadedBytes?: number;
  coldPreview?: string;
};

/** 错误码：会话正文已卸载至冷存储备份包，操作前需先恢复。 */
export const SESSION_BODY_OFFLOADED = 'session-body-offloaded';
/** 错误码：会话已卸载但目标备份包缺失或不可读。 */
export const SESSION_PACK_MISSING = 'session-pack-missing';
/** 错误码：该会话正在执行卸载/恢复等存储变更操作。 */
export const SESSION_STORAGE_BUSY = 'session-storage-busy';
/** 错误码：存储状态并发冲突（例如本地数据与预期状态不一致）。 */
export const SESSION_STORAGE_CONFLICT = 'session-storage-conflict';
/** 错误码：备份包已过期，与当前会话索引或校验信息不匹配。 */
export const SESSION_PACK_STALE = 'session-pack-stale';
/** 错误码：备份包结构损坏或校验和验证失败。 */
export const SESSION_PACK_INVALID = 'session-pack-invalid';

/** 需要读取本地会话正文的操作类型（如 `resume`、`prompt`、`export`、`fork`），用于拼接 `SessionBodyUnavailableError` 提示。 */
export type SessionBodyOperation =
  | 'resume'
  | 'prompt'
  | 'transcript'
  | 'export'
  | 'truncate'
  | 'duplicate'
  | 'fork'
  | 'unarchive'
  | 'delete'
  | 'pack'
  | 'open-body';

/**
 * 当调用方尝试对已卸载（`offloaded`）或备份包缺失（`missing-pack`）的会话执行
 * 需要本地正文的操作时抛出的结构化验证错误。
 */
export class SessionBodyUnavailableError extends PiwinError {
  readonly sessionId: string;
  readonly storageState: Exclude<SessionStorageState, 'local'>;
  readonly operation: string;

  constructor(input: {
    sessionId: string;
    storageState: Exclude<SessionStorageState, 'local'>;
    operation: string;
  }) {
    const code =
      input.storageState === 'missing-pack' ? SESSION_PACK_MISSING : SESSION_BODY_OFFLOADED;
    const action = describeSessionBodyOperation(input.operation);
    const hint =
      input.storageState === 'missing-pack'
        ? `supply a matching pack before ${action}`
        : `restore it from its pack before ${action}`;
    super(code, `${code}: Session "${input.sessionId}" is ${input.storageState}; ${hint}`, {
      category: 'validation',
    });
    this.sessionId = input.sessionId;
    this.storageState = input.storageState;
    this.operation = input.operation;
  }
}

/** 带有可选 `storage` 字段的会话索引记录最小子集接口。 */
export type SessionStorageFields = {
  storage?: SessionStorageInfo;
};

/** 运行时类型守卫：判断未知值是否为合法的 `SessionStorageState`。 */
export function isSessionStorageState(value: unknown): value is SessionStorageState {
  return (
    value === 'local' || value === 'offloaded' || value === 'missing-pack'
  );
}

/**
 * 安全解析并规范化未知来源的 `SessionStorageInfo` 对象：
 * 校验 `state` 合法性，仅保留非空字符串字段与非负有限数值 `offloadedBytes`，不合法时返回 `undefined`。
 */
export function parseSessionStorageInfo(value: unknown): SessionStorageInfo | undefined {
  if (!value || typeof value !== 'object') {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (!isSessionStorageState(record.state)) {
    return undefined;
  }
  const info: SessionStorageInfo = { state: record.state };
  copyOptionalString(record, 'packId', info, 'packId');
  copyOptionalString(record, 'packPath', info, 'packPath');
  copyOptionalString(record, 'packArchiveSha256', info, 'packArchiveSha256');
  copyOptionalString(record, 'transcriptSha256', info, 'transcriptSha256');
  copyOptionalString(record, 'mediaTreeSha256', info, 'mediaTreeSha256');
  copyOptionalString(record, 'offloadedAt', info, 'offloadedAt');
  copyOptionalString(record, 'coldPreview', info, 'coldPreview');
  if (
    typeof record.offloadedBytes === 'number' &&
    Number.isFinite(record.offloadedBytes) &&
    record.offloadedBytes >= 0
  ) {
    info.offloadedBytes = record.offloadedBytes;
  }
  return info;
}

/** 解析会话记录的有效存储状态；缺省或无法解析时向后兼容地返回 `'local'`。 */
export function resolveSessionStorageState(
  record: SessionStorageFields | undefined | null,
): SessionStorageState {
  const parsed = parseSessionStorageInfo(record?.storage);
  return parsed?.state ?? 'local';
}

/** 判断会话正文当前是否在本地可用（即存储状态为 `'local'`）。 */
export function isSessionBodyAvailable(
  record: SessionStorageFields | undefined | null,
): boolean {
  return resolveSessionStorageState(record) === 'local';
}

/**
 * 断言会话正文当前在本地可用；若处于 `offloaded` 或 `missing-pack` 状态，
 * 则抛出携带操作说明的 `SessionBodyUnavailableError`。
 */
export function assertSessionBodyAvailable(
  record: SessionStorageFields & { id: string },
  operation: string,
): void {
  const state = resolveSessionStorageState(record);
  if (state === 'local') {
    return;
  }
  throw new SessionBodyUnavailableError({
    sessionId: record.id,
    storageState: state,
    operation,
  });
}

/**
 * 将 Host 内部存储信息转换为可安全发给远程客户端的 `RemoteSessionStorageInfo`。
 * 本地状态或无效数据返回 `undefined`，且绝不暴露 `packPath` 等本地路径。
 */
export function projectRemoteSessionStorage(
  storage: SessionStorageInfo | undefined,
): RemoteSessionStorageInfo | undefined {
  const parsed = parseSessionStorageInfo(storage);
  if (!parsed || parsed.state === 'local') {
    return undefined;
  }
  const remote: RemoteSessionStorageInfo = { state: parsed.state };
  if (parsed.packId) remote.packId = parsed.packId;
  if (parsed.offloadedAt) remote.offloadedAt = parsed.offloadedAt;
  if (parsed.offloadedBytes !== undefined) remote.offloadedBytes = parsed.offloadedBytes;
  if (parsed.coldPreview) remote.coldPreview = parsed.coldPreview;
  return remote;
}

function describeSessionBodyOperation(operation: string): string {
  switch (operation) {
    case 'resume':
      return 'resume';
    case 'prompt':
      return 'prompt';
    case 'transcript':
      return 'reading the transcript';
    case 'export':
      return 'export';
    case 'truncate':
      return 'truncate';
    case 'duplicate':
      return 'duplicate';
    case 'fork':
      return 'fork';
    case 'unarchive':
      return 'unarchive';
    case 'delete':
      return 'delete';
    case 'pack':
      return 'packing';
    default:
      return 'opening the session body';
  }
}

function copyOptionalString(
  source: Record<string, unknown>,
  key: string,
  target: SessionStorageInfo,
  targetKey: keyof SessionStorageInfo,
): void {
  const value = source[key];
  if (typeof value === 'string' && value.length > 0) {
    (target as Record<string, unknown>)[targetKey] = value;
  }
}
