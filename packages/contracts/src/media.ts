/**
 * 媒体资产存储、分块上传/读取、缩略图规格与 Studio 媒体库类型定义（ADR 0052）。
 *
 * - 粘贴、拖拽或生成的媒体文件统一保存在 `~/.piwin/media/`；多模态模型默认使用原生 `ImageContent` 传入，
 *   仅纯文本模型回退时通过 `formatTextModelImageInjection` 注入路径标签。
 * - 远程访问安全：`media/read` 与远程返回的媒体列表条目绝不暴露 Host 本地绝对路径；分块读写单帧不超过 1 MiB 上限。
 */
import type { AttachmentContentKind } from './attachment.js';

/** 已保存到 Host 媒体库（`~/.piwin/media/`）的媒体记录（如粘贴的截图、生成的视频）。 */
export type SavedMediaAsset = {
  id: string;
  sessionId: string;
  absolutePath: string;
  mimeType: string;
  name?: string;
  contentKind?: AttachmentContentKind;
  byteSize: number;
  width?: number;
  height?: number;
  createdAt: string;
};

/** 将原始二进制内容保存到媒体库的输入参数。 */
export type SaveMediaInput = {
  sessionId: string;
  bytes: Uint8Array;
  mimeType: string;
  name?: string;
  contentKind?: AttachmentContentKind;
  source: 'paste' | 'drop' | 'file-picker' | 'generated';
};

/** 仅限 Host 内部使用的生成媒体导入参数；`sourceRoot` 必须来自受信任的会话目录，防止越权导入任意路径。 */
/** Host-only import of a backend output; sourceRoot comes from trusted session identity. */
export type ImportGeneratedMediaInput = {
  sessionId: string;
  sourcePath: string;
  sourceRoot: string;
  /** 幂等导入键（由后端、会话与文件共同决定），重复导入时复用同一媒体库条目而不重复落盘。 */
  /** Stable backend/session/file identity; replay must reuse the same vault asset. */
  importKey: string;
  kind: 'image' | 'video';
  createdAt?: string;
  prompt?: string;
  model?: string;
};

/**
 * 单次 `media/save-chunk` 的原始字节上限（384 KiB）。
 * Base64 编码后体积膨胀约 4/3，此上限保证加上协议信封后仍低于 `HOST_WIRE_HARD_FRAME_BYTES`（1 MiB）。
 */
/**
 * Raw bytes per `media/save-chunk`. Base64 expands ~4/3; keep the encoded
 * command under `HOST_WIRE_HARD_FRAME_BYTES` (1 MiB) with envelope headroom.
 */
export const MEDIA_SAVE_CHUNK_MAX_BYTES = 384 * 1024;

/**
 * 单次 `media/read` 分片读取的原始字节上限（384 KiB），与上传分块一致，确保视频分段读取不超单帧限制。
 */
/**
 * Raw bytes per `media/read` slice. Same budget as save-chunk so a ranged
 * video read stays inside one Host wire frame after base64 + envelope.
 */
export const MEDIA_READ_CHUNK_MAX_BYTES = MEDIA_SAVE_CHUNK_MAX_BYTES;

/**
 * 整文件 `media/read` 的原始字节上限（700 KiB）；超出时返回 `too-large`，客户端需改用 `offset`/`length` 分段读取。
 */
/**
 * Whole-file `media/read` raw-byte cap. Larger files return `too-large` unless
 * the client retries with `offset`/`length`.
 */
export const MEDIA_READ_WIRE_SAFE_BYTES = 700 * 1024;

/** 启动分块上传会话（`media/save-begin`）的输入参数。 */
export type MediaSaveBeginInput = {
  sessionId: string;
  mimeType: string;
  name?: string;
  contentKind?: AttachmentContentKind;
  source: SaveMediaInput['source'];
  byteSize: number;
};

/** 启动分块上传后由 Host 返回的上传会话 ID 及协商后的单块字节上限。 */
export type MediaSaveBeginData = {
  uploadId: string;
  chunkMaxBytes: number;
};

/** 上传单个分块（`media/save-chunk`）的输入参数。 */
export type MediaSaveChunkInput = {
  uploadId: string;
  chunkIndex: number;
  base64Data: string;
};

/** 单块写入确认结果，返回当前累计已接收字节数。 */
export type MediaSaveChunkData = {
  uploadId: string;
  receivedBytes: number;
};

/** 提交并完成分块上传（`media/save-finish`）的输入参数。 */
export type MediaSaveFinishInput = {
  uploadId: string;
};

/** 主动取消分块上传并清理临时文件（`media/save-abort`）的输入参数。 */
export type MediaSaveAbortInput = {
  uploadId: string;
};

/** 分块上传中止确认数据。 */
export type MediaSaveAbortData = {
  uploadId: string;
};

/** 仅用于纯文本模型回退注入的图片元信息描述。 */
/** Text injected into text-only model prompts. */
export type TextModelImageInjection = {
  absolutePath: string;
  mimeType: string;
  byteSize: number;
  width?: number;
  height?: number;
};

/**
 * `media/read` 的失败原因（ADR 0052），如 `not-found`（不存在）、`too-large`（超过整文件上限）；
 * 任何分支都不包含 Host 绝对路径，可安全传给远程客户端。
 */
/**
 * Stable failure reasons for media/read (ADR 0052). Remote-safe: the payload
 * never carries host-absolute paths in either variant.
 */
export type MediaReadFailureReason =
  'not-found' | 'outside-media-root' | 'too-large' | 'invalid-request';

/** `media/read` 响应：`ready` 时返回 Base64 内容与文件总大小，`unavailable` 时给出原因与处理建议。 */
export type MediaReadData =
  | {
      status: 'ready';
      assetId: string;
      sessionId: string;
      mimeType: string;
      /** 媒体库中原始文件的总字节数；分片读取时该值仍为总大小而非当前分片长度。 */
      /** Full vault file size. For a ranged read this is not the slice length. */
      byteSize: number;
      /** 仅在客户端与 Host 传输期间编码为 Base64，不用于模型文本提示。 */
      /** Bytes are base64 only while crossing the client-to-host transport. */
      base64Data: string;
      /** 仅当客户端发起字节区间（ranged）读取时返回起始偏移。 */
      /** Present when the client requested a byte range. */
      offset?: number;
    }
  | {
      status: 'unavailable';
      reason: MediaReadFailureReason;
      suggestion?: string;
    };

/** 统一 Studio 媒体库的资产类型：`image` 图片、`video` 视频、`file` 普通文件。 */
/** Asset family shown in the unified Studio library. */
export type MediaLibraryKind = 'image' | 'video' | 'file';
/** 媒体读取变体：原图/原文件（`full`）或 WebP 缩略图（`thumb`）。 */
export type MediaReadVariant = 'full' | 'thumb';

/** 媒体库分页列表默认每页条数。 */
export const MEDIA_LIST_DEFAULT_LIMIT = 40;
/** 媒体库分页列表允许的最大每页条数。 */
export const MEDIA_LIST_MAX_LIMIT = 80;

/** 缩略图长边挡位（像素）：紧凑网格使用 256px，标准 ~148px 瓦片（高分屏）使用 384px。 */
/** Midjourney-style grid tiers: dense cells vs current ~148px tiles. */
export const MEDIA_THUMB_EDGE_DENSE_PX = 256;
/** 缩略图标准挡位长边（384px）。 */
export const MEDIA_THUMB_EDGE_STANDARD_PX = 384;
/** 允许的缩略图长边挡位（256 或 384 像素）。 */
export type MediaThumbEdge = typeof MEDIA_THUMB_EDGE_DENSE_PX | typeof MEDIA_THUMB_EDGE_STANDARD_PX;
/** 所有受支持的缩略图挡位只读数组。 */
export const MEDIA_THUMB_EDGES: readonly MediaThumbEdge[] = [
  MEDIA_THUMB_EDGE_DENSE_PX,
  MEDIA_THUMB_EDGE_STANDARD_PX,
];
/** 媒体库缩略图统一输出的 MIME 类型（WebP）。 */
export const MEDIA_THUMB_MIME = 'image/webp';

/** 判断数值是否为受支持的缩略图长边挡位（256 或 384）。 */
export function isMediaThumbEdge(value: unknown): value is MediaThumbEdge {
  return value === MEDIA_THUMB_EDGE_DENSE_PX || value === MEDIA_THUMB_EDGE_STANDARD_PX;
}

/** 按资产 ID 与挡位生成缩略图文件名（如 `abc123.thumb.384.webp`）。 */
export function mediaThumbFileName(assetId: string, edge: MediaThumbEdge): string {
  return `${assetId}.thumb.${edge}.webp`;
}

/** 判断文件名是否为媒体库生成的缩略图文件，用于在扫描原文件时跳过缩略图。 */
export function isMediaThumbFileName(fileName: string): boolean {
  return /\.thumb(?:\.(256|384))?\.webp$/i.test(fileName);
}

/** 根据显示宽度与设备像素比（DPR）选出满足清晰度的最小缩略图挡位（如 148px × 2x DPR 选 384px，封顶 384px）。 */
/** Smallest tier that covers `cssPx * dpr`. Caps at 384. */
export function pickMediaThumbEdge(cssPx: number, devicePixelRatio = 1): MediaThumbEdge {
  const need = Math.max(1, Math.ceil(cssPx * Math.max(1, devicePixelRatio)));
  return need <= MEDIA_THUMB_EDGE_DENSE_PX
    ? MEDIA_THUMB_EDGE_DENSE_PX
    : MEDIA_THUMB_EDGE_STANDARD_PX;
}

/** 媒体库分页与筛选查询参数。 */
export type MediaListInput = {
  /** 省略时同时列出图片、视频与普通文件。 */
  /** Omit to list images, videos, and files together. */
  kind?: MediaLibraryKind;
  query?: string;
  cursor?: string;
  limit?: number;
};

/**
 * Studio 媒体库中的单条资产信息。
 * 通过 `sessionId` + `assetId` 逻辑定位，远程客户端无需 Host 路径；
 * `absolutePath` 与 `thumbAbsolutePath` 仅限本机 Host 使用，返回给远程客户端时必须剥离。
 */
/**
 * One vault asset for the unified Studio Library. Addressed by logical
 * identity so remote clients never need a host path. `absolutePath` is
 * local-host only and must be stripped on the remote projection.
 */
export type MediaLibraryItem = {
  assetId: string;
  sessionId: string;
  mimeType: string;
  byteSize: number;
  createdAt: string;
  kind: MediaLibraryKind;
  /** 当资产来源于文件附件时保留的原始文件名。 */
  /** Original filename when the asset came from a file attachment. */
  name?: string;
  prompt?: string;
  model?: string;
  /** 本机 Host 原文件绝对路径；远程返回时必须剥离，仅用于本机灯箱原图展示。 */
  /** Local-host original. Stripped on remote projection. Lightbox only. */
  absolutePath?: string;
  /** 本机 Host 标准 384px WebP 缩略图绝对路径；远程返回时必须剥离，仅用于本机网格展示。 */
  /** Local-host standard (384px) WebP. Stripped on remote projection. Grid only. */
  thumbAbsolutePath?: string;
  /** 媒体库中存在缩略图时为 `true`；远程客户端据此通过 `media/read` (`variant='thumb'`) 拉取。 */
  /** True when a vault thumb exists (or was just written). Remote uses media/read variant=thumb. */
  hasThumb?: boolean;
};

/** `media/list` 命令的分页返回结构。 */
export type MediaListData = {
  items: MediaLibraryItem[];
  nextCursor?: string;
  total: number;
};

/** `media/delete` 命令输入参数。 */
export type MediaDeleteInput = {
  sessionId: string;
  assetId: string;
};

/** `media/delete` 命令返回结果。 */
export type MediaDeleteData = {
  deleted: boolean;
  sessionId: string;
  assetId: string;
};

/** 紧邻媒体文件保存的旁路元数据（如原始文件名、生成提示词与模型名），供媒体库搜索使用。 */
/** Sidecar written next to a vault asset so the Library can search metadata. */
export type MediaLibraryMeta = {
  source: SaveMediaInput['source'];
  kind: MediaLibraryKind;
  createdAt: string;
  name?: string;
  prompt?: string;
  model?: string;
};

/** 将图片元信息拼成纯文本模型回退用的 `<attached_image path="..." mime="..." bytes="..." />` 标签。 */
export function formatTextModelImageInjection(attachment: TextModelImageInjection): string {
  const dim =
    attachment.width && attachment.height
      ? ` dimensions="${attachment.width}x${attachment.height}"`
      : '';
  return `<attached_image path="${attachment.absolutePath}" mime="${attachment.mimeType}" bytes="${attachment.byteSize}"${dim} />`;
}
