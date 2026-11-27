/**
 * Versioned recovery checkpoint store and protection evaluator for recyclable
 * Desktop content units (Phase 2).
 *
 * Reuses `canReclaimComposerDrafts` and `transcript-reading-storage` so draft
 * truncation limits (16k chars), unrecoverable attachment chips, IME state,
 * and reading anchors are enforced through one authoritative code path.
 */
import {
  CONTENT_UNIT_CHECKPOINT_VERSION,
  type ContentUnitCheckpoint,
  type ContentUnitKind,
  type ContentUnitProtectionReason,
  type ContentUnitReadingAnchor,
} from '@piwin/contracts';
import {
  canReclaimComposerDrafts,
  type ComposerReclaimInput,
} from '../composer/composer-draft-reclaim.js';
import {
  readStoredTranscriptReadingPosition,
  writeStoredTranscriptReadingPosition,
} from '../conversation/transcript-reading-storage.js';

export const CONTENT_UNIT_CHECKPOINT_KEY_PREFIX = 'piwin.desktop.content-unit-checkpoint.v1';

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function contentUnitCheckpointKey(partitionId: string, unitId: string): string {
  return `${CONTENT_UNIT_CHECKPOINT_KEY_PREFIX}:${encodeURIComponent(partitionId)}:${encodeURIComponent(unitId)}`;
}

export type ContentUnitProtectionInput = {
  visible: boolean;
  focused: boolean;
  activeInput: boolean;
  imeComposing: boolean;
  draftWriting: boolean;
  /** Live composer draft state; undefined fails closed as draft-unpersistable. */
  draftState: ComposerReclaimInput | undefined;
  activeRunConfirmation: boolean;
  recording: boolean;
  activePty: boolean;
  restoring: boolean;
};

function hasPendingAttachments(draftState: ComposerReclaimInput): boolean {
  for (const snap of draftState.draftSnapshots.values()) {
    if (snap.attachments.length > 0) return true;
  }
  for (const snap of draftState.sessionSnapshots.values()) {
    if (snap.attachments.length > 0) return true;
  }
  return false;
}

/**
 * Compute all active protection reasons for a content unit.
 * Never drops durability protections: >16k drafts or unrecoverable attachment
 * chips always raise explicit protection reasons.
 */
export function evaluateContentUnitProtection(
  input: ContentUnitProtectionInput,
): ContentUnitProtectionReason[] {
  const reasons: ContentUnitProtectionReason[] = [];
  if (input.visible) reasons.push('visible');
  if (input.focused) reasons.push('focused');
  if (input.activeInput) reasons.push('active-input');
  if (input.imeComposing) reasons.push('ime-composing');
  if (input.draftWriting) reasons.push('draft-writing');

  if (input.draftState === undefined) {
    reasons.push('draft-unpersistable');
  } else {
    if (hasPendingAttachments(input.draftState)) {
      reasons.push('attachment-unrecoverable');
    }
    if (!canReclaimComposerDrafts(input.draftState)) {
      reasons.push('draft-unpersistable');
    }
  }

  if (input.activeRunConfirmation) reasons.push('active-run-confirmation');
  if (input.recording) reasons.push('recording');
  if (input.activePty) reasons.push('active-pty');
  if (input.restoring) reasons.push('restoring');
  return reasons;
}

export function buildContentUnitCheckpoint(args: {
  checkpointId: string;
  unitId: string;
  kind: ContentUnitKind;
  hostInstanceId: string;
  partitionId: string;
  sessionId: string;
  branchHeadId?: string;
  readingAnchor: ContentUnitReadingAnchor;
  expandedMessageIds?: string[];
  subscriptionRevision?: number;
  subscriptionFenceSeq?: number;
  draftsDurable: boolean;
  committedAtMs?: number;
}): ContentUnitCheckpoint {
  return {
    version: CONTENT_UNIT_CHECKPOINT_VERSION,
    checkpointId: args.checkpointId,
    unitId: args.unitId,
    kind: args.kind,
    hostInstanceId: args.hostInstanceId,
    partitionId: args.partitionId,
    sessionId: args.sessionId,
    ...(args.branchHeadId === undefined ? {} : { branchHeadId: args.branchHeadId }),
    readingAnchor: {
      followTail: args.readingAnchor.followTail,
      messageId: args.readingAnchor.messageId,
      offsetPx: args.readingAnchor.offsetPx,
    },
    ...(args.expandedMessageIds === undefined
      ? {}
      : { expandedMessageIds: [...args.expandedMessageIds] }),
    ...(args.subscriptionRevision === undefined
      ? {}
      : { subscriptionRevision: args.subscriptionRevision }),
    ...(args.subscriptionFenceSeq === undefined
      ? {}
      : { subscriptionFenceSeq: args.subscriptionFenceSeq }),
    draftsDurable: args.draftsDurable,
    committedAtMs: args.committedAtMs ?? Date.now(),
  };
}

export function saveContentUnitCheckpoint(
  checkpoint: ContentUnitCheckpoint,
  storage?: StorageLike,
): boolean {
  const resolved = storage ?? (typeof window === 'undefined' ? undefined : window.localStorage);
  if (!resolved) return false;
  try {
    resolved.setItem(
      contentUnitCheckpointKey(checkpoint.partitionId, checkpoint.unitId),
      JSON.stringify(checkpoint),
    );
    const existing = readStoredTranscriptReadingPosition(checkpoint.sessionId, resolved);
    writeStoredTranscriptReadingPosition(
      checkpoint.sessionId,
      {
        followTail: checkpoint.readingAnchor.followTail,
        anchor:
          checkpoint.readingAnchor.followTail || checkpoint.readingAnchor.messageId === null
            ? null
            : {
                messageId: checkpoint.readingAnchor.messageId,
                offset: checkpoint.readingAnchor.offsetPx,
              },
        lastSeenMessageId: existing?.lastSeenMessageId ?? checkpoint.readingAnchor.messageId,
        lastUserMessageId: existing?.lastUserMessageId ?? null,
      },
      resolved,
    );
    return true;
  } catch {
    return false;
  }
}

export function loadContentUnitCheckpoint(
  partitionId: string,
  unitId: string,
  storage?: StorageLike,
): ContentUnitCheckpoint | null {
  const resolved = storage ?? (typeof window === 'undefined' ? undefined : window.localStorage);
  if (!resolved) return null;
  try {
    const raw = resolved.getItem(contentUnitCheckpointKey(partitionId, unitId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ContentUnitCheckpoint> | null;
    if (
      !parsed ||
      parsed.version !== CONTENT_UNIT_CHECKPOINT_VERSION ||
      typeof parsed.checkpointId !== 'string' ||
      typeof parsed.unitId !== 'string' ||
      typeof parsed.sessionId !== 'string' ||
      typeof parsed.partitionId !== 'string' ||
      parsed.partitionId !== partitionId ||
      parsed.unitId !== unitId ||
      !parsed.readingAnchor ||
      typeof parsed.readingAnchor.followTail !== 'boolean'
    ) {
      return null;
    }
    const readingPos = readStoredTranscriptReadingPosition(parsed.sessionId, resolved);
    if (readingPos) {
      if (!readingPos.followTail && readingPos.anchor) {
        return {
          ...(parsed as ContentUnitCheckpoint),
          readingAnchor: {
            followTail: false,
            messageId: readingPos.anchor.messageId,
            offsetPx: readingPos.anchor.offset,
          },
        };
      }
      if (readingPos.followTail) {
        return {
          ...(parsed as ContentUnitCheckpoint),
          readingAnchor: {
            followTail: true,
            messageId: null,
            offsetPx: 0,
          },
        };
      }
    }
    return parsed as ContentUnitCheckpoint;
  } catch {
    return null;
  }
}
