import type { HostCommand, PromptAttachment } from '@piwin/contracts';
import {
  ACTIVITY_SUMMARY_MAX_ITEMS,
  AGENT_CLI_MAX_INPUT_CHARS,
  isAgentCliOpenInput,
  isBackendUserInputRespondCommand,
  isEmbeddedTuiOpenInput,
  isSupportedSystemPromptFilePath,
  isValidTerminalSize,
  isValidHostEntryName,
  isFlashcardStudyCommandType,
  isSupportedAttachmentMimeType,
  MAX_SYSTEM_PROMPT_STACK_FILES,
  parseFlashcardStudyCommand,
  QUEUED_TURN_MAX_TEXT_BYTES,
  RUN_INTERVENTION_MAX_TEXT_BYTES,
  SESSION_LIST_PAGE_MAX_ITEMS,
  SESSION_TRANSCRIPT_PAGE_MAX_BYTES,
  SESSION_TRANSCRIPT_PAGE_MAX_ITEMS,
  SESSION_TRANSCRIPT_PAGE_MIN_BYTES,
  SESSION_TRANSCRIPT_WINDOW_MAX_ITEMS,
  SESSION_USER_MESSAGE_INDEX_MAX_TICKS,
  SESSION_USER_MESSAGE_INDEX_MIN_TICKS,
} from '@piwin/contracts';
import { isSafeRemoteUsageCommand } from './remote-usage-command-validation.js';
import { isRemoteProjectId } from '@piwin/host-runtime';

import { areSafeRemoteContextRefs } from './remote-context-ref.js';
import { MAX_REMOTE_MEDIA_BASE64_CHARS } from './remote-media-refs.js';
import { isSafeRemotePermissionRulesCommand } from './remote-permission-rules.js';
import { isRecord } from './remote-record-guard.js';
import { isSafeRemoteSettingsApply } from './remote-settings-apply.js';

export function isSafeRemoteProjectLocator(value: unknown): boolean {
  return value === undefined || (typeof value === 'string' && isRemoteProjectId(value));
}

export function isSafeRemoteSessionListPageScope(scope: unknown): boolean {
  if (!isRecord(scope) || typeof scope.kind !== 'string') {
    return false;
  }
  if (scope.kind === 'general') {
    return true;
  }
  return (
    scope.kind === 'project' &&
    typeof scope.projectPath === 'string' &&
    isRemoteProjectId(scope.projectPath)
  );
}

export function isSafeRemoteSessionListScopeRef(scopeRef: unknown): boolean {
  if (scopeRef === undefined) {
    return true;
  }
  if (!isRecord(scopeRef) || typeof scopeRef.kind !== 'string') {
    return false;
  }
  if (scopeRef.kind === 'general' || scopeRef.kind === 'all-authorized') {
    return true;
  }
  return (
    scopeRef.kind === 'project' &&
    typeof scopeRef.projectId === 'string' &&
    isRemoteProjectId(scopeRef.projectId)
  );
}

export function isSafeRemoteCommand(command: HostCommand): boolean {
  if (command.type.startsWith('browser/') && 'sessionId' in command &&
      command.sessionId !== undefined &&
      (typeof command.sessionId !== 'string' || command.sessionId.trim() === '' || command.sessionId.length > 1024)) {
    return false;
  }
  // Phone-access listen/pairing is local sidecar IPC, not a Host command.
  if (command.type.startsWith('mobile-access/')) {
    return false;
  }
  // Hands out a door token; only the local sidecar transport may ask (ADR 0086).
  if (command.type.startsWith('local-shell-access/')) {
    return false;
  }
  if (isFlashcardStudyCommandType(command.type)) {
    return parseFlashcardStudyCommand(command).ok;
  }
  switch (command.type) {
    case 'agents/cli-open': {
      const input: unknown = command.input;
      // Shape/spawn-override rejection is shared with contracts; remote still
      // applies opaque project-id policy and session-id length bounds.
      return isAgentCliOpenInput(input) &&
        (input.sessionId === undefined || isSafeRemoteSegmentId(input.sessionId)) &&
        isSafeRemoteProjectLocator(input.projectPath);
    }
    case 'tui/open': {
      const input: unknown = command.input;
      return isEmbeddedTuiOpenInput(input) &&
        (input.sessionId === undefined || isSafeRemoteSegmentId(input.sessionId)) &&
        isSafeRemoteProjectLocator(input.projectPath);
    }
    case 'agents/cli-sync': return isSafeRemoteSegmentId(command.sessionId) &&
      (command.preserveNative === undefined || typeof command.preserveNative === 'boolean');
    case 'agents/cli-snapshot': return isSafeRemoteSegmentId(command.sessionId);
    case 'agents/cli-status': return isSafeRemoteSegmentId(command.sessionId);
    case 'session/backend-input-respond':
      return isBackendUserInputRespondCommand(command) && isSafeRemoteId(command.sessionId) &&
        isSafeRemoteId(command.requestId) && isSafeRemoteId(command.generationId) &&
        (command.runId === undefined || isSafeRemoteId(command.runId));
    case 'pty/write': return isSafeRemoteId(command.ptyId) && typeof command.data === 'string' && command.data.length <= AGENT_CLI_MAX_INPUT_CHARS;
    case 'pty/resize': return isSafeRemoteId(command.ptyId) && isValidTerminalSize(command.cols, command.rows);
    case 'pty/close': return isSafeRemoteId(command.ptyId);
    case 'host/create-entry': {
      const input: unknown = command.input;
      return isRecord(input) &&
        typeof input.parentPath === 'string' && input.parentPath.length > 0 &&
        input.parentPath.length <= 4096 && !input.parentPath.includes('\0') &&
        isValidHostEntryName(input.name, 'posix') &&
        (input.kind === 'directory' || input.kind === 'file');
    }
    case 'host/list-dir':
      return (
        command.path === undefined ||
        (typeof command.path === 'string' &&
          command.path.length > 0 &&
          command.path.length <= 4096)
      );
    case 'activity/summary':
      return (
        command.maxItems === undefined ||
        (typeof command.maxItems === 'number' &&
          Number.isSafeInteger(command.maxItems) &&
          command.maxItems > 0 &&
          command.maxItems <= ACTIVITY_SUMMARY_MAX_ITEMS)
      );
    case 'session/list':
      return (
        isSafeRemoteProjectLocator(command.projectPath) &&
        (command.scope === undefined ||
          command.scope.kind === 'general' ||
          (command.scope.kind === 'project' && isRemoteProjectId(command.scope.projectPath))) &&
        isSafeRemoteSessionListScopeRef(command.scopeRef) &&
        (command.allScopes === undefined ||
          command.allScopes === true ||
          command.allScopes === false) &&
        (command.order === undefined ||
          command.order === 'updated' ||
          command.order === 'alphabetical') &&
        (command.maxItems === undefined ||
          (typeof command.maxItems === 'number' &&
            Number.isSafeInteger(command.maxItems) &&
            command.maxItems > 0))
      );
    case 'session/list-page': {
      const query: unknown = command.query;
      if (!isRecord(query) || !isRecord(query.scope)) {
        return false;
      }
      return (
        isSafeRemoteSessionListPageScope(query.scope) &&
        (query.lifecycle === 'active' || query.lifecycle === 'archived') &&
        (query.order === 'updated' || query.order === 'alphabetical') &&
        typeof query.limit === 'number' &&
        Number.isSafeInteger(query.limit) &&
        query.limit > 0 &&
        query.limit <= SESSION_LIST_PAGE_MAX_ITEMS &&
        (query.anchorSessionId === undefined ||
          (typeof query.anchorSessionId === 'string' &&
            query.anchorSessionId.length > 0 &&
            query.anchorSessionId.length <= 256)) &&
        (query.cursor === undefined ||
          (typeof query.cursor === 'string' && query.cursor.length <= 512))
      );
    }
    case 'session/foreground-run':
    case 'agents/workflows':
    case 'session/lineage':
    case 'session/runtime-status':
    case 'session/context-get':
      return isSafeRemoteId(command.sessionId);
    case 'session/resources':
      return typeof command.sessionId === 'string' && isSafeRemoteId(command.sessionId);
    case 'agents/workflow-report':
      return isSafeRemoteId(command.sessionId) && typeof command.workflowId === 'string' && /^wf_[a-zA-Z0-9_-]{1,128}$/.test(command.workflowId);
    case 'session/reload-runtime':
      return (
        isSafeRemoteId(command.sessionId) &&
        command.expectedSettingsRevision.length > 0 &&
        command.expectedSettingsRevision.length <= 256 &&
        (command.when === 'now' || command.when === 'after-current-run')
      );
    case 'session/list-children':
      return isSafeRemoteId(command.parentSessionId);
    case 'session/duplicate':
      return (
        isSafeRemoteId(command.sessionId) &&
        (command.name === undefined || command.name.length <= 512) &&
        (command.targetScope === undefined || command.targetScope.kind === 'general') &&
        command.messageProjection === 'none'
      );
    case 'session/fork':
      return (
        isSafeRemoteId(command.sessionId) &&
        (command.messageId === undefined || isSafeRemoteId(command.messageId)) &&
        (command.name === undefined || command.name.length <= 512) &&
        command.workspaceStrategy === 'shared' &&
        command.messageProjection === 'none'
      );
    case 'session/handoff':
      return (
        isSafeRemoteId(command.sessionId) &&
        (command.instructions === undefined || command.instructions.length <= 4000)
      );
    case 'session/handoff-summary':
      return isSafeRemoteId(command.sessionId);
    case 'session/truncate-from':
      return (
        isSafeRemoteId(command.sessionId) &&
        isSafeRemoteId(command.messageId) &&
        (command.messageProjection === 'tail' || command.messageProjection === 'none')
      );
    case 'session/branch-list':
      return isSafeRemoteId(command.sessionId);
    case 'session/branch-switch':
      return (
        isSafeRemoteId(command.sessionId) &&
        isSafeRemoteId(command.targetMessageId) &&
        (command.confirm === undefined || typeof command.confirm === 'boolean') &&
        (command.messageProjection === undefined ||
          command.messageProjection === 'tail' ||
          command.messageProjection === 'none')
      );
    case 'session/compact':
      return (
        isSafeRemoteId(command.sessionId) &&
        (command.customInstructions === undefined ||
          Buffer.byteLength(command.customInstructions, 'utf8') <= 64 * 1024) &&
        (command.targetModel === undefined ||
          (isSafeRemoteId(command.targetModel.providerId) &&
            isSafeRemoteId(command.targetModel.modelId)))
      );
    case 'session/compact-abort':
      return isSafeRemoteId(command.sessionId);
    case 'session/transcript-page': {
      const query: unknown = command.query;
      if (!isRecord(query)) return false;
      return (
        typeof query.sessionId === 'string' &&
        query.sessionId.length > 0 &&
        query.sessionId.length <= 256 &&
        typeof query.limit === 'number' &&
        Number.isSafeInteger(query.limit) &&
        query.limit > 0 &&
        query.limit <= SESSION_TRANSCRIPT_PAGE_MAX_ITEMS &&
        typeof query.maximumBytes === 'number' &&
        Number.isSafeInteger(query.maximumBytes) &&
        query.maximumBytes >= SESSION_TRANSCRIPT_PAGE_MIN_BYTES &&
        query.maximumBytes <= SESSION_TRANSCRIPT_PAGE_MAX_BYTES &&
        (query.beforeCursor === undefined ||
          (typeof query.beforeCursor === 'string' && query.beforeCursor.length <= 512))
      );
    }
    case 'session/user-message-index': {
      const query: unknown = command.query;
      if (!isRecord(query)) return false;
      const hasStart = query.startOrdinal !== undefined;
      const hasEnd = query.endOrdinal !== undefined;
      if (hasStart !== hasEnd) return false;
      const rangeValid =
        !hasStart ||
        (typeof query.startOrdinal === 'number' &&
          Number.isSafeInteger(query.startOrdinal) &&
          query.startOrdinal >= 0 &&
          typeof query.endOrdinal === 'number' &&
          Number.isSafeInteger(query.endOrdinal) &&
          query.endOrdinal >= query.startOrdinal);
      return (
        typeof query.sessionId === 'string' &&
        query.sessionId.length > 0 &&
        query.sessionId.length <= 256 &&
        typeof query.maximumTicks === 'number' &&
        Number.isSafeInteger(query.maximumTicks) &&
        query.maximumTicks >= SESSION_USER_MESSAGE_INDEX_MIN_TICKS &&
        query.maximumTicks <= SESSION_USER_MESSAGE_INDEX_MAX_TICKS &&
        rangeValid
      );
    }
    case 'session/transcript-window': {
      const query: unknown = command.query;
      if (!isRecord(query)) return false;
      return (
        typeof query.sessionId === 'string' &&
        query.sessionId.length > 0 &&
        query.sessionId.length <= 256 &&
        typeof query.anchorMessageId === 'string' &&
        query.anchorMessageId.length > 0 &&
        query.anchorMessageId.length <= 256 &&
        typeof query.beforeItems === 'number' &&
        Number.isSafeInteger(query.beforeItems) &&
        query.beforeItems >= 0 &&
        typeof query.afterItems === 'number' &&
        Number.isSafeInteger(query.afterItems) &&
        query.afterItems >= 0 &&
        query.beforeItems + query.afterItems + 1 <= SESSION_TRANSCRIPT_WINDOW_MAX_ITEMS &&
        typeof query.maximumBytes === 'number' &&
        Number.isSafeInteger(query.maximumBytes) &&
        query.maximumBytes >= SESSION_TRANSCRIPT_PAGE_MIN_BYTES &&
        query.maximumBytes <= SESSION_TRANSCRIPT_PAGE_MAX_BYTES
      );
    }
    case 'session/create':
      return (
        command.input.projectPath === undefined &&
        command.input.cwd === undefined &&
        command.input.parentSessionId === undefined &&
        command.input.subagent === undefined &&
        (command.input.scope === undefined || command.input.scope.kind === 'general') &&
        (command.input.projectId === undefined || isRemoteProjectId(command.input.projectId))
      );
    case 'session/prompt':
      return (
        (command.input.attachments === undefined ||
          (command.input.attachments.length <= 8 &&
            command.input.attachments.every(isSafeRemoteAttachment))) &&
        areSafeRemoteContextRefs(command.input.contextRefs) &&
        command.input.text.length <= 512_000 &&
        (command.input.branchFromMessageId === undefined ||
          isSafeRemoteId(command.input.branchFromMessageId))
      );
    case 'settings/apply':
      return isSafeRemoteSettingsApply(command);
    case 'permissions/get-rules':
    case 'permissions/set-rules':
      return isSafeRemotePermissionRulesCommand(command);
    case 'todo/get':
      return isSafeRemoteId(command.sessionId);
    case 'todo/set':
      return (
        isSafeRemoteId(command.sessionId) &&
        command.items.length <= 64 &&
        (command.expectedRevision === undefined ||
          (command.expectedRevision.length > 0 && command.expectedRevision.length <= 256))
      );
    case 'notes/write':
      return command.input.title.length <= 512 && command.input.content.length <= 256 * 1024;
    case 'notes/update':
      return (
        isSafeRemoteId(command.input.id) &&
        (command.input.expectedContentHash === undefined ||
          (command.input.expectedContentHash.length > 0 &&
            command.input.expectedContentHash.length <= 256))
      );
    case 'notes/delete':
      return (
        isSafeRemoteId(command.noteId) &&
        (command.expectedContentHash === undefined ||
          (command.expectedContentHash.length > 0 && command.expectedContentHash.length <= 256))
      );
    case 'session/queued-turn-submit':
      return isSafeQueuedTurnCommand(
        command.sessionId,
        command.queuedTurnId,
        command.userMessageId,
        command.input,
      );
    case 'session/queued-turn-edit':
      return (
        isSafeQueuedTurnCommand(
          command.sessionId,
          command.queuedTurnId,
          undefined,
          command.input,
        ) &&
        Number.isSafeInteger(command.expectedRevision) &&
        command.expectedRevision > 0
      );
    case 'session/queued-turn-list':
      return isSafeRemoteId(command.sessionId);
    case 'session/queued-turn-cancel':
      return (
        isSafeRemoteId(command.sessionId) &&
        isSafeRemoteId(command.queuedTurnId) &&
        Number.isSafeInteger(command.expectedRevision) &&
        command.expectedRevision > 0
      );
    case 'session/queued-turn-reorder':
      return (
        isSafeRemoteId(command.sessionId) &&
        Number.isSafeInteger(command.expectedQueueRevision) &&
        command.expectedQueueRevision >= 0 &&
        command.orderedQueuedTurnIds.length <= 20 &&
        command.orderedQueuedTurnIds.every(isSafeRemoteId)
      );
    case 'session/replace-run':
      return (
        isSafeQueuedTurnCommand(
          command.sessionId,
          command.queuedTurnId,
          command.userMessageId,
          command.input,
        ) && isSafeRemoteId(command.runId)
      );
    case 'session/steer':
      return (
        command.message.length <= 512_000 &&
        (command.clientMessageId === undefined || command.clientMessageId.length <= 256)
      );
    case 'session/cold-storage-status':
    case 'session/cold-storage-reconcile':
      return true;
    case 'session/cold-storage-plan':
      return (
        command.sessionIds === undefined ||
        (command.sessionIds.length <= 128 && command.sessionIds.every(isSafeRemoteId))
      );
    case 'session/cold-storage-execute':
      return (
        isSafeRemoteId(command.planId) &&
        command.confirmationDigest.length > 0 &&
        command.confirmationDigest.length <= 512
      );
    case 'session/cold-storage-restore':
      return isSafeRemoteId(command.sessionId) && command.packPath === undefined;
    case 'session/cold-storage-import':
      // Import resolves an arbitrary Host-absolute packPath. Selecting that
      // file is a local-sidecar operation, like preview/read-local-file:
      // remote clients must not send this command even as the operator.
      return false;
    case 'plan/get':
      return isSafeRemoteId(command.sessionId);
    case 'plan/select-mode':
      return (
        isSafeRemoteId(command.request.sessionId) &&
        isSafeRemoteId(command.request.planId) &&
        (command.request.mode === 'inline' || command.request.mode === 'subagent-driven') &&
        Number.isSafeInteger(command.request.expectedRevision) &&
        command.request.expectedRevision >= 0
      );
    case 'plan/execute':
      return (
        isSafeRemoteId(command.request.sessionId) &&
        isSafeRemoteId(command.request.planId) &&
        (command.request.mode === 'inline' || command.request.mode === 'subagent-driven') &&
        (command.request.expectedRevision === undefined ||
          (Number.isSafeInteger(command.request.expectedRevision) &&
            command.request.expectedRevision >= 0))
      );
    case 'plan/abort':
      return isSafeRemoteId(command.sessionId) && isSafeRemoteId(command.planId);
    case 'walkthrough/list':
      return (
        isSafeRemoteId(command.sessionId) &&
        (command.knownMessageIds === undefined ||
          (command.knownMessageIds.length <= 256 && command.knownMessageIds.every(isSafeRemoteId)))
      );
    case 'walkthrough/generate':
      return (
        isSafeRemoteId(command.sessionId) &&
        isSafeRemoteId(command.messageId) &&
        (command.runId === undefined || isSafeRemoteId(command.runId))
      );
    case 'walkthrough/cancel':
      return (
        isSafeRemoteId(command.sessionId) &&
        isSafeRemoteId(command.messageId) &&
        (command.generationId === undefined || isSafeRemoteId(command.generationId))
      );
    case 'usage/get-session':
    case 'extension/ui_surface_get':
      return isSafeRemoteId(command.sessionId);
    case 'extension/ui_resolve':
      return (
        isSafeRemoteId(command.requestId) &&
        (command.value === undefined || Buffer.byteLength(command.value, 'utf8') <= 64 * 1024)
      );
    case 'session/follow_up':
      return (
        command.message.length <= 512_000 &&
        (command.clientMessageId === undefined || command.clientMessageId.length <= 256)
      );
    case 'run/intervention-submit':
      return (
        command.sessionId.length > 0 &&
        command.sessionId.length <= 256 &&
        command.runId.length > 0 &&
        command.runId.length <= 256 &&
        command.interventionId.length > 0 &&
        command.interventionId.length <= 256 &&
        command.userMessageId.length > 0 &&
        command.userMessageId.length <= 256 &&
        isSafeInterventionInput(command.input) &&
        (command.adoptQueuedTurn === undefined ||
          (command.adoptQueuedTurn.queuedTurnId.length > 0 &&
            command.adoptQueuedTurn.queuedTurnId.length <= 256 &&
            Number.isSafeInteger(command.adoptQueuedTurn.expectedRevision) &&
            command.adoptQueuedTurn.expectedRevision > 0))
      );
    case 'run/intervention-edit':
      return (
        command.sessionId.length > 0 &&
        command.sessionId.length <= 256 &&
        command.runId.length > 0 &&
        command.runId.length <= 256 &&
        command.interventionId.length > 0 &&
        command.interventionId.length <= 256 &&
        Number.isSafeInteger(command.expectedRevision) &&
        command.expectedRevision > 0 &&
        isSafeInterventionInput(command.input)
      );
    case 'run/intervention-cancel':
      return (
        command.sessionId.length > 0 &&
        command.sessionId.length <= 256 &&
        command.runId.length > 0 &&
        command.runId.length <= 256 &&
        command.interventionId.length > 0 &&
        command.interventionId.length <= 256 &&
        Number.isSafeInteger(command.expectedRevision) &&
        command.expectedRevision > 0
      );
    case 'run/idle-loop-dismiss':
      return (
        command.sessionId.length > 0 &&
        command.sessionId.length <= 256 &&
        command.runId.length > 0 &&
        command.runId.length <= 256
      );
    case 'preview/resolve-path':
      // ADR 0052 §6: the Host interprets the raw path for any client, but the
      // answer is a logical target — a host-absolute `local-file` target is
      // refused on projection (see denyRemoteLocalFileTarget).
      return (
        typeof command.input.rawPath === 'string' &&
        command.input.rawPath.length > 0 &&
        command.input.rawPath.length <= 4096 &&
        !command.input.rawPath.includes('\0') &&
        (command.input.projectPath === undefined ||
          (typeof command.input.projectPath === 'string' &&
            command.input.projectPath.length <= 4096)) &&
        (command.input.sessionId === undefined ||
          (typeof command.input.sessionId === 'string' &&
            command.input.sessionId.length > 0 &&
            command.input.sessionId.length <= 256))
      );
    case 'preview/read-local-file':
      // ADR 0052 Slice 4: host-absolute path preview is local-sidecar only.
      // Remote clients must not send this command even as the operator.
      return false;
    case 'preview/export-local-file':
      // Save As byte export is local-sidecar only (same boundary as Slice 4).
      return false;
    case 'media/save':
      return (
        (command.input.source === 'file-picker' ||
          command.input.source === 'drop' ||
          command.input.source === 'paste') &&
        isSupportedAttachmentMimeType(command.input.mimeType) &&
        command.input.base64Data.length > 0 &&
        command.input.base64Data.length <= MAX_REMOTE_MEDIA_BASE64_CHARS
      );
    case 'media/save-begin':
      return (
        /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(command.input.sessionId) &&
        (command.input.source === 'file-picker' ||
          command.input.source === 'drop' ||
          command.input.source === 'paste') &&
        isSupportedAttachmentMimeType(command.input.mimeType) &&
        Number.isSafeInteger(command.input.byteSize) &&
        command.input.byteSize > 0 &&
        command.input.byteSize <= 10 * 1024 * 1024
      );
    case 'media/save-chunk':
      return (
        /^[A-Za-z0-9-]{8,128}$/.test(command.input.uploadId) &&
        Number.isSafeInteger(command.input.chunkIndex) &&
        command.input.chunkIndex >= 0 &&
        command.input.base64Data.length > 0 &&
        command.input.base64Data.length <= MAX_REMOTE_MEDIA_BASE64_CHARS
      );
    case 'media/save-finish':
    case 'media/save-abort':
      return /^[A-Za-z0-9-]{8,128}$/.test(command.input.uploadId);
    case 'media/read':
      // Logical-id addressing only; charset matches the media vault's safe
      // segment domain so traversal-shaped ids never reach the runtime.
      return (
        /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(command.input.sessionId) &&
        /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(command.input.assetId) &&
        (command.input.variant === undefined ||
          command.input.variant === 'full' ||
          command.input.variant === 'thumb') &&
        (command.input.thumbEdge === undefined ||
          command.input.thumbEdge === 256 ||
          command.input.thumbEdge === 384) &&
        (command.input.maxBytes === undefined ||
          (Number.isSafeInteger(command.input.maxBytes) &&
            command.input.maxBytes >= 1024 &&
            command.input.maxBytes <= 8 * 1024 * 1024)) &&
        (command.input.offset === undefined ||
          (Number.isSafeInteger(command.input.offset) &&
            command.input.offset >= 0 &&
            command.input.offset <= 50 * 1024 * 1024)) &&
        (command.input.length === undefined ||
          (Number.isSafeInteger(command.input.length) &&
            command.input.length > 0 &&
            command.input.length <= 8 * 1024 * 1024))
      );
    case 'media/list': {
      const input = command.input;
      if (!isRecord(input)) {
        return false;
      }
      return (
        (input.kind === undefined ||
          input.kind === 'image' ||
          input.kind === 'video' ||
          input.kind === 'file') &&
        (input.query === undefined || input.query.length <= 512) &&
        (input.cursor === undefined || input.cursor.length <= 512) &&
        (input.limit === undefined ||
          (Number.isSafeInteger(input.limit) && input.limit > 0 && input.limit <= 80))
      );
    }
    case 'media/delete':
      return (
        /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(command.input.sessionId) &&
        /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(command.input.assetId)
      );
    case 'host/runtime-resources':
      return true;
    case 'notes/list':
      return (
        (command.collection === undefined || command.collection.length <= 256) &&
        (command.tags === undefined ||
          (command.tags.length <= 32 && command.tags.every((tag) => tag.length <= 128)))
      );
    case 'notes/read':
      return isSafeRemoteId(command.noteId);
    case 'notes/search':
      return (
        Buffer.byteLength(command.query.query, 'utf8') <= 16 * 1024 &&
        (command.query.collection === undefined || command.query.collection.length <= 256) &&
        (command.query.tags === undefined ||
          (command.query.tags.length <= 32 &&
            command.query.tags.every((tag) => tag.length <= 128))) &&
        (command.query.limit === undefined ||
          (Number.isSafeInteger(command.query.limit) &&
            command.query.limit > 0 &&
            command.query.limit <= 100)) &&
        (command.query.mode === undefined ||
          command.query.mode === 'auto' ||
          command.query.mode === 'fts' ||
          command.query.mode === 'vector' ||
          command.query.mode === 'hybrid')
      );
    case 'flashcards/list':
      return (
        command.sourceFolder === undefined &&
        (command.deck === undefined || command.deck.length <= 256) &&
        (command.sourceNoteId === undefined || isSafeRemoteId(command.sourceNoteId)) &&
        (command.sequenceId === undefined || isSafeRemoteId(command.sequenceId))
      );
    case 'flashcards/decks':
      return true;
    case 'flashcards/queue':
      return command.deck === undefined || command.deck.length <= 256;
    case 'flashcards/rate':
      return (
        isSafeRemoteId(command.cardId) &&
        (command.rating === 'again' ||
          command.rating === 'hard' ||
          command.rating === 'good' ||
          command.rating === 'easy')
      );
    case 'usage/get-rollup':
    case 'usage/list-recent':
      return isSafeRemoteUsageCommand(command);
    case 'web/search-log-list':
      return (
        (command.limit === undefined ||
          (Number.isSafeInteger(command.limit) && command.limit > 0 && command.limit <= 200)) &&
        (command.offset === undefined ||
          (Number.isSafeInteger(command.offset) && command.offset >= 0 && command.offset <= 100_000)) &&
        (command.status === undefined || command.status === 'all' || command.status === 'failed')
      );
    case 'skills/list':
    case 'prompts/list':
    case 'system-prompts/list-files':
      return command.projectPath === undefined;
    case 'system-prompts/read-files':
      return (
        command.projectPath === undefined &&
        Array.isArray(command.paths) &&
        command.paths.length > 0 &&
        command.paths.length <= MAX_SYSTEM_PROMPT_STACK_FILES &&
        command.paths.every(isSafeRemoteSystemPromptRelativePath)
      );
    case 'preview/read-trusted-text':
      // Config-root-relative only. Reject absolute paths, traversal, and
      // media-vault prefixes before the command reaches the runtime.
      return (
        isSafeTrustedTextRelativePath(command.input.relativePath) &&
        (command.input.maxBytes === undefined ||
          (Number.isSafeInteger(command.input.maxBytes) &&
            command.input.maxBytes >= 1024 &&
            command.input.maxBytes <= 512 * 1024))
      );
    case 'skills/read':
      // Remote clients may only use the logical skillId; legacyPath and
      // projectPath are Host-local compatibility hints and stay disabled.
      return (
        typeof command.skillId === 'string' &&
        command.skillId.trim().length > 0 &&
        command.skillId.length <= 256 &&
        command.legacyPath === undefined &&
        command.projectPath === undefined &&
        (command.maxBytes === undefined ||
          (Number.isSafeInteger(command.maxBytes) &&
            command.maxBytes >= 1024 &&
            command.maxBytes <= 512 * 1024))
      );
    case 'pi-environment/detect':
    case 'pi-environment/preview':
    case 'pi-environment/apply':
      return true;
    case 'extensions/list':
      return command.projectPath === undefined;
    case 'marketplace/catalog-list':
      return (
        (command.query === undefined || command.query.length <= 256) &&
        (command.kinds === undefined || command.kinds.length <= 8) &&
        (command.cachedOnly === undefined || typeof command.cachedOnly === 'boolean')
      );
    case 'marketplace/catalog-get':
      return command.entryId.trim().length > 0 && command.entryId.length <= 256;
    case 'marketplace/installed-list':
      // Client paths are never Host paths (ADR 0047 §12).
      return (
        command.projectPath === undefined &&
        (command.sessionId === undefined || command.sessionId.length <= 256)
      );
    case 'extensions/set_enabled':
      return command.extensionId.trim().length > 0 && command.extensionId.length <= 256 &&
        (command.managed === undefined || typeof command.managed === 'boolean');
    case 'extensions/apply':
      return (
        command.sessionId.trim().length > 0 &&
        command.sessionId.length <= 256 &&
        (command.expectedSettingsRevision === undefined ||
          command.expectedSettingsRevision.length <= 256) &&
        (command.expectedRegistryRevision === undefined ||
          command.expectedRegistryRevision.length <= 256) &&
        (command.targetExtensionSetRevision === undefined ||
          command.targetExtensionSetRevision.length <= 256) &&
        (command.deploymentId === undefined || command.deploymentId.length <= 256)
      );
    case 'session/set-composer-profile':
      return (
        isSafeRemoteId(command.sessionId) &&
        (command.orchestrationSchemeId === undefined ||
          command.orchestrationSchemeId.length <= 256) &&
        (command.systemPromptPresetId === undefined ||
          command.systemPromptPresetId.length <= 128)
      );
    case 'session/tool-output':
      return (
        typeof command.sessionId === 'string' &&
        command.sessionId.length > 0 &&
        command.sessionId.length <= 256 &&
        typeof command.messageId === 'string' &&
        command.messageId.length > 0 &&
        command.messageId.length <= 256 &&
        typeof command.toolCallId === 'string' &&
        command.toolCallId.length > 0 &&
        command.toolCallId.length <= 256 &&
        (command.maxBytes === undefined ||
          (Number.isSafeInteger(command.maxBytes) &&
            command.maxBytes >= 1024 &&
            command.maxBytes <= 512 * 1024))
      );
    default:
      return true;
  }
}

function isSafeInterventionInput(
  input: import('@piwin/contracts').UserInstructionPayload,
): boolean {
  return (
    Buffer.byteLength(input.text, 'utf8') <= RUN_INTERVENTION_MAX_TEXT_BYTES &&
    (input.attachments === undefined ||
      (input.attachments.length <= 8 && input.attachments.every(isSafeRemoteAttachment))) &&
    areSafeRemoteContextRefs(input.contextRefs)
  );
}

export function isSafeQueuedTurnCommand(
  sessionId: string,
  queuedTurnId: string,
  userMessageId: string | undefined,
  input: import('@piwin/contracts').PromptInput,
): boolean {
  return (
    isSafeRemoteId(sessionId) &&
    isSafeRemoteId(queuedTurnId) &&
    (userMessageId === undefined || isSafeRemoteId(userMessageId)) &&
    Buffer.byteLength(input.text, 'utf8') <= QUEUED_TURN_MAX_TEXT_BYTES &&
    (input.attachments === undefined ||
      (input.attachments.length <= 8 && input.attachments.every(isSafeRemoteAttachment))) &&
    areSafeRemoteContextRefs(input.contextRefs) &&
    input.source === undefined &&
    input.resumeCheckpointId === undefined
  );
}

export function isSafeRemoteId(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 256 &&
    !value.includes('\0') &&
    !value.includes('\\') &&
    !value.includes('..')
  );
}

export function isSafeRemoteSegmentId(value: string): boolean {
  return isSafeRemoteId(value) && !value.includes('/') && value !== '.';
}

export function isSafeRemoteSystemPromptRelativePath(entry: unknown): boolean {
  if (typeof entry !== 'string' || entry.length > 4096) {
    return false;
  }
  const trimmed = entry.trim();
  if (
    trimmed.length === 0 ||
    trimmed.includes('\0') ||
    trimmed.includes('\\') ||
    trimmed.startsWith('~') ||
    trimmed.startsWith('/') ||
    /^[A-Za-z]:/.test(trimmed)
  ) {
    return false;
  }
  const segments = trimmed.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return false;
  }
  return isSupportedSystemPromptFilePath(trimmed);
}

/**
 * Remote preview paths must be config-root-relative, posix, and never the
 * media vault. Absolute / traversal shapes stay at the guard so they never
 * become a Host filesystem probe.
 */
export function isSafeTrustedTextRelativePath(relativePath: string): boolean {
  if (typeof relativePath !== 'string' || relativePath.length === 0 || relativePath.length > 512) {
    return false;
  }
  if (relativePath.includes('\\') || relativePath.includes('..')) {
    return false;
  }
  if (relativePath.startsWith('/') || /^[A-Za-z]:/.test(relativePath)) {
    return false;
  }
  if (relativePath === 'media' || relativePath.startsWith('media/')) {
    return false;
  }
  return /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/.test(relativePath);
}

export function isSafeRemoteAttachment(attachment: PromptAttachment): boolean {
  return (
    attachment.kind === 'media' &&
    typeof attachment.path === 'string' &&
    attachment.path.startsWith('remote-asset:') &&
    attachment.path.length > 'remote-asset:'.length
  );
}
