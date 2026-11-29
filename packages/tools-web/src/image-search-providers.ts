import type {
  ImageSearchAspect,
  ImageSearchHit,
  ImageSearchSafeSearch,
  WebSearchSource,
} from '@piwin/contracts';
import { getWebSearchSourceCapabilities } from '@piwin/contracts';
import { normalizeImageUrl } from './image-search-merge.js';
import { runCliCapture } from './search-source-providers.js';

export type ImageSearchProviderOptions = {
  limit: number;
  safeSearch?: ImageSearchSafeSearch | undefined;
  aspect?: ImageSearchAspect | undefined;
  signal?: AbortSignal | undefined;
  fetchImpl?: typeof fetch | undefined;
};

export type ImageSearchProvider = {
  id: string;
  searchImages(query: string, options: ImageSearchProviderOptions): Promise<ImageSearchHit[]>;
};

/**
 * Build an ImageSearchProvider for a configured search source when its kind
 * supports native image search. Returns undefined for web-only sources (e.g. devin),
 * which still participate via `page-extract-fallback`.
 */
export function createImageSearchProviderForSource(
  source: WebSearchSource,
  apiKey?: string,
): ImageSearchProvider | undefined {
  if (!getWebSearchSourceCapabilities(source).nativeImages) {
    return undefined;
  }
  switch (source.kind) {
    case 'brave':
      return createBraveImageProvider(source, apiKey);
    case 'tavily':
      return createTavilyImageProvider(source, apiKey);
    case 'searxng':
      return createSearxngImageProvider(source);
    case 'duckduckgo':
      return createDuckDuckGoImageProvider(source.id);
    case 'http':
      return createHttpImageProvider(source, apiKey);
    case 'cli':
      return createCliImageProvider(source);
    case 'devin':
      return undefined;
  }
}

function createBraveImageProvider(
  source: WebSearchSource,
  runtimeApiKey?: string,
): ImageSearchProvider {
  const apiKeyEnv = source.apiKeyEnv?.trim() || 'BRAVE_API_KEY';
  return {
    id: source.id,
    async searchImages(query, options) {
      const apiKey = runtimeApiKey ?? process.env[apiKeyEnv] ?? process.env.BRAVE_API_KEY;
      if (!apiKey) {
        throw new Error(`Missing API key env ${apiKeyEnv} (or BRAVE_API_KEY) for Brave Image Search`);
      }
      const url = new URL('https://api.search.brave.com/res/v1/images/search');
      url.searchParams.set('q', query);
      url.searchParams.set('count', String(Math.min(Math.max(options.limit, 1), 20)));
      if (options.safeSearch) {
        url.searchParams.set('safesearch', options.safeSearch);
      }
      const fetchFn = options.fetchImpl ?? fetch;
      const response = await fetchFn(url, {
        headers: {
          Accept: 'application/json',
          'X-Subscription-Token': apiKey,
        },
        ...(options.signal ? { signal: options.signal } : {}),
      });
      if (!response.ok) {
        throw new Error(`Brave image search failed: HTTP ${response.status}`);
      }
      const payload = (await response.json()) as {
        results?: Array<{
          title?: string;
          url?: string;
          thumbnail?: { src?: string };
          properties?: { url?: string; width?: number; height?: number };
        }>;
      };
      const hits: ImageSearchHit[] = [];
      for (const item of payload.results ?? []) {
        const imageUrl = normalizeImageUrl(item.properties?.url ?? '');
        if (!imageUrl) continue;
        const thumbnailUrl = item.thumbnail?.src ? normalizeImageUrl(item.thumbnail.src) : undefined;
        const pageUrl = safeHttpUrl(item.url);
        hits.push({
          imageUrl,
          ...(thumbnailUrl ? { thumbnailUrl } : {}),
          ...(pageUrl ? { pageUrl } : {}),
          ...(item.title?.trim() ? { title: item.title.trim() } : {}),
          ...(typeof item.properties?.width === 'number' ? { width: item.properties.width } : {}),
          ...(typeof item.properties?.height === 'number' ? { height: item.properties.height } : {}),
          source: source.id,
        });
      }
      return hits;
    },
  };
}

function createTavilyImageProvider(
  source: WebSearchSource,
  runtimeApiKey?: string,
): ImageSearchProvider {
  const apiKeyEnv = source.apiKeyEnv?.trim() || 'TAVILY_API_KEY';
  return {
    id: source.id,
    async searchImages(query, options) {
      const apiKey = runtimeApiKey ?? process.env[apiKeyEnv] ?? process.env.TAVILY_API_KEY;
      if (!apiKey) {
        throw new Error(`Missing API key env ${apiKeyEnv} (or TAVILY_API_KEY) for Tavily`);
      }
      const fetchFn = options.fetchImpl ?? fetch;
      const response = await fetchFn('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: apiKey,
          query,
          max_results: Math.min(Math.max(options.limit, 1), 20),
          include_images: true,
          include_image_descriptions: true,
        }),
        ...(options.signal ? { signal: options.signal } : {}),
      });
      if (!response.ok) {
        throw new Error(`Tavily image search failed: HTTP ${response.status}`);
      }
      const payload = (await response.json()) as {
        images?: Array<string | { url?: string; description?: string }>;
      };
      const hits: ImageSearchHit[] = [];
      for (const entry of payload.images ?? []) {
        const rawUrl = typeof entry === 'string' ? entry : entry?.url ?? '';
        const imageUrl = normalizeImageUrl(rawUrl);
        if (!imageUrl) continue;
        const description =
          typeof entry === 'object' && entry !== null && typeof entry.description === 'string'
            ? entry.description.trim()
            : undefined;
        hits.push({
          imageUrl,
          ...(description ? { description, title: description.slice(0, 120) } : {}),
          source: source.id,
        });
      }
      return hits;
    },
  };
}

function createSearxngImageProvider(source: WebSearchSource): ImageSearchProvider {
  const baseUrl = source.baseUrl?.trim() ?? '';
  return {
    id: source.id,
    async searchImages(query, options) {
      if (!baseUrl) {
        throw new Error(`SearXNG source "${source.id}" is missing baseUrl`);
      }
      let searchUrl: URL;
      try {
        searchUrl = new URL('search', baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
      } catch {
        throw new Error(`SearXNG source "${source.id}" has invalid baseUrl: ${baseUrl}`);
      }
      searchUrl.searchParams.set('q', query);
      searchUrl.searchParams.set('format', 'json');
      searchUrl.searchParams.set('categories', 'images');
      if (options.safeSearch) {
        searchUrl.searchParams.set(
          'safesearch',
          options.safeSearch === 'strict' ? '2' : options.safeSearch === 'moderate' ? '1' : '0',
        );
      }
      const fetchFn = options.fetchImpl ?? fetch;
      const response = await fetchFn(searchUrl, {
        headers: { Accept: 'application/json' },
        ...(options.signal ? { signal: options.signal } : {}),
      });
      if (!response.ok) {
        throw new Error(`SearXNG image search failed: HTTP ${response.status}`);
      }
      const payload = (await response.json()) as {
        results?: Array<{
          title?: string;
          url?: string;
          img_src?: string;
          thumbnail_src?: string;
          resolution?: string;
        }>;
      };
      const limit = Math.min(Math.max(options.limit, 1), 20);
      const hits: ImageSearchHit[] = [];
      for (const item of payload.results ?? []) {
        const imageUrl = normalizeImageUrl(item.img_src ?? '');
        if (!imageUrl) continue;
        const thumbnailUrl = item.thumbnail_src ? normalizeImageUrl(item.thumbnail_src) : undefined;
        const pageUrl = safeHttpUrl(item.url);
        const dims = parseResolution(item.resolution);
        hits.push({
          imageUrl,
          ...(thumbnailUrl ? { thumbnailUrl } : {}),
          ...(pageUrl ? { pageUrl } : {}),
          ...(item.title?.trim() ? { title: item.title.trim() } : {}),
          ...(dims ? dims : {}),
          source: source.id,
        });
        if (hits.length >= limit) break;
      }
      return hits;
    },
  };
}

/** Zero-config DuckDuckGo image search (`vqd` token + `/i.js`). */
export function createDuckDuckGoImageProvider(sourceId = 'duckduckgo'): ImageSearchProvider {
  return {
    id: sourceId,
    async searchImages(query, options) {
      const fetchFn = options.fetchImpl ?? fetch;
      const headers = {
        'User-Agent': 'Mozilla/5.0 (compatible; PiwinBot/1.0)',
        Accept: 'text/html,application/json',
      };
      const tokenUrl = new URL('https://duckduckgo.com/');
      tokenUrl.searchParams.set('q', query);
      tokenUrl.searchParams.set('iax', 'images');
      tokenUrl.searchParams.set('ia', 'images');
      const tokenResponse = await fetchFn(tokenUrl, {
        headers,
        ...(options.signal ? { signal: options.signal } : {}),
      });
      if (!tokenResponse.ok) {
        throw new Error(`DuckDuckGo image token request failed: HTTP ${tokenResponse.status}`);
      }
      const html = await tokenResponse.text();
      const vqdMatch =
        html.match(/vqd=["']?([a-zA-Z0-9_-]+)["']?/i) ??
        html.match(/vqd=([\d-]+)/i);
      const vqd = vqdMatch?.[1]?.trim();
      if (!vqd) {
        throw new Error('DuckDuckGo image search token (vqd) unavailable');
      }

      const imageApiUrl = new URL('https://duckduckgo.com/i.js');
      imageApiUrl.searchParams.set('l', 'us-en');
      imageApiUrl.searchParams.set('o', 'json');
      imageApiUrl.searchParams.set('q', query);
      imageApiUrl.searchParams.set('vqd', vqd);
      imageApiUrl.searchParams.set('p', options.safeSearch === 'off' ? '-2' : '1');
      const aspectFilter = mapDuckDuckGoAspect(options.aspect);
      if (aspectFilter) {
        imageApiUrl.searchParams.set('f', aspectFilter);
      }

      const apiResponse = await fetchFn(imageApiUrl, {
        headers: { ...headers, Accept: 'application/json', Referer: 'https://duckduckgo.com/' },
        ...(options.signal ? { signal: options.signal } : {}),
      });
      if (!apiResponse.ok) {
        throw new Error(`DuckDuckGo image search failed: HTTP ${apiResponse.status}`);
      }
      const payload = (await apiResponse.json()) as {
        results?: Array<{
          title?: string;
          image?: string;
          thumbnail?: string;
          url?: string;
          width?: number;
          height?: number;
        }>;
      };
      const limit = Math.min(Math.max(options.limit, 1), 20);
      const hits: ImageSearchHit[] = [];
      for (const item of payload.results ?? []) {
        const imageUrl = normalizeImageUrl(item.image ?? '');
        if (!imageUrl) continue;
        const thumbnailUrl = item.thumbnail ? normalizeImageUrl(item.thumbnail) : undefined;
        const pageUrl = safeHttpUrl(item.url);
        hits.push({
          imageUrl,
          ...(thumbnailUrl ? { thumbnailUrl } : {}),
          ...(pageUrl ? { pageUrl } : {}),
          ...(item.title?.trim() ? { title: item.title.trim() } : {}),
          ...(typeof item.width === 'number' ? { width: item.width } : {}),
          ...(typeof item.height === 'number' ? { height: item.height } : {}),
          source: sourceId,
        });
        if (hits.length >= limit) break;
      }
      return hits;
    },
  };
}

function createHttpImageProvider(
  source: WebSearchSource,
  runtimeApiKey?: string,
): ImageSearchProvider {
  const baseUrl = source.baseUrl?.trim() ?? '';
  const apiKeyEnv = source.apiKeyEnv?.trim();
  return {
    id: source.id,
    async searchImages(query, options) {
      if (!baseUrl) {
        throw new Error(`HTTP image search source "${source.id}" is missing baseUrl`);
      }
      let endpoint: URL;
      try {
        endpoint = new URL(baseUrl);
      } catch {
        throw new Error(`HTTP image search source "${source.id}" has invalid baseUrl: ${baseUrl}`);
      }
      const apiKey =
        runtimeApiKey ?? (apiKeyEnv ? process.env[apiKeyEnv] : undefined) ?? undefined;
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      };
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }
      const fetchFn = options.fetchImpl ?? fetch;
      const response = await fetchFn(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          query,
          count: Math.min(Math.max(options.limit, 1), 20),
          mode: 'images',
          ...(options.safeSearch ? { safeSearch: options.safeSearch } : {}),
          ...(options.aspect ? { aspect: options.aspect } : {}),
        }),
        ...(options.signal ? { signal: options.signal } : {}),
      });
      if (!response.ok) {
        throw new Error(`HTTP image search failed: HTTP ${response.status}`);
      }
      const payload = await response.text();
      return parseImageHitsJson(payload, source.id, options.limit);
    },
  };
}

function createCliImageProvider(source: WebSearchSource): ImageSearchProvider {
  const command = source.command?.trim() ?? '';
  const argTemplate = source.args && source.args.length > 0 ? source.args : ['{{query}}'];
  const extraEnv = source.env;
  return {
    id: source.id,
    async searchImages(query, options) {
      if (!command) {
        throw new Error(`CLI image search source "${source.id}" is missing command`);
      }
      const argv = argTemplate.map((part) =>
        part.replaceAll('{{query}}', query).replaceAll('{{mode}}', 'images'),
      );
      const stdout = await runCliCapture(command, argv, options.signal, extraEnv);
      return parseImageHitsJson(stdout, source.id, options.limit);
    },
  };
}

function parseImageHitsJson(raw: string, sourceId: string, limit: number): ImageSearchHit[] {
  const trimmed = raw.trim();
  if (!trimmed) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed) as unknown;
  } catch {
    throw new Error(`Image search source "${sourceId}" response is not valid JSON`);
  }
  const rows = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object'
      ? ((parsed as { images?: unknown; hits?: unknown }).images ??
        (parsed as { hits?: unknown }).hits)
      : undefined;
  if (!Array.isArray(rows)) {
    return [];
  }
  const max = Math.min(Math.max(limit, 1), 20);
  const hits: ImageSearchHit[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const record = row as Record<string, unknown>;
    const rawImage = firstString(record, ['imageUrl', 'image_url', 'img_src', 'image']);
    const imageUrl = rawImage ? normalizeImageUrl(rawImage) : undefined;
    if (!imageUrl) continue;
    const rawThumb = firstString(record, ['thumbnailUrl', 'thumbnail_url', 'thumbnail_src', 'thumbnail']);
    const thumbnailUrl = rawThumb ? normalizeImageUrl(rawThumb) : undefined;
    const pageUrl = safeHttpUrl(firstString(record, ['pageUrl', 'page_url', 'url', 'link']));
    const title = firstString(record, ['title', 'name']);
    const description = firstString(record, ['description', 'snippet', 'alt']);
    const source = firstString(record, ['source']) || sourceId;
    hits.push({
      imageUrl,
      ...(thumbnailUrl ? { thumbnailUrl } : {}),
      ...(pageUrl ? { pageUrl } : {}),
      ...(title ? { title } : {}),
      ...(description ? { description } : {}),
      ...(typeof record.width === 'number' && Number.isFinite(record.width)
        ? { width: record.width }
        : {}),
      ...(typeof record.height === 'number' && Number.isFinite(record.height)
        ? { height: record.height }
        : {}),
      source,
    });
    if (hits.length >= max) break;
  }
  return hits;
}

function firstString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return undefined;
}

function safeHttpUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

function parseResolution(raw: string | undefined): { width: number; height: number } | undefined {
  if (!raw) return undefined;
  const match = raw.match(/(\d+)\s*[xX×]\s*(\d+)/);
  if (!match?.[1] || !match[2]) return undefined;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
    ? { width, height }
    : undefined;
}

function mapDuckDuckGoAspect(aspect: ImageSearchAspect | undefined): string | undefined {
  switch (aspect) {
    case 'wide':
      return ',,,layout:Wide,';
    case 'tall':
      return ',,,layout:Tall,';
    case 'square':
      return ',,,layout:Square,';
    default:
      return undefined;
  }
}
