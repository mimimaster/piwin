/**
 * Mount gate for the per-turn change summary in chat rows.
 *
 * A turn the Host recorded gets the TurnChangeBar (exact counts, one-click
 * undo / redo). Older turns, or Hosts without the record, keep the per-call
 * FilesChangedBar. Neither shows while the turn still runs: a resumed turn
 * (继续) would otherwise keep the first run's sealed card pinned under the
 * new output until the whole turn ends.
 */
import { useState, type ReactElement } from 'react';
import { TurnChangeBar } from '../turn-changes/turn-change-bar.js';
import { decodeTurnRunIds, hasVisibleTurnChangeRecord } from '../turn-changes/turn-change-index.js';
import { TurnChangeRecordPicker } from '../turn-changes/turn-change-record-picker.js';
import { useTurnChangesApi, useTurnChangeSummaries } from '../turn-changes/turn-changes-context.js';
import type { ChatMessageUi, ToolCardUi } from './chat-reducer';
import {
  FilesChangedBar,
  type FilesChangedBarRequest,
} from '../files/files-changed-bar';

export type { FilesChangedBarRequest };

export type ChatTurnFilesSummaryProps = {
  isConversationSession?: boolean;
  role: ChatMessageUi['role'];
  /** The turn is still running: its file set and line counts are not final yet. */
  turnInProgress?: boolean;
  tools: readonly ToolCardUi[];
  projectPath?: string | null;
  request?: FilesChangedBarRequest;
  onReview?: () => void;
  locale?: string;
  sessionId?: string;
  /** The turn's runIds as one string (see encodeTurnRunIds). */
  turnRunKey?: string;
};

export function ChatTurnFilesSummary(props: ChatTurnFilesSummaryProps): ReactElement | null {
  const api = useTurnChangesApi();
  const [selectedId, setSelectedId] = useState<string>();
  const eligible = props.isConversationSession !== true && props.role === 'assistant';
  const summaries = useTurnChangeSummaries(
    eligible ? props.sessionId : undefined,
    decodeTurnRunIds(props.turnRunKey),
  );
  if (props.turnInProgress === true) return null;
  if (api && eligible && summaries.length > 0) {
    const locale = props.locale === 'en' ? 'en' : 'zh-CN';
    const records = summaries.filter(hasVisibleTurnChangeRecord);
    const selected = records.find((record) => record.changeSetId === selectedId) ?? records.at(-1);
    if (!selected) return null;
    return (
      <TurnChangeBar
        key={selected.changeSetId}
        summary={selected}
        api={api}
        projectPath={props.projectPath}
        locale={locale}
        transcriptRecordIds={records.map((record) => record.changeSetId).join(' ')}
        recordPicker={records.length > 1 ? (
          <TurnChangeRecordPicker records={records} selectedId={selected.changeSetId}
            onSelect={setSelectedId} locale={locale} />
        ) : null}
      />
    );
  }
  if (props.isConversationSession === true) return null;
  if (props.role !== 'assistant') return null;
  if (props.tools.length === 0) return null;
  return (
    <FilesChangedBar
      tools={props.tools}
      {...(props.projectPath !== undefined ? { projectPath: props.projectPath } : {})}
      {...(props.request !== undefined ? { request: props.request } : {})}
      {...(props.onReview !== undefined ? { onReview: props.onReview } : {})}
      {...(props.locale === 'zh-CN' || props.locale === 'en' ? { locale: props.locale } : {})}
    />
  );
}
