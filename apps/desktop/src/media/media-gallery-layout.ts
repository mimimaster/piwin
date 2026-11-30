import type { MediaAspect } from './media-aspect-memory.js';

export const DEFAULT_GALLERY_ASPECT = 4 / 3;
export const MIN_GALLERY_ASPECT = 0.55;
export const MAX_GALLERY_ASPECT = 2.4;
export const DEFAULT_GALLERY_MAX_WIDTH = 640;
export const DEFAULT_GALLERY_GAP = 10;
export const DEFAULT_MAX_ROW_HEIGHT = 400;
export const DEFAULT_MIN_ROW_HEIGHT = 155;

const THREE_UP_SINGLE_ROW_MIN_HEIGHT = 200;
const GREEDY_ROW_TARGET_MIN_HEIGHT = 190;
const HERO_LEADING_LANDSCAPE_ASPECT = 1.25;

export type GalleryCropHint = 'none' | 'tall' | 'wide';

export type GalleryMediaInput = {
  id: string;
  aspect?: MediaAspect | null | undefined;
};

export type GalleryLayoutOptions = {
  containerMaxWidthPx?: number | undefined;
  gapPx?: number | undefined;
  maxRowHeightPx?: number | undefined;
  minRowHeightPx?: number | undefined;
  minAspect?: number | undefined;
  maxAspect?: number | undefined;
  defaultAspect?: number | undefined;
};

export type GalleryLayoutItem = {
  id: string;
  index: number;
  aspectRatio: number;
  cropHint: GalleryCropHint;
};

export type GalleryLayoutRow = {
  items: readonly GalleryLayoutItem[];
  ratioSum: number;
  maxWidthPx: number;
};

export type GalleryLayoutResult = {
  rows: readonly GalleryLayoutRow[];
  galleryMaxWidthPx: number;
};

function sumRatios(items: readonly GalleryLayoutItem[]): number {
  let total = 0;
  for (const item of items) {
    total += item.aspectRatio;
  }
  return total;
}

function estimateRowHeight(
  items: readonly GalleryLayoutItem[],
  widthPx: number,
  gapPx: number,
): number {
  if (items.length === 0) {
    return 0;
  }
  const ratioSum = sumRatios(items);
  if (ratioSum <= 0) {
    return 0;
  }
  const availableWidth = Math.max(0, widthPx - Math.max(0, items.length - 1) * gapPx);
  return availableWidth / ratioSum;
}

function normalizeGalleryItems(
  items: readonly GalleryMediaInput[],
  minAspect: number,
  maxAspect: number,
  defaultAspect: number,
): GalleryLayoutItem[] {
  return items.map((entry, index) => {
    const aspect = entry.aspect;
    const rawRatio =
      aspect &&
      Number.isFinite(aspect.width) &&
      Number.isFinite(aspect.height) &&
      aspect.width > 0 &&
      aspect.height > 0
        ? aspect.width / aspect.height
        : defaultAspect;

    if (rawRatio < minAspect) {
      return { id: entry.id, index, aspectRatio: minAspect, cropHint: 'tall' };
    }
    if (rawRatio > maxAspect) {
      return { id: entry.id, index, aspectRatio: maxAspect, cropHint: 'wide' };
    }
    return { id: entry.id, index, aspectRatio: rawRatio, cropHint: 'none' };
  });
}

function splitRowIfTooShort(
  row: readonly GalleryLayoutItem[],
  containerMaxWidthPx: number,
  gapPx: number,
  minRowHeightPx: number,
): GalleryLayoutItem[][] {
  if (row.length === 2 && estimateRowHeight(row, containerMaxWidthPx, gapPx) < minRowHeightPx) {
    const first = row[0];
    const second = row[1];
    if (first && second) {
      return [[first], [second]];
    }
  }
  return [[...row]];
}

function partitionRows(
  items: readonly GalleryLayoutItem[],
  containerMaxWidthPx: number,
  gapPx: number,
  minRowHeightPx: number,
): GalleryLayoutItem[][] {
  const count = items.length;
  if (count === 0) {
    return [];
  }
  if (count === 1) {
    const only = items[0];
    return only ? [[only]] : [];
  }
  if (count === 2) {
    return splitRowIfTooShort(items, containerMaxWidthPx, gapPx, minRowHeightPx);
  }
  if (count === 3) {
    const first = items[0];
    const second = items[1];
    const third = items[2];
    if (!first || !second || !third) {
      return [];
    }
    if (estimateRowHeight(items, containerMaxWidthPx, gapPx) >= THREE_UP_SINGLE_ROW_MIN_HEIGHT) {
      return [[first, second, third]];
    }
    if (
      first.aspectRatio >= HERO_LEADING_LANDSCAPE_ASPECT &&
      estimateRowHeight([second, third], containerMaxWidthPx, gapPx) >= minRowHeightPx
    ) {
      return [[first], [second, third]];
    }
    if (estimateRowHeight([first, second], containerMaxWidthPx, gapPx) >= minRowHeightPx) {
      return [[first, second], [third]];
    }
    return [[first], [second], [third]];
  }
  if (count === 4) {
    const a = items[0];
    const b = items[1];
    const c = items[2];
    const d = items[3];
    if (!a || !b || !c || !d) {
      return [];
    }
    return [
      ...splitRowIfTooShort([a, b], containerMaxWidthPx, gapPx, minRowHeightPx),
      ...splitRowIfTooShort([c, d], containerMaxWidthPx, gapPx, minRowHeightPx),
    ];
  }

  const packed: GalleryLayoutItem[][] = [];
  let cursor = 0;
  while (cursor < count) {
    const head = items[cursor];
    if (!head) {
      break;
    }
    const row: GalleryLayoutItem[] = [head];
    cursor += 1;

    while (cursor < count && row.length < 3) {
      const candidate = items[cursor];
      if (!candidate) {
        break;
      }
      const remainingAfter = count - (cursor + 1);
      if (row.length === 2 && remainingAfter === 1) {
        const last = items[cursor + 1];
        if (
          last &&
          estimateRowHeight(row, containerMaxWidthPx, gapPx) >= minRowHeightPx &&
          estimateRowHeight([candidate, last], containerMaxWidthPx, gapPx) >= minRowHeightPx
        ) {
          break;
        }
      }
      const nextRow = [...row, candidate];
      const minThreshold =
        row.length === 1
          ? minRowHeightPx
          : Math.max(minRowHeightPx, GREEDY_ROW_TARGET_MIN_HEIGHT);
      if (estimateRowHeight(nextRow, containerMaxWidthPx, gapPx) >= minThreshold) {
        row.push(candidate);
        cursor += 1;
      } else {
        break;
      }
    }

    packed.push(...splitRowIfTooShort(row, containerMaxWidthPx, gapPx, minRowHeightPx));
  }

  return packed;
}

/**
 * Partition images into justified equal-height rows weighted by each image's
 * aspect ratio, avoiding harsh center crops across portrait, square, and
 * landscape orientations.
 */
export function computeJustifiedGalleryLayout(
  items: readonly GalleryMediaInput[],
  options: GalleryLayoutOptions = {},
): GalleryLayoutResult {
  const containerMaxWidthPx = options.containerMaxWidthPx ?? DEFAULT_GALLERY_MAX_WIDTH;
  const gapPx = options.gapPx ?? DEFAULT_GALLERY_GAP;
  const maxRowHeightPx = options.maxRowHeightPx ?? DEFAULT_MAX_ROW_HEIGHT;
  const minRowHeightPx = options.minRowHeightPx ?? DEFAULT_MIN_ROW_HEIGHT;
  const minAspect = options.minAspect ?? MIN_GALLERY_ASPECT;
  const maxAspect = options.maxAspect ?? MAX_GALLERY_ASPECT;
  const defaultAspect = options.defaultAspect ?? DEFAULT_GALLERY_ASPECT;

  const normalized = normalizeGalleryItems(items, minAspect, maxAspect, defaultAspect);
  const rawRows = partitionRows(normalized, containerMaxWidthPx, gapPx, minRowHeightPx);

  const rows: Array<{
    items: readonly GalleryLayoutItem[];
    ratioSum: number;
    maxWidthPx: number;
  }> = rawRows.map((rowItems) => {
    const ratioSum = sumRatios(rowItems);
    const naturalMaxWidth = Math.round(
      maxRowHeightPx * ratioSum + Math.max(0, rowItems.length - 1) * gapPx,
    );
    const maxWidthPx = Math.min(containerMaxWidthPx, Math.max(1, naturalMaxWidth));
    return { items: rowItems, ratioSum, maxWidthPx };
  });

  const multiRows = rows.filter((row) => row.items.length >= 2);
  if (multiRows.length >= 2) {
    const minMultiWidth = Math.min(...multiRows.map((row) => row.maxWidthPx));
    const allMultiRowsFit = multiRows.every(
      (row) => estimateRowHeight(row.items, minMultiWidth, gapPx) >= minRowHeightPx,
    );
    if (allMultiRowsFit) {
      for (const row of multiRows) {
        row.maxWidthPx = minMultiWidth;
      }
    }
  }

  const galleryMaxWidthPx =
    rows.length > 0 ? Math.max(...rows.map((row) => row.maxWidthPx)) : containerMaxWidthPx;

  return { rows, galleryMaxWidthPx };
}
