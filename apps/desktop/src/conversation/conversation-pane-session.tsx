import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import {
  classifyCompactionNoOp,
  formatError,
  parseSessionContextSnapshot,
  type ExecutionRunRecord,
  type HostServerMessage,
  type ModelRef,
  type SessionResumeData,
  type SessionScope,
  type PromptAttachment,
  type PromptContextRef,
  type SessionTranscriptMessage,
  type ThinkingLevel,
  type ThemeManifest,
} from '@piwin/contracts';
import { ARTIFACT_KIT_VERSION } from '@piwin/contracts';
import type { PendingContextRefItem } from '../hooks/use-composer-context-refs.js';
import { chatUiReducer, createInitialChatUiState } from './chat-reducer.js';
import {
  estimateTranscriptTokens,
  isChatCompactPendingOccupancy,
  selectContextRingView,
} from '../context/context-telemetry-selector.js';
import { resolveExternalContextFallback } from '../context/external-context-fallback.js';
import { ComposerCard } from '../composer/composer-card.js';
import { ComposerStatsLine } from '../composer/composer-stats-line.js';
import { useExtensionUiSurface } from '../hooks/use-extension-ui-surface.js';
import { useCompactionContextRecovery } from '../hooks/use-compaction-context-recovery';
import { useSessionUsageTotals } from '../hooks/use-session-usage-totals.js';
import type { ComposerPlusSubmenu } from '../composer/composer-plus-menu.js';
import { buildPaneComposerProps } from '../composer/pane-composer-props.js';
import type { HostClient } from '../host/host-client.js';
import { createGestureIdempotencyKey } from '../gesture-idempotency.js';
import { hostFailureNotice } from '../host/host-problem-copy.js';
import { normalizeCompactCustomInstructions, parseComposerSlashSubmit } from '../slash/index.js';
import {
  foregroundMismatchNotice,
  readForegroundProblem,
  requestPromptWithForeground,
} from '../composer/prompt-foreground.js';
import { ConversationPaneTranscript } from './conversation-pane-transcript.js';
import { createStreamEventBuffer } from './stream-event-buffer.js';
import { readArtifactHostTheme, readInlineArtifactWidth } from './inline-artifact-width.js';

import { MediaPreviewReadProvider } from '../media/media-preview-read-context.js';
import type { MediaPreviewReader } from './transcript-media-preview.js';
import type { ArtifactCanvasTarget } from '../artifact/artifact-canvas-model.js';
import {
  ToolOutputReaderContext,
  createHostToolOutputReader,
} from '../tool-cards/tool-output-reader.js';
import type { DocumentOpenInput } from '../tool-cards/tool-call-card.js';
import { useSessionComposerProfile } from '../hooks/use-session-composer-profile.js';
import { useConversationPanePermissions } from '../hooks/use-conversation-pane-permissions.js';
import { useWarmSessionCacheBridge } from '../hooks/use-warm-session-cache-bridge.js';
import { useHiddenPaneColdPark } from '../hooks/use-hidden-pane-cold-park.js';
import { sessionCacheHostKey } from '../session/session-cache-host.js';
import { PermissionBar } from '../settings/permission-bar.js';
import { attachmentsFromFiles, PANE_COMPOSER_FILE_ACCEPT } from '../composer/pane-composer-attachments.js';

type PaneResumeData = Omit<SessionResumeData, 'scope'> & {
  scope?: SessionScope | 'general' | 'project' | 'unknown';
  contextUsage?: SessionResumeData['contextUsage'];
};

export type ConversationPaneSessionProps = {
  sessionId: string;
  hostClient: HostClient;
  activeTheme: ThemeManifest;
  artifactThemeKey: string | number;
  artifactInlineEnabled: boolean;
  /** Canvas capability. Omitted → follows the Inline value. */
  artifactCanvasEnabled?: boolean;
  readMedia: MediaPreviewReader | null;
  locale: 'zh-CN' | 'en';
  onNameChange?: (name: string) => void;
  onSessionDeleted?: () => void;
  onOpenDocument?: (doc: DocumentOpenInput, target?: 'stage' | 'inspector') => void;
  onOpenArtifactCanvas?: (target: ArtifactCanvasTarget) => void;
  fileBrowseRoot?: string | null;
  /**
   * Quoted context attached to the next prompt (right-panel side chat).
   * Owned by the caller so selections can arrive before the pane mounts.
   */
  contextRefs?: PaneContextRefs;
};

export type PaneContextRefs = {
  pending: readonly PendingContextRefItem[];
  snapshot: () => PromptContextRef[];
  remove: (key: string) => void;
  clear: () => void;
};

/** Only a project conversation has a project path; the bar's "allow for project" needs it. */
function projectPathFromScope(scope: PaneResumeData['scope']): string | null {
  return typeof scope === 'object' && scope.kind === 'project' ? scope.projectPath : null;
}

function isSupportedPaneScope(scope: PaneResumeData['scope']): boolean {
  return (
    scope === undefined ||
    // Host resume reports the scope kind as a bare string.
    scope === 'general' ||
    scope === 'project' ||
    (typeof scope === 'object' && (scope.kind === 'general' || scope.kind === 'project'))
  );
}

/** Bare-string or object scope from `session/resume` → its kind. */
function readPaneScopeKind(scope: PaneResumeData['scope']): string | undefined {
  return typeof scope === 'object' ? scope.kind : scope;
}

function readRun(responseData: unknown): ExecutionRunRecord | null {
  if (responseData === null || typeof responseData !== 'object') return null;
  const run = (responseData as { run?: unknown }).run;
  if (run === null || typeof run !== 'object') return null;
  const candidate = run as Partial<ExecutionRunRecord>;
  return typeof candidate.runId === 'string' && typeof candidate.sessionId === 'string'
    ? (candidate as ExecutionRunRecord)
    : null;
}

function messageBelongsToSession(message: HostServerMessage, sessionId: string): boolean {
  if ('sessionId' in message && typeof message.sessionId === 'string') {
    return message.sessionId === sessionId;
  }
  if (
    (message.type === 'run/updated' || message.type === 'run/terminal') &&
    message.run.sessionId
  ) {
    return message.run.sessionId === sessionId;
  }
  return false;
}

export function ConversationPaneSession(props: ConversationPaneSessionProps): ReactElement {
  const sessionUsageTotals = useSessionUsageTotals(props.hostClient, props.sessionId);
  const extensionSurface = useExtensionUiSurface(props.hostClient, props.sessionId);
  const [state, dispatch] = useReducer(chatUiReducer, props.sessionId, (sessionId) =>
    chatUiReducer(createInitialChatUiState(), {
      type: 'session/set',
      sessionId,
      awaitTranscript: true,
    }),
  );
  useCompactionContextRecovery(props.hostClient, state.contextTelemetry, dispatch);
  const stateRef = useRef(state);
  stateRef.current = state;
  useWarmSessionCacheBridge(state.warmSessionCache, dispatch);
  const [restoreEpoch, setRestoreEpoch] = useState(0);
  const paneHostKey = sessionCacheHostKey(props.hostClient) ?? 'mock';
  const handleColdParkRestore = useCallback(() => {
    setRestoreEpoch((value) => value + 1);
  }, []);
  useHiddenPaneColdPark({
    hostKey: paneHostKey,
    sessionId: props.sessionId,
    hasResidentPayload:
      state.messages.length > 0 ||
      state.outline.length > 0 ||
      Object.keys(state.runRecordsById).length > 0 ||
      Object.keys(state.walkthroughsByMessageId).length > 0 ||
      state.warmSessionCache.order.length > 0,
    isBusy: state.streaming || state.activeRunId !== null || state.compacting,
    dispatch,
    onRestoreNeeded: handleColdParkRestore,
  });
  const prevHydratedSessionIdRef = useRef<string | null>(null);
  const localeRef = useRef(props.locale);
  localeRef.current = props.locale;
  const [composer, setComposer] = useState('');
  const [attachments, setAttachments] = useState<PromptAttachment[]>([]);
  const [resumeModel, setResumeModel] = useState<ModelRef | null>(null);
  const [resumeThinkingLevel, setResumeThinkingLevel] = useState<ThinkingLevel | undefined>(
    undefined,
  );
  const [paneProjectPath, setPaneProjectPath] = useState<string | null>(null);
  const panePermissions = useConversationPanePermissions({
    hostClient: props.hostClient,
    sessionId: props.sessionId,
    queue: state.permissionQueue,
    dispatch,
  });
  const headPermissionPrompt = panePermissions.prompts[0] ?? null;
  const sessionComposer = useSessionComposerProfile({
    hostClient: props.hostClient,
    sessionId: props.sessionId,
    ...(resumeModel ? { resumeModel } : {}),
    ...(resumeThinkingLevel !== undefined ? { resumeThinkingLevel } : {}),
  });
  const [busy, setBusy] = useState(false);
  // Chat (general) sessions get conversation chrome; project sessions keep the
  // Agent presentation. Unknown until resume answers → conversation chrome.
  const [projectScoped, setProjectScoped] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [plusSubmenu, setPlusSubmenu] = useState<ComposerPlusSubmenu>('none');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const onNameChangeRef = useRef(props.onNameChange);
  const onSessionDeletedRef = useRef(props.onSessionDeleted);

  useEffect(() => {
    onNameChangeRef.current = props.onNameChange;
    onSessionDeletedRef.current = props.onSessionDeleted;
  }, [props.onNameChange, props.onSessionDeleted]);

  const foregroundHydrateGenerationRef = useRef(0);
  const hydrateForegroundRun = useCallback(
    async (isCancelled?: () => boolean): Promise<void> => {
      if (isCancelled?.()) return;
      const generation = foregroundHydrateGenerationRef.current + 1;
      foregroundHydrateGenerationRef.current = generation;
      dispatch({ type: 'foreground/admission', admission: 'reconciling' });
      const runIdAtStart = stateRef.current.activeRunId;
      const stillCurrent = (): boolean =>
        !isCancelled?.() && foregroundHydrateGenerationRef.current === generation;
      try {
        const response = await props.hostClient.request({
          type: 'session/foreground-run',
          sessionId: props.sessionId,
        });
        if (!stillCurrent()) return;
        if (!response.success) {
          // Host-up failures stay reconciling (main shell backoff owns retry).
          // Host-down parks at unknown until hello/ready returns.
          dispatch({
            type: 'foreground/admission',
            admission: props.hostClient.isReady() ? 'reconciling' : 'unknown',
          });
          return;
        }
        const run = readRun(response.data);
        if (run) {
          dispatch({ type: 'run/updated', run });
        } else if (runIdAtStart !== null && stateRef.current.activeRunId === runIdAtStart) {
          // A foreground query that returns no Run is authoritative. Pull the
          // durable tail before clearing the optimistic live projection so a
          // missed terminal push cannot leave the pane spinning or hide the
          // final assistant text.
          const messagesResponse = await props.hostClient.request({
            type: 'session/messages',
            sessionId: props.sessionId,
          });
          if (!stillCurrent()) return;
          if (messagesResponse.success) {
            const data = messagesResponse.data as
              { messages?: SessionTranscriptMessage[] } | undefined;
            if (Array.isArray(data?.messages)) {
              dispatch({
                type: 'session/load-messages',
                sessionId: props.sessionId,
                messages: data.messages,
                preserveActiveTail: true,
              });
            }
          }
          dispatch({ type: 'run/stale-clear', sessionId: props.sessionId });
        }
        if (!stillCurrent()) return;
        dispatch({ type: 'foreground/admission', admission: 'ready' });
      } catch {
        if (!stillCurrent()) return;
        dispatch({
          type: 'foreground/admission',
          admission: props.hostClient.isReady() ? 'reconciling' : 'unknown',
        });
      }
    },
    [props.hostClient, props.sessionId],
  );

  useEffect(() => {
    let cancelled = false;
    const sessionChanged = prevHydratedSessionIdRef.current !== props.sessionId;
    prevHydratedSessionIdRef.current = props.sessionId;
    if (stateRef.current.activeSessionId !== props.sessionId) {
      dispatch({ type: 'session/set', sessionId: props.sessionId, awaitTranscript: true });
    }
    dispatch({ type: 'host/status', ready: props.hostClient.isReady(), mock: false });
    // Waking a cold-parked pane re-hydrates messages for the same sessionId
    // without wiping the user's unsent composer draft or staged attachments.
    if (sessionChanged) {
      setComposer('');
      setAttachments([]);
      setResumeModel(null);
      setResumeThinkingLevel(undefined);
      setProjectScoped(false);
      setPaneProjectPath(null);
    }
    void (async () => {
      try {
        const statusResponse = await props.hostClient.request({ type: 'host/status' });
        if (!cancelled && statusResponse.success) {
          const capabilities = (
            statusResponse.data as { capabilities?: { contextTelemetryVersion?: 1 } } | undefined
          )?.capabilities;
          dispatch({
            type: 'context-telemetry/capability',
            supported: capabilities?.contextTelemetryVersion === 1,
          });
        }
        const response = await props.hostClient.request({
          type: 'session/resume',
          sessionId: props.sessionId,
        });
        if (!response.success) {
          if (cancelled) return;
          if (response.problem?.code === 'session-not-found') {
            onSessionDeletedRef.current?.();
            return;
          }
          dispatch({ type: 'context-telemetry/invalidate', sessionId: props.sessionId });
          dispatch({ type: 'error', message: response.error });
          return;
        }
        if (cancelled) return;
        const data = response.data as PaneResumeData;
        if (!isSupportedPaneScope(data.scope)) {
          dispatch({
            type: 'error',
            message:
              localeRef.current === 'zh-CN'
                ? '多窗格只能打开有效的 Chat 或项目会话。'
                : 'Multi-pane can only open valid Chat or project conversations.',
          });
          return;
        }
        if (data.activeRun) {
          dispatch({ type: 'run/updated', run: data.activeRun });
        }
        dispatch({
          type: 'session/load-messages',
          sessionId: props.sessionId,
          messages: data.messages,
          ...(data.transcriptPage ? { transcriptPage: data.transcriptPage } : {}),
          ...(data.outline ? { outline: data.outline } : {}),
          ...(data.contextUsage !== undefined ? { contextUsage: data.contextUsage } : {}),
          ...(data.pauseCheckpoint ? { pauseCheckpoint: data.pauseCheckpoint } : {}),
        });
        const snapshot = parseSessionContextSnapshot(data.contextSnapshot);
        if (snapshot) {
          dispatch({
            type: 'context-telemetry/snapshot',
            snapshot,
            source: 'hydrate',
          });
        }
        if ('lastRequestUsage' in data) {
          dispatch({
            type: 'context-telemetry/last-request',
            sessionId: props.sessionId,
            usage: data.lastRequestUsage ?? null,
          });
        }
        setProjectScoped(readPaneScopeKind(data.scope) === 'project');
        setResumeModel(data.model ?? null);
        setResumeThinkingLevel(data.thinkingLevel);
        setPaneProjectPath(projectPathFromScope(data.scope));
        if (data.name) onNameChangeRef.current?.(data.name);
        await hydrateForegroundRun(() => cancelled);
      } catch (error) {
        if (cancelled) return;
        dispatch({ type: 'error', message: formatError(error) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hydrateForegroundRun, props.hostClient, props.sessionId, restoreEpoch]);

  useEffect(() => {
    const streamEventBuffer = createStreamEventBuffer({
      dispatch,
      slimSettledShellOutput: () => props.hostClient.supportsCommand('session/tool-output'),
    });
    const unsubscribe = props.hostClient.subscribe((message) => {
      if (message.type === 'hydration') {
        streamEventBuffer.reset();
        const messages = message.snapshot.messagesBySession[props.sessionId];
        if (messages) {
          dispatch({
            type: 'session/load-messages',
            sessionId: props.sessionId,
            messages: messages as SessionTranscriptMessage[],
          });
        }
        return;
      }
      if (message.type === 'host/status') {
        dispatch({ type: 'host/status', ready: message.ready, mock: message.mock });
        if (message.ready) void hydrateForegroundRun();
        return;
      }
      if (!messageBelongsToSession(message, props.sessionId)) return;
      if (message.type === 'session/context-updated') {
        const snapshot = parseSessionContextSnapshot(message.snapshot);
        if (snapshot) {
          dispatch({
            type: 'context-telemetry/snapshot',
            snapshot,
            source: 'live',
          });
        }
      } else if (message.type === 'event') {
        streamEventBuffer.push(message.sessionId, message.event, message.envelope);
      } else if (message.type === 'run/updated') {
        streamEventBuffer.pushAction(message.run.sessionId, {
          type: 'run/updated',
          run: message.run,
        });
      } else if (message.type === 'run/terminal') {
        streamEventBuffer.pushAction(message.run.sessionId, {
          type: 'run/terminal',
          run: message.run,
        });
      } else if (message.type === 'transcript/append') {
        dispatch({
          type: 'transcript/append',
          sessionId: message.sessionId,
          message: message.message,
        });
      } else if (message.type === 'reply-writer/updated') {
        dispatch({
          type: 'reply-writer/updated',
          sessionId: message.sessionId,
          messageId: message.messageId,
          status: message.status,
          ...(message.model ? { model: message.model } : {}),
          ...(message.language ? { language: message.language } : {}),
          ...(message.sourceText ? { sourceText: message.sourceText } : {}),
        });
      } else if (message.type === 'session/name-updated') {
        onNameChangeRef.current?.(message.name);
      } else if (message.type === 'session/index-updated' && message.op === 'deleted') {
        onSessionDeletedRef.current?.();
      }
    });
    return () => {
      unsubscribe();
      streamEventBuffer.dispose();
    };
  }, [hydrateForegroundRun, props.hostClient, props.sessionId]);

  async function handleAttach(files: File[], source: 'paste' | 'drop' | 'file-picker'): Promise<void> {
    try {
      const saved = await attachmentsFromFiles({
        files,
        source,
        sessionId: props.sessionId,
        request: (command) => props.hostClient.request(command),
      });
      if (saved.length > 0) setAttachments((current) => [...current, ...saved]);
    } catch (error) {
      dispatch({ type: 'error', message: formatError(error) });
    }
  }

  async function handleSend(overrideText?: string): Promise<void> {
    const text = (overrideText ?? composer).trim();
    const promptRefs = props.contextRefs?.snapshot() ?? [];
    if ((!text && attachments.length === 0 && promptRefs.length === 0) || busy) return;
    const reserved = parseComposerSlashSubmit(text, []);
    if (reserved.kind === 'command' && reserved.commandId === 'handoff') {
      // The new session's summary chip lives in the main composer.
      dispatch({
        type: 'error',
        message:
          props.locale === 'zh-CN'
            ? '分屏里不能交接。在主窗口输入 /handoff，或用会话菜单的「交接到新会话」。'
            : 'Handoff is not available in split panes. Use /handoff in the main window or the session menu.',
      });
      return;
    }
    if (reserved.kind === 'command' && reserved.commandId === 'compact') {
      setComposer('');
      setBusy(true);
      try {
        const payload: {
          type: 'session/compact';
          sessionId: string;
          customInstructions?: string;
        } = { type: 'session/compact', sessionId: props.sessionId };
        const instructions = normalizeCompactCustomInstructions(reserved.args);
        if (instructions) {
          payload.customInstructions = instructions;
        }
        const response = await props.hostClient.request(payload);
        const noOpMessage = props.locale === 'zh-CN'
          ? '当前上下文无需压缩。'
          : 'There is nothing to compact yet.';
        if (!response.success) {
          const noOp = classifyCompactionNoOp(response.error) !== undefined;
          dispatch({ type: 'error', message: noOp ? noOpMessage : hostFailureNotice(response, props.locale) });
          if (!noOp) setComposer(text);
        } else {
          const data = response.data as { ok?: boolean; message?: string } | undefined;
          if (data?.ok === false) {
            const message = classifyCompactionNoOp(data.message) !== undefined
              ? noOpMessage
              : (data.message ?? (props.locale === 'zh-CN' ? '上下文压缩失败。' : 'Compaction failed.'));
            dispatch({ type: 'error', message });
          }
        }
      } catch (error) {
        dispatch({ type: 'error', message: formatError(error) });
        setComposer(text);
      } finally {
        setBusy(false);
      }
      return;
    }
    const clientMessageId = crypto.randomUUID();
    const outgoingAttachments = attachments;
    setComposer('');
    setAttachments([]);
    setBusy(true);
    if (state.streaming) {
      const instructionId = crypto.randomUUID();
      dispatch({
        type: 'user/steer',
        text,
        clientMessageId,
        instructionId,
        ...(state.activeRunId ? { targetRunId: state.activeRunId } : {}),
      });
      try {
        const response = await props.hostClient.request({
          type: 'session/steer',
          sessionId: props.sessionId,
          message: text,
          clientMessageId,
          ...(state.activeRunId ? { runId: state.activeRunId } : {}),
        });
        if (!response.success) {
          dispatch({ type: 'user/send-rollback', clientMessageId });
          dispatch({ type: 'error', message: response.error });
          setComposer(text);
        }
      } catch (error) {
        dispatch({ type: 'user/send-rollback', clientMessageId });
        dispatch({ type: 'error', message: formatError(error) });
        setComposer(text);
      } finally {
        setBusy(false);
      }
      return;
    }
    dispatch({
      type: 'user/send',
      text,
      clientMessageId,
      ...(sessionComposer.promptFields.model
        ? { model: sessionComposer.promptFields.model }
        : {}),
    });
    // The chat-column width hint is Inline-only; without an Inline surface
    // there is nothing for the model to size against.
    const inlineArtifactWidthPx = props.artifactInlineEnabled
      ? readInlineArtifactWidth(props.sessionId)
      : undefined;
    const artifactHostTheme = readArtifactHostTheme();
    try {
      const response = await requestPromptWithForeground({
        request: (command, options) => props.hostClient.request(command, options),
        sessionId: props.sessionId,
        input: {
          text,
          clientMessageId,
          ...(inlineArtifactWidthPx === undefined ? {} : { inlineArtifactWidthPx }),
          ...(artifactHostTheme === undefined ? {} : { artifactHostTheme }),
          artifactKit: ARTIFACT_KIT_VERSION,
          ...(outgoingAttachments.length > 0 ? { attachments: outgoingAttachments } : {}),
          ...(promptRefs.length > 0 ? { contextRefs: promptRefs } : {}),
          ...sessionComposer.promptFields,
        },
        allowReplaceConfirm: false,
        createIdempotencyKey: createGestureIdempotencyKey,
        remoteForegroundAdmission: props.hostClient.supportsForegroundAdmission(),
      });
      if (!response.success) {
        dispatch({ type: 'user/send-rollback', clientMessageId });
        const problem = readForegroundProblem(response);
        dispatch({
          type: 'error',
          message: problem
            ? foregroundMismatchNotice(problem, props.locale)
            : hostFailureNotice(response, props.locale),
        });
        setComposer(text);
        setAttachments(outgoingAttachments);
        return;
      }
      // Quoted context was consumed by this prompt; do not resend it.
      if (promptRefs.length > 0) props.contextRefs?.clear();
      const run = readRun(response.data);
      const runId = run?.runId ?? (response.data as { runId?: string } | undefined)?.runId;
      const acceptedAt =
        (response.data as { acceptedAt?: string } | undefined)?.acceptedAt ?? run?.startedAt;
      if (typeof runId === 'string') {
        dispatch({ type: 'run/accepted', runId, ...(acceptedAt ? { acceptedAt } : {}) });
      }
    } catch (error) {
      dispatch({ type: 'user/send-rollback', clientMessageId });
      dispatch({ type: 'error', message: formatError(error) });
      setComposer(text);
      setAttachments(outgoingAttachments);
    } finally {
      setBusy(false);
    }
  }

  async function handleStop(): Promise<void> {
    dispatch({ type: 'run/aborting' });
    try {
      let runId = state.activeRunId;
      if (!runId) {
        const response = await props.hostClient.request({
          type: 'session/foreground-run',
          sessionId: props.sessionId,
        });
        runId = response.success ? (readRun(response.data)?.runId ?? null) : null;
      }
      if (!runId) {
        dispatch({ type: 'run/stale-clear', sessionId: props.sessionId });
        return;
      }
      const response = await props.hostClient.request(
        { type: 'session/abort', sessionId: props.sessionId, runId },
        { idempotencyKey: createGestureIdempotencyKey() },
      );
      if (!response.success) dispatch({ type: 'run/abort-failed' });
    } catch (error) {
      dispatch({ type: 'run/abort-failed' });
      dispatch({ type: 'error', message: formatError(error) });
    }
  }

  const handleCompactAbort = useCallback(async (): Promise<void> => {
    if (!state.compacting) {
      return;
    }
    try {
      const response = await props.hostClient.request({
        type: 'session/compact-abort',
        sessionId: props.sessionId,
      });
      if (!response.success) {
        dispatch({ type: 'error', message: response.error });
      }
    } catch (error) {
      dispatch({ type: 'error', message: formatError(error) });
    }
  }, [dispatch, props.hostClient, props.sessionId, state.compacting]);

  const sessionItem =
    state.sessionEntitiesById[props.sessionId] ??
    state.sessions.find((item) => item.id === props.sessionId) ??
    state.generalSessions.find((item) => item.id === props.sessionId);
  const activeBackend = sessionItem?.backend;
  const backendOptions = state.backendOptionsBySession[props.sessionId];
  const isExternalBackend =
    (activeBackend !== undefined && activeBackend.agentId !== 'pi') ||
    backendOptions !== undefined;
  const selectedBackendModel = backendOptions?.models.find(
    (model) => model.id === backendOptions?.currentModelId,
  );
  const effectiveModelContextWindow =
    selectedBackendModel?.contextTokens ??
    (isExternalBackend ? 256_000 : undefined);
  const fallbackTokensUsed = estimateTranscriptTokens(state.messages);
  const externalFallbackUsage = resolveExternalContextFallback({
    isExternalBackend,
    sessionUsageTotals,
    contextUsage: state.contextUsage,
    fallbackTokensUsed,
    tokensLimit: effectiveModelContextWindow,
    streaming: state.streaming,
  });

  const contextRingView = selectContextRingView({
    telemetry: state.contextTelemetry,
    locale: props.locale,
    ...(typeof effectiveModelContextWindow === 'number'
      ? { selectedModelContextWindow: effectiveModelContextWindow }
      : {}),
    ...(state.compacting ? { compacting: true } : {}),
    ...(isChatCompactPendingOccupancy(state) ? { compactPendingOccupancy: true } : {}),
    ...(externalFallbackUsage ? { fallbackUsage: externalFallbackUsage } : {}),
  });
  const composerProps = buildPaneComposerProps({
    sessionId: props.sessionId,
    composer,
    onComposerChange: setComposer,
    streaming: state.streaming,
    runPhase: state.runPhase,
    runningSince: state.activeRunStartedAt,
    mutationsEnabled: state.hostReady && !busy,
    attachments,
    onRemoveAttachment: (id) =>
      setAttachments((current) => current.filter((item) => item.id !== id)),
    onAttachFiles: (files, source) => void handleAttach(files, source),
    onPickFiles: () => fileInputRef.current?.click(),
    dropActive,
    onDropActiveChange: setDropActive,
    plusMenuOpen,
    onPlusMenuOpenChange: setPlusMenuOpen,
    plusSubmenu,
    onPlusSubmenuChange: setPlusSubmenu,
    modelOptions: sessionComposer.modelOptions,
    selectedModelKey: sessionComposer.selectedModelKey,
    selectedModelLabel: sessionComposer.selectedModelLabel,
    thinkingLevel: sessionComposer.thinkingLevel,
    onSelectModel: (key) => void sessionComposer.selectModel(key),
    onThinkingLevelChange: (level) => void sessionComposer.setThinkingLevel(level),
    contextRingView,
    onSend: (text) => void handleSend(text),
    onStop: () => void handleStop(),
    ...(props.contextRefs
      ? {
          pendingContextRefs: props.contextRefs.pending,
          onRemoveContextRef: props.contextRefs.remove,
        }
      : {}),
  });
  const canReadToolOutput = props.hostClient.supportsCommand('session/tool-output');
  const toolOutputReader = useMemo(
    () =>
      canReadToolOutput
        ? createHostToolOutputReader((command) => props.hostClient.request(command), props.sessionId)
        : null,
    [canReadToolOutput, props.hostClient, props.sessionId],
  );
  return (
    <ToolOutputReaderContext.Provider value={toolOutputReader}>
      <MediaPreviewReadProvider
        sessionId={props.sessionId}
        readMedia={props.readMedia}
        resourceHostKey={paneHostKey}
      >
      <div
        className="conversation-pane-session"
        data-testid="conversation-pane-session"
        data-awaiting-transcript={state.awaitingTranscript ? 'true' : 'false'}
        data-message-count={state.messages.length}
        data-streaming={state.streaming ? 'true' : 'false'}
        data-context-ring={contextRingView.visible ? 'visible' : 'hidden'}
      >
        <ConversationPaneTranscript
          sessionId={props.sessionId}
          state={state}
          activeTheme={props.activeTheme}
          artifactThemeKey={props.artifactThemeKey}
          artifactInlineEnabled={props.artifactInlineEnabled}
          artifactCanvasEnabled={props.artifactCanvasEnabled ?? props.artifactInlineEnabled}
          locale={props.locale}
          isConversationSession={!projectScoped}
          composerCard={composerProps}
          {...(props.onOpenDocument ? { onOpenDocument: props.onOpenDocument } : {})}
          {...(props.onOpenArtifactCanvas
            ? { onOpenArtifactCanvas: props.onOpenArtifactCanvas }
            : {})}
          {...(props.fileBrowseRoot !== undefined ? { fileBrowseRoot: props.fileBrowseRoot } : {})}
          onCompactAbort={handleCompactAbort}
        />
        {state.error ? (
          <div className="conversation-pane-error" role="alert">
            <span>{state.error}</span>
            <button type="button" onClick={() => dispatch({ type: 'error/clear' })}>
              {props.locale === 'zh-CN' ? '关闭' : 'Dismiss'}
            </button>
          </div>
        ) : null}
        <div className="conversation-pane-composer">
          {headPermissionPrompt ? (
            <div className="composer-plan-stack">
              <PermissionBar
                key={headPermissionPrompt.requestId}
                prompt={headPermissionPrompt}
                projectPath={paneProjectPath}
                queuedRemaining={panePermissions.prompts.length - 1}
                keyboardShortcuts={false}
                onPermission={(decision, scope) =>
                  void panePermissions.resolve(headPermissionPrompt, decision, scope)
                }
              />
            </div>
          ) : null}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={PANE_COMPOSER_FILE_ACCEPT}
            hidden
            onChange={(event) => {
              const files = event.target.files;
              if (files && files.length > 0) void handleAttach([...files], 'file-picker');
              event.target.value = '';
            }}
          />
          <ComposerCard {...composerProps} />
          <ComposerStatsLine
            totals={sessionUsageTotals}
            lastRequest={contextRingView.lastRequest}
            extensionSurface={extensionSurface}
            locale={props.locale}
            contextView={contextRingView}
            isRunning={
              state.streaming ||
              state.runPhase === 'streaming' ||
              state.runPhase === 'pausing' ||
              state.runPhase === 'aborting'
            }
            runningSince={state.activeRunStartedAt}
            sessionKey={props.sessionId}
          />
        </div>
        {!state.hostReady ? (
          <div className="conversation-pane-connection" role="status">
            {props.locale === 'zh-CN' ? '正在等待 Host 连接…' : 'Waiting for Host connection…'}
          </div>
        ) : null}
      </div>
      </MediaPreviewReadProvider>
    </ToolOutputReaderContext.Provider>
  );
}
