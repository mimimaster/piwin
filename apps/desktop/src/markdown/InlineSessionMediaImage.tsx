import type { ReactElement } from 'react';
import { REMOTE_MEDIA_ASSET_PREFIX, type MediaAttachmentRef } from '@piwin/contracts';
import { MediaPreview } from '../media/MediaPreview.js';

const GENERIC_IMAGE_LABEL = /^(?:web-image(?:\.[a-z0-9]+)?|image|photo|picture)$/i;

export type InlineSessionMediaImageProps = {
  mediaId: string;
  alt?: string | undefined;
  attachment?: MediaAttachmentRef | undefined;
  locale?: 'zh-CN' | 'en' | undefined;
};

function normalizeCaption(alt: string | undefined, attachment: MediaAttachmentRef | undefined): string | undefined {
  const raw = (alt?.trim() || attachment?.caption?.trim() || '').trim();
  if (!raw || GENERIC_IMAGE_LABEL.test(raw)) {
    return undefined;
  }
  return raw;
}

/**
 * Render an inline `piwin-media://<mediaId>` markdown image through MediaPreview
 * so local vault assets, remote Host `media/read`, lightbox, toolbar, and web
 * source attribution behave identically to assistant attachment cards.
 */
export function InlineSessionMediaImage(props: InlineSessionMediaImageProps): ReactElement {
  const caption = normalizeCaption(props.alt, props.attachment);
  const resolved: MediaAttachmentRef = props.attachment
    ? {
        ...props.attachment,
        ...(caption !== undefined && props.attachment.caption === undefined
          ? { caption }
          : {}),
      }
    : {
        id: props.mediaId,
        kind: 'media',
        path: `${REMOTE_MEDIA_ASSET_PREFIX}${props.mediaId}`,
        mimeType: 'image/png',
        byteSize: 0,
        source: 'generated',
        ...(caption !== undefined ? { caption } : {}),
      };

  return (
    <span
      className="md-inline-media"
      role="figure"
      data-testid="md-inline-media"
      data-piwin-media-id={props.mediaId}
      aria-label={caption ?? props.mediaId}
    >
      <MediaPreview
        attachment={resolved}
        role="assistant"
        hero={false}
        {...(props.locale !== undefined ? { locale: props.locale } : {})}
      />
      {caption ? <span className="md-inline-media-caption">{caption}</span> : null}
    </span>
  );
}
