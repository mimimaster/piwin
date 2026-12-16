/**
 * Single-instance canvas host for live Browser Mirror frames.
 *
 * Drawing an `ImageBitmap` directly to an opaque 2D canvas and immediately
 * closing the superseded bitmap avoids WebKit's `WebCore::MemoryCache` URL
 * retention that retains decoded IOSurfaces for `blob:` / custom-scheme `<img>`
 * frames across long sessions.
 */
import {
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type WheelEvent,
} from 'react';

export function canRenderBrowserFrameCanvas(): boolean {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    return false;
  }
  try {
    return document.createElement('canvas').getContext('2d', { alpha: false }) !== null;
  } catch {
    return false;
  }
}

export type BrowserFrameCanvasProps = {
  bitmap: ImageBitmap;
  className?: string | undefined;
  style?: CSSProperties | undefined;
  testId?: string | undefined;
  stale?: boolean | undefined;
  ariaLabel?: string | undefined;
  elementRef?: { current: HTMLElement | null } | undefined;
  onPointerDown?: ((event: PointerEvent<HTMLCanvasElement>) => void) | undefined;
  onPointerMove?: ((event: PointerEvent<HTMLCanvasElement>) => void) | undefined;
  onPointerUp?: ((event: PointerEvent<HTMLCanvasElement>) => void) | undefined;
  onPointerCancel?: ((event: PointerEvent<HTMLCanvasElement>) => void) | undefined;
  onClick?: ((event: MouseEvent<HTMLCanvasElement>) => void) | undefined;
  onWheel?: ((event: WheelEvent<HTMLCanvasElement>) => void) | undefined;
  onContextMenu?: ((event: MouseEvent<HTMLCanvasElement>) => void) | undefined;
};

export function BrowserFrameCanvas(props: BrowserFrameCanvasProps): ReactElement {
  const localRef = useRef<HTMLCanvasElement | null>(null);
  const { bitmap, elementRef } = props;

  useLayoutEffect(() => {
    const canvas = localRef.current;
    if (canvas === null || bitmap.width <= 0 || bitmap.height <= 0) {
      return;
    }
    if (canvas.width !== bitmap.width) {
      canvas.width = bitmap.width;
    }
    if (canvas.height !== bitmap.height) {
      canvas.height = bitmap.height;
    }
    const context = canvas.getContext('2d', { alpha: false });
    if (context === null) {
      return;
    }
    try {
      context.drawImage(bitmap, 0, 0);
    } catch {
      // Ignore if the ImageBitmap was closed synchronously between dispatch and commit.
    }
  }, [bitmap]);

  // A new inline ref callback detaches the old one on *every* React render.
  // Zeroing the backing store there erased a perfectly good static picture
  // whenever a title, viewport, tool status or hover changed without a paint.
  useLayoutEffect(() => {
    const canvas = localRef.current;
    if (elementRef) elementRef.current = canvas;
    return () => {
      if (elementRef?.current === canvas) elementRef.current = null;
    };
  }, [elementRef]);

  useLayoutEffect(() => {
    const canvas = localRef.current;
    return () => {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, []);

  return (
    <canvas
      ref={localRef}
      className={props.className}
      data-testid={props.testId}
      data-stale={props.stale === undefined ? undefined : props.stale ? 'true' : 'false'}
      aria-label={props.ariaLabel}
      role={props.ariaLabel ? 'img' : undefined}
      style={props.style}
      onPointerDown={props.onPointerDown}
      onPointerMove={props.onPointerMove}
      onPointerUp={props.onPointerUp}
      onPointerCancel={props.onPointerCancel}
      onClick={props.onClick}
      onWheel={props.onWheel}
      onContextMenu={props.onContextMenu}
    />
  );
}
