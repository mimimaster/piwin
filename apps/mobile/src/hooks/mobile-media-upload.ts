import {
  MEDIA_SAVE_CHUNK_MAX_BYTES,
  inferAttachmentMimeType,
  type MediaAttachmentRef,
  type MediaSaveBeginData,
} from '@piwin/contracts';
import type { HostClient } from '@piwin/host-client';
import { readRemoteMediaAsset } from '../mobile-host-readers.js';
import { readFileAsBase64, toError } from '../mobile-host-helpers.js';

/** Inline `media/save` budget; bigger images use the chunked upload path. */
export const MAX_MOBILE_IMAGE_BYTES = 700_000;
/** Hard upload cap matching remote `media/save-begin` validation (10 MiB). */
export const MAX_MOBILE_CHUNKED_IMAGE_BYTES = 10 * 1024 * 1024;
const MOBILE_IMAGE_MAX_EDGE_PX = 2048;
const MOBILE_IMAGE_JPEG_QUALITIES = [0.82, 0.7, 0.55] as const;

export type MobileMediaUploadResult =
  | { ok: true; attachment: MediaAttachmentRef }
  | { ok: false; message: string };

function resolveMobileImageMime(file: File): string | null {
  const inferred = inferAttachmentMimeType(file.name, file.type);
  if (inferred && inferred.startsWith('image/') && inferred !== 'image/svg+xml') {
    return inferred;
  }
  if (file.type.startsWith('image/') && file.type !== 'image/svg+xml') {
    return file.type.toLowerCase();
  }
  return null;
}

async function compressMobileImage(
  file: File,
  sourceMime: string,
): Promise<{ blob: Blob; mimeType: string }> {
  const isHeic = sourceMime === 'image/heic' || sourceMime === 'image/heif';
  if (
    typeof document === 'undefined' ||
    typeof createImageBitmap !== 'function' ||
    (file.size <= MAX_MOBILE_IMAGE_BYTES && !isHeic)
  ) {
    return { blob: file, mimeType: sourceMime };
  }
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, MOBILE_IMAGE_MAX_EDGE_PX / Math.max(bitmap.width, bitmap.height, 1));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) {
        return { blob: file, mimeType: sourceMime };
      }
      context.drawImage(bitmap, 0, 0, width, height);
      let best: Blob | null = null;
      for (const quality of MOBILE_IMAGE_JPEG_QUALITIES) {
        const candidate = await new Promise<Blob | null>((resolve) => {
          canvas.toBlob((result) => resolve(result), 'image/jpeg', quality);
        });
        if (!candidate) continue;
        if (!best || candidate.size < best.size) best = candidate;
        if (candidate.size <= MAX_MOBILE_IMAGE_BYTES) {
          return { blob: candidate, mimeType: 'image/jpeg' };
        }
      }
      if (best && (isHeic || best.size < file.size)) {
        return { blob: best, mimeType: 'image/jpeg' };
      }
    } finally {
      bitmap.close();
    }
  } catch {
    // Fall back to chunked upload of the original file when canvas decode is unavailable.
  }
  return { blob: file, mimeType: sourceMime };
}

async function uploadChunked(
  client: HostClient,
  sessionId: string,
  blob: Blob,
  mimeType: string,
  name: string | undefined,
): Promise<MobileMediaUploadResult> {
  const begin = await client.request({
    type: 'media/save-begin',
    input: {
      sessionId,
      mimeType,
      source: 'file-picker',
      byteSize: blob.size,
      ...(name ? { name } : {}),
    },
  });
  if (!begin.success) {
    return { ok: false, message: begin.error };
  }
  const beginData = begin.data as MediaSaveBeginData | undefined;
  if (!beginData || typeof beginData.uploadId !== 'string' || beginData.uploadId.length === 0) {
    return { ok: false, message: 'Host 未返回分片上传会话。' };
  }
  const chunkMaxBytes = Math.min(
    MEDIA_SAVE_CHUNK_MAX_BYTES,
    Math.max(64 * 1024, beginData.chunkMaxBytes || MEDIA_SAVE_CHUNK_MAX_BYTES),
  );
  let chunkIndex = 0;
  for (let offset = 0; offset < blob.size; offset += chunkMaxBytes) {
    const slice = blob.slice(offset, Math.min(blob.size, offset + chunkMaxBytes));
    const base64Data = await readFileAsBase64(slice);
    const chunkRes = await client.request({
      type: 'media/save-chunk',
      input: { uploadId: beginData.uploadId, chunkIndex, base64Data },
    });
    if (!chunkRes.success) {
      await client.request({ type: 'media/save-abort', input: { uploadId: beginData.uploadId } }).catch(() => undefined);
      return { ok: false, message: chunkRes.error };
    }
    chunkIndex += 1;
  }
  const finish = await client.request({
    type: 'media/save-finish',
    input: { uploadId: beginData.uploadId },
  });
  if (!finish.success) {
    return { ok: false, message: finish.error };
  }
  const asset = readRemoteMediaAsset(finish.data);
  if (asset === undefined) {
    return { ok: false, message: 'Host 未返回可用的图片资产。' };
  }
  return { ok: true, attachment: toAttachmentRef(asset) };
}

function toAttachmentRef(
  asset: NonNullable<ReturnType<typeof readRemoteMediaAsset>>,
): MediaAttachmentRef {
  return {
    id: asset.id,
    kind: 'media',
    path: `remote-asset:${asset.id}`,
    mimeType: asset.mimeType,
    byteSize: asset.byteSize,
    source: 'file-picker',
    ...(asset.name !== undefined ? { name: asset.name } : {}),
    ...(asset.contentKind !== undefined ? { contentKind: asset.contentKind } : {}),
    ...(asset.width !== undefined ? { width: asset.width } : {}),
    ...(asset.height !== undefined ? { height: asset.height } : {}),
  };
}

/**
 * Store one picked image on the Host and return the opaque attachment the
 * next prompt carries. Compresses large photos / HEIC to JPEG and falls back
 * to chunked `media/save-begin` when bytes still exceed the single-frame cap.
 */
export async function uploadMobileImage(
  client: HostClient,
  sessionId: string,
  file: File,
): Promise<MobileMediaUploadResult> {
  const mimeType = resolveMobileImageMime(file);
  if (mimeType === null) {
    return { ok: false, message: '移动端暂时只支持图片附件。' };
  }
  try {
    const prepared = await compressMobileImage(file, mimeType);
    if (prepared.blob.size > MAX_MOBILE_CHUNKED_IMAGE_BYTES) {
      return { ok: false, message: '图片过大，请控制在 10 MB 以内。' };
    }
    const cleanName = file.name.trim() || undefined;
    if (prepared.blob.size > MAX_MOBILE_IMAGE_BYTES) {
      return await uploadChunked(client, sessionId, prepared.blob, prepared.mimeType, cleanName);
    }
    const base64Data = await readFileAsBase64(prepared.blob);
    const response = await client.request({
      type: 'media/save',
      input: {
        sessionId,
        mimeType: prepared.mimeType,
        source: 'file-picker',
        base64Data,
        ...(cleanName ? { name: cleanName } : {}),
      },
    });
    if (!response.success) {
      return { ok: false, message: response.error };
    }
    const asset = readRemoteMediaAsset(response.data);
    if (asset === undefined) {
      return { ok: false, message: 'Host 未返回可用的图片资产。' };
    }
    return { ok: true, attachment: toAttachmentRef(asset) };
  } catch (error) {
    return { ok: false, message: toError(error, '上传图片失败。').message };
  }
}
