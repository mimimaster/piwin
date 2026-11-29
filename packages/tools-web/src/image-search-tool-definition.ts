import type {
  HostToolRegistration,
  ImageSearchAspect,
  ImageSearchSafeSearch,
  WebConfig,
} from '@piwin/contracts';
import type { FetchHostResolver } from './fetch-transport.js';
import { webImageSearchWithDiagnostics } from './image-search.js';
import type { WebSearchModelDelegate } from './model-search-delegate.js';
import type { WebRuntimeCredentials } from './runtime-credentials.js';

const VALID_SAFE_SEARCH = new Set<ImageSearchSafeSearch>(['off', 'moderate', 'strict']);
const VALID_ASPECT = new Set<ImageSearchAspect>(['any', 'wide', 'tall', 'square']);

export function createWebImageSearchToolDefinition(options: {
  config?: Partial<WebConfig> | undefined;
  credentials?: WebRuntimeCredentials | undefined;
  delegate?: WebSearchModelDelegate | undefined;
  resolveHostAddresses?: FetchHostResolver | undefined;
}): HostToolRegistration {
  return {
    descriptor: {
      name: 'web_image_search',
      description:
        'Search the live web for images. Returns candidate images (imageUrl, pageUrl, title, description, dimensions) without downloading them. Review the candidates and call web_image with the best 1–4 image URLs to attach/display them to the user.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Image search query' },
          limit: {
            type: 'number',
            description: 'Maximum candidate images to return (1–10, default 6)',
          },
          safeSearch: {
            type: 'string',
            enum: ['off', 'moderate', 'strict'],
            description: 'Safe search filter level',
          },
          aspect: {
            type: 'string',
            enum: ['any', 'wide', 'tall', 'square'],
            description: 'Preferred image aspect ratio',
          },
        },
        required: ['query'],
      },
    },
    family: 'web-search',
    permissionSpec: {
      action: 'network:web_search',
      risk: 'network',
      rememberable: true,
      subjectBuilder: () => ({ kind: 'web-search' }),
    },
    prepareArgs: (rawArguments, _context, signal) => {
      if (signal.aborted) {
        return {
          ok: false,
          result: { ok: false, code: 'aborted', message: 'tool preparation aborted' },
        };
      }
      if (typeof rawArguments.query !== 'string' || rawArguments.query.trim().length === 0) {
        return {
          ok: false,
          result: { ok: false, code: 'invalid-input', message: 'query is required' },
        };
      }
      const prepared: Record<string, unknown> = {
        ...rawArguments,
        query: rawArguments.query.trim(),
      };
      if (rawArguments.limit !== undefined) {
        if (typeof rawArguments.limit !== 'number' || !Number.isFinite(rawArguments.limit)) {
          return {
            ok: false,
            result: { ok: false, code: 'invalid-input', message: 'limit must be a number' },
          };
        }
        prepared.limit = Math.min(Math.max(Math.floor(rawArguments.limit), 1), 10);
      }
      if (rawArguments.safeSearch !== undefined) {
        if (
          typeof rawArguments.safeSearch !== 'string' ||
          !VALID_SAFE_SEARCH.has(rawArguments.safeSearch as ImageSearchSafeSearch)
        ) {
          return {
            ok: false,
            result: {
              ok: false,
              code: 'invalid-input',
              message: 'safeSearch must be off, moderate, or strict',
            },
          };
        }
      }
      if (rawArguments.aspect !== undefined) {
        if (
          typeof rawArguments.aspect !== 'string' ||
          !VALID_ASPECT.has(rawArguments.aspect as ImageSearchAspect)
        ) {
          return {
            ok: false,
            result: {
              ok: false,
              code: 'invalid-input',
              message: 'aspect must be any, wide, tall, or square',
            },
          };
        }
      }
      return { ok: true, arguments: prepared };
    },
    async execute(args, signal) {
      const query = String(args.query ?? '');
      const limit = typeof args.limit === 'number' ? args.limit : undefined;
      const safeSearch =
        typeof args.safeSearch === 'string'
          ? (args.safeSearch as ImageSearchSafeSearch)
          : undefined;
      const aspect =
        typeof args.aspect === 'string' ? (args.aspect as ImageSearchAspect) : undefined;
      const { result, diagnostics } = await webImageSearchWithDiagnostics(
        query,
        options.config,
        {
          signal,
          ...(limit !== undefined ? { limit } : {}),
          ...(safeSearch !== undefined ? { safeSearch } : {}),
          ...(aspect !== undefined ? { aspect } : {}),
          ...(options.resolveHostAddresses
            ? { resolveHostAddresses: options.resolveHostAddresses }
            : {}),
        },
        options.credentials ?? {},
        options.delegate,
      );
      return {
        ok: true,
        output: JSON.stringify(result, null, 2),
        details: diagnostics,
      };
    },
  };
}
