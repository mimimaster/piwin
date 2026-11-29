/**
 * `web_image` Host tool: fetch 1–4 web images and persist them in the session
 * media vault so the transcript, inline markdown (`piwin-media://<mediaId>`),
 * and HTML Artifacts (`<img data-piwin-media="<mediaId>">`) can render them.
 *
 * Permission reuses `network:web_fetch` so existing rules and remember-host
 * behavior stay authoritative.
 */

import type {
  HostToolRegistration,
  MediaAttachmentRef,
  ToolResult,
  WebConfig,
} from '@piwin/contracts';
import { toMediaAttachmentRef } from '@piwin/contracts';
import { createMediaService } from '@piwin/media';
import {
  MAX_WEB_IMAGE_BYTES,
  WEB_IMAGE_MIME_TYPES,
  fetchWebImage,
  formatWebImageOutput,
  type FetchHostResolver,
  type FetchedWebImage,
} from '@piwin/tools-web';

const MIME_TO_EXTENSION: Readonly<Record<string, string>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

export const MAX_WEB_IMAGE_BATCH = 4;

export type WebImageToolOptions = {
  /** `~/.piwin/media`; the per-session vault directory is created under it. */
  mediaRoot: string;
  webConfig?: Partial<WebConfig> | undefined;
  /** Test / Host-injected DNS resolver for fetch SSRF checks. */
  resolveHostAddresses?: FetchHostResolver | undefined;
  /** Test seam for the transport. */
  fetchImpl?: typeof fetch | undefined;
};

type PreparedImageRequest = {
  url: string;
  pageUrl?: string;
  title?: string;
  caption?: string;
};

type SavedWebImageEntry = {
  image: FetchedWebImage;
  mediaId: string;
  attachment: MediaAttachmentRef;
};

export function createWebImageTool(options: WebImageToolOptions): HostToolRegistration {
  const media = createMediaService({
    mediaRoot: options.mediaRoot,
    maxPasteBytes: MAX_WEB_IMAGE_BYTES,
    allowedMimeTypes: [...WEB_IMAGE_MIME_TYPES],
  });

  return {
    descriptor: {
      name: 'web_image',
      description:
        'Download 1–4 images from page URLs or direct image URLs (png, jpeg, webp, gif) and persist them into the session media vault. Prefer passing imageUrl + pageUrl + title from web_image_search. Use `url` for a single image or `items` for a batch (up to 4). Rejects private hosts, SVG, and images over 8 MiB.',
      parameters: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: 'Single page URL or direct http(s) image URL',
          },
          pageUrl: {
            type: 'string',
            description: 'Optional originating webpage URL for attribution',
          },
          title: {
            type: 'string',
            description: 'Optional source title or attribution label',
          },
          caption: {
            type: 'string',
            description: 'Optional short caption to display with the image',
          },
          items: {
            type: 'array',
            description: 'Batch of 1–4 image requests to fetch and attach in parallel',
            items: {
              type: 'object',
              properties: {
                url: { type: 'string', description: 'Page URL or direct http(s) image URL' },
                pageUrl: { type: 'string', description: 'Optional originating webpage URL' },
                title: { type: 'string', description: 'Optional source title' },
                caption: { type: 'string', description: 'Optional short caption' },
              },
              required: ['url'],
            },
          },
        },
      },
    },
    family: 'web-fetch',
    permissionSpec: {
      action: 'network:web_fetch',
      risk: 'network',
      rememberable: true,
      subjectBuilder: (args) => {
        const firstUrl = firstRequestedUrl(args);
        if (!firstUrl) {
          return undefined;
        }
        try {
          return { kind: 'web-fetch', host: new URL(firstUrl).hostname.toLowerCase() };
        } catch {
          return undefined;
        }
      },
    },
    prepareArgs: (rawArguments, _context, signal) => {
      if (signal.aborted) {
        return {
          ok: false,
          result: { ok: false, code: 'aborted', message: 'tool preparation aborted' },
        };
      }
      const parsed = parseImageRequests(rawArguments);
      if (!parsed.ok) {
        return {
          ok: false,
          result: { ok: false, code: 'invalid-input', message: parsed.message },
        };
      }
      return {
        ok: true,
        arguments: {
          ...rawArguments,
          ...(parsed.items.length === 1 ? { url: parsed.items[0]!.url } : {}),
          items: parsed.items,
        },
      };
    },
    async execute(args, signal, context): Promise<ToolResult> {
      const parsed = parseImageRequests(args);
      if (!parsed.ok) {
        return { ok: false, code: 'invalid-input', message: parsed.message };
      }

      const settled = await Promise.allSettled(
        parsed.items.map(async (item): Promise<SavedWebImageEntry> => {
          const image = await fetchWebImage({
            url: item.url,
            signal,
            ...(options.webConfig ? { config: options.webConfig } : {}),
            ...(options.resolveHostAddresses
              ? { resolveHostAddresses: options.resolveHostAddresses }
              : {}),
            ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
          });
          const asset = await media.saveMediaAsset({
            sessionId: context.sessionId,
            bytes: image.bytes,
            mimeType: image.mimeType,
            name: `web-image${MIME_TO_EXTENSION[image.mimeType] ?? ''}`,
            source: 'generated',
          });
          const attachment = withAttribution(
            toMediaAttachmentRef(asset, 'generated'),
            image,
            item,
          );
          return { image, mediaId: asset.id, attachment };
        }),
      );

      const successes: SavedWebImageEntry[] = [];
      const failures: Array<{ url: string; error: string }> = [];
      for (let index = 0; index < settled.length; index += 1) {
        const outcome = settled[index];
        const request = parsed.items[index];
        if (!outcome || !request) continue;
        if (outcome.status === 'fulfilled') {
          successes.push(outcome.value);
        } else {
          failures.push({
            url: request.url,
            error:
              outcome.reason instanceof Error
                ? outcome.reason.message
                : 'web image fetch failed',
          });
        }
      }

      if (successes.length === 0) {
        return {
          ok: false,
          code: 'execution-failed',
          message: failures.map((failure) => failure.error).join('; ') || 'web image fetch failed',
        };
      }

      const attachments = successes.map((entry) => entry.attachment);
      if (parsed.items.length === 1 && successes.length === 1) {
        const only = successes[0]!;
        return {
          ok: true,
          output: formatWebImageOutput(only.image, only.mediaId),
          details: {
            attachments,
            mediaId: only.mediaId,
            imageUrl: only.image.imageUrl,
            ...(only.attachment.sourceUrl !== undefined
              ? { pageUrl: only.attachment.sourceUrl }
              : {}),
            ...(only.attachment.sourceTitle !== undefined
              ? { pageTitle: only.attachment.sourceTitle }
              : {}),
            mimeType: only.image.mimeType,
            byteSize: only.attachment.byteSize,
            discovery: only.image.discovery,
          },
        };
      }

      return {
        ok: true,
        output: formatBatchWebImageOutput(successes, failures),
        details: {
          attachments,
          items: successes.map((entry) => ({
            mediaId: entry.mediaId,
            imageUrl: entry.image.imageUrl,
            ...(entry.attachment.sourceUrl !== undefined
              ? { pageUrl: entry.attachment.sourceUrl }
              : {}),
            ...(entry.attachment.sourceTitle !== undefined
              ? { pageTitle: entry.attachment.sourceTitle }
              : {}),
            mimeType: entry.image.mimeType,
            byteSize: entry.attachment.byteSize,
            discovery: entry.image.discovery,
          })),
          ...(failures.length > 0 ? { failures } : {}),
        },
      };
    },
  };
}

function withAttribution(
  attachment: MediaAttachmentRef,
  image: FetchedWebImage,
  item: PreparedImageRequest,
): MediaAttachmentRef {
  const sourceUrl = safeHttpUrl(image.pageUrl ?? item.pageUrl ?? image.imageUrl);
  const sourceTitle = nonEmptyString(image.pageTitle ?? item.title);
  const caption = nonEmptyString(item.caption);
  return {
    ...attachment,
    ...(sourceUrl !== undefined ? { sourceUrl } : {}),
    ...(sourceTitle !== undefined ? { sourceTitle } : {}),
    ...(caption !== undefined ? { caption } : {}),
  };
}

function formatBatchWebImageOutput(
  successes: readonly SavedWebImageEntry[],
  failures: readonly { url: string; error: string }[],
): string {
  const lines = [
    `status: ${failures.length > 0 ? 'partial' : 'success'}`,
    `savedCount: ${String(successes.length)}`,
  ];
  for (let index = 0; index < successes.length; index += 1) {
    const entry = successes[index]!;
    lines.push(
      `[${index + 1}] mediaId: ${entry.mediaId} | mimeType: ${entry.image.mimeType} | byteSize: ${String(entry.attachment.byteSize)} | imageUrl: ${entry.image.imageUrl}${entry.attachment.sourceUrl ? ` | sourceUrl: ${entry.attachment.sourceUrl}` : ''}`,
    );
  }
  for (const failure of failures) {
    lines.push(`failed: ${failure.url} (${failure.error})`);
  }
  lines.push(
    'note: these images are already attached to this message and visible to the user. Do not repeat external URLs or paste base64. To place any image inline inside prose, write ![short caption](piwin-media://<mediaId>). To embed them in an HTML Artifact, use <img data-piwin-media="<mediaId>" alt="...">.',
  );
  return lines.join('\n');
}

function parseImageRequests(
  rawArguments: Record<string, unknown>,
): { ok: true; items: PreparedImageRequest[] } | { ok: false; message: string } {
  if (Array.isArray(rawArguments.items)) {
    if (rawArguments.items.length === 0) {
      return { ok: false, message: 'items must contain at least 1 entry' };
    }
    if (rawArguments.items.length > MAX_WEB_IMAGE_BATCH) {
      return {
        ok: false,
        message: `items supports at most ${MAX_WEB_IMAGE_BATCH} images per call`,
      };
    }
    const items: PreparedImageRequest[] = [];
    for (const rawItem of rawArguments.items) {
      if (!rawItem || typeof rawItem !== 'object') {
        return { ok: false, message: 'each item must be an object with url' };
      }
      const parsedItem = parseSingleRequest(rawItem as Record<string, unknown>);
      if (!parsedItem.ok) {
        return parsedItem;
      }
      items.push(parsedItem.item);
    }
    return { ok: true, items };
  }
  const single = parseSingleRequest(rawArguments);
  if (!single.ok) {
    return single;
  }
  return { ok: true, items: [single.item] };
}

function parseSingleRequest(
  record: Record<string, unknown>,
): { ok: true; item: PreparedImageRequest } | { ok: false; message: string } {
  const rawUrl = record.url;
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    return { ok: false, message: 'url is required' };
  }
  const url = safeHttpUrl(rawUrl);
  if (!url) {
    return { ok: false, message: 'url must be a valid http(s) URL' };
  }
  const rawPageUrl = record.pageUrl;
  let pageUrl: string | undefined;
  if (rawPageUrl !== undefined) {
    if (typeof rawPageUrl !== 'string' || !safeHttpUrl(rawPageUrl)) {
      return { ok: false, message: 'pageUrl must be a valid http(s) URL' };
    }
    pageUrl = safeHttpUrl(rawPageUrl);
  }
  const title = nonEmptyString(record.title);
  const caption = nonEmptyString(record.caption);
  return {
    ok: true,
    item: {
      url,
      ...(pageUrl !== undefined ? { pageUrl } : {}),
      ...(title !== undefined ? { title } : {}),
      ...(caption !== undefined ? { caption } : {}),
    },
  };
}

function firstRequestedUrl(args: Record<string, unknown>): string | undefined {
  if (typeof args.url === 'string' && args.url.trim().length > 0) {
    return args.url.trim();
  }
  if (Array.isArray(args.items) && args.items[0] && typeof args.items[0] === 'object') {
    const first = (args.items[0] as Record<string, unknown>).url;
    if (typeof first === 'string' && first.trim().length > 0) {
      return first.trim();
    }
  }
  return undefined;
}

function safeHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return undefined;
  }
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

function nonEmptyString(raw: unknown): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
