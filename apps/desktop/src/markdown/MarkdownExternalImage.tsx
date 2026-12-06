import { useState, type ComponentProps, type ReactElement } from 'react';
import { openExternalLink } from '../platform/open-external-url.js';

function externalImageHost(src: string): string | null {
  try {
    const parsed = new URL(src);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.hostname.replace(/^www\./i, '');
  } catch {
    return null;
  }
}

export type MarkdownExternalImageProps = Omit<ComponentProps<'img'>, 'src' | 'alt'> & {
  src: string;
  alt?: string | undefined;
  locale?: 'zh-CN' | 'en' | undefined;
};

/**
 * External `http(s)` Markdown image with CSP/network failure fallback.
 * When strict `img-src` CSP blocks loading, degrades to a clickable external
 * link pill rather than a broken browser image icon.
 */
export function MarkdownExternalImage({
  src,
  alt,
  locale = 'zh-CN',
  onError,
  ...rest
}: MarkdownExternalImageProps): ReactElement {
  const [failed, setFailed] = useState(false);
  const host = externalImageHost(src);

  if (failed) {
    const label =
      alt?.trim() ||
      host ||
      (locale === 'en' ? 'External image' : '外部图片');
    if (host !== null) {
      return (
        <button
          type="button"
          className="md-image-fallback md-image-external-link"
          data-testid="md-external-image-fallback"
          title={src}
          onClick={(event) => {
            event.stopPropagation();
            void openExternalLink(src);
          }}
        >
          <span>{label}</span>
          <span aria-hidden="true">↗</span>
        </button>
      );
    }
    return <span className="md-image-fallback">{label}</span>;
  }

  return (
    <img
      {...rest}
      src={src}
      alt={alt ?? ''}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={(event) => {
        onError?.(event);
        setFailed(true);
      }}
    />
  );
}
