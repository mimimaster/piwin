/**
 * 文档路径解析与安全预览/导出类型定义（ADR 0052）。
 *
 * - 受信任配置目录的只读文本预览（仅接受 `~/.piwin` 相对路径，远程客户端可安全调用）。
 * - 由 Host 统一执行的点击路径解析（`preview/resolve-path`），并提供 {@link denyRemoteLocalFileTarget}
 *   防止远程客户端借 `local-file` 探测宿主机磁盘上是否存在某文件。
 * - 仅限本地 sidecar 的用户点击文件预览、另存为导出与本地图片入库。
 */
/**
 * Trusted-domain read-only text preview (ADR 0052 Slice 3).
 *
 * Addressed by a config-root-relative path only — never a host-absolute
 * path — so remote clients can preview `~/.piwin/**` text without learning
 * or forging Host filesystem layout. Media vault bytes stay on `media/read`.
 *
 * Slice 4 (`preview/read-local-file`) is a local-Host-only user-gesture
 * channel: clicking a path previews whatever the UI can render (raster
 * image → session media vault; text → read-only document). Remote clients
 * must not send this command (host-server rejects it).
 */

import type { SavedMediaAsset } from '../artifact/media.js';
import type { DocumentTargetRef } from '../extensions/skills.js';

/** `preview/read-trusted-text` 命令入参，仅接受相对于 `~/.piwin` 的 POSIX 路径（如 `skills/my-skill/SKILL.md`）。 */
export type TrustedTextReadCommandInput = {
  /** Posix-style path relative to the Host config root (`~/.piwin`). */
  relativePath: string;
  /** Soft cap in bytes; Host may enforce a lower hard max. */
  maxBytes?: number;
};

/**
 * `preview/read-trusted-text` 的失败原因码（如 `not-found`、`outside-config-root`、`binary`），不暴露宿主机绝对路径，对远程端安全。
 */
/**
 * Stable failure reasons for preview/read-trusted-text.
 * Remote-safe: neither variant carries a host-absolute path.
 */
export type TrustedTextReadFailureReason =
  | 'not-found'
  | 'outside-config-root'
  | 'media-vault'
  | 'not-a-file'
  | 'binary'
  | 'too-large'
  | 'invalid-request';

/** `preview/read-trusted-text` 返回结果：`ready` 返回只读文本内容，`unavailable` 返回失败原因码。 */
export type TrustedTextReadData =
  | {
      status: 'ready';
      relativePath: string;
      displayRef: string;
      content: string;
      byteSize: number;
      truncated: boolean;
      readOnly: true;
    }
  | {
      status: 'unavailable';
      reason: TrustedTextReadFailureReason;
      displayRef: string;
      suggestion?: string;
    };

/**
 * Host 侧文档路径解析的路由分类（如 `project`、`skill`、`media`、`trusted-config`、`local-file`）。
 * 由 Host 统一解释用户点击的原始路径并分流，避免客户端多处各自解析导致误报。
 */
/**
 * Host-side document path resolution (ADR 0052 §6).
 *
 * A clicked path used to be interpreted by the client (markdown layer, chip
 * layer, open planner, alias retry) and by the Host (tool targets, local read,
 * config read) at the same time. Every new spelling had to be taught to each
 * interpreter, and whichever one missed answered `not-found` — hiding the real
 * cause. The Host now owns the single interpretation: it knows the host user's
 * home, its own config root, realpath aliases, and whether it is the local
 * shell. Clients send the raw path once and dispatch on the answer.
 */
export type DocumentTargetRoute =
  | 'media'
  | 'skill'
  | 'project'
  | 'trusted-config'
  | 'local-file'
  | 'find-file';

/** 路径解析过程中尝试过的单条路由记录，附带固定原因码供诊断面板展示。 */
/** One route that was tried, with a stable reason code (never parsed as prose). */
export type DocumentPathAttempt = {
  route: DocumentTargetRoute;
  reason: string;
  /** Project-relative form when the route learned one (diagnostics only). */
  detail?: string;
};

/** `preview/resolve-path` 的失败原因码（如 `not-found`、`ambiguous-file`、`remote-local-path-denied`），由前端映射为提示文案。 */
/** Stable failure reasons for `preview/resolve-path` (UI maps to copy). */
export type DocumentPathFailureReason =
  | 'empty-path'
  | 'invalid-path'
  | 'not-found'
  | 'not-a-file'
  | 'outside-domains'
  | 'ambiguous-file'
  | 'project-root-missing'
  /** A local shell may open host paths; a remote client may not. */
  | 'remote-local-path-denied';

/** `preview/resolve-path` 命令入参，携带用户点击的原始未展开路径与当前会话/项目上下文。 */
export type DocumentPathResolveCommandInput = {
  sessionId?: string;
  /** Active workspace root, when the shell has one. */
  projectPath?: string;
  /** Exactly what the user clicked, unstripped and unexpanded. */
  rawPath: string;
};

/** `preview/resolve-path` 解析结果：成功返回规范化目标引用，失败返回原因码，两者均保留尝试过的路由记录供排查。 */
export type DocumentPathResolveData =
  | {
      status: 'resolved';
      target: DocumentTargetRef;
      /** Kept for the diagnostic disclosure even on success. */
      attempts: DocumentPathAttempt[];
    }
  | {
      status: 'unresolved';
      reason: DocumentPathFailureReason;
      attempts: DocumentPathAttempt[];
    };

/**
 * Whether a local-file attempt reports what the Host found on its own disk.
 * A remote client must not learn that: the refusal says the channel is closed,
 * not whether the path exists.
 */
const LOCAL_FILE_DISK_REASONS = new Set(['exists', 'no-such-file', 'not-a-file']);

/**
 * 安全过滤函数：面向远程客户端剥离 `local-file` 路由的磁盘探测结果。
 * 只要解析过程访问过宿主机本地磁盘或命中了 `local-file` 目标，统一改写为 `remote-local-path-denied`，
 * 防止远程端得知本地路径或推断文件是否存在。
 */
/**
 * A `local-file` answer for a remote client. Resolved or not, the Host has
 * already looked at its own disk by the time it answers, and that look is
 * exactly what must not cross the wire: neither the path nor whether it
 * exists. The client learns only that the channel is closed.
 */
export function denyRemoteLocalFileTarget(data: DocumentPathResolveData): DocumentPathResolveData {
  const probedDisk = data.attempts.some(
    (attempt) => attempt.route === 'local-file' && LOCAL_FILE_DISK_REASONS.has(attempt.reason),
  );
  if (!probedDisk && (data.status !== 'resolved' || data.target.kind !== 'local-file')) {
    return data;
  }
  return {
    status: 'unresolved',
    reason: 'remote-local-path-denied',
    attempts: [
      ...data.attempts.filter(
        (attempt) =>
          attempt.route !== 'local-file' || !LOCAL_FILE_DISK_REASONS.has(attempt.reason),
      ),
      { route: 'local-file', reason: 'channel-denied-by-remote-shell' },
    ],
  };
}

/**
 * 仅限本地 Host 的文件预览入参（如点击本地路径预览图片或文本）；远程客户端发送该命令会被 `host-server` 拒绝。
 */
/**
 * Local-Host user-gesture preview of a clicked path (ADR 0052 Slice 4).
 * Raster images are copied into the session media vault; text is returned
 * inline. Remote clients must not send this command.
 */
export type LocalFilePreviewCommandInput = {
  sessionId: string;
  /** Host-absolute path. Local sidecar only; never accepted from remote. */
  absolutePath: string;
};

/** 本地文件预览失败原因码。 */
export type LocalFilePreviewFailureReason =
  | 'not-found'
  | 'not-a-file'
  | 'binary'
  | 'too-large'
  | 'invalid-request';

/** 本地文件预览结果：图片自动存入会话媒体库并返回引用，文本内联返回只读内容，失败返回原因码。 */
export type LocalFilePreviewData =
  | {
      status: 'ready';
      kind: 'media';
      asset: SavedMediaAsset;
    }
  | {
      status: 'ready';
      kind: 'text';
      content: string;
      byteSize: number;
      truncated: boolean;
      readOnly: true;
    }
  | {
      status: 'unavailable';
      reason: LocalFilePreviewFailureReason;
      suggestion?: string;
    };

/**
 * 仅限本地 Host 的文件导出（桌面端“另存为”）入参；与预览不同，允许在大小上限内导出任意二进制文件。
 */
/**
 * Local-Host user-gesture export of a clicked path for Desktop Save As.
 * Returns whole-file bytes (base64). Remote clients must not send this.
 * Unlike preview/read-local-file, binary files are allowed up to the byte cap.
 */
export type LocalFileExportCommandInput = {
  /** Host-absolute path. Local sidecar only; never accepted from remote. */
  absolutePath: string;
  /** Soft cap in bytes; Host enforces a hard max. */
  maxBytes?: number;
};

/** 本地文件导出失败原因码。 */
export type LocalFileExportFailureReason =
  | 'not-found'
  | 'not-a-file'
  | 'too-large'
  | 'denied-location'
  | 'invalid-request';

/** 本地文件导出结果：成功返回整文件 base64 与 MIME，失败返回原因码。 */
export type LocalFileExportData =
  | {
      status: 'ready';
      fileName: string;
      mimeType: string;
      byteSize: number;
      base64Data: string;
    }
  | {
      status: 'unavailable';
      reason: LocalFileExportFailureReason;
      suggestion?: string;
    };

/**
 * 仅限本地图片入库命令的失败原因码（区别于通用预览，此通道只接受受支持的图片文件，否则返回 `not-media`）。
 */
/**
 * Result of the local image-ingest command. Unlike LocalFilePreviewData, this
 * command is intentionally image-only and returns the saved asset directly.
 */
export type LocalMediaIngestFailureReason =
  | 'not-found'
  | 'not-a-file'
  | 'not-media'
  | 'too-large'
  | 'denied-location'
  | 'invalid-request';

/** 本地图片入库结果：成功直接返回已保存的 {@link SavedMediaAsset}，失败返回原因码。 */
export type LocalMediaIngestData =
  | {
      status: 'ready';
      asset: SavedMediaAsset;
    }
  | {
      status: 'unavailable';
      reason: LocalMediaIngestFailureReason;
      suggestion?: string;
    };
