import { describe, expect, it, vi } from 'vitest';
import { createBrowserMirror } from './browser-mirror.js';
import type { BrowserFrameResult } from './browser-mirror.js';
import type { Page } from 'playwright-core';

type OnFrame = (frame: {
  data: Buffer;
  timestamp: number;
  viewportWidth: number;
  viewportHeight: number;
}) => void;

function createPage(options?: { start?: ReturnType<typeof vi.fn> }) {
  const start =
    options?.start ??
    vi.fn(async (_startOptions?: { onFrame?: OnFrame }) => {
      return { [Symbol.dispose](): void {} };
    });
  const page = {
    screencast: {
      start,
      stop: vi.fn().mockResolvedValue(undefined),
    },
    screenshot: vi.fn().mockResolvedValue(Buffer.from('jpegbytes')),
    viewportSize: vi.fn().mockReturnValue({ width: 1280, height: 800 }),
  };
  return {
    page: page as unknown as Page,
    raw: page,
    emit(frame: {
      data: Buffer;
      timestamp: number;
      viewportWidth: number;
      viewportHeight: number;
    }): void {
      const listener = start.mock.calls[0]?.[0]?.onFrame as OnFrame | undefined;
      listener?.(frame);
    },
  };
}

function createMirror(page: Page, options?: { lease?: boolean; current?: () => boolean }) {
  const events: BrowserFrameResult[] = [];
  let lease = options?.lease ?? true;
  const mirror = createBrowserMirror({
    maxDimension: 1280,
    maxFps: 4,
    getPage: async () => page,
    isCurrentPage: () => options?.current?.() ?? true,
    hasActiveMirrorLease: () => lease,
    resolveDeviceScaleFactor: async () => 2,
    onFrame: (frame) => events.push(frame),
  });
  return {
    mirror,
    events,
    setLease(next: boolean) {
      lease = next;
    },
  };
}

describe('createBrowserMirror', () => {
  it('emits CSS viewport frames from page.screencast onFrame and does not start screenshots', async () => {
    const { page, raw, emit } = createPage();
    const { mirror, events } = createMirror(page);
    await mirror.startMirrorFrames(page);

    expect(mirror.hasScreencast()).toBe(true);
    expect(raw.screencast.start).toHaveBeenCalledTimes(1);
    expect(raw.screencast.start).toHaveBeenCalledWith(
      expect.objectContaining({
        quality: 90,
        size: { width: 2560, height: 1600 },
        onFrame: expect.any(Function),
      }),
    );

    emit({
      data: Buffer.from('abc'),
      timestamp: 1,
      viewportWidth: 1024,
      viewportHeight: 768,
    });

    expect(events).toEqual([
      expect.objectContaining({
        bytes: new Uint8Array(Buffer.from('abc')),
        width: 1024,
        height: 768,
        sourceDpr: 2,
        producer: 'screencast',
      }),
    ]);

    await mirror.frameLoop.requestFrame();
    expect(raw.screenshot).not.toHaveBeenCalled();

    await mirror.startMirrorFrames(page);
    expect(raw.screencast.start).toHaveBeenCalledTimes(1);

    await mirror.stopScreencast();
    mirror.frameLoop.stop();
    expect(raw.screencast.stop).toHaveBeenCalled();
    expect(mirror.hasScreencast()).toBe(false);
  });

  it('falls back to screenshot frames when start throws and does not relaunch Chromium', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const start = vi.fn().mockRejectedValue(new Error('screencast unavailable'));
    const { page, raw } = createPage({ start });
    const { mirror, events } = createMirror(page);

    await mirror.startMirrorFrames(page);

    expect(mirror.hasScreencast()).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      '[browser] screencast failed; falling back to screenshot frames',
      'screencast unavailable',
    );

    await mirror.frameLoop.requestFrame();
    expect(raw.screenshot).toHaveBeenCalledWith({ type: 'jpeg', quality: 90 });
    expect(events.some((event) => event.producer === 'screenshot-fallback')).toBe(true);

    mirror.frameLoop.stop();
    warn.mockRestore();
  });

  it('starts screenshot fallback after a live screencast stops while the lease is held', async () => {
    const { page, raw } = createPage();
    const { mirror } = createMirror(page);
    await mirror.startMirrorFrames(page);
    expect(mirror.hasScreencast()).toBe(true);

    await mirror.stopScreencast();
    expect(mirror.hasScreencast()).toBe(false);
    expect(raw.screencast.stop).toHaveBeenCalled();

    await mirror.frameLoop.requestFrame();
    expect(raw.screenshot).toHaveBeenCalled();
    mirror.frameLoop.stop();
  });

  it('restarts screencast when the CSS viewport changes', async () => {
    const { page, raw } = createPage();
    const { mirror } = createMirror(page);
    await mirror.startMirrorFrames(page);
    expect(raw.screencast.start).toHaveBeenCalledTimes(1);

    raw.viewportSize.mockReturnValue({ width: 1024, height: 768 });
    await mirror.startMirrorFrames(page);

    expect(raw.screencast.stop).toHaveBeenCalled();
    expect(raw.screencast.start).toHaveBeenCalledTimes(2);
    expect(raw.screencast.start).toHaveBeenLastCalledWith(
      expect.objectContaining({
        quality: 90,
        size: { width: 2048, height: 1536 },
      }),
    );
    await mirror.stopScreencast();
    mirror.frameLoop.stop();
  });

  it('does not start screenshot fallback when stop releases a producer without a lease', async () => {
    const { page, raw } = createPage();
    const { mirror, setLease } = createMirror(page);
    await mirror.startMirrorFrames(page);
    setLease(false);
    await mirror.stopScreencast();
    await mirror.frameLoop.requestFrame();
    expect(raw.screenshot).not.toHaveBeenCalled();
    mirror.frameLoop.stop();
  });

  it('discards a pending old-document paint and late paints from a background tab', async () => {
    vi.useFakeTimers();
    const { page, emit } = createPage();
    let current = true;
    const { mirror, events, setLease } = createMirror(page, { current: () => current });
    try {
      await mirror.startMirrorFrames(page);
      const sample = { data: Buffer.from('initial'), timestamp: 1, viewportWidth: 1280, viewportHeight: 800 };
      emit(sample);
      emit({ ...sample, data: Buffer.from('old document') });
      mirror.clearLastFrame();
      vi.advanceTimersByTime(300);
      current = false;
      emit({ ...sample, data: Buffer.from('background') });
      expect(events).toHaveLength(1);
      expect(await mirror.replayLastFrame(page)).toBe(false);
    } finally {
      setLease(false);
      await mirror.stopScreencast();
      vi.useRealTimers();
    }
  });

  it('drops an in-flight fallback screenshot when the document changes', async () => {
    const { page, raw } = createPage();
    const { mirror, events } = createMirror(page);
    raw.screenshot.mockImplementationOnce(async () => {
      mirror.clearLastFrame();
      return Buffer.from('stale');
    });
    await mirror.frameLoop.requestFrame();
    expect(events).toHaveLength(0);
  });

  it('does not replay a stale frame if the document changes while reading DPR', async () => {
    const { page, emit } = createPage();
    const { mirror, events, setLease } = createMirror(page);
    await mirror.startMirrorFrames(page);
    emit({ data: Buffer.from('old'), timestamp: 0, viewportWidth: 1280, viewportHeight: 800 });
    const replay = mirror.replayLastFrame(page);
    mirror.clearLastFrame();
    expect(await replay).toBe(false);
    expect(events).toHaveLength(1);
    setLease(false);
    await mirror.stopScreencast();
  });

  it('replays the last screencast frame for the same static page until cleared', async () => {
    const { page, emit } = createPage();
    const { mirror, events, setLease } = createMirror(page);
    await mirror.startMirrorFrames(page);
    emit({
      data: Buffer.from('static-frame'),
      timestamp: 1,
      viewportWidth: 1280,
      viewportHeight: 800,
    });
    expect(events).toHaveLength(1);

    setLease(false);
    await mirror.stopScreencast();
    expect(await mirror.replayLastFrame(page)).toBe(false);

    setLease(true);
    await mirror.startMirrorFrames(page);
    expect(await mirror.replayLastFrame(page)).toBe(true);
    expect(events).toHaveLength(2);
    expect(events[1]?.bytes).toEqual(new Uint8Array(Buffer.from('static-frame')));

    mirror.clearLastFrame();
    expect(await mirror.replayLastFrame(page)).toBe(false);
    await mirror.stopScreencast();
    mirror.frameLoop.stop();
  });
});
