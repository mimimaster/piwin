import { describe, expect, it } from 'vitest';
import {
  buildImageSearchChain,
  getWebSearchSourceCapabilities,
} from './web-image-search.js';

describe('getWebSearchSourceCapabilities', () => {
  it('declares native image search for brave, tavily, searxng, duckduckgo, and http', () => {
    expect(getWebSearchSourceCapabilities({ kind: 'brave' })).toEqual({
      web: true,
      nativeImages: true,
      imageTransport: 'dedicated',
    });
    expect(getWebSearchSourceCapabilities({ kind: 'tavily' })).toEqual({
      web: true,
      nativeImages: true,
      imageTransport: 'inline-with-web',
    });
    expect(getWebSearchSourceCapabilities({ kind: 'searxng' })).toEqual({
      web: true,
      nativeImages: true,
      imageTransport: 'dedicated',
    });
    expect(getWebSearchSourceCapabilities({ kind: 'duckduckgo' })).toEqual({
      web: true,
      nativeImages: true,
      imageTransport: 'dedicated',
    });
    expect(getWebSearchSourceCapabilities({ kind: 'http' })).toEqual({
      web: true,
      nativeImages: true,
      imageTransport: 'dedicated',
    });
  });

  it('enables native image search on cli only when args contain {{mode}}', () => {
    expect(getWebSearchSourceCapabilities({ kind: 'cli', args: ['{{query}}'] })).toEqual({
      web: true,
      nativeImages: false,
    });
    expect(
      getWebSearchSourceCapabilities({ kind: 'cli', args: ['--mode', '{{mode}}', '{{query}}'] }),
    ).toEqual({
      web: true,
      nativeImages: true,
      imageTransport: 'dedicated',
    });
  });

  it('marks devin as web-only so it participates via page-extract-fallback', () => {
    expect(getWebSearchSourceCapabilities({ kind: 'devin' })).toEqual({
      web: true,
      nativeImages: false,
    });
  });
});

describe('buildImageSearchChain', () => {
  it('includes image-sources, duckduckgo-images floor, and page-extract-fallback when applicable', () => {
    expect(
      buildImageSearchChain({
        hasNativeImageSources: true,
        hasDuckDuckGoSource: false,
        hasWebSearchFallback: true,
      }),
    ).toEqual(['image-sources', 'duckduckgo-images', 'page-extract-fallback']);
  });

  it('avoids duplicate duckduckgo-images when duckduckgo is already an enabled source', () => {
    expect(
      buildImageSearchChain({
        hasNativeImageSources: true,
        hasDuckDuckGoSource: true,
        hasWebSearchFallback: true,
      }),
    ).toEqual(['image-sources', 'page-extract-fallback']);
  });

  it('omits duckduckgo-images when omitDuckDuckGoFloor is true (e.g. native-only policy)', () => {
    expect(
      buildImageSearchChain({
        hasNativeImageSources: false,
        hasDuckDuckGoSource: false,
        hasWebSearchFallback: true,
        omitDuckDuckGoFloor: true,
      }),
    ).toEqual(['page-extract-fallback']);
  });
});
