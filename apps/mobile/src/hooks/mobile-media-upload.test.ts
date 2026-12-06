import { describe, expect, it, vi } from 'vitest';
import type { HostClient } from '@piwin/host-client';
import { MAX_MOBILE_IMAGE_BYTES, uploadMobileImage } from './mobile-media-upload.js';

describe('uploadMobileImage', () => {
  it('uses chunked media/save-begin/chunk/finish when image exceeds 700 KB', async () => {
    const calls: string[] = [];
    const client = {
      request: vi.fn(async (command: { type: string; input?: Record<string, unknown> }) => {
        calls.push(command.type);
        if (command.type === 'media/save-begin') {
          return {
            type: 'response',
            command: 'media/save-begin',
            success: true,
            data: { uploadId: 'upload-12345678', chunkMaxBytes: 384 * 1024 },
          };
        }
        if (command.type === 'media/save-chunk') {
          return {
            type: 'response',
            command: 'media/save-chunk',
            success: true,
            data: { uploadId: 'upload-12345678', receivedBytes: 384 * 1024 },
          };
        }
        if (command.type === 'media/save-finish') {
          return {
            type: 'response',
            command: 'media/save-finish',
            success: true,
            data: {
              asset: {
                id: 'asset-chunked-1',
                mimeType: 'image/jpeg',
                byteSize: MAX_MOBILE_IMAGE_BYTES + 100_000,
                name: 'photo.jpg',
              },
            },
          };
        }
        return { type: 'response', command: command.type, success: false, error: 'unexpected' };
      }),
    } as unknown as HostClient;

    const bigBytes = new Uint8Array(MAX_MOBILE_IMAGE_BYTES + 100_000);
    bigBytes.fill(0xab);
    const file = new File([bigBytes], 'photo.jpg', { type: 'image/jpeg' });

    const result = await uploadMobileImage(client, 'sess-1', file);
    expect(result).toMatchObject({
      ok: true,
      attachment: {
        id: 'asset-chunked-1',
        path: 'remote-asset:asset-chunked-1',
        mimeType: 'image/jpeg',
      },
    });
    expect(calls[0]).toBe('media/save-begin');
    expect(calls.filter((type) => type === 'media/save-chunk').length).toBeGreaterThanOrEqual(2);
    expect(calls[calls.length - 1]).toBe('media/save-finish');
  });

  it('accepts iOS HEIC filenames even when File.type is empty', async () => {
    const client = {
      request: vi.fn(async () => ({
        type: 'response',
        command: 'media/save',
        success: true,
        data: {
          asset: {
            id: 'asset-heic-1',
            mimeType: 'image/heic',
            byteSize: 16,
            name: 'IMG_001.HEIC',
          },
        },
      })),
    } as unknown as HostClient;

    const file = new File([new Uint8Array(16)], 'IMG_001.HEIC', { type: '' });
    const result = await uploadMobileImage(client, 'sess-1', file);
    expect(result).toMatchObject({
      ok: true,
      attachment: {
        id: 'asset-heic-1',
        path: 'remote-asset:asset-heic-1',
      },
    });
  });
});
