import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type WheelEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { IconCheck, IconClose, IconCopy, IconDownload } from '../tool-cards/shell-icons';

const MIN_LIGHTBOX_SCALE = 1;
const MAX_LIGHTBOX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.5;
const SWIPE_DISMISS_PX = 90;

function clampScale(value: number): number {
  return Math.min(MAX_LIGHTBOX_SCALE, Math.max(MIN_LIGHTBOX_SCALE, value));
}

function pointerDistance(
  first: { x: number; y: number },
  second: { x: number; y: number },
): number {
  return Math.hypot(second.x - first.x, second.y - first.y);
}

/**
 * Fullscreen lightbox for media thumbnails. Portaled to document.body so it is
 * not clipped by transcript overflow / collapsed message masks, and so click
 * handlers on parent collapsible bubbles never receive the open/close events.
 * Supports wheel/pinch/double-tap zoom, drag pan, swipe-down dismiss, and
 * touch-accessible copy/save actions. Shared with MediaDocPreview (ADR 0052).
 */
export function MediaLightbox(props: {
  open: boolean;
  url: string;
  label: string;
  onClose: () => void;
  imageMenu?: ((image: ReactElement) => ReactElement) | undefined;
  onCopy?: ((event: MouseEvent) => void) | undefined;
  copied?: boolean | undefined;
  onDownload?: ((event: MouseEvent) => void) | undefined;
  locale?: 'zh-CN' | 'en' | undefined;
}): ReactElement | null {
  const titleId = useId();
  const { open, onClose } = props;
  const isChinese = props.locale !== 'en';
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dismissOffsetY, setDismissOffsetY] = useState(0);

  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchStartRef = useRef<{ distance: number; scale: number } | null>(null);
  const panStartRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    mode: 'pan' | 'dismiss';
  } | null>(null);
  const lastTapRef = useRef(0);

  const resetTransform = useCallback((): void => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
    setDismissOffsetY(0);
    pointersRef.current.clear();
    pinchStartRef.current = null;
    panStartRef.current = null;
  }, []);

  useEffect(() => {
    if (!open) {
      resetTransform();
      return;
    }

    function handleKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open, onClose, resetTransform]);

  function toggleZoom(): void {
    setScale((current) => {
      if (current > 1.05) {
        setOffset({ x: 0, y: 0 });
        return 1;
      }
      return DOUBLE_TAP_SCALE;
    });
  }

  function handleWheel(event: WheelEvent<HTMLDivElement>): void {
    event.stopPropagation();
    setScale((current) => {
      const next = clampScale(current * (event.deltaY < 0 ? 1.15 : 1 / 1.15));
      if (next <= 1.01) {
        setOffset({ x: 0, y: 0 });
        return 1;
      }
      return next;
    });
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>): void {
    event.stopPropagation();
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointersRef.current.size === 2) {
      const values = [...pointersRef.current.values()];
      const first = values[0];
      const second = values[1];
      if (first && second) {
        pinchStartRef.current = {
          distance: Math.max(1, pointerDistance(first, second)),
          scale,
        };
      }
      panStartRef.current = null;
      setDismissOffsetY(0);
      return;
    }
    if (pointersRef.current.size === 1) {
      const now = Date.now();
      if (event.pointerType === 'touch' && now - lastTapRef.current < 300) {
        lastTapRef.current = 0;
        toggleZoom();
        return;
      }
      if (event.pointerType === 'touch') {
        lastTapRef.current = now;
      }
      panStartRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: offset.x,
        originY: offset.y,
        mode: scale > 1 ? 'pan' : event.pointerType === 'touch' ? 'dismiss' : 'pan',
      };
    }
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>): void {
    if (!pointersRef.current.has(event.pointerId)) {
      return;
    }
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointersRef.current.size === 2 && pinchStartRef.current) {
      const values = [...pointersRef.current.values()];
      const first = values[0];
      const second = values[1];
      if (first && second) {
        const nextScale = clampScale(
          pinchStartRef.current.scale *
            (pointerDistance(first, second) / pinchStartRef.current.distance),
        );
        setScale(nextScale);
        if (nextScale <= 1.01) {
          setOffset({ x: 0, y: 0 });
        }
      }
      return;
    }
    const pan = panStartRef.current;
    if (!pan || pan.pointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - pan.startX;
    const dy = event.clientY - pan.startY;
    if (pan.mode === 'pan' && scale > 1) {
      setOffset({ x: pan.originX + dx, y: pan.originY + dy });
    } else if (pan.mode === 'dismiss' && scale <= 1 && dy > 0 && Math.abs(dy) > Math.abs(dx)) {
      setDismissOffsetY(dy);
    }
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>): void {
    pointersRef.current.delete(event.pointerId);
    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }
    if (panStartRef.current?.pointerId === event.pointerId) {
      const shouldDismiss =
        panStartRef.current.mode === 'dismiss' && dismissOffsetY >= SWIPE_DISMISS_PX;
      panStartRef.current = null;
      setDismissOffsetY(0);
      if (shouldDismiss) {
        onClose();
      }
    }
  }

  if (!open || typeof document === 'undefined') {
    return null;
  }

  const translateY = offset.y + dismissOffsetY;
  const imageStyle =
    scale !== 1 || offset.x !== 0 || translateY !== 0
      ? {
          transform: `translate3d(${offset.x}px, ${translateY}px, 0) scale(${scale})`,
          cursor: scale > 1 ? 'grab' : undefined,
        }
      : undefined;

  return createPortal(
    <div
      className="media-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid="media-lightbox"
      onClick={(event) => {
        // Portals still bubble through the React tree; stop before parent
        // collapsible message handlers see the click.
        event.stopPropagation();
        onClose();
      }}
      onMouseDown={(event) => {
        // Keep parent collapsible / message click handlers from seeing this.
        event.stopPropagation();
      }}
      onContextMenu={(event) => {
        // Portaled DOM is still a React child of the transcript bubble.
        // Stop so the message menu does not steal the image right-click.
        event.stopPropagation();
      }}
    >
      <button
        type="button"
        className="media-lightbox-close"
        aria-label="Close image preview"
        data-testid="media-lightbox-close"
        onClick={(event) => {
          event.stopPropagation();
          onClose();
        }}
      >
        <IconClose width={18} height={18} />
      </button>
      <div
        className="media-lightbox-stage"
        onClick={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onWheel={handleWheel}
        onDoubleClick={(event) => {
          event.stopPropagation();
          toggleZoom();
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <span id={titleId} className="media-lightbox-sr-only">
          {props.label}
        </span>
        {(() => {
          const image = (
            <div className="media-lightbox-image-hit">
              <img
                className="media-lightbox-image"
                src={props.url}
                alt={props.label}
                draggable={false}
                style={imageStyle}
                data-testid="media-lightbox-image"
              />
            </div>
          );
          return props.imageMenu ? props.imageMenu(image) : image;
        })()}
      </div>
      {props.onCopy || props.onDownload ? (
        <div
          className="media-lightbox-actions"
          role="toolbar"
          aria-label={isChinese ? '图片操作' : 'Image actions'}
          data-testid="media-lightbox-actions"
          onClick={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
        >
          {props.onCopy ? (
            <button
              type="button"
              className={`media-lightbox-action-btn${props.copied ? ' copied' : ''}`}
              aria-label={isChinese ? '复制图片' : 'Copy image'}
              onClick={props.onCopy}
            >
              {props.copied ? <IconCheck width={16} height={16} /> : <IconCopy width={16} height={16} />}
              <span>{props.copied ? (isChinese ? '已复制' : 'Copied') : isChinese ? '复制' : 'Copy'}</span>
            </button>
          ) : null}
          {props.onDownload ? (
            <button
              type="button"
              className="media-lightbox-action-btn"
              aria-label={isChinese ? '保存图片' : 'Save image'}
              onClick={props.onDownload}
            >
              <IconDownload width={16} height={16} />
              <span>{isChinese ? '保存' : 'Save'}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>,
    document.body,
  );
}
