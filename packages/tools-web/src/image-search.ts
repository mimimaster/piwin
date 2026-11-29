import type {
  ImageSearchAspect,
  ImageSearchChainStep,
  ImageSearchDiagnostics,
  ImageSearchHit,
  ImageSearchOptions,
  ImageSearchResult,
  ImageSearchSafeSearch,
  WebConfig,
  WebSearchSource,
  WebSearchSourceAttempt,
} from '@piwin/contracts';
import {
  WEB_IMAGE_SEARCH_DIAGNOSTICS_DETAILS_KIND,
  WEB_SEARCH_ATTEMPT_ERROR_MAX_CHARS,
  buildImageSearchChain,
  inferSearchRoutePolicy,
} from '@piwin/contracts';
import { anySignal, type FetchHostResolver } from './fetch-transport.js';
import { mergeImageSearchHitBatches, type ImageSourceHitBatch } from './image-search-merge.js';
import {
  createDuckDuckGoImageProvider,
  createImageSearchProviderForSource,
  type ImageSearchProvider,
} from './image-search-providers.js';
import type { WebSearchModelDelegate } from './model-search-delegate.js';
import type { WebRuntimeCredentials } from './runtime-credentials.js';
import { resolveWebConfig, webSearchWithDiagnostics } from './search-provider.js';
import { fetchPageImageCandidates } from './web-image.js';

export type WebImageSearchRuntimeOptions = ImageSearchOptions & {
  signal?: AbortSignal | undefined;
  fetchImpl?: typeof fetch | undefined;
  resolveHostAddresses?: FetchHostResolver | undefined;
};

export class WebImageSearchError extends Error {
  readonly diagnostics: ImageSearchDiagnostics;

  constructor(message: string, diagnostics: ImageSearchDiagnostics, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'WebImageSearchError';
    this.diagnostics = diagnostics;
  }
}

export async function webImageSearch(
  query: string,
  config?: Partial<WebConfig>,
  options: WebImageSearchRuntimeOptions = {},
  credentials: WebRuntimeCredentials = {},
  delegate?: WebSearchModelDelegate,
): Promise<ImageSearchResult> {
  const { result } = await webImageSearchWithDiagnostics(
    query,
    config,
    options,
    credentials,
    delegate,
  );
  return result;
}

/**
 * Run the ordered image search chain (`image-sources` -> `duckduckgo-images` ->
 * `page-extract-fallback`), stopping at the first step that yields hits.
 */
export async function webImageSearchWithDiagnostics(
  query: string,
  config?: Partial<WebConfig>,
  options: WebImageSearchRuntimeOptions = {},
  credentials: WebRuntimeCredentials = {},
  delegate?: WebSearchModelDelegate,
): Promise<{ result: ImageSearchResult; diagnostics: ImageSearchDiagnostics }> {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new Error('empty image search query');
  }
  const resolved = resolveWebConfig(config);
  const limit = clampImageLimit(options.limit);
  const policy = resolved.searchRoutePolicy ?? inferSearchRoutePolicy(undefined, resolved.searchSources);
  const enabledSources = resolved.searchSources.filter((source) => source.enabled);
  const nativeProviders = buildEnabledImageProviders(
    enabledSources,
    credentials,
    policy === 'native-only',
  );
  const hasDuckDuckGoSource = nativeProviders.some((entry) => entry.source.kind === 'duckduckgo');
  const hasWebSearchFallback =
    enabledSources.length > 0 || delegate !== undefined || policy !== 'native-only';

  const chain = buildImageSearchChain({
    hasNativeImageSources: nativeProviders.length > 0,
    hasDuckDuckGoSource,
    hasWebSearchFallback,
    omitDuckDuckGoFloor: policy === 'native-only',
  });

  const startedAt = Date.now();
  const attempts: WebSearchSourceAttempt[] = [];
  let lastError: unknown;

  for (const step of chain) {
    if (options.signal?.aborted) {
      break;
    }
    try {
      if (step === 'image-sources') {
        const outcome = await runImageSourcesStep(
          nativeProviders,
          trimmed,
          limit,
          resolved.searchStrategy.perSourceTimeoutMs,
          options,
        );
        attempts.push(...outcome.attempts);
        if (outcome.hits.length > 0) {
          return finishResult(trimmed, outcome.providerId, outcome.hits, chain, startedAt, attempts);
        }
        continue;
      }
      if (step === 'duckduckgo-images') {
        const outcome = await runSingleImageProvider(
          createDuckDuckGoImageProvider('duckduckgo-images'),
          trimmed,
          limit,
          resolved.searchStrategy.perSourceTimeoutMs,
          options,
        );
        attempts.push(outcome.attempt);
        if (outcome.hits.length > 0) {
          return finishResult(trimmed, 'duckduckgo-images', outcome.hits, chain, startedAt, attempts);
        }
        continue;
      }
      if (step === 'page-extract-fallback') {
        const outcome = await runPageExtractFallback(
          trimmed,
          resolved,
          limit,
          options,
          credentials,
          delegate,
        );
        attempts.push(...outcome.attempts);
        if (outcome.hits.length > 0) {
          return finishResult(trimmed, outcome.providerId, outcome.hits, chain, startedAt, attempts);
        }
      }
    } catch (error) {
      lastError = error;
    }
  }

  const durationMs = Date.now() - startedAt;
  const failedDetails = attempts
    .filter((attempt) => !attempt.ok && attempt.error)
    .map((attempt) => `${attempt.sourceId}: ${attempt.error}`);
  const hasAttemptSuccess = attempts.some((attempt) => attempt.ok);
  if (hasAttemptSuccess || failedDetails.length === 0) {
    return {
      result: {
        query: trimmed,
        providerId: attempts[0]?.sourceId ?? 'unconfigured',
        hits: [],
        warning: 'No usable images were found for this query.',
      },
      diagnostics: {
        kind: WEB_IMAGE_SEARCH_DIAGNOSTICS_DETAILS_KIND,
        providerId: attempts[0]?.sourceId ?? 'unconfigured',
        chain,
        durationMs,
        attempts,
      },
    };
  }
  const message =
    failedDetails.length > 1
      ? `Every web_image_search backend failed: ${failedDetails.join('; ')}`
      : failedDetails[0] ??
        (lastError instanceof Error ? lastError.message : 'web image search failed');
  throw new WebImageSearchError(
    message,
    {
      kind: WEB_IMAGE_SEARCH_DIAGNOSTICS_DETAILS_KIND,
      providerId: attempts[0]?.sourceId ?? 'unconfigured',
      chain,
      durationMs,
      attempts,
    },
    { cause: lastError },
  );
}

function finishResult(
  query: string,
  providerId: string,
  hits: ImageSearchHit[],
  chain: ImageSearchChainStep[],
  startedAt: number,
  attempts: WebSearchSourceAttempt[],
): { result: ImageSearchResult; diagnostics: ImageSearchDiagnostics } {
  return {
    result: { query, providerId, hits },
    diagnostics: {
      kind: WEB_IMAGE_SEARCH_DIAGNOSTICS_DETAILS_KIND,
      providerId,
      chain,
      durationMs: Date.now() - startedAt,
      attempts,
    },
  };
}

function buildEnabledImageProviders(
  sources: readonly WebSearchSource[],
  credentials: WebRuntimeCredentials,
  nativeOnly: boolean,
): Array<{ source: WebSearchSource; provider: ImageSearchProvider }> {
  if (nativeOnly) {
    return [];
  }
  const list: Array<{ source: WebSearchSource; provider: ImageSearchProvider }> = [];
  for (const source of sources) {
    const provider = createImageSearchProviderForSource(
      source,
      credentials.searchApiKeysBySourceId?.[source.id],
    );
    if (provider) {
      list.push({ source, provider });
    }
  }
  return list;
}

async function runImageSourcesStep(
  entries: ReadonlyArray<{ source: WebSearchSource; provider: ImageSearchProvider }>,
  query: string,
  limit: number,
  perSourceTimeoutMs: number,
  options: WebImageSearchRuntimeOptions,
): Promise<{ providerId: string; hits: ImageSearchHit[]; attempts: WebSearchSourceAttempt[] }> {
  const outcomes = await Promise.all(
    entries.map(({ provider }) =>
      runSingleImageProvider(provider, query, limit, perSourceTimeoutMs, options),
    ),
  );
  const attempts = outcomes.map((item) => item.attempt);
  const batches: ImageSourceHitBatch[] = outcomes
    .filter((item) => item.hits.length > 0)
    .map((item) => ({ sourceId: item.providerId, hits: item.hits }));
  const hits = mergeImageSearchHitBatches(batches, limit);
  const providerId =
    entries.length > 1
      ? `aggregate:${entries.map((entry) => entry.source.id).join('+')}`
      : (entries[0]?.source.id ?? 'image-sources');
  return { providerId, hits, attempts };
}

async function runSingleImageProvider(
  provider: ImageSearchProvider,
  query: string,
  limit: number,
  perSourceTimeoutMs: number,
  options: WebImageSearchRuntimeOptions,
): Promise<{ providerId: string; hits: ImageSearchHit[]; attempt: WebSearchSourceAttempt }> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), perSourceTimeoutMs);
  const signal = options.signal ? anySignal([options.signal, controller.signal]) : controller.signal;
  try {
    const hits = await provider.searchImages(query, {
      limit,
      safeSearch: options.safeSearch,
      aspect: options.aspect,
      signal,
      fetchImpl: options.fetchImpl,
    });
    const merged = mergeImageSearchHitBatches([{ sourceId: provider.id, hits }], limit);
    return {
      providerId: provider.id,
      hits: merged,
      attempt: {
        sourceId: provider.id,
        ok: true,
        hitCount: merged.length,
        durationMs: Date.now() - startedAt,
      },
    };
  } catch (error) {
    const timedOut = Boolean(signal.aborted && !options.signal?.aborted);
    const message = timedOut
      ? `source "${provider.id}" timed out after ${perSourceTimeoutMs}ms`
      : error instanceof Error
        ? error.message
        : String(error);
    return {
      providerId: provider.id,
      hits: [],
      attempt: {
        sourceId: provider.id,
        ok: false,
        hitCount: 0,
        durationMs: Date.now() - startedAt,
        ...(timedOut ? { timedOut: true } : {}),
        error: message.slice(0, WEB_SEARCH_ATTEMPT_ERROR_MAX_CHARS),
      },
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function runPageExtractFallback(
  query: string,
  resolved: WebConfig,
  limit: number,
  options: WebImageSearchRuntimeOptions,
  credentials: WebRuntimeCredentials,
  delegate?: WebSearchModelDelegate,
): Promise<{ providerId: string; hits: ImageSearchHit[]; attempts: WebSearchSourceAttempt[] }> {
  const startedAt = Date.now();
  let webHits;
  let webProviderId = 'page-extract-fallback';
  try {
    const searchOutcome = await webSearchWithDiagnostics(
      query,
      resolved,
      options.signal,
      credentials,
      delegate,
    );
    webHits = searchOutcome.result.hits;
    webProviderId = `${searchOutcome.result.providerId}:page-image`;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      providerId: webProviderId,
      hits: [],
      attempts: [
        {
          sourceId: 'page-extract-fallback',
          ok: false,
          hitCount: 0,
          durationMs: Date.now() - startedAt,
          error: message.slice(0, WEB_SEARCH_ATTEMPT_ERROR_MAX_CHARS),
        },
      ],
    };
  }

  const targetPages = webHits.slice(0, Math.min(Math.max(limit, 4), 6));
  const pageConfig: Partial<WebConfig> = {
    ...resolved,
    fetchTimeoutMs: Math.min(resolved.fetchTimeoutMs, 5000),
  };
  const extracted = await Promise.allSettled(
    targetPages.map(async (hit) => {
      const candidates = await fetchPageImageCandidates({
        url: hit.url,
        config: pageConfig,
        signal: options.signal,
        fetchImpl: options.fetchImpl,
        resolveHostAddresses: options.resolveHostAddresses,
        maxCandidates: 2,
      });
      return candidates.map((candidate): ImageSearchHit => {
        const title = candidate.pageTitle ?? hit.title;
        return {
          imageUrl: candidate.imageUrl,
          pageUrl: candidate.pageUrl,
          ...(title ? { title } : {}),
          ...(candidate.alt ? { description: candidate.alt } : {}),
          source: hit.source ? `${hit.source}:page-image` : 'page-image',
        };
      });
    }),
  );

  const batches: ImageSourceHitBatch[] = [];
  for (let index = 0; index < extracted.length; index += 1) {
    const entry = extracted[index];
    const pageHit = targetPages[index];
    if (entry?.status === 'fulfilled' && entry.value.length > 0) {
      batches.push({
        sourceId: pageHit?.source ? `${pageHit.source}:page-image` : 'page-image',
        hits: entry.value,
      });
    }
  }
  const merged = mergeImageSearchHitBatches(batches, limit);
  return {
    providerId: webProviderId,
    hits: merged,
    attempts: [
      {
        sourceId: 'page-extract-fallback',
        ok: true,
        hitCount: merged.length,
        durationMs: Date.now() - startedAt,
      },
    ],
  };
}

function clampImageLimit(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return 6;
  }
  return Math.min(Math.max(Math.floor(raw), 1), 10);
}

export type { ImageSearchAspect, ImageSearchSafeSearch };
