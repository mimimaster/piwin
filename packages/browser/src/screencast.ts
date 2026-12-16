/**
 * Playwright public page.screencast for the workbench mirror.
 * Frames are delivered only via start({ onFrame }); 1.61.1 does not implement
 * .on('screencastFrame'). Playwright owns CDP acks — do not also call
 * Page.startScreencast. Width/height are CSS viewport from onFrame, not JPEG
 * pixel size. Emit is capped so Chrome's ~50 fps stream does not flood Host.
 */
import type { Page } from 'playwright-core';
import { BROWSER_SCREENCAST_QUALITY } from './screencast-size.js';
import { readJpegSize } from './jpeg-size.js';

export type ScreencastFrame = {
  /** Raw JPEG bytes; base64 is a local-adapter concern (spec §4.1.2). */
  bytes: Uint8Array;
  width: number;
  height: number;
  ts: number;
  encodedWidth: number;
  encodedHeight: number;
};

export type ScreencastHandle = {
  /** A navigation must not publish a queued frame with the next document's identity. */
  discardPending(): void;
  stop(): Promise<void>;
};

const DEFAULT_MAX_FPS = 12;

type IncomingFrame = {
  data: Buffer;
  timestamp: number;
  viewportWidth: number;
  viewportHeight: number;
};

type PublicScreencast = {
  start(options: {
    onFrame: (frame: IncomingFrame) => void;
    size: { width: number; height: number };
    quality: number;
  }): Promise<unknown>;
  stop(): Promise<void>;
};

function getPublicScreencast(page: Page): PublicScreencast {
  const candidate: unknown = page.screencast;
  if (typeof candidate !== 'object' || candidate === null) {
    throw new Error('page.screencast.start is unavailable');
  }
  const screencast = candidate as { start?: unknown; stop?: unknown };
  if (typeof screencast.start !== 'function' || typeof screencast.stop !== 'function') {
    throw new Error('page.screencast.start is unavailable');
  }
  return candidate as PublicScreencast;
}

async function stopQuietly(screencast: PublicScreencast): Promise<void> {
  try {
    await screencast.stop();
  } catch {
    // Not running, or the page/context is already gone.
  }
}

export async function startScreencast(
  page: Page,
  options: {
    size: { width: number; height: number };
    emit: (frame: ScreencastFrame) => void;
    quality?: number;
    maxFps?: number;
    now?: () => number;
  },
): Promise<ScreencastHandle> {
  const screencast = getPublicScreencast(page);
  const quality = options.quality ?? BROWSER_SCREENCAST_QUALITY;
  const minIntervalMs = Math.round(1000 / (options.maxFps ?? DEFAULT_MAX_FPS));
  const now = options.now ?? Date.now;
  let stopped = false;
  let lastEmit = -Infinity;

  // Chromium reports changes, not a continuously ticking video. If the final
  // paint of a click lands within the throttle window, a leading-only throttle
  // can strand the preview forever. Hold one newest JPEG, never a frame queue.
  let trailing: IncomingFrame | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function discardPending(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    trailing = undefined;
  }

  function deliver(frame: IncomingFrame, ts: number): void {
    lastEmit = ts;
    try {
      const jpeg = new Uint8Array(frame.data);
      const encoded = readJpegSize(jpeg) ?? {
        width: options.size.width,
        height: options.size.height,
      };
      options.emit({
        bytes: jpeg,
        width: frame.viewportWidth,
        height: frame.viewportHeight,
        encodedWidth: encoded.width,
        encodedHeight: encoded.height,
        ts,
      });
    } catch {
      // Emit is best-effort. onFrame must not throw so Playwright can ack.
    }
  }

  function handleFrame(frame: IncomingFrame): void {
    if (stopped || frame.viewportWidth <= 0 || frame.viewportHeight <= 0) return;
    const ts = now();
    const remaining = minIntervalMs - (ts - lastEmit);
    if (remaining <= 0) {
      discardPending();
      deliver(frame, ts);
      return;
    }
    trailing = frame;
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      const latest = trailing;
      timer = undefined;
      trailing = undefined;
      if (!stopped && latest) deliver(latest, now());
    }, remaining);
  }

  const startOptions = {
    onFrame: handleFrame,
    size: options.size,
    quality,
  };

  try {
    await screencast.start(startOptions);
  } catch (error) {
    discardPending();
    // Client sets _started before the channel call; stop leftover then rebuild once.
    await stopQuietly(screencast);
    try {
      await screencast.start(startOptions);
    } catch {
      stopped = true;
      discardPending();
      await stopQuietly(screencast);
      throw error;
    }
  }

  return {
    discardPending,
    async stop(): Promise<void> {
      if (stopped) return;
      stopped = true;
      discardPending();
      await stopQuietly(screencast);
    },
  };
}
