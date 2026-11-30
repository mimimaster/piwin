// @vitest-environment happy-dom
import { describe, expect, it, afterEach, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PromptContextRef, MediaAttachmentRef } from '@piwin/contracts';
import * as mediaUtils from '../media/media-utils';
import * as previewBitmap from '../media/media-preview-bitmap';
import { clearMediaAspectsForTests } from '../media/media-aspect-memory';
import { MessageAttachments } from './message-attachments';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function renderComponent(node: ReactElement): { container: HTMLElement; root: Root } {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(node);
  });
  return { container, root };
}

describe('MessageAttachments', () => {
  let root: Root | null = null;
  let container: HTMLElement | null = null;

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
    }
    container?.remove();
    root = null;
    container = null;
    clearMediaAspectsForTests();
    vi.restoreAllMocks();
  });

  it('returns null when there are no attachments and no context refs', () => {
    const rendered = renderComponent(<MessageAttachments attachments={[]} />);
    root = rendered.root;
    container = rendered.container;
    expect(container.firstChild).toBeNull();
  });

  it('renders context refs chips when contextRefs are provided', () => {
    const contextRefs: PromptContextRef[] = [
      {
        kind: 'selection',
        relativePath: 'src/integration.test.ts',
        lineStart: 10,
        lineEnd: 25,
        snapshotText: 'test code snippet',
        label: 'integration.test.ts',
      },
    ];

    const rendered = renderComponent(
      <MessageAttachments attachments={[]} contextRefs={contextRefs} role="user" />,
    );
    root = rendered.root;
    container = rendered.container;

    const refsBox = container.querySelector('[data-testid="message-context-refs"]');
    expect(refsBox).not.toBeNull();
    const chip = container.querySelector('[data-testid="transcript-att-chip"]');
    expect(chip?.getAttribute('data-att-variant')).toBe('mention');
    expect(container.textContent).toContain('@ integration.test.ts');
  });

  it('renders both context refs and media attachments together', () => {
    const contextRefs: PromptContextRef[] = [
      {
        kind: 'file',
        projectPath: '/test/proj',
        relativePath: 'src/index.ts',
        lineStart: 1,
        lineEnd: 5,
        label: 'src/index.ts',
      },
    ];

    const attachments: MediaAttachmentRef[] = [
      {
        id: 'att-1',
        kind: 'media',
        mimeType: 'image/png',
        path: '/tmp/piwin/media/session-1/screen.png',
        byteSize: 1024,
        source: 'paste',
      },
    ];

    const rendered = renderComponent(
      <MessageAttachments attachments={attachments} contextRefs={contextRefs} role="user" />,
    );
    root = rendered.root;
    container = rendered.container;

    expect(container.querySelector('[data-testid="message-context-refs"]')).not.toBeNull();
    expect(container.textContent).toContain('index.ts');
    expect(container.textContent).toContain('screen.png');
    const variants = [...container.querySelectorAll('[data-testid="transcript-att-chip"]')].map(
      (node) => node.getAttribute('data-att-variant'),
    );
    expect(variants).toContain('file');
    expect(variants).toContain('image');
    expect(container.querySelector('[data-testid="message-attachments"]')).not.toBeNull();
  });

  it('expands an image capsule downward into a media preview and collapses on second click', async () => {
    const attachments: MediaAttachmentRef[] = [
      {
        id: 'att-1',
        kind: 'media',
        mimeType: 'image/png',
        path: '/tmp/piwin/media/session-1/screen.png',
        name: 'screen.png',
        byteSize: 1024,
        source: 'paste',
      },
    ];

    const rendered = renderComponent(
      <MessageAttachments attachments={attachments} role="user" />,
    );
    root = rendered.root;
    container = rendered.container;

    const chip = container.querySelector<HTMLButtonElement>(
      '[data-testid="transcript-att-chip"][data-att-variant="image"]',
    );
    const slot = container.querySelector('[data-testid="att-image-preview-slot"]');
    expect(chip?.tagName).toBe('BUTTON');
    expect(chip?.getAttribute('aria-expanded')).toBe('false');
    expect(slot?.getAttribute('data-open')).toBe('false');
    expect(container.querySelector('[data-testid="media-preview-container"]')).toBeNull();

    await act(async () => {
      chip?.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(chip?.getAttribute('aria-expanded')).toBe('true');
    expect(slot?.getAttribute('data-open')).toBe('true');
    expect(
      container.querySelector('[data-testid="media-preview-container"]') ??
        container.querySelector('.media-preview-fallback'),
    ).not.toBeNull();

    await act(async () => {
      chip?.click();
    });
    expect(chip?.getAttribute('aria-expanded')).toBe('false');
    expect(slot?.getAttribute('data-open')).toBe('false');
    expect(
      slot?.querySelector('[data-testid="media-preview-container"], .media-preview-fallback'),
    ).not.toBeNull();
  });

  it('keeps non-image media capsules as static tags', () => {
    const attachments: MediaAttachmentRef[] = [
      {
        id: 'doc-1',
        kind: 'media',
        mimeType: 'application/pdf',
        path: '/tmp/piwin/media/session-1/notes.pdf',
        name: 'notes.pdf',
        byteSize: 2048,
        source: 'file-picker',
      },
    ];

    const rendered = renderComponent(
      <MessageAttachments attachments={attachments} role="user" />,
    );
    root = rendered.root;
    container = rendered.container;

    const chip = container.querySelector('[data-testid="transcript-att-chip"]');
    expect(chip?.tagName).toBe('SPAN');
    expect(chip?.getAttribute('aria-expanded')).toBeNull();
    expect(container.querySelector('[data-testid="att-image-preview-slot"]')).toBeNull();
  });

  it('renders 4 portrait assistant images in a 2x2 justified gallery with proportional aspect vars', async () => {
    vi.spyOn(mediaUtils, 'resolveMediaPreviewUrl').mockResolvedValue('asset://portrait.png');
    vi.spyOn(previewBitmap, 'createLimitedPreviewUrlFromHref').mockResolvedValue({
      url: 'blob:portrait-thumb',
      owned: true,
    });

    const attachments: MediaAttachmentRef[] = ['p1', 'p2', 'p3', 'p4'].map((id) => ({
      id,
      kind: 'media',
      mimeType: 'image/png',
      path: `/tmp/piwin/media/s1/${id}.png`,
      byteSize: 2048,
      width: 900,
      height: 1200,
      source: 'generated',
    }));

    const rendered = renderComponent(<MessageAttachments attachments={attachments} role="assistant" />);
    root = rendered.root;
    container = rendered.container;

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const rows = container.querySelectorAll('[data-testid="media-justified-row"]');
    const cells = container.querySelectorAll<HTMLElement>('[data-testid="media-justified-cell"]');
    expect(rows).toHaveLength(2);
    expect(cells).toHaveLength(4);
    for (const cell of cells) {
      expect(cell.style.getPropertyValue('--media-frame-aspect')).toBe('0.75');
      expect(cell.getAttribute('data-crop-hint')).toBe('none');
    }
  });

  it('updates cell aspect ratio after unsized assistant images decode on load', async () => {
    vi.spyOn(mediaUtils, 'resolveMediaPreviewUrl').mockResolvedValue('asset://unsized.png');
    vi.spyOn(previewBitmap, 'createLimitedPreviewUrlFromHref').mockResolvedValue({
      url: 'blob:unsized-thumb',
      owned: true,
    });

    const attachments: MediaAttachmentRef[] = [
      {
        id: 'unsized-1',
        kind: 'media',
        mimeType: 'image/png',
        path: '/tmp/piwin/media/s1/u1.png',
        byteSize: 2048,
        source: 'generated',
      },
      {
        id: 'unsized-2',
        kind: 'media',
        mimeType: 'image/png',
        path: '/tmp/piwin/media/s1/u2.png',
        byteSize: 2048,
        source: 'generated',
      },
    ];

    const rendered = renderComponent(<MessageAttachments attachments={attachments} role="assistant" />);
    root = rendered.root;
    container = rendered.container;

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const images = container.querySelectorAll<HTMLImageElement>('.media-preview-image');
    expect(images).toHaveLength(2);
    const firstImg = images[0];
    if (!firstImg) throw new Error('missing first image');
    Object.defineProperty(firstImg, 'naturalWidth', { configurable: true, value: 800 });
    Object.defineProperty(firstImg, 'naturalHeight', { configurable: true, value: 1200 });

    act(() => {
      firstImg.dispatchEvent(new Event('load'));
    });

    const cells = container.querySelectorAll<HTMLElement>('[data-testid="media-justified-cell"]');
    expect(Number(cells[0]?.style.getPropertyValue('--media-frame-aspect'))).toBeCloseTo(
      800 / 1200,
      4,
    );
  });

  it('places only assistant images in justified gallery and keeps non-image attachments in extras', async () => {
    vi.spyOn(mediaUtils, 'resolveMediaPreviewUrl').mockResolvedValue('asset://img.png');
    vi.spyOn(previewBitmap, 'createLimitedPreviewUrlFromHref').mockResolvedValue({
      url: 'blob:img-thumb',
      owned: true,
    });

    const attachments: ChatAttachmentMix = [
      {
        id: 'img-a',
        kind: 'media',
        mimeType: 'image/png',
        path: '/tmp/piwin/media/s1/a.png',
        byteSize: 1024,
        width: 900,
        height: 1200,
        source: 'generated',
      },
      {
        id: 'img-b',
        kind: 'media',
        mimeType: 'image/png',
        path: '/tmp/piwin/media/s1/b.png',
        byteSize: 1024,
        width: 900,
        height: 1200,
        source: 'generated',
      },
      {
        id: 'doc-1',
        kind: 'media',
        mimeType: 'application/pdf',
        path: '/tmp/piwin/media/s1/report.pdf',
        name: 'report.pdf',
        byteSize: 4096,
        source: 'file-picker',
      },
      {
        id: 'web-1',
        kind: 'web-element',
        url: 'https://example.com/form',
        selector: '#submit',
        text: 'Submit',
      },
    ];

    const rendered = renderComponent(<MessageAttachments attachments={attachments} role="assistant" />);
    root = rendered.root;
    container = rendered.container;

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const gallery = container.querySelector('[data-testid="media-justified-gallery"]');
    const extras = container.querySelector('.message-attachments-extras');
    expect(gallery?.querySelectorAll('[data-testid="media-justified-cell"]')).toHaveLength(2);
    expect(extras?.querySelector('[data-testid="media-file-card"]')).not.toBeNull();
    expect(extras?.textContent).toContain('#submit');
    expect(extras?.textContent).toContain('Submit');
  });

  it('keeps single assistant image as hero-single without justified gallery', async () => {
    vi.spyOn(mediaUtils, 'resolveMediaPreviewUrl').mockResolvedValue('asset://single.png');
    vi.spyOn(previewBitmap, 'createLimitedPreviewUrlFromHref').mockResolvedValue({
      url: 'blob:single-thumb',
      owned: true,
    });

    const attachments: MediaAttachmentRef[] = [
      {
        id: 'single-1',
        kind: 'media',
        mimeType: 'image/png',
        path: '/tmp/piwin/media/s1/single.png',
        byteSize: 1024,
        source: 'generated',
      },
    ];

    const rendered = renderComponent(<MessageAttachments attachments={attachments} role="assistant" />);
    root = rendered.root;
    container = rendered.container;

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const rootEl = container.querySelector('[data-testid="message-attachments"]');
    expect(rootEl?.classList.contains('is-hero-single')).toBe(true);
    expect(container.querySelector('[data-testid="media-justified-gallery"]')).toBeNull();
  });
});

type ChatAttachmentMix = NonNullable<React.ComponentProps<typeof MessageAttachments>['attachments']>;
