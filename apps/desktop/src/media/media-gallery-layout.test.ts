import { describe, expect, it } from 'vitest';
import {
  computeJustifiedGalleryLayout,
  DEFAULT_GALLERY_ASPECT,
  MAX_GALLERY_ASPECT,
  MIN_GALLERY_ASPECT,
} from './media-gallery-layout';

describe('computeJustifiedGalleryLayout', () => {
  it('lays out 4 portrait images (3:4 and 2:3) as aligned 2x2 rows with zero crop', () => {
    const result = computeJustifiedGalleryLayout([
      { id: 'p1', aspect: { width: 900, height: 1200 } }, // 0.75
      { id: 'p2', aspect: { width: 800, height: 1200 } }, // 0.6667
      { id: 'p3', aspect: { width: 900, height: 1200 } }, // 0.75
      { id: 'p4', aspect: { width: 900, height: 1200 } }, // 0.75
    ]);

    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]?.items.map((item) => item.id)).toEqual(['p1', 'p2']);
    expect(result.rows[1]?.items.map((item) => item.id)).toEqual(['p3', 'p4']);
    expect(result.rows[0]?.maxWidthPx).toBe(result.rows[1]?.maxWidthPx);
    expect(result.galleryMaxWidthPx).toBeLessThanOrEqual(640);
    for (const row of result.rows) {
      for (const item of row.items) {
        expect(item.cropHint).toBe('none');
      }
    }
  });

  it('handles 2-image pairs: side by side for portrait/landscape/16:9, split for dual extreme wide', () => {
    const portraitPair = computeJustifiedGalleryLayout([
      { id: 'a', aspect: { width: 800, height: 1200 } },
      { id: 'b', aspect: { width: 800, height: 1200 } },
    ]);
    expect(portraitPair.rows).toHaveLength(1);
    expect(portraitPair.rows[0]?.items).toHaveLength(2);

    const mixedPair = computeJustifiedGalleryLayout([
      { id: 'a', aspect: { width: 1600, height: 900 } },
      { id: 'b', aspect: { width: 900, height: 1200 } },
    ]);
    expect(mixedPair.rows).toHaveLength(1);
    expect(mixedPair.rows[0]?.items).toHaveLength(2);

    const dual169 = computeJustifiedGalleryLayout([
      { id: 'a', aspect: { width: 1600, height: 900 } },
      { id: 'b', aspect: { width: 1600, height: 900 } },
    ]);
    expect(dual169.rows).toHaveLength(1);
    expect(dual169.rows[0]?.items).toHaveLength(2);

    const dualUltraWide = computeJustifiedGalleryLayout([
      { id: 'a', aspect: { width: 2100, height: 900 } },
      { id: 'b', aspect: { width: 2100, height: 900 } },
    ]);
    expect(dualUltraWide.rows).toHaveLength(2);
    expect(dualUltraWide.rows[0]?.items.map((item) => item.id)).toEqual(['a']);
    expect(dualUltraWide.rows[1]?.items.map((item) => item.id)).toEqual(['b']);
  });

  it('handles 3-image groups: 3 portraits in 1 row, hero landscape + 2 as 1+2, standard as 2+1', () => {
    const threePortraits = computeJustifiedGalleryLayout([
      { id: 'a', aspect: { width: 900, height: 1200 } },
      { id: 'b', aspect: { width: 900, height: 1200 } },
      { id: 'c', aspect: { width: 900, height: 1200 } },
    ]);
    expect(threePortraits.rows).toHaveLength(1);
    expect(threePortraits.rows[0]?.items).toHaveLength(3);

    const wideLead = computeJustifiedGalleryLayout([
      { id: 'a', aspect: { width: 1600, height: 900 } },
      { id: 'b', aspect: { width: 1000, height: 1000 } },
      { id: 'c', aspect: { width: 1000, height: 1000 } },
    ]);
    expect(wideLead.rows).toHaveLength(2);
    expect(wideLead.rows[0]?.items.map((item) => item.id)).toEqual(['a']);
    expect(wideLead.rows[1]?.items.map((item) => item.id)).toEqual(['b', 'c']);

    const standardThree = computeJustifiedGalleryLayout([
      { id: 'a', aspect: { width: 1000, height: 1000 } },
      { id: 'b', aspect: { width: 1600, height: 900 } },
      { id: 'c', aspect: { width: 1600, height: 900 } },
    ]);
    expect(standardThree.rows).toHaveLength(2);
    expect(standardThree.rows[0]?.items.map((item) => item.id)).toEqual(['a', 'b']);
    expect(standardThree.rows[1]?.items.map((item) => item.id)).toEqual(['c']);
  });

  it('packs 5 and 6 images into balanced rows without avoidable orphan singletons', () => {
    const fivePortraits = computeJustifiedGalleryLayout([
      { id: '1', aspect: { width: 900, height: 1200 } },
      { id: '2', aspect: { width: 900, height: 1200 } },
      { id: '3', aspect: { width: 900, height: 1200 } },
      { id: '4', aspect: { width: 900, height: 1200 } },
      { id: '5', aspect: { width: 900, height: 1200 } },
    ]);
    expect(fivePortraits.rows.map((r) => r.items.length)).toEqual([3, 2]);

    const sixLandscapes = computeJustifiedGalleryLayout([
      { id: '1', aspect: { width: 1600, height: 900 } },
      { id: '2', aspect: { width: 1600, height: 900 } },
      { id: '3', aspect: { width: 1600, height: 900 } },
      { id: '4', aspect: { width: 1600, height: 900 } },
      { id: '5', aspect: { width: 1600, height: 900 } },
      { id: '6', aspect: { width: 1600, height: 900 } },
    ]);
    expect(sixLandscapes.rows.map((r) => r.items.length)).toEqual([2, 2, 2]);
  });

  it('clamps extreme tall/wide aspects with cropHint and falls back to 4/3 when missing', () => {
    const result = computeJustifiedGalleryLayout([
      { id: 'tall', aspect: { width: 400, height: 2000 } },
      { id: 'wide', aspect: { width: 3000, height: 600 } },
      { id: 'missing', aspect: null },
    ]);

    const flat = result.rows.flatMap((row) => row.items);
    const tall = flat.find((item) => item.id === 'tall');
    const wide = flat.find((item) => item.id === 'wide');
    const missing = flat.find((item) => item.id === 'missing');

    expect(tall?.aspectRatio).toBe(MIN_GALLERY_ASPECT);
    expect(tall?.cropHint).toBe('tall');
    expect(wide?.aspectRatio).toBe(MAX_GALLERY_ASPECT);
    expect(wide?.cropHint).toBe('wide');
    expect(missing?.aspectRatio).toBeCloseTo(DEFAULT_GALLERY_ASPECT, 5);
    expect(missing?.cropHint).toBe('none');
  });
});
