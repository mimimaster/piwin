import {
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactElement,
} from 'react';
import {
  readMediaAspect,
  subscribeMediaAspect,
  type MediaAspect,
} from './media-aspect-memory.js';
import {
  computeJustifiedGalleryLayout,
  type GalleryCropHint,
  type GalleryMediaInput,
} from './media-gallery-layout.js';

export type MediaJustifiedGalleryItem = {
  id: string;
  width?: number | undefined;
  height?: number | undefined;
  render: (slot: { aspectRatio: number; cropHint: GalleryCropHint }) => ReactElement;
};

type AspectInputItem = Pick<MediaJustifiedGalleryItem, 'id' | 'width' | 'height'>;

function buildInitialAspectMap(items: readonly AspectInputItem[]): Map<string, MediaAspect> {
  const next = new Map<string, MediaAspect>();
  for (const item of items) {
    const aspect = readMediaAspect(item);
    if (aspect) {
      next.set(item.id, aspect);
    }
  }
  return next;
}

function aspectsEqual(a: MediaAspect | undefined, b: MediaAspect): boolean {
  return Boolean(a && a.width * b.height === a.height * b.width);
}

export function useGalleryMediaAspects(
  items: readonly AspectInputItem[],
): ReadonlyMap<string, MediaAspect> {
  const itemKey = items
    .map((item) => `${item.id}:${item.width ?? ''}:${item.height ?? ''}`)
    .join('|');

  const [aspects, setAspects] = useState<Map<string, MediaAspect>>(() =>
    buildInitialAspectMap(items),
  );

  useEffect(() => {
    setAspects(buildInitialAspectMap(items));
    const watchedIds = new Set(items.map((item) => item.id));
    if (watchedIds.size === 0) {
      return undefined;
    }
    return subscribeMediaAspect((attachmentId, nextAspect) => {
      if (!watchedIds.has(attachmentId)) {
        return;
      }
      setAspects((current) => {
        const previous = current.get(attachmentId);
        if (aspectsEqual(previous, nextAspect)) {
          return current;
        }
        const updated = new Map(current);
        updated.set(attachmentId, nextAspect);
        return updated;
      });
    });
    // itemKey captures item id and intrinsic dimension changes cleanly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemKey]);

  return aspects;
}

export function MediaJustifiedGallery(props: {
  items: readonly MediaJustifiedGalleryItem[];
  className?: string | undefined;
  maxWidthPx?: number | undefined;
  maxRowHeightPx?: number | undefined;
  gapPx?: number | undefined;
  dataTestId?: string | undefined;
  extraProps?: ComponentProps<'div'> | undefined;
}): ReactElement | null {
  const aspects = useGalleryMediaAspects(props.items);

  const layoutInputs = useMemo<GalleryMediaInput[]>(
    () =>
      props.items.map((item) => ({
        id: item.id,
        aspect: aspects.get(item.id) ?? null,
      })),
    [aspects, props.items],
  );

  const layout = useMemo(
    () =>
      computeJustifiedGalleryLayout(layoutInputs, {
        ...(props.maxWidthPx !== undefined ? { containerMaxWidthPx: props.maxWidthPx } : {}),
        ...(props.maxRowHeightPx !== undefined ? { maxRowHeightPx: props.maxRowHeightPx } : {}),
        ...(props.gapPx !== undefined ? { gapPx: props.gapPx } : {}),
      }),
    [layoutInputs, props.gapPx, props.maxRowHeightPx, props.maxWidthPx],
  );

  if (props.items.length === 0) {
    return null;
  }

  const rootClassName = props.className
    ? `media-justified-gallery ${props.className}`
    : 'media-justified-gallery';
  const rootStyle: CSSProperties = {
    ...props.extraProps?.style,
    maxWidth: `min(${layout.galleryMaxWidthPx}px, 100%)`,
    ...(props.gapPx !== undefined ? ({ '--gallery-gap': `${props.gapPx}px` } as CSSProperties) : {}),
  };

  return (
    <div
      {...props.extraProps}
      className={rootClassName}
      data-testid={props.dataTestId ?? 'media-justified-gallery'}
      style={rootStyle}
    >
      {layout.rows.map((row, rowIndex) => (
        <div
          key={`row-${rowIndex}-${row.items.map((item) => item.id).join('-')}`}
          className="media-justified-row"
          data-testid="media-justified-row"
          style={{ maxWidth: `min(${row.maxWidthPx}px, 100%)` }}
        >
          {row.items.map((slot) => {
            const entry = props.items[slot.index];
            if (!entry) {
              return null;
            }
            const cellStyle = {
              flex: `${slot.aspectRatio} 1 0%`,
              '--media-frame-aspect': String(slot.aspectRatio),
            } as CSSProperties;
            return (
              <div
                key={`${entry.id}-${slot.index}`}
                className="media-justified-cell"
                data-testid="media-justified-cell"
                data-crop-hint={slot.cropHint}
                style={cellStyle}
              >
                {entry.render({
                  aspectRatio: slot.aspectRatio,
                  cropHint: slot.cropHint,
                })}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
