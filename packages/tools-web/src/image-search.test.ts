import { describe, expect, it } from 'vitest';
import { webImageSearchWithDiagnostics } from './image-search.js';

describe('webImageSearchWithDiagnostics', () => {
  it('stops after native image-sources when a configured source yields hits', async () => {
    const { result, diagnostics } = await webImageSearchWithDiagnostics(
      'aurora',
      {
        searchSources: [{ id: 'tavily-main', kind: 'tavily', enabled: true }],
      },
      {
        limit: 4,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              images: [{ url: 'https://cdn.example.com/aurora.jpg', description: 'Aurora' }],
            }),
            { status: 200 },
          ),
      },
      { searchApiKeysBySourceId: { 'tavily-main': 'tv-key' } },
    );
    expect(result.providerId).toBe('tavily-main');
    expect(result.hits).toHaveLength(1);
    expect(diagnostics.chain).toEqual(['image-sources', 'duckduckgo-images', 'page-extract-fallback']);
    expect(diagnostics.attempts).toHaveLength(1);
    expect(diagnostics.attempts[0]?.ok).toBe(true);
  });

  it('falls back through duckduckgo-images to page-extract-fallback for devin-only sources', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input);
      if (url.includes('duckduckgo.com')) {
        return new Response('rate limited', { status: 429 });
      }
      if (url.includes('GetWebSearchResults')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                title: 'NVIDIA Blackwell',
                url: 'https://example.com/blackwell',
                snippet: 'GPU overview',
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === 'https://example.com/blackwell') {
        return new Response(
          '<html><head><title>NVIDIA Blackwell</title><meta property="og:image" content="https://cdn.example.com/blackwell.png" /></head><body><img src="/fallback.jpg" alt="Chip" /></body></html>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    try {
      const { result, diagnostics } = await webImageSearchWithDiagnostics(
        'blackwell gpu',
        {
          searchRoutePolicy: 'external-first',
          searchSources: [{ id: 'devin', kind: 'devin', enabled: true }],
        },
        {
          limit: 4,
          fetchImpl: globalThis.fetch,
        },
        { searchApiKeysBySourceId: { devin: 'devin-session-token$test' } },
      );
      expect(diagnostics.chain).toEqual(['duckduckgo-images', 'page-extract-fallback']);
      expect(diagnostics.attempts.map((attempt) => [attempt.sourceId, attempt.ok])).toEqual([
        ['duckduckgo-images', false],
        ['page-extract-fallback', true],
      ]);
      expect(result.hits).toEqual([
        {
          imageUrl: 'https://cdn.example.com/blackwell.png',
          pageUrl: 'https://example.com/blackwell',
          title: 'NVIDIA Blackwell',
          source: 'devin:page-image',
        },
        {
          imageUrl: 'https://example.com/fallback.jpg',
          pageUrl: 'https://example.com/blackwell',
          title: 'NVIDIA Blackwell',
          description: 'Chip',
          source: 'devin:page-image',
        },
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
