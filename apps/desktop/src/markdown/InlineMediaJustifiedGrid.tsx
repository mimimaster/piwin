import type { ComponentProps, ReactElement } from 'react';
import type { MediaAttachmentRef } from '@piwin/contracts';
import {
  MediaJustifiedGallery,
  type MediaJustifiedGalleryItem,
} from '../media/MediaJustifiedGallery.js';
import { useTurnMediaAttachments } from '../media/turn-media-context.js';

export type InlineMediaGridEntry = {
  mediaId: string;
  element: ReactElement;
  attachment?: MediaAttachmentRef | undefined;
};

/**
 * Renders a pure-media Markdown paragraph containing 2+ `piwin-media://` images
 * using the shared justified gallery while inheriting turn-level dimensions.
 */
export function InlineMediaJustifiedGrid(props: {
  className: string;
  items: readonly InlineMediaGridEntry[];
  divProps?: ComponentProps<'div'> | undefined;
}): ReactElement {
  const turnMedia = useTurnMediaAttachments();
  const galleryItems: MediaJustifiedGalleryItem[] = props.items.map((entry) => {
    const resolved = entry.attachment ?? turnMedia.attachmentsById.get(entry.mediaId);
    return {
      id: entry.mediaId,
      width: resolved?.width,
      height: resolved?.height,
      render: () => entry.element,
    };
  });

  return (
    <MediaJustifiedGallery
      className={props.className}
      items={galleryItems}
      dataTestId="md-inline-media-grid"
      extraProps={props.divProps}
    />
  );
}
