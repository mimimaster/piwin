import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isSafeRemoteCommand } from './remote-command-validation.js';
import { rememberRemoteMediaAsset, resolveRemoteCommand } from './remote-media-refs.js';

describe('remote-media-refs', () => {
  it('remembers media paths from session/resume and media/list responses', async () => {
    const store = new Map<string, string>();
    rememberRemoteMediaAsset(
      store,
      { type: 'session/resume', sessionId: 'sess-1' },
      {
        type: 'response',
        command: 'session/resume',
        success: true,
        data: {
          sessionId: 'sess-1',
          messages: [
            {
              id: 'm1',
              role: 'user',
              text: 'hi',
              attachments: [
                {
                  id: 'asset-resume',
                  kind: 'media',
                  path: '/Users/me/.piwin/media/sess-1/asset-resume.jpg',
                  mimeType: 'image/jpeg',
                  byteSize: 100,
                  source: 'paste',
                },
              ],
            },
          ],
        },
      },
    );
    rememberRemoteMediaAsset(
      store,
      { type: 'media/list', input: { kind: 'image' } },
      {
        type: 'response',
        command: 'media/list',
        success: true,
        data: {
          items: [
            {
              assetId: 'asset-lib',
              sessionId: 'sess-2',
              absolutePath: '/Users/me/.piwin/media/sess-2/asset-lib.png',
            },
          ],
        },
      },
    );

    const resolved = await resolveRemoteCommand(
      {
        type: 'session/prompt',
        sessionId: 'sess-1',
        input: {
          text: 'remix',
          attachments: [
            {
              id: 'asset-resume',
              kind: 'media',
              path: 'remote-asset:asset-resume',
              mimeType: 'image/jpeg',
              byteSize: 100,
              source: 'paste',
            },
            {
              id: 'asset-lib',
              kind: 'media',
              path: 'remote-asset:asset-lib',
              mimeType: 'image/png',
              byteSize: 200,
              source: 'generated',
            },
          ],
        },
      },
      store,
    );
    if (resolved.type !== 'session/prompt') throw new Error('expected session/prompt');
    expect(resolved.input.attachments?.[0]).toMatchObject({
      path: '/Users/me/.piwin/media/sess-1/asset-resume.jpg',
    });
    expect(resolved.input.attachments?.[1]).toMatchObject({
      path: '/Users/me/.piwin/media/sess-2/asset-lib.png',
    });
  });

  it('recovers remote-asset refs from disk after a Host restart', async () => {
    const root = await mkdtemp(join(tmpdir(), 'piwin-remote-refs-'));
    const sessionDir = join(root, 'media', 'sess-restart');
    await mkdir(sessionDir, { recursive: true });
    const filePath = join(sessionDir, 'asset-disk.jpg');
    await writeFile(filePath, new Uint8Array([0xff, 0xd8, 0xff]));
    await writeFile(join(sessionDir, 'asset-disk.thumb.384.webp'), new Uint8Array([0x52, 0x49]));
    await writeFile(join(sessionDir, 'asset-disk.json'), '{}');

    const store = new Map<string, string>();
    const resolved = await resolveRemoteCommand(
      {
        type: 'session/prompt',
        sessionId: 'sess-restart',
        input: {
          text: 're-send',
          attachments: [
            {
              id: 'asset-disk',
              kind: 'media',
              path: 'remote-asset:asset-disk',
              mimeType: 'image/jpeg',
              byteSize: 3,
              source: 'paste',
            },
          ],
        },
      },
      store,
      { piwinRoot: root },
    );
    if (resolved.type !== 'session/prompt') throw new Error('expected session/prompt');
    expect(resolved.input.attachments?.[0]).toMatchObject({
      path: await realpath(filePath),
    });
    expect(store.get('asset-disk')).toBe(await realpath(filePath));
  });

  it('validates offset and length bounds on remote media/read commands', () => {
    expect(
      isSafeRemoteCommand({
        type: 'media/read',
        input: { sessionId: 'sess-1', assetId: 'asset-1', offset: 0, length: 384 * 1024 },
      }),
    ).toBe(true);
    expect(
      isSafeRemoteCommand({
        type: 'media/read',
        input: { sessionId: 'sess-1', assetId: 'asset-1', offset: -1, length: 1024 },
      }),
    ).toBe(false);
    expect(
      isSafeRemoteCommand({
        type: 'media/read',
        input: { sessionId: 'sess-1', assetId: 'asset-1', offset: 0, length: 0 },
      }),
    ).toBe(false);
    expect(
      isSafeRemoteCommand({
        type: 'media/read',
        input: { sessionId: 'sess-1', assetId: 'asset-1', offset: 0, length: 16 * 1024 * 1024 },
      }),
    ).toBe(false);
  });
});
