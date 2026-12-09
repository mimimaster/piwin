// @vitest-environment happy-dom
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { HistoryTicksDrawer } from './history-ticks-drawer';
import { formatFullTimestamp, truncateMessageText } from './history-tick-bubble';
import {
  getHistoryTickWaveScale,
  getHistoryTickWaveStyle,
  resolveCollapsedTickIndex,
} from './history-tick-geometry';
import { scrollTranscriptToMessage } from './history-anchor-jump';
import type { ChatMessageUi } from '../conversation/chat-reducer';
import type { SessionUserMessageIndexData } from '@piwin/contracts';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function getInlineTickScale(element: HTMLElement | undefined): number {
  const transform = element?.style.transform ?? '';
  const scaleText = /^scaleX\(([^)]+)\)$/.exec(transform)?.[1];
  return scaleText ? Number(scaleText) : 1;
}

describe('history-ticks-drawer helpers', () => {
  it('formats full timestamp correctly', () => {
    const formatted = formatFullTimestamp('2026-07-31T17:08:00Z');
    expect(typeof formatted).toBe('string');
    expect(formatted.length).toBeGreaterThan(0);
  });

  it('truncates long text correctly', () => {
    const shortText = 'Short message';
    const longText = 'A'.repeat(150);
    expect(truncateMessageText(shortText, 100)).toBe('Short message');
    expect(truncateMessageText(longText, 100)).toHaveLength(103);
    expect(truncateMessageText(longText, 100).slice(-3)).toBe('...');
  });

  it('keeps the wave profile symmetric and easing out from the hovered tick', () => {
    expect(getHistoryTickWaveScale(0)).toBeCloseTo(24 / 8);
    expect(getHistoryTickWaveScale(1)).toBeCloseTo(17 / 8);
    expect(getHistoryTickWaveScale(2)).toBeCloseTo(12.5 / 8);
    expect(getHistoryTickWaveScale(3)).toBeCloseTo(9.5 / 8);
    expect(getHistoryTickWaveScale(4)).toBe(1);
    expect(getHistoryTickWaveScale(5)).toBe(1);
    expect(getHistoryTickWaveScale(Number.POSITIVE_INFINITY)).toBe(1);
    expect(getHistoryTickWaveScale(-1)).toBeCloseTo(17 / 8);

    // Each step shrinks less than the one before: a soft lens, not a ramp.
    const steps = [0, 1, 2].map(
      (distance) => getHistoryTickWaveScale(distance) - getHistoryTickWaveScale(distance + 1),
    );
    expect(steps[0]).toBeGreaterThan(steps[1] ?? 0);
    expect(steps[1]).toBeGreaterThan(steps[2] ?? 0);
  });

  it('weights the wave peak without shifting the tick column', () => {
    const peak = getHistoryTickWaveStyle(0);
    expect(peak?.opacity).toBe(0.75);
    expect(peak?.height).toBe('2px');
    expect(peak?.marginBlock).toBe('-0.5px');
    const edge = getHistoryTickWaveStyle(3);
    expect(edge?.height).toBeUndefined();
    expect(getHistoryTickWaveStyle(4)).toBeUndefined();
    expect(getHistoryTickWaveStyle(null)).toBeUndefined();
  });

  it('maps rail pointer Y to the nearest tick index, including gaps', () => {
    // padding-top 8 + tick 0 center 0.5 → clientY ≈ railTop + 8.5
    expect(
      resolveCollapsedTickIndex({
        clientY: 108.5,
        railTop: 100,
        railScrollTop: 0,
        tickCount: 3,
      }),
    ).toBe(0);

    // Midway into the 10px gap toward tick 1 (step = 11).
    expect(
      resolveCollapsedTickIndex({
        clientY: 100 + 8 + 0.5 + 11 * 0.6,
        railTop: 100,
        railScrollTop: 0,
        tickCount: 3,
      }),
    ).toBe(1);

    expect(
      resolveCollapsedTickIndex({
        clientY: 0,
        railTop: 100,
        railScrollTop: 0,
        tickCount: 0,
      }),
    ).toBeNull();
  });
});

describe('HistoryTicksDrawer component', () => {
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
    if (container && container.parentNode) {
      container.parentNode.removeChild(container);
    }
    container = null;
    root = null;
  });

  const sampleMessages: ChatMessageUi[] = [
    {
      id: 'msg-user-1',
      role: 'user',
      text: '内置的浏览器有优化的方案吗',
      thinking: '',
      tools: [],
      attachments: [],
      status: 'done',
      createdAt: '2026-07-31T17:03:00Z',
    },
    {
      id: 'msg-assistant-1',
      role: 'assistant',
      text: 'Here is the response...',
      thinking: '',
      tools: [],
      attachments: [],
      status: 'done',
      createdAt: '2026-07-31T17:04:00Z',
    },
    {
      id: 'msg-user-2',
      role: 'user',
      text: '第二条用户消息',
      thinking: '',
      tools: [],
      attachments: [],
      status: 'done',
      createdAt: '2026-07-31T17:27:00Z',
    },
  ];

  it('folds ticks into thick cluster bars that fit a short rail, tints marked turns, and jumps to any member', () => {
    const anchors = Array.from({ length: 12 }, (_, ordinal) => ({
      messageId: `turn-${ordinal}`,
      ordinal,
      createdAt: '2026-10-01T00:00:00Z',
      preview: `request ${ordinal}`,
      spanStartOrdinal: ordinal,
      spanEndOrdinal: ordinal,
      ...(ordinal === 4 ? { marks: ['artifact' as const] } : {}),
      ...(ordinal === 5 ? { marks: ['error' as const] } : {}),
    }));
    const onJumpToAnchor = vi.fn().mockResolvedValue(undefined);
    // 50px of rail holds 3 thick cluster bars (4px height + 10px gap).
    const clientHeight = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains('history-ticks-drawer') ? 50 : 0;
      });
    act(() => {
      root?.render(
        <HistoryTicksDrawer
          locale="zh-CN"
          onJumpToAnchor={onJumpToAnchor}
          historyIndex={{
            sessionId: 'session-dense',
            revision: 'rev-1',
            totalUserMessages: 12,
            mode: 'exact',
            anchors,
            anchorBytes: 0,
          }}
        />,
      );
    });
    clientHeight.mockRestore();

    const ticks = Array.from(container?.querySelectorAll<HTMLElement>('.border-tick-line') ?? []);
    expect(ticks.map((tick) => tick.dataset.testid)).toEqual([
      'history-tick-cluster-0-9',
      'history-tick-turn-10',
      'history-tick-turn-11',
    ]);
    expect(ticks[0]?.dataset.tier).toBe('cluster');
    expect(ticks[0]?.dataset.mark).toBe('error');
    expect(ticks[0]?.dataset.tickCount).toBe('10');
    expect(ticks[1]?.dataset.tier).toBe('fine');
    expect(ticks[1]?.dataset.mark).toBeUndefined();
    const drawer = container?.querySelector('[data-testid="history-ticks-drawer"]');
    expect(drawer?.getAttribute('data-history-segmented')).toBe('true');

    act(() => {
      ticks[0]?.focus();
    });
    expect(document.querySelector('.history-bubble-position')?.textContent).toBe('1–10 / 12');
    expect(document.querySelector('[data-testid="history-bubble-marks"]')?.textContent).toBe(
      '出错 · Artifact',
    );
    // Clicking any individual member inside the popover jumps straight to that turn.
    const turn6Button = document.querySelector<HTMLButtonElement>(
      '[data-testid="history-cluster-item-5"]',
    );
    expect(turn6Button).not.toBeNull();
    act(() => {
      turn6Button?.click();
    });
    expect(onJumpToAnchor).toHaveBeenCalledWith(anchors[5]);
  });

  it('folds the first 20 turns of a 35-turn session into an L1 thick bar with an interactive 20-turn popover', () => {
    const anchors = Array.from({ length: 35 }, (_, ordinal) => ({
      messageId: `turn-${ordinal}`,
      ordinal,
      createdAt: '2026-10-01T08:15:00Z',
      preview: `第 ${ordinal + 1} 轮提问内容`,
      spanStartOrdinal: ordinal,
      spanEndOrdinal: ordinal,
      ...(ordinal === 6 ? { marks: ['branch' as const] } : {}),
    }));
    const onJumpToAnchor = vi.fn().mockResolvedValue(undefined);
    const clientHeight = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains('history-ticks-drawer') ? 600 : 0;
      });
    act(() => {
      root?.render(
        <HistoryTicksDrawer
          locale="zh-CN"
          onJumpToAnchor={onJumpToAnchor}
          historyIndex={{
            sessionId: 'session-35',
            revision: 'rev-35',
            totalUserMessages: 35,
            mode: 'exact',
            anchors,
            anchorBytes: 0,
          }}
        />,
      );
    });
    clientHeight.mockRestore();

    const ticks = Array.from(container?.querySelectorAll<HTMLElement>('.border-tick-line') ?? []);
    expect(ticks).toHaveLength(16);
    expect(ticks[0]?.dataset.tier).toBe('cluster');
    expect(ticks[0]?.classList.contains('is-cluster')).toBe(true);
    expect(ticks[0]?.dataset.tickCount).toBe('20');
    expect(ticks[1]?.dataset.tier).toBe('fine');
    expect(ticks[1]?.classList.contains('has-tier-gap')).toBe(true);

    const rail = container?.querySelector<HTMLElement>('[data-testid="history-drawer-handle"]');
    if (rail) {
      vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({
        top: 100,
        left: 970,
        right: 1000,
        bottom: 500,
        width: 30,
        height: 400,
        x: 970,
        y: 100,
        toJSON: () => ({}),
      } as DOMRect);
    }

    // Hover the thick L1 bar: popover lists all 20 specific turns.
    act(() => {
      rail?.dispatchEvent(
        new window.MouseEvent('mousemove', { bubbles: true, cancelable: true, clientY: 110 }),
      );
    });
    const listItems = document.querySelectorAll('[data-testid^="history-cluster-item-"]');
    expect(listItems).toHaveLength(20);
    expect(listItems[6]?.textContent).toContain('#7');
    expect(listItems[6]?.textContent).toContain('第 7 轮提问内容');

    // Scrolling inside the popover list does NOT dismiss it.
    const list = document.querySelector<HTMLElement>('[data-testid="history-cluster-list"]');
    act(() => {
      list?.dispatchEvent(new window.Event('scroll', { bubbles: false }));
    });
    expect(document.querySelector('[data-testid="history-message-bubble"]')).not.toBeNull();

    // Clicking turn #7 jumps directly to turn-6 and dismisses the popover.
    act(() => {
      (listItems[6] as HTMLElement).click();
    });
    expect(onJumpToAnchor).toHaveBeenCalledWith(anchors[6]);
    expect(document.querySelector('[data-testid="history-message-bubble"]')).toBeNull();
  });

  it('keeps the cluster popover open across the hover bridge and supports pinning + Escape close', () => {
    vi.useFakeTimers();
    try {
      const anchors = Array.from({ length: 35 }, (_, ordinal) => ({
        messageId: `turn-${ordinal}`,
        ordinal,
        createdAt: '2026-10-01T08:15:00Z',
        preview: `turn ${ordinal + 1}`,
        spanStartOrdinal: ordinal,
        spanEndOrdinal: ordinal,
      }));
      const clientHeight = vi
        .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
        .mockImplementation(function (this: HTMLElement) {
          return this.classList.contains('history-ticks-drawer') ? 600 : 0;
        });
      act(() => {
        root?.render(
          <HistoryTicksDrawer
            locale="zh-CN"
            historyIndex={{
              sessionId: 'session-bridge',
              revision: 'rev-1',
              totalUserMessages: 35,
              mode: 'exact',
              anchors,
              anchorBytes: 0,
            }}
          />,
        );
      });
      clientHeight.mockRestore();

      const rail = container?.querySelector<HTMLElement>('[data-testid="history-drawer-handle"]');
      if (rail) {
        vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({
          top: 100,
          left: 970,
          right: 1000,
          bottom: 500,
          width: 30,
          height: 400,
          x: 970,
          y: 100,
          toJSON: () => ({}),
        } as DOMRect);
      }

      act(() => {
        rail?.dispatchEvent(
          new window.MouseEvent('mousemove', { bubbles: true, cancelable: true, clientY: 110 }),
        );
      });
      const popover = document.querySelector<HTMLElement>('[data-testid="history-message-bubble"]');
      expect(popover).not.toBeNull();

      // Leave the rail and enter the popover within the hover-bridge grace delay.
      act(() => {
        rail?.dispatchEvent(new window.MouseEvent('mouseleave', { bubbles: false }));
        vi.advanceTimersByTime(60);
        popover?.dispatchEvent(new window.MouseEvent('mouseenter', { bubbles: false }));
        vi.advanceTimersByTime(300);
      });
      expect(document.querySelector('[data-testid="history-message-bubble"]')).not.toBeNull();

      // Pin by clicking the thick bar, then close via Escape.
      const clusterTick = container?.querySelector<HTMLElement>(
        '[data-testid="history-tick-cluster-0-19"]',
      );
      act(() => {
        clusterTick?.click();
      });
      expect(
        document
          .querySelector('[data-testid="history-message-bubble"]')
          ?.getAttribute('data-cluster-pinned'),
      ).toBe('true');

      act(() => {
        window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
      });
      expect(document.querySelector('[data-testid="history-message-bubble"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('promotes 500-turn sessions to L2 super bars with 20-turn sub-tabs and lazy-loads exact ranges', async () => {
    // 100 sampled anchors covering 500 turns (5 turns per sampled anchor).
    const sampledAnchors = Array.from({ length: 100 }, (_, i) => ({
      messageId: `turn-${i * 5}`,
      ordinal: i * 5,
      createdAt: '2026-10-01T08:15:00Z',
      preview: `sampled ${i * 5}`,
      spanStartOrdinal: i * 5,
      spanEndOrdinal: i * 5 + 4,
    }));
    const onLoadRange = vi.fn(
      async ({ startOrdinal, endOrdinal }: { startOrdinal: number; endOrdinal: number }) =>
        Array.from({ length: endOrdinal - startOrdinal + 1 }, (_, offset) => {
          const ordinal = startOrdinal + offset;
          return {
            messageId: `exact-turn-${ordinal}`,
            ordinal,
            createdAt: '2026-10-01T08:15:00Z',
            preview: `exact message ${ordinal + 1}`,
            spanStartOrdinal: ordinal,
            spanEndOrdinal: ordinal,
          };
        }),
    );
    const onJumpToAnchor = vi.fn().mockResolvedValue(undefined);
    const clientHeight = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains('history-ticks-drawer') ? 400 : 0;
      });
    await act(async () => {
      root?.render(
        <HistoryTicksDrawer
          locale="zh-CN"
          onJumpToAnchor={onJumpToAnchor}
          onLoadRange={onLoadRange}
          historyIndex={{
            sessionId: 'session-500',
            revision: 'rev-500',
            totalUserMessages: 500,
            mode: 'sampled',
            anchors: sampledAnchors,
            anchorBytes: 0,
          }}
        />,
      );
      await Promise.resolve();
    });
    clientHeight.mockRestore();

    const superTick = container?.querySelector<HTMLElement>('[data-tier="super"]');
    expect(superTick).not.toBeNull();

    // Open the L2 super bar: displays 20-turn sub-tabs and lazy-loads [0, 19].
    await act(async () => {
      superTick?.click();
      await Promise.resolve();
    });
    expect(onLoadRange).toHaveBeenCalledWith({ startOrdinal: 0, endOrdinal: 19 });
    const subtabs = document.querySelectorAll('[data-testid^="history-cluster-subtab-"]');
    expect(subtabs.length).toBeGreaterThanOrEqual(5);
    expect(document.querySelectorAll('[data-testid^="history-cluster-item-"]')).toHaveLength(20);

    // Switch to the second 20-turn sub-tab (21–40): lazy-loads [20, 39] and jumps to #25.
    await act(async () => {
      (subtabs[1] as HTMLElement).click();
      await Promise.resolve();
    });
    expect(onLoadRange).toHaveBeenCalledWith({ startOrdinal: 20, endOrdinal: 39 });
    const turn25Button = document.querySelector<HTMLButtonElement>(
      '[data-testid="history-cluster-item-24"]',
    );
    expect(turn25Button?.textContent).toContain('#25');
    act(() => {
      turn25Button?.click();
    });
    expect(onJumpToAnchor).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: 'exact-turn-24', ordinal: 24 }),
    );
  });

  it('returns null when there are no user messages', () => {
    act(() => {
      root?.render(<HistoryTicksDrawer messages={[]} />);
    });
    expect(container?.querySelector('.history-ticks-drawer')).toBeNull();
  });

  it('transitions from an empty session to messages without changing hook order', () => {
    act(() => {
      root?.render(<HistoryTicksDrawer messages={[]} />);
    });

    act(() => {
      root?.render(<HistoryTicksDrawer messages={sampleMessages} />);
    });

    expect(container?.querySelector('.history-ticks-drawer')).not.toBeNull();
    expect(container?.querySelectorAll('.border-tick-line').length).toBe(2);
    const rail = container?.querySelector('[data-testid="history-drawer-handle"]') as HTMLElement;
    expect(rail.style.getPropertyValue('--history-tick-gap')).toBe('10px');
    expect(rail.style.getPropertyValue('--history-tick-pad-y')).toBe('8px');
  });

  it('renders the Host index instead of assistant rows and exposes the global position', () => {
    const historyIndex: SessionUserMessageIndexData = {
      sessionId: 'session-indexed',
      revision: 'rev-1',
      totalUserMessages: 240,
      mode: 'sampled',
      anchors: [
        {
          messageId: 'msg-user-120',
          ordinal: 119,
          createdAt: '2026-07-31T17:03:00Z',
          preview: 'indexed request',
          spanStartOrdinal: 112,
          spanEndOrdinal: 127,
        },
      ],
      anchorBytes: 180,
    };
    act(() => {
      root?.render(<HistoryTicksDrawer messages={[]} historyIndex={historyIndex} />);
    });

    expect(container?.querySelectorAll('.border-tick-line').length).toBe(1);
    const drawer = container?.querySelector('[data-testid="history-ticks-drawer"]');
    expect(drawer?.getAttribute('data-history-index-mode')).toBe('sampled');
    expect(drawer?.getAttribute('data-history-total-user-messages')).toBe('240');

    const rail = container?.querySelector('[data-testid="history-drawer-handle"]');
    if (rail instanceof HTMLElement) {
      vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({
        top: 100,
        left: 970,
        right: 1000,
        bottom: 200,
        width: 30,
        height: 100,
        x: 970,
        y: 100,
        toJSON: () => ({}),
      } as DOMRect);
    }
    act(() => {
      rail?.dispatchEvent(
        new window.MouseEvent('mousemove', {
          bubbles: true,
          cancelable: true,
          clientY: 108.5,
        }),
      );
    });
    expect(document.querySelector('.history-bubble-position')?.textContent).toBe(
      '113–128 / 240',
    );
  });

  it('asks the Host for a window when an indexed anchor is not resident', async () => {
    const historyIndex: SessionUserMessageIndexData = {
      sessionId: 'session-indexed',
      revision: 'rev-1',
      totalUserMessages: 80,
      mode: 'exact',
      anchors: [
        {
          messageId: 'remote-user-1',
          ordinal: 0,
          createdAt: '2026-07-31T17:03:00Z',
          preview: 'remote request',
          spanStartOrdinal: 0,
          spanEndOrdinal: 0,
        },
      ],
      anchorBytes: 120,
    };
    const onJumpToAnchor = vi.fn().mockResolvedValue(undefined);
    act(() => {
      root?.render(
        <HistoryTicksDrawer historyIndex={historyIndex} onJumpToAnchor={onJumpToAnchor} />,
      );
    });
    const tick = container?.querySelector('[data-testid="history-tick-remote-user-1"]');
    await act(async () => {
      tick?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(onJumpToAnchor).toHaveBeenCalledWith(historyIndex.anchors[0]);
  });

  it('does not ask the Host when the indexed message is already in the transcript', () => {
    const historyIndex: SessionUserMessageIndexData = {
      sessionId: 'session-indexed',
      revision: 'rev-1',
      totalUserMessages: 2,
      mode: 'exact',
      anchors: [
        {
          messageId: 'msg-user-1',
          ordinal: 0,
          createdAt: '2026-07-31T17:03:00Z',
          preview: 'resident request',
          spanStartOrdinal: 0,
          spanEndOrdinal: 0,
        },
      ],
      anchorBytes: 80,
    };
    const onJumpToAnchor = vi.fn().mockResolvedValue(undefined);
    const targetElement = document.createElement('div');
    targetElement.id = 'msg-msg-user-1';
    targetElement.scrollIntoView = vi.fn();
    document.body.appendChild(targetElement);

    act(() => {
      root?.render(
        <HistoryTicksDrawer historyIndex={historyIndex} onJumpToAnchor={onJumpToAnchor} />,
      );
    });
    const tick = container?.querySelector('[data-testid="history-tick-msg-user-1"]');
    act(() => {
      tick?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    });

    expect(onJumpToAnchor).not.toHaveBeenCalled();
    expect(targetElement.scrollIntoView).toHaveBeenCalledWith({
      behavior: 'auto',
      block: 'center',
    });
    document.body.removeChild(targetElement);
  });

  it('shows the corresponding user message when a collapsed tick is hovered', () => {
    act(() => {
      root?.render(<HistoryTicksDrawer messages={sampleMessages} />);
    });

    const firstTick = container?.querySelector('[data-testid="history-tick-msg-user-1"]');
    const rail = container?.querySelector('[data-testid="history-drawer-handle"]');
    expect(firstTick).not.toBeNull();
    expect(rail).not.toBeNull();

    if (rail instanceof HTMLElement) {
      vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({
        top: 100,
        left: 970,
        right: 1000,
        bottom: 200,
        width: 30,
        height: 100,
        x: 970,
        y: 100,
        toJSON: () => ({}),
      } as DOMRect);
    }

    act(() => {
      rail?.dispatchEvent(
        new window.MouseEvent('mousemove', {
          bubbles: true,
          cancelable: true,
          clientY: 108.5,
        }),
      );
    });

    // Portaled to document.body so fixed coords are viewport-relative (not
    // rebased by chat-column backdrop-filter containing blocks).
    const bubble = document.querySelector('[data-testid="history-message-bubble"]');
    expect(bubble).not.toBeNull();
    expect(bubble?.parentElement).toBe(document.body);
    expect(container?.contains(bubble)).toBe(false);
    // Right-edge rail: bubble edge = rail.right(1000) - wave max(24) - gap(8)
    // = 968, so CSS right = viewport(1024) - 968 = 56 — tight to the tick tip.
    expect((bubble as HTMLElement).style.right).toBe(`${window.innerWidth - 968}px`);
    expect(bubble?.querySelector('.history-bubble-text')?.textContent).toBe(
      '内置的浏览器有优化的方案吗',
    );
    expect(firstTick?.classList.contains('is-hovered')).toBe(true);
  });

  it('applies the wave to nearby ticks while sweeping across the rail', async () => {
    const firstMessage = sampleMessages[0];
    if (!firstMessage) {
      throw new Error('Expected a sample message');
    }

    const waveMessages: ChatMessageUi[] = Array.from({ length: 11 }, (_, index) => ({
      ...firstMessage,
      id: `wave-user-${index}`,
      text: `Wave message ${index}`,
    }));

    act(() => {
      root?.render(<HistoryTicksDrawer messages={waveMessages} />);
    });

    const rail = container?.querySelector('[data-testid="history-drawer-handle"]');
    const tickElements = container?.querySelectorAll<HTMLElement>('.border-tick-line');
    expect(rail).not.toBeNull();
    expect(tickElements?.length).toBe(11);

    if (rail instanceof HTMLElement) {
      vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({
        top: 0,
        left: 970,
        right: 1000,
        bottom: 100,
        width: 30,
        height: 100,
        x: 970,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect);
    }

    await act(async () => {
      rail?.dispatchEvent(
        new window.MouseEvent('mousemove', {
          bubbles: true,
          cancelable: true,
          // Between the fifth and sixth ticks; the nearest (sixth) tick stays the peak.
          clientY: 58,
        }),
      );

      await new Promise<void>((resolve) => {
        if (typeof window.requestAnimationFrame === 'function') {
          window.requestAnimationFrame(() => resolve());
        } else {
          resolve();
        }
      });
    });

    expect(getInlineTickScale(tickElements?.[0])).toBe(1);
    expect(getInlineTickScale(tickElements?.[1])).toBe(1);
    expect(getInlineTickScale(tickElements?.[2])).toBeCloseTo(9.5 / 8);
    expect(getInlineTickScale(tickElements?.[3])).toBeCloseTo(12.5 / 8);
    expect(getInlineTickScale(tickElements?.[4])).toBeCloseTo(17 / 8);
    expect(getInlineTickScale(tickElements?.[5])).toBeCloseTo(24 / 8);
    expect(getInlineTickScale(tickElements?.[6])).toBeCloseTo(17 / 8);
    expect(getInlineTickScale(tickElements?.[7])).toBeCloseTo(12.5 / 8);
    expect(getInlineTickScale(tickElements?.[8])).toBeCloseTo(9.5 / 8);
    expect(getInlineTickScale(tickElements?.[9])).toBe(1);
    expect(getInlineTickScale(tickElements?.[10])).toBe(1);
    // Peak is the previewed tick; shoulders take the mid tone; rest stays quiet.
    expect(tickElements?.[5]?.classList.contains('is-hovered')).toBe(true);
    expect(tickElements?.[4]?.classList.contains('is-in-wave')).toBe(true);
    expect(tickElements?.[8]?.classList.contains('is-in-wave')).toBe(true);
    expect(tickElements?.[0]?.classList.contains('is-in-wave')).toBe(false);
    // Opacity follows the same wave: full ink at the peak, fading outward.
    expect(tickElements?.[5]?.style.opacity).toBe('0.75');
    expect(Number(tickElements?.[4]?.style.opacity)).toBeLessThan(1);
    expect(Number(tickElements?.[3]?.style.opacity)).toBeLessThan(
      Number(tickElements?.[4]?.style.opacity),
    );
    expect(tickElements?.[0]?.style.opacity).toBe('');
  });

  it('switches the bubble to the next user message without moving the rail', () => {
    act(() => {
      root?.render(<HistoryTicksDrawer messages={sampleMessages} />);
    });

    const firstTick = container?.querySelector('[data-testid="history-tick-msg-user-1"]');
    const secondTick = container?.querySelector('[data-testid="history-tick-msg-user-2"]');
    const rail = container?.querySelector('[data-testid="history-drawer-handle"]');

    if (rail instanceof HTMLElement) {
      vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({
        top: 0,
        left: 970,
        right: 1000,
        bottom: 100,
        width: 30,
        height: 100,
        x: 970,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect);
    }

    act(() => {
      rail?.dispatchEvent(
        new window.MouseEvent('mousemove', {
          bubbles: true,
          cancelable: true,
          clientY: 8.5,
        }),
      );
      rail?.dispatchEvent(
        new window.MouseEvent('mousemove', {
          bubbles: true,
          cancelable: true,
          clientY: 19.5,
        }),
      );
    });

    expect(document.querySelector('.history-bubble-text')?.textContent).toBe('第二条用户消息');
    expect(firstTick?.classList.contains('is-hovered')).toBe(false);
    expect(secondTick?.classList.contains('is-hovered')).toBe(true);
  });

  it('clears the preview bubble when the pointer leaves the rail', () => {
    act(() => {
      root?.render(<HistoryTicksDrawer messages={sampleMessages} />);
    });

    const rail = container?.querySelector('[data-testid="history-drawer-handle"]');
    const drawer = container?.querySelector('[data-testid="history-ticks-drawer"]');

    if (rail instanceof HTMLElement) {
      vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({
        top: 0,
        left: 970,
        right: 1000,
        bottom: 100,
        width: 30,
        height: 100,
        x: 970,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect);
    }

    act(() => {
      rail?.dispatchEvent(
        new window.MouseEvent('mousemove', {
          bubbles: true,
          cancelable: true,
          clientY: 8.5,
        }),
      );
    });
    expect(document.querySelector('[data-testid="history-message-bubble"]')).not.toBeNull();

    act(() => {
      drawer?.dispatchEvent(
        new window.MouseEvent('mouseout', {
          bubbles: true,
          cancelable: true,
          relatedTarget: document.body,
        }),
      );
    });

    expect(document.querySelector('[data-testid="history-message-bubble"]')).toBeNull();
  });

  it('jumps directly to the historical message when a tick is clicked', () => {
    const targetElement = document.createElement('div');
    targetElement.id = 'msg-msg-user-1';
    targetElement.scrollIntoView = vi.fn();
    document.body.appendChild(targetElement);

    act(() => {
      root?.render(<HistoryTicksDrawer messages={sampleMessages} />);
    });

    const firstTick = container?.querySelector('[data-testid="history-tick-msg-user-1"]');
    act(() => {
      firstTick?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    });

    expect(targetElement.scrollIntoView).toHaveBeenCalledWith({
      behavior: 'auto',
      block: 'center',
    });
    document.body.removeChild(targetElement);
  });

  it('jumps when the rail is clicked in the gap between ticks', () => {
    const targetElement = document.createElement('div');
    targetElement.id = 'msg-msg-user-2';
    targetElement.scrollIntoView = vi.fn();
    document.body.appendChild(targetElement);

    act(() => {
      root?.render(<HistoryTicksDrawer messages={sampleMessages} />);
    });

    const rail = container?.querySelector('[data-testid="history-drawer-handle"]');
    expect(rail).not.toBeNull();

    if (rail instanceof HTMLElement) {
      vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({
        top: 0,
        left: 970,
        right: 1000,
        bottom: 100,
        width: 30,
        height: 100,
        x: 970,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect);
    }

    act(() => {
      // clientY near the second tick center (padding 8 + step 11 → ~19.5).
      rail?.dispatchEvent(
        new window.MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          clientY: 19.5,
        }),
      );
    });

    expect(targetElement.scrollIntoView).toHaveBeenCalledWith({
      behavior: 'auto',
      block: 'center',
    });
    document.body.removeChild(targetElement);
  });

  it('scrolls the chat-stream container when jumping to a message anchor', () => {
    const stream = document.createElement('div');
    stream.className = 'chat-stream';
    Object.defineProperty(stream, 'scrollTop', { value: 0, writable: true });
    stream.scrollTo = vi.fn();
    stream.getBoundingClientRect = () =>
      ({
        top: 0,
        left: 0,
        right: 400,
        bottom: 400,
        width: 400,
        height: 400,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    const targetElement = document.createElement('div');
    targetElement.id = 'msg-msg-user-1';
    targetElement.getBoundingClientRect = () =>
      ({
        top: 800,
        left: 0,
        right: 100,
        bottom: 900,
        width: 100,
        height: 100,
        x: 0,
        y: 800,
        toJSON: () => ({}),
      }) as DOMRect;
    stream.appendChild(targetElement);
    document.body.appendChild(stream);

    expect(scrollTranscriptToMessage('msg-user-1')).toBe(true);
    expect(stream.scrollTo).toHaveBeenCalledWith({
      top: 650,
      behavior: 'auto',
    });

    document.body.removeChild(stream);
  });

  it('jumps directly to the historical message with keyboard activation', () => {
    const targetElement = document.createElement('div');
    targetElement.id = 'msg-msg-user-2';
    targetElement.scrollIntoView = vi.fn();
    document.body.appendChild(targetElement);

    act(() => {
      root?.render(<HistoryTicksDrawer messages={sampleMessages} />);
    });

    const secondTick = container?.querySelector('[data-testid="history-tick-msg-user-2"]');
    act(() => {
      secondTick?.dispatchEvent(
        new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
    });

    expect(targetElement.scrollIntoView).toHaveBeenCalledWith({
      behavior: 'auto',
      block: 'center',
    });
    document.body.removeChild(targetElement);
  });
});
