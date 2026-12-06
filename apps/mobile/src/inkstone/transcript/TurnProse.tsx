import { useMemo, type ReactElement } from 'react';
import type { HostClient } from '@piwin/host-client';
import { MobileMarkdown } from '../../components/chat/MobileMarkdown.js';
import { MobileArtifactPending, MobileArtifactStage } from '../../components/chat/MobileArtifactStage.js';
import { partitionMobileTranscript } from '../../mobile-transcript-segments.js';
import type { MobileMediaAttachment } from '../../mobile-transcript.js';

/**
 * The turn's answer. Artifact fences never reach Markdown: they become a
 * sandboxed stage (or a "preparing" card while the fence is still streaming).
 */
export function TurnProse({
  text,
  streaming,
  client,
  sessionId,
  attachments,
}: {
  text: string;
  streaming: boolean;
  client?: HostClient | undefined;
  sessionId?: string | undefined;
  attachments?: readonly MobileMediaAttachment[] | undefined;
}): ReactElement {
  const segments = useMemo(() => partitionMobileTranscript(text, streaming), [text, streaming]);
  if (segments.length === 0) {
    return (
      <div className="modern-streaming-placeholder">
        <span className="modern-streaming-cursor" />
      </div>
    );
  }
  const lastMarkdown = segments.reduce((found, segment, index) => (segment.kind === 'markdown' ? index : found), -1);
  return (
    <>
      {segments.map((segment, index) => {
        if (segment.kind === 'markdown') {
          return (
            <MobileMarkdown
              key={index}
              content={segment.text}
              isStreaming={streaming && index === lastMarkdown}
              client={client}
              sessionId={sessionId}
              attachments={attachments}
            />
          );
        }
        if (segment.kind === 'artifact-pending') {
          return <MobileArtifactPending key={index} title={segment.title} />;
        }
        return <MobileArtifactStage key={segment.preview.id} preview={segment.preview} />;
      })}
    </>
  );
}
