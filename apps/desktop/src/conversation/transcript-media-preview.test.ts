import { afterEach, describe, expect, it, vi } from 'vitest';
import * as mediaUtils from '../media/media-utils';
import * as previewBitmap from '../media/media-preview-bitmap';
import { resetMediaPreviewUrlCacheForTests } from '../media/media-preview-url-cache';
import {
  mediaPreviewAssetId,
  readMediaPreviewViaHost,
  resolveTranscriptPreviewUrls,
  vaultMediaAbsolutePath,
} from './transcript-media-preview';

describe('vaultMediaAbsolutePath', () => {
  it('builds the session vault path from home + ids + mime', () => {
    expect(vaultMediaAbsolutePath('/Users/me', 'sess-1', 'asset-1', 'video/mp4')).toBe(
      '/Users/me/.piwin/media/sess-1/asset-1.mp4',
    );
    expect(vaultMediaAbsolutePath('C:\\Users\\me\\', 'sess-1', 'asset-1', 'video/webm')).toBe(
      'C:/Users/me/.piwin/media/sess-1/asset-1.webm',
    );
  });

  it('rejects path-shaped ids', () => {
    expect(vaultMediaAbsolutePath('/Users/me', '../x', 'asset-1', 'video/mp4')).toBeNull();
    expect(vaultMediaAbsolutePath('/Users/me', 'sess-1', 'a/b', 'video/mp4')).toBeNull();
  });
});

describe('mediaPreviewAssetId', () => {
  it('skips composer pending chips', () => {
    expect(mediaPreviewAssetId('pending://chip-1', 'chip-1')).toBeNull();
  });

  it('prefers the remote-asset ref over the attachment id', () => {
    expect(mediaPreviewAssetId('remote-asset:asset-9', 'other')).toBe('asset-9');
  });

  it('falls back to the attachment id for vault or redacted paths', () => {
    expect(mediaPreviewAssetId('/Users/me/.piwin/media/sess/a.png', 'asset-1')).toBe('asset-1');
    expect(mediaPreviewAssetId('[host-path]', 'asset-1')).toBe('asset-1');
  });
});

describe('readMediaPreviewViaHost', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetMediaPreviewUrlCacheForTests();
  });

  it('returns a blob URL for a ready media/read payload and reuses the cache', async () => {
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:media-1');
    const request = vi.fn(async () => ({
      success: true,
      data: {
        status: 'ready',
        assetId: 'asset-1',
        sessionId: 'sess-1',
        mimeType: 'image/png',
        byteSize: 4,
        base64Data: 'AQIDBA==',
      },
    }));
    const host = { request, supportsCommand: () => true as const };

    const first = await readMediaPreviewViaHost(host, { sessionId: 'sess-1', assetId: 'asset-1' });
    const second = await readMediaPreviewViaHost(host, { sessionId: 'sess-1', assetId: 'asset-1' });

    expect(first).toBe('blob:media-1');
    expect(second).toBe('blob:media-1');
    expect(request).toHaveBeenCalledTimes(1);
    expect(createSpy).toHaveBeenCalledTimes(1);
  });

  it('returns null when the Host marks the asset unavailable', async () => {
    const host = {
      request: vi.fn(async () => ({
        success: true,
        data: { status: 'unavailable', reason: 'not-found' },
      })),
    };
    const url = await readMediaPreviewViaHost(host, { sessionId: 'sess-1', assetId: 'missing' });
    expect(url).toBeNull();
  });
});

describe('resolveTranscriptPreviewUrls', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses convertFileSrc when the vault path is local', async () => {
    vi.spyOn(mediaUtils, 'resolveMediaPreviewUrl').mockResolvedValue('asset://photo.png');
    vi.spyOn(previewBitmap, 'createLimitedPreviewUrlFromHref').mockResolvedValue({
      url: 'blob:thumb',
      owned: true,
    });
    const readMedia = vi.fn(async () => 'blob:host');

    const result = await resolveTranscriptPreviewUrls({
      path: '/Users/me/.piwin/media/sess/photo.png',
      assetId: 'asset-1',
      sessionId: 'sess',
      isVideo: false,
      readMedia,
    });

    expect(result).toEqual({
      thumbUrl: 'blob:thumb',
      fullUrl: 'asset://photo.png',
      ownedThumb: 'blob:thumb',
      leasedHostUrl: null,
    });
    expect(readMedia).not.toHaveBeenCalled();
  });

  it('falls back to media/read when convertFileSrc cannot resolve the path', async () => {
    vi.spyOn(mediaUtils, 'resolveMediaPreviewUrl').mockResolvedValue(null);
    vi.spyOn(previewBitmap, 'createLimitedPreviewUrlFromHref').mockResolvedValue({
      url: 'blob:host-thumb',
      owned: true,
    });
    const readMedia = vi.fn(async () => 'blob:host');

    const result = await resolveTranscriptPreviewUrls({
      path: 'remote-asset:asset-9',
      assetId: 'asset-9',
      sessionId: 'sess-1',
      isVideo: false,
      readMedia,
    });

    expect(readMedia).toHaveBeenCalledWith({ sessionId: 'sess-1', assetId: 'asset-9' });
    expect(result).toEqual({
      thumbUrl: 'blob:host-thumb',
      fullUrl: 'blob:host',
      ownedThumb: 'blob:host-thumb',
      leasedHostUrl: 'blob:host',
    });
  });

  it('skips convertFileSrc when skipLocal is set', async () => {
    const localSpy = vi
      .spyOn(mediaUtils, 'resolveMediaPreviewUrl')
      .mockResolvedValue('asset://stale.png');
    vi.spyOn(previewBitmap, 'createLimitedPreviewUrlFromHref').mockResolvedValue({
      url: 'blob:host-thumb',
      owned: true,
    });
    const readMedia = vi.fn(async () => 'blob:host');

    const result = await resolveTranscriptPreviewUrls({
      path: '/Users/me/.piwin/media/sess/photo.png',
      assetId: 'asset-1',
      sessionId: 'sess',
      isVideo: false,
      readMedia,
      skipLocal: true,
    });

    expect(localSpy).not.toHaveBeenCalled();
    expect(readMedia).toHaveBeenCalledWith({ sessionId: 'sess', assetId: 'asset-1' });
    expect(result.fullUrl).toBe('blob:host');
  });

  it('uses media/read when a reconstructed video asset URL is not playable', async () => {
    const resolveSpy = vi.spyOn(mediaUtils, 'resolveMediaPreviewUrl').mockImplementation(async (path) => {
      return path.endsWith('/.piwin/media/sess-1/asset-1.mp4') ? 'asset://video-1.mp4' : null;
    });
    const readMedia = vi.fn(async () => 'blob:host-video');

    const result = await resolveTranscriptPreviewUrls({
      path: '[host-path]',
      assetId: 'asset-1',
      sessionId: 'sess-1',
      isVideo: true,
      mimeType: 'video/mp4',
      vaultHome: '/Users/me',
      readMedia,
    });

    expect(result).toEqual({
      thumbUrl: 'blob:host-video',
      fullUrl: 'blob:host-video',
      ownedThumb: null,
      leasedHostUrl: 'blob:host-video',
    });
    expect(readMedia).toHaveBeenCalledWith({ sessionId: 'sess-1', assetId: 'asset-1' });
    expect(resolveSpy).toHaveBeenCalledWith('/Users/me/.piwin/media/sess-1/asset-1.mp4');
  });

  it('reads a video through media/read when convertFileSrc misses', async () => {
    vi.spyOn(mediaUtils, 'resolveMediaPreviewUrl').mockResolvedValue(null);
    const readMedia = vi.fn(async () => 'blob:host');

    const result = await resolveTranscriptPreviewUrls({
      path: 'remote-asset:asset-9',
      assetId: 'asset-9',
      sessionId: 'sess-1',
      isVideo: true,
      mimeType: 'video/mp4',
      vaultHome: '/Users/me',
      readMedia,
    });

    expect(readMedia).toHaveBeenCalledWith({ sessionId: 'sess-1', assetId: 'asset-9' });
    expect(result).toEqual({
      thumbUrl: 'blob:host',
      fullUrl: 'blob:host',
      ownedThumb: null,
      leasedHostUrl: 'blob:host',
    });
  });

  it('rewrites a local video asset URL to a blob URL so play() can start', async () => {
    vi.spyOn(mediaUtils, 'resolveMediaPreviewUrl').mockResolvedValue(
      'http://asset.localhost/clip.mp4',
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 })),
    );
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:playable-video');

    const result = await resolveTranscriptPreviewUrls({
      path: '/Users/me/.piwin/media/sess/clip.mp4',
      assetId: 'clip',
      sessionId: 'sess',
      isVideo: true,
      mimeType: 'video/mp4',
      readMedia: vi.fn(async () => null),
    });

    expect(result).toEqual({
      thumbUrl: 'blob:playable-video',
      fullUrl: 'blob:playable-video',
      ownedThumb: 'blob:playable-video',
      leasedHostUrl: null,
    });
    vi.unstubAllGlobals();
  });

  it('skips convertFileSrc on mobile-tauri and falls back directly to media/read', async () => {
    const convertFileSrc = vi.fn(() => 'asset://localhost/%2FUsers%2Fme%2F.piwin%2Fmedia%2Fsess%2Fa.jpg');
    vi.stubGlobal('window', {
      __TAURI_INTERNALS__: { convertFileSrc },
      navigator: {
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
        maxTouchPoints: 5,
      },
    });
    try {
      const readMedia = vi.fn(async () => 'blob:mobile-host-image');
      const result = await resolveTranscriptPreviewUrls({
        path: '/Users/me/.piwin/media/sess/a.jpg',
        assetId: 'asset-mobile',
        sessionId: 'sess',
        isVideo: false,
        readMedia,
      });
      expect(convertFileSrc).not.toHaveBeenCalled();
      expect(readMedia).toHaveBeenCalledWith({ sessionId: 'sess', assetId: 'asset-mobile' });
      expect(result.fullUrl).toBe('blob:mobile-host-image');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
