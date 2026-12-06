// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkdownExternalImage } from './MarkdownExternalImage.js';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const openExternalLinkMock = vi.fn(async (_url: string) => undefined);

vi.mock('../platform/open-external-url.js', () => ({
  openExternalLink: (url: string) => openExternalLinkMock(url),
}));

describe('MarkdownExternalImage', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
    }
    container?.remove();
    container = null;
    root = null;
    openExternalLinkMock.mockClear();
  });

  it('degrades to a clickable external link pill when CSP or network blocks loading', () => {
    act(() => {
      root?.render(
        <MarkdownExternalImage
          src="https://images.example.com/chart.png"
          alt="Architecture diagram"
          locale="zh-CN"
        />,
      );
    });

    const img = container?.querySelector('img');
    expect(img).not.toBeNull();
    act(() => {
      img?.dispatchEvent(new Event('error'));
    });

    const fallback = container?.querySelector<HTMLButtonElement>(
      '[data-testid="md-external-image-fallback"]',
    );
    expect(fallback).not.toBeNull();
    expect(fallback?.textContent).toContain('Architecture diagram');
    act(() => {
      fallback?.click();
    });
    expect(openExternalLinkMock).toHaveBeenCalledWith('https://images.example.com/chart.png');
  });
});
