/**
 * @module ipc-media
 * Desktop/CLI 与 Host 之间的媒体 IPC 命令参数、返回结构及附件引用转换工具。
 * 规范跨 IPC 的 base64 传输边界、按逻辑 ID 读媒体（ADR 0052），以及远程模式下将已剥离路径映射为 `remote-asset:<id>`。
 *
 * Desktop/CLI host IPC media command/response helpers.
 */

import type { MediaAttachmentRef } from '../host/host.js';
import type {
  MediaReadVariant,
  MediaThumbEdge,
  SavedMediaAsset,
  SaveMediaInput,
} from '../artifact/media.js';

/**
 * 单次保存媒体文件的命令参数（如粘贴截图或拖拽文档）。
 *
 * 字节内容仅在 Desktop 发往 Host 时使用 base64 编码；
 * Host 收到后会立即写入 `~/.piwin/media/`，调用方不得把 base64 直接拼进模型文本提示词。
 *
 * Bytes are base64 only while crossing the desktop-to-host transport.
 * The host persists them immediately; callers must never put this payload in a model prompt.
 */
export type MediaSaveCommandInput = {
  /** 归属会话 ID。 */
  sessionId: string;
  /** 媒体 MIME 类型（如 `image/png`、`application/pdf`）。 */
  mimeType: string;
  /** 可选展示文件名（如 `diagram.png`）。 */
  name?: string;
  /** 可选附件内容分类（如图片、文档、音频）。 */
  contentKind?: import('../artifact/attachment.js').AttachmentContentKind;
  /** 媒体来源（如 `paste`、`drop`、`generated`）。 */
  source: SaveMediaInput['source'];
  /** 跨 IPC 传输的 base64 字节数据。 */
  base64Data: string;
};

/** `media/save` 命令的返回结果，包含写入磁盘后的媒体资产元信息。 */
export type MediaSaveData = {
  asset: SavedMediaAsset;
};

/**
 * 读取媒体文件的命令参数（ADR 0052）。
 *
 * 始终通过 `sessionId` + `assetId` 定位文件，不接受 Host 绝对路径，
 * 让远程客户端无需获知宿主机目录即可安全读取媒体内容。
 *
 * Addressed by logical identity (sessionId + assetId) — never by a
 * host-absolute path — so remote clients can fetch vault bytes without
 * learning or forging host paths (ADR 0052).
 */
export type MediaReadCommandInput = {
  /** 归属会话 ID。 */
  sessionId: string;
  /** 媒体资产 ID。 */
  assetId: string;
  /** 可选最大读取字节数限制。 */
  maxBytes?: number;
  /**
   * 读取版本：`thumb` 返回网格预览用的 WebP 缩略图，默认返回原图/原文件。
   * `thumb` returns a grid WebP sidecar. Default is the original file.
   */
  variant?: MediaReadVariant;
  /**
   * 缩略图长边像素（`256` 紧凑 / `384` 标准）；仅当 `variant` 为 `thumb` 时生效。
   * 256 (dense) or 384 (standard). Ignored unless variant is `thumb`.
   */
  thumbEdge?: MediaThumbEdge;
  /**
   * 文件内的起始字节偏移；搭配 `length` 分片读取，避免视频等大文件超出单帧 JSON 上限。
   * Byte offset into the vault file. With `length`, returns a slice so
   * generated video can cross the Host wire cap without a 1 MiB JSON frame.
   */
  offset?: number;
  /**
   * 单次分片请求的字节数，实际返回长度会被 Host 限制在单次传输上限内。
   * Slice length in bytes. Capped by the Host to the media/read wire budget.
   */
  length?: number;
};

/**
 * 远程媒体引用的固定前缀（如 `remote-asset:abc123`）。
 * 远程 `media/save` 响应会隐藏宿主机真实路径，客户端提交 Prompt 附件时使用此前缀加资产 ID，由 Host 执行前还原。
 *
 * Remote `media/save` strips Host filesystem paths. Prompt attachments must
 * then use the opaque `remote-asset:<id>` ref the Host already remaps.
 */
export const REMOTE_MEDIA_ASSET_PREFIX = 'remote-asset:';

/**
 * 可转为 Prompt 附件引用的媒体资产类型：兼容本地保存结果（含 `absolutePath`）与远程返回结果（仅含 `id`）。
 * Local save (has `absolutePath`) or remote projection (id only).
 */
export type MediaSaveAssetForPrompt = Pick<SavedMediaAsset, 'id' | 'mimeType' | 'byteSize'> &
  Partial<Pick<SavedMediaAsset, 'absolutePath' | 'name' | 'contentKind' | 'width' | 'height'>>;

/**
 * 将已保存的媒体资产转为 `PromptInput.attachments` 所需的 `MediaAttachmentRef`。
 * `asset.absolutePath` 非空时直接使用本地路径；否则自动拼成 `remote-asset:<id>`（如 `remote-asset:img_1`），
 * 并保留可选的 `name`、`contentKind`、`width`、`height`。
 *
 * The UI-facing form of a saved asset accepted by PromptInput.attachments.
 */
export function toMediaAttachmentRef(
  asset: MediaSaveAssetForPrompt,
  source: SaveMediaInput['source'],
): MediaAttachmentRef {
  const hostPath = asset.absolutePath?.trim();
  const path =
    hostPath !== undefined && hostPath.length > 0
      ? hostPath
      : `${REMOTE_MEDIA_ASSET_PREFIX}${asset.id}`;
  const attachment: MediaAttachmentRef = {
    id: asset.id,
    kind: 'media',
    path,
    mimeType: asset.mimeType,
    byteSize: asset.byteSize,
    source,
  };
  if (asset.name !== undefined) {
    attachment.name = asset.name;
  }
  if (asset.contentKind !== undefined) {
    attachment.contentKind = asset.contentKind;
  }
  if (asset.width !== undefined) {
    attachment.width = asset.width;
  }
  if (asset.height !== undefined) {
    attachment.height = asset.height;
  }
  return attachment;
}
