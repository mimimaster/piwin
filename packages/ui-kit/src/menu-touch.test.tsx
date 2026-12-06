// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContextMenu, ContextMenuItem } from './menu.js';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe('ContextMenuItem touch pointer guard', () => {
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
  });

  it('does not fire onSelect on touch pointerdown so scrolling long menus does not misfire', () => {
    const onSelect = vi.fn();
    act(() => {
      root?.render(
        <ContextMenu
          content={
            <ContextMenuItem testId="ctx-copy" onSelect={onSelect}>
              Copy
            </ContextMenuItem>
          }
        >
          <div data-testid="ctx-trigger">Trigger</div>
        </ContextMenu>,
      );
    });

    const trigger = document.querySelector<HTMLElement>('[data-testid="ctx-trigger"]');
    expect(trigger).not.toBeNull();
    act(() => {
      trigger?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });

    const item = document.querySelector<HTMLElement>('[data-testid="ctx-copy"]');
    expect(item).not.toBeNull();

    act(() => {
      item?.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          button: 0,
          pointerType: 'touch',
        }),
      );
    });
    expect(onSelect).not.toHaveBeenCalled();

    act(() => {
      item?.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          button: 0,
          pointerType: 'mouse',
        }),
      );
    });
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});
