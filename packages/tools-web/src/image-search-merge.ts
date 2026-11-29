import type { ImageSearchHit } from '@piwin/contracts';

export type ImageSourceHitBatch = {
  sourceId: string;
  hits: ImageSearchHit[];
};

/**
 * Normalize an image URL for dedupe and safety: http(s) only, no SVG/data URLs,
 * lowercase host, drop hash fragment.
 */
export function normalizeImageUrl(rawUrl: string): string | undefined {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('data:')) {
    return undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return undefined;
  }
  if (/\.svgz?$/i.test(parsed.pathname)) {
    return undefined;
  }
  parsed.hash = '';
  parsed.hostname = parsed.hostname.toLowerCase();
  return parsed.toString();
}

/**
 * Merge multi-source image hits with URL dedupe and round-robin ranking.
 */
export function mergeImageSearchHitBatches(
  batches: readonly ImageSourceHitBatch[],
  maxResults: number,
): ImageSearchHit[] {
  const limit = Math.min(Math.max(maxResults, 1), 30);
  const seenUrls = new Set<string>();
  const queues = batches.map((batch) =>
    batch.hits.map((hit) => ({
      ...hit,
      source: hit.source ?? batch.sourceId,
    })),
  );

  const merged: ImageSearchHit[] = [];
  let index = 0;
  let remaining = queues.some((queue) => queue.length > 0);
  while (remaining && merged.length < limit) {
    remaining = false;
    for (const queue of queues) {
      if (index >= queue.length) {
        continue;
      }
      remaining = true;
      const candidate = queue[index];
      if (!candidate) {
        continue;
      }
      const key = normalizeImageUrl(candidate.imageUrl);
      if (!key || seenUrls.has(key)) {
        continue;
      }
      seenUrls.add(key);
      merged.push({
        ...candidate,
        imageUrl: key,
      });
      if (merged.length >= limit) {
        break;
      }
    }
    index += 1;
  }
  return merged;
}
