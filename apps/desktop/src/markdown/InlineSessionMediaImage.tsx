import type { ReactElement } from 'react';
import { REMOTE_MEDIA_ASSET_PREFIX, type MediaAttachmentRef } from '@piwin/contracts';
import { MediaPreview } from '../media/MediaPreview.js';
import { useTurnMediaAttachments } from '../media/turn-media-context.js';

const GENERIC_IMAGE_LABEL = /^(?:web-image(?:\.[a-z0-9]+)?|image|photo|picture)$/i;

export type InlineSessionMediaImageProps = {
  mediaId: string;
  alt?: string | undefined;
  attachment?: MediaAttachmentRef | undefined;
  locale?: 'zh-CN' | 'en' | undefined;
};

function normalizeCaption(
  alt: string | undefined,
  attachment: MediaAttachmentRef | undefined,
): string | undefined {
  const raw = (alt?.trim() || attachment?.caption?.trim() || '').trim();
  if (!raw || GENERIC_IMAGE_LABEL.test(raw)) {
    return undefined;
  }
  return raw;
}

/**
 * Render an inline `piwin-media://<mediaId>` markdown image as an editorial
 * media card without an overlay toolbar. Falls back to the turn-level media
 * map so cross-step tool attachments retain their source attribution.
 */
export function InlineSessionMediaImage(props: InlineSessionMediaImageProps): ReactElement {
  const turnMedia = useTurnMediaAttachments();
  const baseAttachment = props.attachment ?? turnMedia.attachmentsById.get(props.mediaId);
  const caption = normalizeCaption(props.alt, baseAttachment);
  const resolved: MediaAttachmentRef = baseAttachment
    ? {
        ...baseAttachment,
        ...(caption !== undefined && baseAttachment.caption === undefined ? { caption } : {}),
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
      aria-label={caption ?? baseAttachment?.sourceTitle ?? props.mediaId}
    >
      <MediaPreview
        attachment={resolved}
        role="assistant"
        hero={false}
        variant="inline-editorial"
        {...(props.locale !== undefined ? { locale: props.locale } : {})}
      />
    </span>
  );
}
