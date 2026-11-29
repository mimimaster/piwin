import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultWebConfig,
  type HostToolExecutionContext,
  type MediaAttachmentRef,
} from '@piwin/contracts';
import { createDefaultPiwinConfig } from './config-store.js';
import type { SecretResolver } from './secret-resolver.js';
import { buildSessionHostTools } from './tools/build-session-host-tools.js';

vi.mock('node:dns/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:dns/promises')>();
  return {
    ...actual,
    lookup: vi.fn(async (hostname: string) => {
      if (hostname === 'example.com' || hostname === 'cdn.example.com') {
        return [{ address: '93.184.216.34', family: 4 }];
      }
      return actual.lookup(hostname, { all: true, verbatim: true });
    }),
  };
});

const PNG_MAGIC_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
const JPEG_MAGIC_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

describe('web_image_search -> web_image host pipeline acceptance', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('composes tools via buildSessionHostTools, searches through devin page-extract fallback, and persists attributed media', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-web-img-accept-'));
    vi.stubGlobal(
      'fetch',
      (async (input: unknown, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('duckduckgo.com')) {
          return new Response('Too Many Requests', { status: 429 });
        }
        if (url.includes('GetWebSearchResults')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            metadata?: { apiKey?: string };
          };
          expect(body.metadata?.apiKey).toBe('devin-session-token$acceptance');
          return new Response(
            JSON.stringify({
              results: [
                {
                  title: 'Blackwell Architecture',
                  url: 'https://example.com/blackwell',
                  snippet: 'NVIDIA Blackwell details',
                },
                {
                  title: 'Rubin Roadmap',
                  url: 'https://example.com/rubin',
                  snippet: 'Next gen',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'https://example.com/blackwell') {
          return new Response(
            '<html><head><title>Blackwell Architecture</title><meta property="og:image" content="https://cdn.example.com/blackwell.png" /></head><body>ok</body></html>',
            { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
          );
        }
        if (url === 'https://example.com/rubin') {
          return new Response(
            '<html><head><title>Rubin Roadmap</title></head><body><img src="https://cdn.example.com/rubin.jpg" alt="Rubin die" /></body></html>',
            { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
          );
        }
        if (url === 'https://cdn.example.com/blackwell.png') {
          return new Response(PNG_MAGIC_BYTES, {
            status: 200,
            headers: { 'Content-Type': 'image/png' },
          });
        }
        if (url === 'https://cdn.example.com/rubin.jpg') {
          return new Response(JPEG_MAGIC_BYTES, {
            status: 200,
            headers: { 'Content-Type': 'image/jpeg' },
          });
        }
        return new Response('not found', { status: 404 });
      }) as typeof fetch,
    );

    try {
      const tools = await buildSessionHostTools({
        sessionId: 'session-accept-1',
        piwinRoot: rootDir,
        config: {
          ...createDefaultPiwinConfig(),
          web: {
            ...createDefaultWebConfig(),
            searchRoutePolicy: 'native-first',
            searchSources: [
              { id: 'devin', kind: 'devin', enabled: true, apiKeyRef: 'oauth:devin' },
            ],
          },
        },
        secretResolver: {
          readSecretByRef: async (ref: string) =>
            ref === 'oauth:devin' ? 'devin-session-token$acceptance' : null,
        } as unknown as SecretResolver,
      });

      const imageSearchTool = tools.find((tool) => tool.descriptor.name === 'web_image_search');
      const webImageTool = tools.find((tool) => tool.descriptor.name === 'web_image');
      expect(imageSearchTool).toBeDefined();
      expect(webImageTool).toBeDefined();
      expect(imageSearchTool?.permissionSpec.action).toBe('network:web_search');
      expect(webImageTool?.permissionSpec.action).toBe('network:web_fetch');

      const searchContext: HostToolExecutionContext = {
        sessionId: 'session-accept-1',
        runtimeGenerationId: 'gen-1',
        runId: 'run-1',
        toolName: 'web_image_search',
      };
      const searchPrep = await imageSearchTool!.prepareArgs?.(
        { query: '  NVIDIA Blackwell  ', limit: 4 },
        searchContext,
        new AbortController().signal,
      );
      expect(searchPrep?.ok).toBe(true);
      const searchResult = await imageSearchTool!.execute(
        searchPrep && searchPrep.ok ? searchPrep.arguments : { query: 'NVIDIA Blackwell', limit: 4 },
        new AbortController().signal,
        searchContext,
      );
      expect(searchResult.ok).toBe(true);
      if (!searchResult.ok) return;

      const parsedSearch = JSON.parse(searchResult.output) as {
        hits: Array<{ imageUrl: string; pageUrl?: string; title?: string; source?: string }>;
      };
      expect(parsedSearch.hits.length).toBeGreaterThanOrEqual(2);
      expect(parsedSearch.hits.every((hit) => hit.source === 'devin:page-image')).toBe(true);
      const attempts = (searchResult.details as { attempts?: Array<{ sourceId: string; ok: boolean }> })
        ?.attempts;
      expect(attempts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ sourceId: 'duckduckgo-images', ok: false }),
          expect.objectContaining({ sourceId: 'page-extract-fallback', ok: true }),
        ]),
      );

      const fetchContext: HostToolExecutionContext = {
        ...searchContext,
        toolName: 'web_image',
      };
      const batchItems = parsedSearch.hits.slice(0, 2).map((hit) => ({
        url: hit.imageUrl,
        ...(hit.pageUrl ? { pageUrl: hit.pageUrl } : {}),
        ...(hit.title ? { title: hit.title } : {}),
      }));
      const imagePrep = await webImageTool!.prepareArgs?.(
        { items: batchItems },
        fetchContext,
        new AbortController().signal,
      );
      expect(imagePrep?.ok).toBe(true);
      const imageResult = await webImageTool!.execute(
        imagePrep && imagePrep.ok ? imagePrep.arguments : { items: batchItems },
        new AbortController().signal,
        fetchContext,
      );
      expect(imageResult.ok).toBe(true);
      if (!imageResult.ok) return;

      const attachments = imageResult.details?.attachments as MediaAttachmentRef[];
      expect(attachments).toHaveLength(2);
      expect(attachments[0]?.sourceUrl).toBe('https://example.com/blackwell');
      expect(attachments[0]?.sourceTitle).toBe('Blackwell Architecture');
      expect(attachments[1]?.sourceUrl).toBe('https://example.com/rubin');
      expect(attachments[1]?.sourceTitle).toBe('Rubin Roadmap');

      expect(imageResult.output).toContain('piwin-media://<mediaId>');
      expect(imageResult.output).toContain('data-piwin-media="<mediaId>"');

      const firstSaved = new Uint8Array(await readFile(attachments[0]!.path));
      const secondSaved = new Uint8Array(await readFile(attachments[1]!.path));
      expect(firstSaved).toEqual(PNG_MAGIC_BYTES);
      expect(secondSaved).toEqual(JPEG_MAGIC_BYTES);
    } finally {
      await rm(rootDir, { recursive: true, force: true });
    }
  });
});
