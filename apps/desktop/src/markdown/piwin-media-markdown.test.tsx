// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { MediaAttachmentRef } from '@piwin/contracts';
import * as mediaUtils from '../media/media-utils';
import * as previewBitmap from '../media/media-preview-bitmap';
import { TurnMediaAttachmentsProvider } from '../media/turn-media-context';
import { MarkdownView } from './MarkdownView';
import { extractInlinePiwinMediaIds, parsePiwinMediaId } from './piwin-media-markdown';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe('piwin-media-markdown helpers', () => {
  it('parses valid piwin-media:// ids and rejects traversal or unsafe schemes', () => {
    expect(parsePiwinMediaId('piwin-media://asset_1-a.png')).toBe('asset_1-a.png');
    expect(parsePiwinMediaId('piwin-media://../secret')).toBeUndefined();
    expect(parsePiwinMediaId('piwin-media://a/b')).toBeUndefined();
    expect(parsePiwinMediaId('piwin-media://a?x=1')).toBeUndefined();
    expect(parsePiwinMediaId('https://example.com/a.png')).toBeUndefined();
    expect(parsePiwinMediaId('javascript:alert(1)')).toBeUndefined();
  });

  it('extracts inline media ids while ignoring fenced and inline code spans', () => {
    const markdown = [
      'Here is one: ![Nebula](piwin-media://media-1)',
      'With title: ![Chart](piwin-media://media-2 "Title")',
      'Inline code `![Ignored](piwin-media://media-3)` should not match.',
      '```markdown',
      '![Also ignored](piwin-media://media-4)',
      '```',
    ].join('\n');
    expect([...extractInlinePiwinMediaIds(markdown)]).toEqual(['media-1', 'media-2']);
  });
});

describe('MarkdownView inline piwin-media rendering', () => {
  let container: HTMLElement;
  let root: Root;
  let previousActEnvironment: boolean | undefined;

  beforeEach(() => {
    previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    vi.restoreAllMocks();
  });

  it('preserves piwin-media:// through Streamdown sanitize/harden and renders InlineSessionMediaImage', async () => {
    const resolveSpy = vi
      .spyOn(mediaUtils, 'resolveMediaPreviewUrl')
      .mockResolvedValue('asset://nebula.png');
    const limitSpy = vi
      .spyOn(previewBitmap, 'createLimitedPreviewUrlFromHref')
      .mockResolvedValue({ url: 'blob:inline-thumb', owned: true });

    const attachments: MediaAttachmentRef[] = [
      {
        id: 'media-1',
        kind: 'media',
        path: '/tmp/piwin/media/s1/nebula.png',
        mimeType: 'image/png',
        byteSize: 1024,
        source: 'generated',
        sourceUrl: 'https://example.com/nebula-page',
        sourceTitle: 'NASA Nebula',
      },
    ];

    await act(async () => {
      root.render(
        <MarkdownView
          text={'Look at this:\n\n![Carina Nebula](piwin-media://media-1)'}
          mediaAttachments={attachments}
          locale="en"
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const figure = container.querySelector<HTMLElement>('[data-testid="md-inline-media"]');
    expect(figure).not.toBeNull();
    expect(figure?.getAttribute('data-piwin-media-id')).toBe('media-1');
    expect(container.querySelector('.media-preview-toolbar')).toBeNull();
    expect(container.querySelector('.media-inline-footer-caption')?.textContent).toBe(
      'Carina Nebula',
    );
    expect(container.querySelector('[data-testid="media-preview-source"]')?.textContent).toContain(
      'example.com',
    );
    expect(container.querySelectorAll('.media-inline-action-btn')).toHaveLength(2);
    expect(resolveSpy).toHaveBeenCalledWith('/tmp/piwin/media/s1/nebula.png');
    expect(limitSpy).toHaveBeenCalled();
  });

  it('resolves cross-step source attribution from TurnMediaAttachmentsProvider and grids consecutive images', async () => {
    vi.spyOn(mediaUtils, 'resolveMediaPreviewUrl').mockResolvedValue('asset://nebula.png');
    vi.spyOn(previewBitmap, 'createLimitedPreviewUrlFromHref').mockResolvedValue({
      url: 'blob:inline-thumb',
      owned: true,
    });

    const attachmentsById = new Map<string, MediaAttachmentRef>([
      [
        'media-a',
        {
          id: 'media-a',
          kind: 'media',
          path: '/tmp/piwin/media/s1/a.png',
          mimeType: 'image/png',
          byteSize: 1024,
          source: 'generated',
          sourceUrl: 'https://www.nvidia.com/blackwell',
          sourceTitle: 'NVIDIA Blackwell',
        },
      ],
      [
        'media-b',
        {
          id: 'media-b',
          kind: 'media',
          path: '/tmp/piwin/media/s1/b.png',
          mimeType: 'image/png',
          byteSize: 1024,
          source: 'generated',
          sourceUrl: 'https://nvidianews.nvidia.com/gb200',
          sourceTitle: 'GB200 News',
        },
      ],
    ]);

    await act(async () => {
      root.render(
        <TurnMediaAttachmentsProvider
          attachmentsById={attachmentsById}
          inlineMediaIds={new Set(['media-a', 'media-b'])}
        >
          <MarkdownView
            text={'![Blackwell Die](piwin-media://media-a) ![GB200](piwin-media://media-b)'}
            mediaAttachments={[]}
            locale="en"
          />
        </TurnMediaAttachmentsProvider>,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('.md-inline-media-grid')).not.toBeNull();
    expect(container.querySelectorAll('[data-testid="media-justified-row"]')).toHaveLength(1);
    const sources = Array.from(
      container.querySelectorAll('[data-testid="media-preview-source"]'),
    ).map((el) => el.textContent);
    expect(sources[0]).toContain('nvidia.com');
    expect(sources[1]).toContain('nvidianews.nvidia.com');
  });

  it('lays out 4 inline portrait piwin-media images in 2x2 justified rows using attachment dimensions', async () => {
    vi.spyOn(mediaUtils, 'resolveMediaPreviewUrl').mockResolvedValue('asset://portrait.png');
    vi.spyOn(previewBitmap, 'createLimitedPreviewUrlFromHref').mockResolvedValue({
      url: 'blob:inline-thumb',
      owned: true,
    });

    const attachmentsById = new Map<string, MediaAttachmentRef>(
      ['m1', 'm2', 'm3', 'm4'].map((id) => [
        id,
        {
          id,
          kind: 'media',
          path: `/tmp/piwin/media/s1/${id}.png`,
          mimeType: 'image/png',
          byteSize: 1024,
          width: 900,
          height: 1200,
          source: 'generated',
        },
      ]),
    );

    await act(async () => {
      root.render(
        <TurnMediaAttachmentsProvider
          attachmentsById={attachmentsById}
          inlineMediaIds={new Set(['m1', 'm2', 'm3', 'm4'])}
        >
          <MarkdownView
            text={[
              '![One](piwin-media://m1)',
              '![Two](piwin-media://m2)',
              '![Three](piwin-media://m3)',
              '![Four](piwin-media://m4)',
            ].join(' ')}
            mediaAttachments={[]}
            locale="en"
          />
        </TurnMediaAttachmentsProvider>,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('.md-inline-media-grid')).not.toBeNull();
    expect(container.querySelectorAll('[data-testid="media-justified-row"]')).toHaveLength(2);
    const cells = container.querySelectorAll<HTMLElement>('[data-testid="media-justified-cell"]');
    expect(cells).toHaveLength(4);
    for (const cell of cells) {
      expect(cell.style.getPropertyValue('--media-frame-aspect')).toBe('0.75');
    }
  });

  it('keeps prose visible and marks mixed inline multi-image paragraphs as is-mixed-inline', async () => {
    vi.spyOn(mediaUtils, 'resolveMediaPreviewUrl').mockResolvedValue('asset://mixed.png');
    vi.spyOn(previewBitmap, 'createLimitedPreviewUrlFromHref').mockResolvedValue({
      url: 'blob:inline-thumb',
      owned: true,
    });

    const attachments: MediaAttachmentRef[] = [
      {
        id: 'media-a',
        kind: 'media',
        path: '/tmp/piwin/media/s1/a.png',
        mimeType: 'image/png',
        byteSize: 1024,
        source: 'generated',
      },
      {
        id: 'media-b',
        kind: 'media',
        path: '/tmp/piwin/media/s1/b.png',
        mimeType: 'image/png',
        byteSize: 1024,
        source: 'generated',
      },
    ];

    await act(async () => {
      root.render(
        <MarkdownView
          text={'Compare ![A](piwin-media://media-a) and ![B](piwin-media://media-b)'}
          mediaAttachments={attachments}
          locale="en"
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const grid = container.querySelector('.md-inline-media-grid');
    expect(grid?.classList.contains('is-mixed-inline')).toBe(true);
    expect(grid?.textContent).toContain('Compare');
    expect(container.querySelector('[data-testid="media-justified-row"]')).toBeNull();
  });
});
