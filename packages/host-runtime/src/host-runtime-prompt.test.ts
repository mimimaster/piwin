import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { HostPush } from '@piwin/contracts';
import { buildModelPromptInput } from './host-runtime-prompt.js';
import type { HostRuntimeKernel } from './host-runtime-kernel.js';
import { getPiwinMediaDir, getPiwinRoot } from './paths.js';
import { loadPromptImages } from './prompt-images.js';

function kernel(piwinRoot: string): HostRuntimeKernel {
  return {
    options: { piwinRoot },
    push: (_message: HostPush) => undefined,
  } as unknown as HostRuntimeKernel;
}

describe('buildModelPromptInput', () => {
  it('reads a markdown attachment as text and does not leave it as a native image', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-md-attachment-'));
    const mediaRoot = getPiwinMediaDir(getPiwinRoot(rootDir));
    await mkdir(mediaRoot, { recursive: true });
    const mdPath = join(mediaRoot, 'candy-game.md');
    await writeFile(mdPath, '# Candy Game\n\nMatch three tiles to score.\n', 'utf8');

    const prepared = await buildModelPromptInput(kernel(rootDir), {
      text: '开始解题',
      attachments: [
        {
          id: 'md1',
          kind: 'media',
          path: mdPath,
          mimeType: 'text/markdown',
          name: 'candy-game.md',
          contentKind: 'text',
          byteSize: 48,
          source: 'file-picker',
        },
      ],
    });

    expect(prepared.attachments).toBeUndefined();
    expect(prepared.text).toContain('开始解题');
    expect(prepared.text).toContain('[attached file: candy-game.md]');
    expect(prepared.text).toContain('Match three tiles to score.');
    expect(await loadPromptImages(prepared.attachments)).toEqual([]);
  });

  it('still extracts markdown when the browser reports octet-stream', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-md-octet-'));
    const mediaRoot = getPiwinMediaDir(getPiwinRoot(rootDir));
    await mkdir(mediaRoot, { recursive: true });
    const mdPath = join(mediaRoot, 'candy-game.md');
    await writeFile(mdPath, 'level: 1\n', 'utf8');

    const prepared = await buildModelPromptInput(kernel(rootDir), {
      text: 'read this',
      attachments: [
        {
          id: 'md2',
          kind: 'media',
          path: mdPath,
          mimeType: 'application/octet-stream',
          name: 'candy-game.md',
          byteSize: 9,
          source: 'file-picker',
        },
      ],
    });

    expect(prepared.attachments).toBeUndefined();
    expect(prepared.text).toContain('level: 1');
  });

  it('injects a local file path reference for saved binary attachments like .doc and .zip', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-bin-attachment-'));
    const mediaRoot = getPiwinMediaDir(getPiwinRoot(rootDir));
    await mkdir(mediaRoot, { recursive: true });
    const zipPath = join(mediaRoot, 'bundle.zip');
    await writeFile(zipPath, new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]));
    const docPath = join(mediaRoot, 'spec.doc');
    await writeFile(docPath, new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1]));

    const prepared = await buildModelPromptInput(kernel(rootDir), {
      text: '帮我分析这两个文件',
      attachments: [
        {
          id: 'zip1',
          kind: 'media',
          path: zipPath,
          mimeType: 'application/zip',
          name: 'bundle.zip',
          contentKind: 'document',
          byteSize: 6,
          source: 'drop',
        },
        {
          id: 'doc1',
          kind: 'media',
          path: docPath,
          mimeType: 'application/msword',
          name: 'spec.doc',
          contentKind: 'document',
          byteSize: 6,
          source: 'drop',
        },
      ],
    });

    expect(prepared.attachments).toBeUndefined();
    expect(prepared.text).toContain('帮我分析这两个文件');
    expect(prepared.text).toContain('[attached file: bundle.zip]');
    expect(prepared.text).toContain(`path: ${zipPath}`);
    expect(prepared.text).toContain('mime: application/zip');
    expect(prepared.text).toContain('[attached file: spec.doc]');
    expect(prepared.text).toContain(`path: ${docPath}`);
    expect(prepared.text).toContain('mime: application/msword');
    expect(await loadPromptImages(prepared.attachments)).toEqual([]);
  });
});
