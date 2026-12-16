/**
 * Single-producer workbench mirror: public page.screencast with screenshot
 * frame-loop fallback. Does not own Chromium lifetime. A live screencast must
 * not run frameLoop; producer stop/failure degrades to screenshots without
 * relaunching the browser.
 */
import type { Page } from 'playwright-core';
import type { BrowserFrameProducer } from '@piwin/contracts';
import { createFrameLoop, type FrameLoop } from './frames.js';
import { startScreencast, type ScreencastHandle } from './screencast.js';
import {
  BROWSER_SCREENCAST_QUALITY,
  BROWSER_SCREENSHOT_QUALITY,
  resolveBrowserScreencastFps,
  resolveBrowserScreencastSize,
  type BrowserScreencastSize,
} from './screencast-size.js';
import { readJpegSize } from './jpeg-size.js';

/**
 * One captured frame as the mirror produced it. Identity, payload shape and
 * delivery are the session's concern (spec §4.1.2).
 */
export type BrowserFrameResult = {
  bytes: Uint8Array;
  width: number;
  height: number;
  encodedWidth: number;
  encodedHeight: number;
  sourceDpr: number;
  quality: number;
  producer: BrowserFrameProducer;
};

export type BrowserMirrorDeps = {
  maxDimension: number;
  maxFps: number;
  getPage: () => Promise<Page>;
  isCurrentPage: (page: Page) => boolean;
  hasActiveMirrorLease: () => boolean;
  resolveDeviceScaleFactor: (page: Page) => Promise<number>;
  screencastQuality?: number;
  /** Single delivery path for both producers. */
  onFrame: (frame: BrowserFrameResult) => void;
};

export type BrowserMirror = {
  frameLoop: FrameLoop;
  hasScreencast(): boolean;
  startMirrorFrames(activePage: Page): Promise<void>;
  stopScreencast(): Promise<void>;
  replayLastFrame(activePage: Page): Promise<boolean>;
  clearLastFrame(): void;
};

function sameScreencastSize(left: BrowserScreencastSize, right: BrowserScreencastSize): boolean {
  return left.width === right.width && left.height === right.height;
}

export function createBrowserMirror(deps: BrowserMirrorDeps): BrowserMirror {
  let screencastHandle: ScreencastHandle | undefined;
  let livePage: Page | undefined;
  let documentEpoch = 0;
  let liveSize: BrowserScreencastSize | undefined;
  let liveDpr: number | undefined;
  let lastScreencastFrame:
    | { page: Page; size: BrowserScreencastSize; dpr: number; frame: BrowserFrameResult }
    | undefined;

  function wantsFallbackFrames(): boolean {
    return screencastHandle === undefined && deps.hasActiveMirrorLease();
  }

  async function clearScreencastHandle(): Promise<void> {
    const handle = screencastHandle;
    screencastHandle = undefined;
    livePage = undefined;
    liveSize = undefined;
    liveDpr = undefined;
    if (handle !== undefined) await handle.stop();
  }

  function startScreenshotFallback(): void {
    if (wantsFallbackFrames()) frameLoop.start();
  }

  async function stopScreencast(): Promise<void> {
    await clearScreencastHandle();
    // Producer gone while the workbench still wants frames: degrade in place.
    // Callers that already released the lease (panel stop) will not restart.
    startScreenshotFallback();
  }

  const frameLoop: FrameLoop = createFrameLoop({
    capture: async () => {
      const activePage = await deps.getPage();
      const epoch = documentEpoch;
      const buffer = await activePage.screenshot({
        type: 'jpeg',
        quality: BROWSER_SCREENSHOT_QUALITY,
      });
      const viewport = activePage.viewportSize() ?? {
        width: deps.maxDimension,
        height: deps.maxDimension,
      };
      const sourceDpr = await deps.resolveDeviceScaleFactor(activePage);
      if (epoch !== documentEpoch || !deps.isCurrentPage(activePage)) return undefined;
      const bytes = new Uint8Array(buffer);
      const encoded = readJpegSize(bytes) ?? {
        width: viewport.width,
        height: viewport.height,
      };
      return {
        bytes,
        width: viewport.width,
        height: viewport.height,
        encodedWidth: encoded.width,
        encodedHeight: encoded.height,
        sourceDpr,
      };
    },
    // HostRuntime keeps one event subscriber for the service lifetime so tool
    // state can still be forwarded. That subscriber must not itself keep the
    // frame timer or Chromium alive while the desktop panel is closed.
    // A live screencast is the sole producer — screenshot capture is skipped.
    hasSubscriber: () => wantsFallbackFrames(),
    intervalMs: Math.round(1000 / deps.maxFps),
    emit: (frame) => {
      deps.onFrame({
        bytes: frame.bytes,
        width: frame.width,
        height: frame.height,
        encodedWidth: frame.encodedWidth,
        encodedHeight: frame.encodedHeight,
        sourceDpr: frame.sourceDpr,
        quality: BROWSER_SCREENSHOT_QUALITY,
        producer: 'screenshot-fallback',
      });
    },
  });

  async function startMirrorFrames(activePage: Page): Promise<void> {
    const viewport = activePage.viewportSize() ?? {
      width: deps.maxDimension,
      height: deps.maxDimension,
    };
    const deviceScaleFactor = await deps.resolveDeviceScaleFactor(activePage);
    const size = resolveBrowserScreencastSize({
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor,
    });
    if (!size) return;
    if (
      screencastHandle !== undefined &&
      livePage === activePage &&
      liveSize &&
      sameScreencastSize(liveSize, size) &&
      liveDpr === deviceScaleFactor
    ) {
      frameLoop.stop();
      return;
    }
    if (
      lastScreencastFrame !== undefined &&
      (lastScreencastFrame.page !== activePage ||
        !sameScreencastSize(lastScreencastFrame.size, size) ||
        lastScreencastFrame.dpr !== deviceScaleFactor)
    ) {
      lastScreencastFrame = undefined;
    }
    if (screencastHandle !== undefined) {
      await clearScreencastHandle();
    }
    frameLoop.stop();
    try {
      const maxFps = resolveBrowserScreencastFps(size.width * size.height, deps.maxFps);
      const screencastQuality = deps.screencastQuality ?? BROWSER_SCREENCAST_QUALITY;
      screencastHandle = await startScreencast(activePage, {
        size,
        quality: screencastQuality,
        maxFps,
        emit: (frame) => {
          if (!deps.hasActiveMirrorLease() || !deps.isCurrentPage(activePage)) return;
          const result: BrowserFrameResult = {
            bytes: frame.bytes,
            width: frame.width,
            height: frame.height,
            encodedWidth: frame.encodedWidth,
            encodedHeight: frame.encodedHeight,
            sourceDpr: deviceScaleFactor,
            quality: screencastQuality,
            producer: 'screencast',
          };
          lastScreencastFrame = { page: activePage, size, dpr: deviceScaleFactor, frame: result };
          deps.onFrame(result);
        },
      });
      livePage = activePage;
      liveSize = size;
      liveDpr = deviceScaleFactor;
    } catch (error) {
      screencastHandle = undefined;
      livePage = undefined;
      liveSize = undefined;
      liveDpr = undefined;
      console.warn(
        '[browser] screencast failed; falling back to screenshot frames',
        error instanceof Error ? error.message : error,
      );
      startScreenshotFallback();
    }
  }

  async function replayLastFrame(activePage: Page): Promise<boolean> {
    const cached = lastScreencastFrame;
    if (!deps.hasActiveMirrorLease() || cached?.page !== activePage) return false;
    const viewport = activePage.viewportSize() ?? {
      width: deps.maxDimension,
      height: deps.maxDimension,
    };
    const deviceScaleFactor = await deps.resolveDeviceScaleFactor(activePage);
    const size = resolveBrowserScreencastSize({
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor,
    });
    if (
      size === null ||
      // Navigation, a new frame, or lease release can win the asynchronous
      // DPR read. Never replay the old picture over the new target.
      lastScreencastFrame !== cached || !deps.hasActiveMirrorLease() || !deps.isCurrentPage(activePage) ||
      !sameScreencastSize(cached.size, size) ||
      cached.dpr !== deviceScaleFactor
    ) {
      return false;
    }
    deps.onFrame(cached.frame);
    return true;
  }

  function clearLastFrame(): void {
    documentEpoch += 1;
    screencastHandle?.discardPending();
    lastScreencastFrame = undefined;
  }

  return {
    frameLoop,
    hasScreencast: () => screencastHandle !== undefined,
    startMirrorFrames,
    stopScreencast,
    replayLastFrame,
    clearLastFrame,
  };
}
