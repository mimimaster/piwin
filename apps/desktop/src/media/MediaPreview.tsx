import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
} from 'react';
import { createPortal } from 'react-dom';
import { contentKindForMimeType, type MediaAttachmentRef } from '@piwin/contracts';
import { useMediaPreviewRead } from './media-preview-read-context';
import { releaseMediaPreviewUrl } from './media-preview-url-cache';
import { MediaImageContextMenu } from './media-image-context-menu';
import { buildMediaImageTarget } from './media-image-target';
import { saveMediaImageAs } from './media-image-actions';
import { copyImageToClipboard } from '../platform/copy-image-to-clipboard';
import { openExternalLink } from '../platform/open-external-url';
import { useLocalFileActions } from '../files/local-file-actions-context';
import {
  mediaPreviewAssetId,
  resolveTranscriptPreviewUrls,
  type MediaPreviewReader,
} from '../conversation/transcript-media-preview';
import {
  IconCheck,
  IconClose,
  IconCopy,
  IconDocument,
  IconDownload,
  IconExpand,
} from '../tool-cards/shell-icons';
import { readMediaAspect, rememberMediaAspect } from './media-aspect-memory.js';

function fileNameFromPath(path: string): string {
  return path.split('/').pop() ?? 'attachment';
}

function isImageMimeType(mimeType: string): boolean {
  return mimeType.toLowerCase().startsWith('image/');
}

function isVideoMimeType(mimeType: string): boolean {
  return mimeType.toLowerCase().startsWith('video/');
}

function safeSourceLink(rawUrl: string | undefined): { href: string; host: string } | undefined {
  if (!rawUrl) {
    return undefined;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined;
    }
    return {
      href: parsed.toString(),
      host: parsed.hostname.replace(/^www\./i, ''),
    };
  } catch {
    return undefined;
  }
}

/**
 * Fullscreen lightbox for media thumbnails. Portaled to document.body so it is
 * not clipped by transcript overflow / collapsed message masks, and so click
 * handlers on parent collapsible bubbles never receive the open/close events.
 * Shared with the right-panel media document viewer (ADR 0052).
 */
export function MediaLightbox(props: {
  open: boolean;
  url: string;
  label: string;
  onClose: () => void;
  imageMenu?: ((image: ReactElement) => ReactElement) | undefined;
}): ReactElement | null {
  const titleId = useId();

  const { open, onClose } = props;

  useEffect(() => {
    if (!open) {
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
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') {
    return null;
  }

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
      <div
        className="media-lightbox-stage"
        onClick={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <span id={titleId} className="media-lightbox-sr-only">
          {props.label}
        </span>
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
        {(() => {
          const image = (
            <div className="media-lightbox-image-hit">
              <img
                className="media-lightbox-image"
                src={props.url}
                alt={props.label}
                data-testid="media-lightbox-image"
              />
            </div>
          );
          return props.imageMenu ? props.imageMenu(image) : image;
        })()}
      </div>
    </div>,
    document.body,
  );
}

export function MediaPreview(props: {
  attachment: MediaAttachmentRef;
  previewUrl?: string | undefined;
  lightboxUrl?: string | undefined;
  compact?: boolean | undefined;
  hero?: boolean | undefined;
  variant?: 'default' | 'inline-editorial' | undefined;
  role?: 'user' | 'assistant' | 'system' | 'tool' | undefined;
  locale?: 'zh-CN' | 'en' | undefined;
  /** Test override; production bubbles read session identity from context. */
  sessionId?: string | undefined;
  readMedia?: MediaPreviewReader | undefined;
}): ReactElement {
  const previewRead = useMediaPreviewRead();
  const sessionId = props.sessionId ?? previewRead.sessionId;
  const readMedia = props.readMedia ?? previewRead.readMedia;
  const localFileActions = useLocalFileActions();
  const [thumbUrl, setThumbUrl] = useState<string | null>(props.previewUrl ?? null);
  const [fullUrl, setFullUrl] = useState<string | null>(
    props.lightboxUrl ?? props.previewUrl ?? null,
  );
  const [mediaLoading, setMediaLoading] = useState(
    !props.previewUrl && !props.lightboxUrl,
  );
  const [loadFailed, setLoadFailed] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const isChinese = props.locale !== 'en';
  const fileLabel = props.attachment.name?.trim() || fileNameFromPath(props.attachment.path);
  const contentKind =
    props.attachment.contentKind ?? contentKindForMimeType(props.attachment.mimeType);
  const isFileCard = contentKind === 'text' || contentKind === 'document';
  const isVideo = isVideoMimeType(props.attachment.mimeType);
  const heroAspect = props.hero && !isVideo ? readMediaAspect(props.attachment) : null;
  // Same box the decoded image takes: full width, proportional, capped like
  // `.media-preview-image.is-hero` (max-height 520px).
  const heroAspectStyle = heroAspect
    ? { aspectRatio: `${heroAspect.width} / ${heroAspect.height}`, maxHeight: 520 }
    : undefined;
  const isAssistant = props.role === 'assistant' || props.hero === true;
  const canOpenLightbox =
    Boolean(fullUrl) &&
    Boolean(thumbUrl) &&
    !loadFailed &&
    !isFileCard &&
    isImageMimeType(props.attachment.mimeType);

  useEffect(() => {
    setLoadFailed(false);
    setLightboxOpen(false);
    if (isFileCard) {
      setMediaLoading(false);
      setThumbUrl(null);
      setFullUrl(null);
      return;
    }
    if (props.previewUrl) {
      setMediaLoading(false);
      setThumbUrl(props.previewUrl);
      setFullUrl(props.lightboxUrl ?? props.previewUrl);
      return;
    }
    // Composer chip still encoding: do not resolve pending:// and do not
    // put the original File URL on the 48px <img>.
    if (props.lightboxUrl) {
      setMediaLoading(false);
      setThumbUrl(null);
      setFullUrl(props.lightboxUrl);
      return;
    }
    setMediaLoading(true);
    let cancelled = false;
    let ownedThumb: string | null = null;
    let leasedHostUrl: string | null = null;
    const assetId = mediaPreviewAssetId(props.attachment.path, props.attachment.id);
    void (async () => {
      const resolved = await resolveTranscriptPreviewUrls({
        path: props.attachment.path,
        assetId,
        sessionId,
        isVideo,
        readMedia,
        mimeType: props.attachment.mimeType,
      });
      if (cancelled) {
        if (resolved.ownedThumb) {
          URL.revokeObjectURL(resolved.ownedThumb);
        }
        releaseMediaPreviewUrl(resolved.leasedHostUrl);
        return;
      }
      setFullUrl(resolved.fullUrl);
      setThumbUrl(resolved.thumbUrl);
      setLoadFailed(false);
      setMediaLoading(false);
      ownedThumb = resolved.ownedThumb;
      leasedHostUrl = resolved.leasedHostUrl;
    })();
    return () => {
      cancelled = true;
      if (ownedThumb) {
        URL.revokeObjectURL(ownedThumb);
      }
      releaseMediaPreviewUrl(leasedHostUrl);
    };
  }, [
    isFileCard,
    isVideo,
    props.attachment.id,
    props.attachment.mimeType,
    props.attachment.path,
    props.lightboxUrl,
    props.previewUrl,
    readMedia,
    sessionId,
  ]);

  function openLightbox(event: MouseEvent | KeyboardEvent): void {
    if (!canOpenLightbox) {
      return;
    }
    // User message bubbles collapse/expand on click; stop that when opening preview.
    event.preventDefault();
    event.stopPropagation();
    setLightboxOpen(true);
  }

  const closeLightbox = useCallback((): void => {
    setLightboxOpen(false);
  }, []);

  async function handleCopy(event: MouseEvent): Promise<void> {
    event.preventDefault();
    event.stopPropagation();
    const targetUrl = fullUrl ?? thumbUrl;
    if (!targetUrl) return;
    const ok = await copyImageToClipboard(targetUrl);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  function handleDownload(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    const targetUrl = fullUrl ?? thumbUrl;
    void saveMediaImageAs({
      fileName: fileLabel,
      ...(targetUrl ? { srcUrl: targetUrl } : {}),
      ...(props.attachment.path ? { absolutePath: props.attachment.path } : {}),
      ...(localFileActions?.saveAs ? { saveLocalPath: localFileActions.saveAs } : {}),
    });
  }

  const imageTarget = useMemo(
    () =>
      buildMediaImageTarget({
        attachment: props.attachment,
        sessionId,
        srcUrl: fullUrl,
      }),
    [fullUrl, props.attachment, sessionId],
  );

  if (isFileCard) {
    return (
      <div
        className={props.compact ? 'media-chip-file' : 'media-preview-file'}
        data-testid="media-file-card"
        title={fileLabel}
      >
        <IconDocument width={props.compact ? 18 : 22} height={props.compact ? 18 : 22} />
        <span className="media-file-card-copy">
          <span className="media-file-card-name">{fileLabel}</span>
          <span className="media-file-card-meta">
            {props.attachment.mimeType} · {props.attachment.byteSize}B
          </span>
        </span>
      </div>
    );
  }

  if (mediaLoading) {
    return (
      <span
        className={props.hero ? 'media-preview-loading is-hero' : 'media-preview-loading'}
        data-media-preview-loading="true"
        data-testid="media-preview-loading"
        aria-hidden="true"
        style={heroAspectStyle}
      />
    );
  }

  if (!thumbUrl || loadFailed) {
    const failedSuffix = loadFailed
      ? isChinese
        ? ' · 无法预览'
        : ' · preview unavailable'
      : '';
    return (
      <div className={props.compact ? 'media-chip-fallback' : 'media-preview-fallback'}>
        {props.attachment.mimeType} · {props.attachment.byteSize}B
        {failedSuffix}
      </div>
    );
  }

  if (isVideo) {
    return (
      <div className={props.compact ? 'media-chip-video-container' : 'media-preview-video-container'}>
        <video
          key={thumbUrl}
          className={
            props.compact
              ? 'media-chip-video'
              : props.hero
                ? 'media-preview-video is-hero'
                : 'media-preview-video'
          }
          src={thumbUrl}
          controls
          preload="metadata"
          playsInline
          aria-label={fileLabel}
          onError={(event) => {
            if (event.currentTarget.getAttribute('src') !== thumbUrl) {
              return;
            }
            setLoadFailed(true);
          }}
          onClick={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
        />
      </div>
    );
  }

  const isInlineEditorial = props.variant === 'inline-editorial';
  const showToolbar =
    !props.compact && !isInlineEditorial && isAssistant && !loadFailed && Boolean(thumbUrl);
  const sourceLink =
    !props.compact && isAssistant && !loadFailed && Boolean(thumbUrl)
      ? safeSourceLink(props.attachment.sourceUrl)
      : undefined;
  const sourceLabel = props.attachment.sourceTitle?.trim() || sourceLink?.host;
  const inlineCaption =
    props.attachment.caption?.trim() || props.attachment.sourceTitle?.trim() || undefined;
  const showInlineFooter =
    isInlineEditorial &&
    !loadFailed &&
    Boolean(thumbUrl) &&
    Boolean(inlineCaption || sourceLink || !props.compact);

  return (
    <>
      <MediaImageContextMenu
        target={imageTarget}
        onOpen={() => {
          if (canOpenLightbox) {
            setLightboxOpen(true);
          }
        }}
      >
        <div
          className={
            props.compact
              ? 'media-chip-container'
              : isInlineEditorial
                ? 'media-preview-container is-inline-editorial'
                : `media-preview-container${props.hero ? ' is-hero' : ''}`
          }
          data-testid="media-preview-container"
        >
          <button
            type="button"
            className={
              props.compact
                ? 'media-chip-thumb-button'
                : isInlineEditorial
                  ? 'media-preview-image-button is-inline-editorial'
                  : `media-preview-image-button${props.hero ? ' is-hero' : ''}`
            }
            onClick={openLightbox}
            onMouseDown={(event) => event.stopPropagation()}
            aria-label={`Preview ${fileLabel}`}
            data-testid="media-preview-open"
          >
            <img
              ref={
                !props.compact
                  ? (element) => {
                      if (
                        element &&
                        element.complete &&
                        element.naturalWidth > 0 &&
                        element.naturalHeight > 0
                      ) {
                        rememberMediaAspect(
                          props.attachment.id,
                          element.naturalWidth,
                          element.naturalHeight,
                        );
                      }
                    }
                  : undefined
              }
              className={
                props.compact
                  ? 'media-chip-thumb'
                  : isInlineEditorial
                    ? 'media-preview-image is-inline-editorial'
                    : `media-preview-image${props.hero ? ' is-hero' : ''}`
              }
              src={thumbUrl}
              alt={fileLabel}
              decoding="async"
              draggable={false}
              // Intrinsic proportions before decode: a hero's `height: auto`
              // reserves its real box instead of 0px.
              {...(heroAspect ? { width: heroAspect.width, height: heroAspect.height } : {})}
              onLoad={
                !props.compact
                  ? (event) =>
                      rememberMediaAspect(
                        props.attachment.id,
                        event.currentTarget.naturalWidth,
                        event.currentTarget.naturalHeight,
                      )
                  : undefined
              }
              onError={() => setLoadFailed(true)}
            />
          </button>

          {showToolbar ? (
            <div
              className="media-preview-toolbar"
              role="toolbar"
              aria-label={isChinese ? '图片操作' : 'Media actions'}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className={`media-preview-toolbar-btn${copied ? ' copied' : ''}`}
                title={copied ? (isChinese ? '已复制' : 'Copied!') : isChinese ? '复制图片' : 'Copy image'}
                aria-label={isChinese ? '复制图片' : 'Copy image'}
                onClick={handleCopy}
              >
                {copied ? <IconCheck width={14} height={14} /> : <IconCopy width={14} height={14} />}
              </button>
              <button
                type="button"
                className="media-preview-toolbar-btn"
                title={isChinese ? '下载图片' : 'Download image'}
                aria-label={isChinese ? '下载图片' : 'Download image'}
                onClick={handleDownload}
              >
                <IconDownload width={14} height={14} />
              </button>
              <button
                type="button"
                className="media-preview-toolbar-btn"
                title={isChinese ? '全屏查看' : 'Fullscreen preview'}
                aria-label={isChinese ? '全屏查看' : 'Fullscreen preview'}
                onClick={openLightbox}
              >
                <IconExpand width={14} height={14} />
              </button>
            </div>
          ) : null}
          {showInlineFooter ? (
            <div
              className="media-inline-footer"
              data-testid="media-inline-footer"
              onClick={(event) => event.stopPropagation()}
              onMouseDown={(event) => event.stopPropagation()}
            >
              {inlineCaption ? (
                <span className="media-inline-footer-caption" title={inlineCaption}>
                  {inlineCaption}
                </span>
              ) : (
                <span className="media-inline-footer-caption" />
              )}
              <span className="media-inline-footer-actions">
                {sourceLink ? (
                  <button
                    type="button"
                    className="media-inline-source-link"
                    data-testid="media-preview-source"
                    title={sourceLink.href}
                    onClick={(event) => {
                      event.stopPropagation();
                      void openExternalLink(sourceLink.href);
                    }}
                  >
                    <span>{sourceLink.host}</span>
                    <span aria-hidden="true">↗</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`media-inline-action-btn${copied ? ' copied' : ''}`}
                  title={copied ? (isChinese ? '已复制' : 'Copied!') : isChinese ? '复制图片' : 'Copy image'}
                  aria-label={isChinese ? '复制图片' : 'Copy image'}
                  onClick={handleCopy}
                >
                  {copied ? <IconCheck width={14} height={14} /> : <IconCopy width={14} height={14} />}
                </button>
                <button
                  type="button"
                  className="media-inline-action-btn"
                  title={isChinese ? '下载图片' : 'Download image'}
                  aria-label={isChinese ? '下载图片' : 'Download image'}
                  onClick={handleDownload}
                >
                  <IconDownload width={14} height={14} />
                </button>
              </span>
            </div>
          ) : sourceLink && sourceLabel ? (
            <button
              type="button"
              className="media-preview-source"
              data-testid="media-preview-source"
              title={sourceLink.href}
              onClick={(event) => {
                event.stopPropagation();
                void openExternalLink(sourceLink.href);
              }}
              onMouseDown={(event) => event.stopPropagation()}
            >
              <span className="media-preview-source-label">{sourceLabel}</span>
              {sourceLabel !== sourceLink.host ? (
                <span className="media-preview-source-host">{sourceLink.host}</span>
              ) : null}
            </button>
          ) : null}
        </div>
      </MediaImageContextMenu>
      {lightboxOpen && fullUrl ? (
        <MediaLightbox
          open={lightboxOpen}
          url={fullUrl}
          label={fileLabel}
          onClose={closeLightbox}
          imageMenu={(image) => (
            <MediaImageContextMenu
              target={buildMediaImageTarget({
                attachment: props.attachment,
                sessionId,
                srcUrl: fullUrl,
                inLightbox: true,
              })}
            >
              {image}
            </MediaImageContextMenu>
          )}
        />
      ) : null}
    </>
  );
}
