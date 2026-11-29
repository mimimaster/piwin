import {
  createContext,
  useContext,
  useMemo,
  type PropsWithChildren,
  type ReactElement,
} from 'react';
import type { MediaAttachmentRef } from '@piwin/contracts';

export type TurnMediaAttachmentsValue = {
  attachmentsById: ReadonlyMap<string, MediaAttachmentRef>;
  inlineMediaIds: ReadonlySet<string>;
};

const EMPTY_ATTACHMENTS: ReadonlyMap<string, MediaAttachmentRef> = new Map();
const EMPTY_INLINE_IDS: ReadonlySet<string> = new Set();

const TurnMediaAttachmentsContext = createContext<TurnMediaAttachmentsValue>({
  attachmentsById: EMPTY_ATTACHMENTS,
  inlineMediaIds: EMPTY_INLINE_IDS,
});

export type TurnMediaAttachmentsProviderProps = PropsWithChildren<{
  attachmentsById: ReadonlyMap<string, MediaAttachmentRef>;
  inlineMediaIds: ReadonlySet<string>;
}>;

/**
 * Shares every media attachment and inline `piwin-media://` reference across
 * all step rows within the same turn so prose rows can resolve attribution from
 * earlier tool steps and tool rows can suppress duplicate bottom attachments.
 */
export function TurnMediaAttachmentsProvider({
  attachmentsById,
  inlineMediaIds,
  children,
}: TurnMediaAttachmentsProviderProps): ReactElement {
  const value = useMemo(
    () => ({ attachmentsById, inlineMediaIds }),
    [attachmentsById, inlineMediaIds],
  );
  return (
    <TurnMediaAttachmentsContext.Provider value={value}>
      {children}
    </TurnMediaAttachmentsContext.Provider>
  );
}

export function useTurnMediaAttachments(): TurnMediaAttachmentsValue {
  return useContext(TurnMediaAttachmentsContext);
}
