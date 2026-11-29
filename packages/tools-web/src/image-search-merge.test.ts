import { describe, expect, it } from 'vitest';
import { mergeImageSearchHitBatches, normalizeImageUrl } from './image-search-merge.js';

describe('normalizeImageUrl', () => {
  it('accepts http(s), lowercases host, and strips hash', () => {
    expect(normalizeImageUrl('https://CDN.Example.COM/pic.png#top')).toBe(
      'https://cdn.example.com/pic.png',
    );
  });

  it('rejects data urls, svg/svgz, and non-http protocols', () => {
    expect(normalizeImageUrl('data:image/png;base64,AAA')).toBeUndefined();
    expect(normalizeImageUrl('https://example.com/logo.svg')).toBeUndefined();
    expect(normalizeImageUrl('https://example.com/logo.SVGZ?v=1')).toBeUndefined();
    expect(normalizeImageUrl('file:///tmp/pic.png')).toBeUndefined();
  });
});

describe('mergeImageSearchHitBatches', () => {
  it('round-robins batches, deduplicates normalized URLs, and filters invalid hits', () => {
    const merged = mergeImageSearchHitBatches(
      [
        {
          sourceId: 'brave',
          hits: [
            { imageUrl: 'https://CDN.example.com/a.jpg', title: 'A1' },
            { imageUrl: 'https://cdn.example.com/icon.svg', title: 'SVG' },
            { imageUrl: 'https://cdn.example.com/b.jpg', title: 'B1' },
          ],
        },
        {
          sourceId: 'tavily',
          hits: [
            { imageUrl: 'https://cdn.example.com/a.jpg#frag', title: 'A2' },
            { imageUrl: 'https://cdn.example.com/c.png', title: 'C1' },
          ],
        },
      ],
      5,
    );
    expect(merged).toEqual([
      { imageUrl: 'https://cdn.example.com/a.jpg', title: 'A1', source: 'brave' },
      { imageUrl: 'https://cdn.example.com/c.png', title: 'C1', source: 'tavily' },
      { imageUrl: 'https://cdn.example.com/b.jpg', title: 'B1', source: 'brave' },
    ]);
  });
});
