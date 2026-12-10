import { describe, expect, it } from 'vitest';
import {
  isTranscriptMediaPreviewable,
  transcriptAttFromContextRef,
  transcriptAttFromMedia,
} from './transcript-att-chip';

describe('transcriptAttFromContextRef', () => {
  it('renders a file ref as a file capsule', () => {
    expect(
      transcriptAttFromContextRef({
        kind: 'file',
        projectPath: '/p',
        relativePath: 'apps/desktop/src/composer-dock.test.tsx',
        label: 'composer-dock.test.tsx',
      }),
    ).toEqual({ variant: 'file', text: 'composer-dock.test.tsx' });
  });

  it('renders a selection as an @ mention capsule', () => {
    expect(
      transcriptAttFromContextRef({
        kind: 'selection',
        relativePath: 'docs/AGENTS.md',
        snapshotText: '§3.3',
        label: 'AGENTS.md §3.3',
      }),
    ).toEqual({ variant: 'mention', text: '@ AGENTS.md §3.3' });
  });

  it('uses the selection label when there is no path', () => {
    expect(
      transcriptAttFromContextRef({
        kind: 'selection',
        snapshotText: 'visible title',
        label: '导出 Markdown 报告',
      }),
    ).toEqual({ variant: 'mention', text: '@ 导出 Markdown 报告' });
  });
});

describe('transcriptAttFromMedia', () => {
  it('renders a media attachment as an image capsule', () => {
    expect(
      transcriptAttFromMedia({
        id: 'a1',
        kind: 'media',
        mimeType: 'image/png',
        path: '/tmp/piwin/media/截图 2026-09-03.png',
        name: '截图 2026-09-03.png',
        byteSize: 12,
        source: 'paste',
      }),
    ).toEqual({ variant: 'image', text: '截图 2026-09-03.png' });
  });

  it('replaces opaque remote-asset refs with a readable format label when name is absent', () => {
    expect(
      transcriptAttFromMedia({
        id: '34a0e473-3890-445b-b71b-c54f3c259843',
        kind: 'media',
        mimeType: 'image/jpeg',
        path: 'remote-asset:34a0e473-3890-445b-b71b-c54f3c259843',
        byteSize: 1200,
        source: 'paste',
      }),
    ).toEqual({ variant: 'image', text: 'JPEG image' });
  });

  it('renders non-image media attachments (doc, zip, pdf) as file capsules with their filename', () => {
    expect(
      transcriptAttFromMedia({
        id: 'd1',
        kind: 'media',
        mimeType: 'application/msword',
        contentKind: 'document',
        path: '/tmp/piwin/media/s1/abc.doc',
        name: '需求说明书.doc',
        byteSize: 4096,
        source: 'drop',
      }),
    ).toEqual({ variant: 'file', text: '需求说明书.doc' });

    expect(
      transcriptAttFromMedia({
        id: 'z1',
        kind: 'media',
        mimeType: 'application/zip',
        contentKind: 'document',
        path: '/tmp/piwin/media/s1/def.zip',
        name: 'release-bundle.zip',
        byteSize: 8192,
        source: 'drop',
      }),
    ).toEqual({ variant: 'file', text: 'release-bundle.zip' });
  });
});

describe('isTranscriptMediaPreviewable', () => {
  it('allows images and videos, not documents', () => {
    expect(
      isTranscriptMediaPreviewable({
        id: 'a1',
        kind: 'media',
        mimeType: 'image/png',
        path: '/tmp/a.png',
        byteSize: 12,
        source: 'paste',
      }),
    ).toBe(true);
    expect(
      isTranscriptMediaPreviewable({
        id: 'a2',
        kind: 'media',
        mimeType: 'video/mp4',
        path: '/tmp/a.mp4',
        byteSize: 12,
        source: 'generated',
      }),
    ).toBe(true);
    expect(
      isTranscriptMediaPreviewable({
        id: 'a3',
        kind: 'media',
        mimeType: 'application/pdf',
        path: '/tmp/a.pdf',
        byteSize: 12,
        source: 'file-picker',
      }),
    ).toBe(false);
  });
});
