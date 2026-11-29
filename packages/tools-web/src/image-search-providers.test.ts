import { describe, expect, it } from 'vitest';
import {
  createDuckDuckGoImageProvider,
  createImageSearchProviderForSource,
} from './image-search-providers.js';

describe('createImageSearchProviderForSource', () => {
  it('maps Brave image search results', async () => {
    const provider = createImageSearchProviderForSource(
      { id: 'brave-1', kind: 'brave', enabled: true },
      'brave-key',
    );
    expect(provider).toBeDefined();
    const hits = await provider!.searchImages('cat', {
      limit: 3,
      safeSearch: 'strict',
      fetchImpl: async (input, init) => {
        const url = String(input);
        expect(url).toContain('api.search.brave.com/res/v1/images/search');
        expect(url).toContain('safesearch=strict');
        expect((init?.headers as Record<string, string>)['X-Subscription-Token']).toBe('brave-key');
        return new Response(
          JSON.stringify({
            results: [
              {
                title: 'Cat Photo',
                url: 'https://example.com/cat',
                thumbnail: { src: 'https://imgs.example.com/thumb.jpg' },
                properties: { url: 'https://cdn.example.com/cat.jpg', width: 800, height: 600 },
              },
            ],
          }),
          { status: 200 },
        );
      },
    });
    expect(hits).toEqual([
      {
        imageUrl: 'https://cdn.example.com/cat.jpg',
        thumbnailUrl: 'https://imgs.example.com/thumb.jpg',
        pageUrl: 'https://example.com/cat',
        title: 'Cat Photo',
        width: 800,
        height: 600,
        source: 'brave-1',
      },
    ]);
  });

  it('maps Tavily include_images string and object entries', async () => {
    const provider = createImageSearchProviderForSource(
      { id: 'tavily-1', kind: 'tavily', enabled: true },
      'tavily-key',
    );
    const hits = await provider!.searchImages('nebula', {
      limit: 4,
      fetchImpl: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        expect(body.include_images).toBe(true);
        expect(body.include_image_descriptions).toBe(true);
        return new Response(
          JSON.stringify({
            images: [
              'https://cdn.example.com/one.png',
              { url: 'https://cdn.example.com/two.jpg', description: 'Carina nebula' },
            ],
          }),
          { status: 200 },
        );
      },
    });
    expect(hits).toEqual([
      { imageUrl: 'https://cdn.example.com/one.png', source: 'tavily-1' },
      {
        imageUrl: 'https://cdn.example.com/two.jpg',
        description: 'Carina nebula',
        title: 'Carina nebula',
        source: 'tavily-1',
      },
    ]);
  });

  it('maps SearXNG categories=images and parses resolution', async () => {
    const provider = createImageSearchProviderForSource({
      id: 'searx',
      kind: 'searxng',
      enabled: true,
      baseUrl: 'https://searx.example.com',
    });
    const hits = await provider!.searchImages('mountain', {
      limit: 2,
      safeSearch: 'moderate',
      fetchImpl: async (input) => {
        const url = String(input);
        expect(url).toContain('categories=images');
        expect(url).toContain('safesearch=1');
        return new Response(
          JSON.stringify({
            results: [
              {
                title: 'Alps',
                url: 'https://example.com/alps',
                img_src: 'https://cdn.example.com/alps.jpg',
                thumbnail_src: 'https://cdn.example.com/alps-t.jpg',
                resolution: '1920x1080',
              },
            ],
          }),
          { status: 200 },
        );
      },
    });
    expect(hits).toEqual([
      {
        imageUrl: 'https://cdn.example.com/alps.jpg',
        thumbnailUrl: 'https://cdn.example.com/alps-t.jpg',
        pageUrl: 'https://example.com/alps',
        title: 'Alps',
        width: 1920,
        height: 1080,
        source: 'searx',
      },
    ]);
  });

  it('maps custom HTTP source with mode=images and ignores non-image items', async () => {
    const provider = createImageSearchProviderForSource(
      { id: 'custom-http', kind: 'http', enabled: true, baseUrl: 'https://search.example.com/api' },
      'secret-token',
    );
    const hits = await provider!.searchImages('fox', {
      limit: 5,
      aspect: 'wide',
      fetchImpl: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        expect(body.mode).toBe('images');
        expect(body.aspect).toBe('wide');
        expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer secret-token');
        return new Response(
          JSON.stringify({
            images: [
              { title: 'Page only', url: 'https://example.com/no-image' },
              {
                title: 'Red Fox',
                imageUrl: 'https://cdn.example.com/fox.webp',
                pageUrl: 'https://example.com/fox',
              },
            ],
          }),
          { status: 200 },
        );
      },
    });
    expect(hits).toEqual([
      {
        imageUrl: 'https://cdn.example.com/fox.webp',
        pageUrl: 'https://example.com/fox',
        title: 'Red Fox',
        source: 'custom-http',
      },
    ]);
  });

  it('gates CLI image adapter on {{mode}} and returns undefined for devin', () => {
    expect(
      createImageSearchProviderForSource({
        id: 'cli-web-only',
        kind: 'cli',
        enabled: true,
        command: 'my-search',
        args: ['{{query}}'],
      }),
    ).toBeUndefined();
    expect(
      createImageSearchProviderForSource({
        id: 'cli-img',
        kind: 'cli',
        enabled: true,
        command: 'my-search',
        args: ['--mode', '{{mode}}', '{{query}}'],
      }),
    ).toBeDefined();
    expect(
      createImageSearchProviderForSource({
        id: 'devin',
        kind: 'devin',
        enabled: true,
      }),
    ).toBeUndefined();
  });
});

describe('createDuckDuckGoImageProvider', () => {
  it('exchanges vqd token and parses /i.js results', async () => {
    const provider = createDuckDuckGoImageProvider('ddg-img');
    const hits = await provider.searchImages('owl', {
      limit: 3,
      aspect: 'square',
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes('/i.js')) {
          expect(url).toContain('vqd=4-123456');
          expect(url).toContain('layout%3ASquare');
          return new Response(
            JSON.stringify({
              results: [
                {
                  title: 'Barn Owl',
                  image: 'https://cdn.example.com/owl.jpg',
                  thumbnail: 'https://cdn.example.com/owl-t.jpg',
                  url: 'https://example.com/owl',
                  width: 640,
                  height: 640,
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response('<script>vqd="4-123456"</script>', { status: 200 });
      },
    });
    expect(hits).toEqual([
      {
        imageUrl: 'https://cdn.example.com/owl.jpg',
        thumbnailUrl: 'https://cdn.example.com/owl-t.jpg',
        pageUrl: 'https://example.com/owl',
        title: 'Barn Owl',
        width: 640,
        height: 640,
        source: 'ddg-img',
      },
    ]);
  });
});
