/**
 * 会话备份包（Session Pack）数据结构与 ID 校验工具（冷存储 R1 PR1）。
 *
 * 用于单个会话的无损打包备份、完整性校验与列表查询。
 * R1 备份包内含 `transcript.sqlite3`、可选的会话媒体文件目录，以及用于后续重建索引占位条目的元数据，
 * 不涉及破坏性卸载（offload）或导入流程。
 *
 * Session pack backup contracts (Cold Storage R1 PR1).
 *
 * R1 packs are non-destructive backups of one product session:
 * - transcript.sqlite3
 * - optional media tree for that session
 * - enough index metadata to recreate a stub later
 *
 * Destructive offload/import is intentionally out of this PR.
 */

import type { SessionScope } from '../host/host.js';

/** 备份包清单中的格式标识常量（`piwin-session-pack`），用于确认归档类型。 */
export const PIWIN_SESSION_PACK_FORMAT = 'piwin-session-pack' as const;
/** 当前支持的备份包清单版本号（v1）。 */
export const PIWIN_SESSION_PACK_VERSION = 1 as const;
/** 备份包文件后缀（如 `session-xxx.piwin-pack`）。 */
export const PIWIN_SESSION_PACK_SUFFIX = '.piwin-pack' as const;
/** 随备份包一同生成的 SHA-256 校验文件后缀（如 `session-xxx.piwin-pack.sha256`）。 */
export const PIWIN_SESSION_PACK_SIDECAR_SUFFIX = '.sha256' as const;

/**
 * Host 生成的合法 `packId` 格式（如 `pack-20260401-abc123`）：
 * 仅允许单段文件名（字母或数字开头，长度 1~192），防止路径穿越。
 *
 * Safe Host-generated pack id grammar (single path segment).
 */
export const PIWIN_SESSION_PACK_ID_PATTERN =
  /^[A-Za-z0-9][A-Za-z0-9._-]{0,191}$/;

/**
 * 备份包中的媒体文件清单：
 * - `included: true`：已打包媒体文件，记录目录前缀、总字节数、文件数及目录树 SHA-256；
 * - `included: false`：未打包媒体文件，字节数和文件数固定为 0。
 */
export type SessionPackMediaManifest =
  | {
      included: true;
      entryPrefix: string;
      byteLength: number;
      fileCount: number;
      treeSha256: string;
    }
  | {
      included: false;
      byteLength: 0;
      fileCount: 0;
    };

/**
 * 会话备份包 v1 清单（manifest）结构。
 * 随归档写入，包含会话基础信息（足以重建索引占位条目）、`transcript.sqlite3` 校验信息及媒体清单。
 */
export type SessionPackManifestV1 = {
  format: typeof PIWIN_SESSION_PACK_FORMAT;
  version: typeof PIWIN_SESSION_PACK_VERSION;
  packId: string;
  createdAt: string;
  /** 被备份会话的核心元数据快照，用于列举与后续恢复会话索引。 */
  session: {
    id: string;
    name?: string;
    projectPath: string;
    scope?: SessionScope;
    workingDirectory?: string;
    createdAt: string;
    updatedAt: string;
    archivedAt?: string;
    messageCount: number;
    lastPreview?: string;
    isPinned?: boolean;
    kind?: 'main' | 'subagent' | 'side-chat';
  };
  /** 归档内 `transcript.sqlite3` 的路径、大小、SHA-256 与消息数校验元数据。 */
  transcript: {
    entryPath: string;
    byteLength: number;
    sha256: string;
    messageCount: number;
  };
  media: SessionPackMediaManifest;
};

/** 创建备份包成功后的返回结果，包含归档路径、校验文件路径及各层 SHA-256 摘要。 */
export type SessionPackCreateResultData = {
  packId: string;
  packPath: string;
  sidecarPath: string;
  sessionId: string;
  /** 整个备份包归档文件的 SHA-256 摘要。 */
  archiveSha256: string;
  /** 内部 `transcript.sqlite3` 文件的 SHA-256 摘要。 */
  transcriptSha256: string;
  /** 若包含媒体文件树，记录整棵媒体目录树的 SHA-256 摘要。 */
  mediaTreeSha256?: string;
  payloadBytes: number;
  mediaIncluded: boolean;
  createdAt: string;
};

/** 校验会话备份包完整性通过后的返回结果；仅在校验完全通过时返回 `valid: true`。 */
export type SessionPackVerifyResultData = {
  packPath: string;
  sidecarPath: string;
  packId: string;
  sessionId: string;
  archiveSha256: string;
  transcriptSha256: string;
  mediaTreeSha256?: string;
  payloadBytes: number;
  mediaIncluded: boolean;
  messageCount: number;
  valid: true;
};

/** 备份包列表中的单个条目，包含基础元信息及该包的校验状态与错误信息。 */
export type SessionPackListItem = {
  packId: string;
  packPath: string;
  sidecarPath: string;
  sessionId: string;
  payloadBytes: number;
  mediaIncluded: boolean;
  messageCount: number;
  createdAt: string;
  /** 该备份包是否通过清单与校验和检查。 */
  valid: boolean;
  /** 当 `valid` 为 `false` 时记录具体的损坏或校验失败原因。 */
  error?: string;
};

/** 列举备份目录中所有会话备份包的返回数据。 */
export type SessionPackListData = {
  directory: string;
  packs: SessionPackListItem[];
};

/**
 * 检查字符串是否为安全的 `packId`（单段文件名，如 `pack-01`，拒绝 `../x`、`a/b` 等非法路径）。
 */
export function isSafeSessionPackId(value: string): boolean {
  return PIWIN_SESSION_PACK_ID_PATTERN.test(value);
}

/**
 * 检查会话 ID 是否可安全拼接为备份路径：
 * 必须非空，不能为 `.` 或 `..`，且不含 `/`、`\` 与空字节 `\0`（如拒绝 `../secret`）。
 */
export function isSafeSessionPackSessionId(value: string): boolean {
  if (typeof value !== 'string' || value.length === 0) {
    return false;
  }
  if (value === '.' || value === '..') {
    return false;
  }
  if (value.includes('/') || value.includes('\\') || value.includes('\0')) {
    return false;
  }
  return true;
}

/**
 * 断言 `value` 为合法安全的 `packId`，否则抛出 `Error`；通过时原样返回该字符串。
 */
export function assertSafeSessionPackId(value: string): string {
  if (!isSafeSessionPackId(value)) {
    throw new Error(`Invalid pack id: ${value}`);
  }
  return value;
}

/**
 * 断言 `value` 为合法安全的备份会话 ID，否则抛出 `Error`；通过时原样返回该字符串。
 */
export function assertSafeSessionPackSessionId(value: string): string {
  if (!isSafeSessionPackSessionId(value)) {
    throw new Error(`Invalid pack session id: ${value}`);
  }
  return value;
}
