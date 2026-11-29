/**
 * Provider-neutral contracts for Web Image Search (`web_image_search`).
 * Kept separate from `web.ts` so `web.ts` stays modular and under file caps.
 */

import type { WebSearchSource, WebSearchSourceAttempt, WebSearchSourceKind } from './web.js';

export type WebSearchCapability = 'web' | 'images';

export type WebSearchSourceCapabilities = {
  web: boolean;
  /** True when the source kind has a native image search transport. */
  nativeImages: boolean;
  /**
   * 'dedicated' = separate image endpoint or query mode;
   * 'inline-with-web' = returned inline on the regular web search response.
   */
  imageTransport?: 'dedicated' | 'inline-with-web';
};

/**
 * Declare retrieval modalities supported by each configured `WebSearchSource`.
 * Sources without native image search (`devin`, plain `cli`) still participate
 * in `page-extract-fallback` through the full web search chain.
 */
export function getWebSearchSourceCapabilities(
  source: Pick<WebSearchSource, 'kind' | 'args'>,
): WebSearchSourceCapabilities {
  const kind: WebSearchSourceKind = source.kind;
  switch (kind) {
    case 'brave':
      return { web: true, nativeImages: true, imageTransport: 'dedicated' };
    case 'tavily':
      return { web: true, nativeImages: true, imageTransport: 'inline-with-web' };
    case 'searxng':
      return { web: true, nativeImages: true, imageTransport: 'dedicated' };
    case 'duckduckgo':
      return { web: true, nativeImages: true, imageTransport: 'dedicated' };
    case 'http':
      return { web: true, nativeImages: true, imageTransport: 'dedicated' };
    case 'cli': {
      const supportsMode = Boolean(source.args?.some((arg) => arg.includes('{{mode}}')));
      return supportsMode
        ? { web: true, nativeImages: true, imageTransport: 'dedicated' }
        : { web: true, nativeImages: false };
    }
    case 'devin':
      return { web: true, nativeImages: false };
  }
}

export type ImageSearchSafeSearch = 'off' | 'moderate' | 'strict';

export type ImageSearchAspect = 'any' | 'wide' | 'tall' | 'square';

export type ImageSearchOptions = {
  limit?: number;
  safeSearch?: ImageSearchSafeSearch;
  aspect?: ImageSearchAspect;
};

export type ImageSearchHit = {
  /** Direct http(s) image URL suitable for `web_image` persistence. */
  imageUrl: string;
  /** Optional thumbnail URL for inspection / fallback. */
  thumbnailUrl?: string;
  /** Originating webpage URL for user attribution and opening in browser. */
  pageUrl?: string;
  title?: string;
  description?: string;
  width?: number;
  height?: number;
  /** Configured source id that yielded this hit. */
  source?: string;
};

export type ImageSearchResult = {
  query: string;
  providerId: string;
  hits: ImageSearchHit[];
  warning?: string;
};

/**
 * Ordered steps for one `web_image_search` call:
 * - `image-sources` — enabled configured sources with native image search, merged in parallel.
 * - `duckduckgo-images` — zero-config DuckDuckGo image search floor.
 * - `page-extract-fallback` — run the full web search chain (including `devin` and native search)
 *   and mine representative images (`og:image`, `twitter:image`, `<img>`) from top hit pages.
 */
export type ImageSearchChainStep =
  | 'image-sources'
  | 'duckduckgo-images'
  | 'page-extract-fallback';

/** `ToolResult.details.kind` for `web_image_search` diagnostics. */
export const WEB_IMAGE_SEARCH_DIAGNOSTICS_DETAILS_KIND = 'web-image-search-diagnostics';

export type ImageSearchDiagnostics = {
  kind: typeof WEB_IMAGE_SEARCH_DIAGNOSTICS_DETAILS_KIND;
  providerId: string;
  chain: ImageSearchChainStep[];
  durationMs: number;
  attempts: WebSearchSourceAttempt[];
};

export function buildImageSearchChain(input: {
  hasNativeImageSources: boolean;
  hasDuckDuckGoSource: boolean;
  hasWebSearchFallback: boolean;
  omitDuckDuckGoFloor?: boolean;
}): ImageSearchChainStep[] {
  const steps: ImageSearchChainStep[] = [];
  if (input.hasNativeImageSources) {
    steps.push('image-sources');
  }
  if (!input.hasDuckDuckGoSource && input.omitDuckDuckGoFloor !== true) {
    steps.push('duckduckgo-images');
  }
  if (input.hasWebSearchFallback) {
    steps.push('page-extract-fallback');
  }
  return steps;
}
