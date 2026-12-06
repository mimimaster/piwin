import { useEffect, useState, type ReactElement } from 'react';
import type { MediaLibraryItem } from '@piwin/contracts';
import type { HostClient } from '@piwin/host-client';
import type { MobileMediaAttachment } from '../../mobile-transcript.js';
import {
  peekLibraryThumb,
  readLibraryFull,
  readLibraryThumb,
} from '../pages/library-reads.js';

function toLibraryItem(
  sessionId: string,
  attachment: MobileMediaAttachment,
): MediaLibraryItem {
  const mime = attachment.mimeType.toLowerCase();
  const kind = mime.startsWith('video/')
    ? 'video'
    : mime.startsWith('image/')
      ? 'image'
      : 'file';
  return {
    assetId: attachment.id,
    sessionId,
    mimeType: attachment.mimeType,
    byteSize: attachment.byteSize,
    createdAt: '',
    kind,
    ...(attachment.name !== undefined ? { name: attachment.name } : {}),
  };
}

function safeExternalUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function MobileSessionImage({
  client,
  sessionId,
  attachment,
  compact = false,
}: {
  client: HostClient | undefined;
  sessionId: string | undefined;
  attachment: MobileMediaAttachment;
  compact?: boolean | undefined;
}): ReactElement {
  const item = sessionId ? toLibraryItem(sessionId, attachment) : undefined;
  const [thumbSrc, setThumbSrc] = useState<string | undefined>(() =>
    item ? peekLibraryThumb(item) : undefined,
  );
  const [failed, setFailed] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [fullSrc, setFullSrc] = useState<string | undefined>();

  useEffect(() => {
    setFailed(false);
    setFullSrc(undefined);
    if (!item || !client) {
      return;
    }
    const cached = peekLibraryThumb(item);
    if (cached !== undefined) {
      setThumbSrc(cached);
      return;
    }
    let cancelled = false;
    void readLibraryThumb(client, item).then((result) => {
      if (cancelled) return;
      if (result.status === 'ready') {
        setThumbSrc(result.src);
      } else {
        setFailed(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [client, sessionId, attachment.id, attachment.mimeType, attachment.byteSize]);

  useEffect(() => {
    if (!viewerOpen || !item || !client || fullSrc !== undefined) {
      return;
    }
    let cancelled = false;
    void readLibraryFull(client, item).then((result) => {
      if (!cancelled && result.status === 'ready') {
        setFullSrc(result.src);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [viewerOpen, client, item, fullSrc]);

  const label = attachment.caption?.trim() || attachment.name?.trim() || '图片';
  const sourceHref = safeExternalUrl(attachment.sourceUrl);

  if (failed || !sessionId) {
    return (
      <span className="pill" data-testid="mobile-session-image-fallback">
        {label} · 无法预览
      </span>
    );
  }

  if (!thumbSrc) {
    return (
      <span
        className="pill"
        data-testid="mobile-session-image-loading"
        style={{ display: 'inline-flex', marginTop: 8 }}
      >
        正在加载图片…
      </span>
    );
  }

  return (
    <figure
      className="mobile-session-image"
      data-testid="mobile-session-image"
      style={{ margin: compact ? '8px 0 0' : '10px 0', display: 'inline-block', maxWidth: '100%' }}
    >
      <button
        type="button"
        onClick={() => setViewerOpen(true)}
        aria-label={`查看大图：${label}`}
        style={{
          display: 'block',
          padding: 0,
          border: 'none',
          background: 'transparent',
          cursor: 'pointer',
          maxWidth: '100%',
        }}
      >
        <img
          src={thumbSrc}
          alt={label}
          style={{
            display: 'block',
            maxWidth: compact ? '160px' : '100%',
            maxHeight: compact ? '160px' : '320px',
            borderRadius: 10,
            objectFit: 'cover',
          }}
          onError={() => setFailed(true)}
        />
      </button>
      {!compact && (attachment.caption || sourceHref) ? (
        <figcaption
          style={{
            marginTop: 4,
            fontSize: 12,
            opacity: 0.78,
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            flexWrap: 'wrap',
          }}
        >
          {attachment.caption ? <span>{attachment.caption}</span> : null}
          {sourceHref ? (
            <a href={sourceHref} target="_blank" rel="noopener noreferrer">
              {attachment.sourceTitle?.trim() || new URL(sourceHref).hostname.replace(/^www\./i, '')} ↗
            </a>
          ) : null}
        </figcaption>
      ) : null}
      {viewerOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={label}
          data-testid="mobile-session-image-viewer"
          onClick={() => setViewerOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            background: 'rgba(0, 0, 0, 0.88)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 'calc(env(safe-area-inset-top, 0px) + 48px) 16px calc(env(safe-area-inset-bottom, 0px) + 24px)',
          }}
        >
          <button
            type="button"
            aria-label="关闭大图预览"
            onClick={(event) => {
              event.stopPropagation();
              setViewerOpen(false);
            }}
            style={{
              position: 'fixed',
              top: 'calc(env(safe-area-inset-top, 0px) + 12px)',
              right: 16,
              width: 40,
              height: 40,
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.25)',
              background: 'rgba(20,20,20,0.75)',
              color: '#fff',
              fontSize: 20,
              cursor: 'pointer',
            }}
          >
            ×
          </button>
          <img
            src={fullSrc ?? thumbSrc}
            alt={label}
            onClick={(event) => event.stopPropagation()}
            style={{
              maxWidth: '94vw',
              maxHeight: '82vh',
              objectFit: 'contain',
              borderRadius: 10,
            }}
          />
        </div>
      ) : null}
    </figure>
  );
}
