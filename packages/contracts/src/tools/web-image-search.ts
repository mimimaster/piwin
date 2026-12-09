/**
 * 网页图片搜索（`web_image_search`）的通用类型与执行链构造工具。
 * 从 `web.ts` 拆出以控制单文件行数，保持模块清晰。
 */
/**
 * Provider-neutral contracts for Web Image Search (`web_image_search`).
 * Kept separate from `web.ts` so `web.ts` stays modular and under file caps.
 */

import type { WebSearchSource, WebSearchSourceAttempt, WebSearchSourceKind } from './web.js';

/** 搜索源支持的检索类型：`web` 普通网页搜索，`images` 图片搜索。 */
export type WebSearchCapability = 'web' | 'images';

/** 单个搜索源的能力说明，标明是否支持原生图片搜索以及返回方式。 */
export type WebSearchSourceCapabilities = {
  web: boolean;
  /** 该搜索源是否支持原生图片搜索接口（如 Brave、DuckDuckGo 支持，Devin 不支持）。 */
  /** True when the source kind has a native image search transport. */
  nativeImages: boolean;
  /**
   * 原生图片结果的返回方式：
   * - `dedicated`：独立的图片搜索接口或模式（如 Brave、SearXNG）；
   * - `inline-with-web`：随普通网页搜索响应一起返回图片（如 Tavily）。
   */
  /**
   * 'dedicated' = separate image endpoint or query mode;
   * 'inline-with-web' = returned inline on the regular web search response.
   */
  imageTransport?: 'dedicated' | 'inline-with-web';
};

/**
 * 推导已配置 `WebSearchSource` 支持的搜索能力。
 * 不支持原生搜图的源（如 `devin` 或未写 `{{mode}}` 占位符的 `cli`）
 * 仍会通过网页搜索参与 `page-extract-fallback` 兜底抓图。
 */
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

/** 图片安全搜索过滤级别：`off` 关闭、`moderate` 适中、`strict` 严格。 */
export type ImageSearchSafeSearch = 'off' | 'moderate' | 'strict';

/** 图片宽高比筛选：`any` 不限、`wide` 横图、`tall` 竖图、`square` 方图。 */
export type ImageSearchAspect = 'any' | 'wide' | 'tall' | 'square';

/** `web_image_search` 单次调用的可选筛选条件（条数上限、安全搜索、宽高比）。 */
export type ImageSearchOptions = {
  limit?: number;
  safeSearch?: ImageSearchSafeSearch;
  aspect?: ImageSearchAspect;
};

/** 单条图片搜索结果，包含图片直链、可选缩略图、来源网页和宽高尺寸。 */
export type ImageSearchHit = {
  /** 可直接用于 `web_image` 下载保存的 http(s) 图片直链。 */
  /** Direct http(s) image URL suitable for `web_image` persistence. */
  imageUrl: string;
  /** 可选缩略图链接，用于预览或在原图无法访问时回退。 */
  /** Optional thumbnail URL for inspection / fallback. */
  thumbnailUrl?: string;
  /** 图片所在的来源网页 URL，用于标注出处和在浏览器中打开。 */
  /** Originating webpage URL for user attribution and opening in browser. */
  pageUrl?: string;
  title?: string;
  description?: string;
  width?: number;
  height?: number;
  /** 返回该条结果的搜索源 ID（如 `brave`、`duckduckgo`）。 */
  /** Configured source id that yielded this hit. */
  source?: string;
};

/** `web_image_search` 返回的汇总结果（含查询词、主来源和去重后的命中列表）。 */
export type ImageSearchResult = {
  query: string;
  providerId: string;
  hits: ImageSearchHit[];
  warning?: string;
};

/**
 * 单次 `web_image_search` 的有序执行步骤：
 * - `image-sources`：并行调用已启用的原生搜图源并合并结果；
 * - `duckduckgo-images`：零配置 DuckDuckGo 搜图兜底；
 * - `page-extract-fallback`：走网页搜索并从排名前列的页面中提取 `og:image` / `<img>` 等代表图。
 */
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

/** `ToolResult.details.kind` 中用于标识 `web_image_search` 诊断数据的常量值。 */
/** `ToolResult.details.kind` for `web_image_search` diagnostics. */
export const WEB_IMAGE_SEARCH_DIAGNOSTICS_DETAILS_KIND = 'web-image-search-diagnostics';

/** `web_image_search` 的执行诊断信息（仅随 `ToolResult.details` 供 UI 展示，不进入模型上下文）。 */
export type ImageSearchDiagnostics = {
  kind: typeof WEB_IMAGE_SEARCH_DIAGNOSTICS_DETAILS_KIND;
  providerId: string;
  chain: ImageSearchChainStep[];
  durationMs: number;
  attempts: WebSearchSourceAttempt[];
};

/**
 * 根据已配置源的能力与兜底开关，按优先级拼出 `web_image_search` 的执行步骤列表。
 * 若用户已配置 DuckDuckGo 源或指定 `omitDuckDuckGoFloor`，则不再重复追加 `duckduckgo-images`。
 */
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
