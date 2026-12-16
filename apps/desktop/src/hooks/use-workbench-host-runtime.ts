/**
 * Host adapters, jobs, bootstrap, documents, and model catalog.
 * Session hydrate/restore stays in useWorkbenchSessionRuntime.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import {
  FUSION_SCHEME_ID,
  fusionExecutorSelection,
  isFusionExecutorSelection,
  isJobActive,
  listOrchestrationSchemes,
  ORCHESTRATION_SCHEME_OFF_ID,
  resolveUnpinnedOrchestrationDefaultRole,
  type ThemeManifest,
} from '@piwin/contracts';
import { activeDocumentMedia } from '../documents/active-document';
import { collectSessionDocuments } from '../session/session-documents';
import type { HostLogEntry } from '../host/HostLogPanel';
import { useHostRequestAdapters } from '../host/host-request-adapters';
import { buildEnabledModelOptions, modelOptionsFromConfiguredModels } from '../models/model-options';
import {
  createEmptyNotificationState,
  dismissDesktopNotification,
  emitDesktopNotification,
  notificationReducer,
  type NotificationAction,
} from '../notifications/notification-queue';
import { getDirectForkCountsByMessageId } from '../session/session-lineage-tree';
import { readMediaPreviewViaHost } from '../conversation/transcript-media-preview';
import { useInspectorFileDiff } from './use-inspector-file-diff';
import type { ChatUiAction, ChatUiState } from '../conversation/chat-reducer';
import type { HostClient } from '../host/host-client';
import { resolveFileBrowseRoot, resolveNoRepoWorkspaceKey } from '../files/file-browse-root';
import { useActiveDocument } from './use-active-document';
import { useArtifactCanvas } from './use-artifact-canvas';
import { useHostBootstrap } from './use-host-bootstrap';
import { usePendingPermissionReconcile } from './use-pending-permission-reconcile';
import { shouldRefreshJobList } from '../composer/composer-activity-actions.js';
import type { TerminalJobMonitorProps } from '../terminal/terminal-job-monitor';
import { useJobs } from './use-jobs';
import { useCompactionContextRecovery } from './use-compaction-context-recovery';
import { useRunReconcile } from './use-run-reconcile';
import { useSessionLineage } from './use-session-lineage';
import { isSpeechConfigured, useWorkbenchPanelRequests } from './use-workbench-panel-requests';
import { useWorkbenchArtifactActions } from './use-workbench-artifact-actions';
import type { WorkbenchShellChrome } from './use-workbench-shell-chrome';

export type UseWorkbenchHostRuntimeArgs = {
  hostClient: HostClient;
  state: ChatUiState;
  dispatch: Dispatch<ChatUiAction>;
  chrome: WorkbenchShellChrome;
  activeTheme: ThemeManifest;
  onThemeApplied: (theme: ThemeManifest) => void;
  setHostLogEntries: Dispatch<SetStateAction<HostLogEntry[]>>;
  onActiveSessionCleared?: () => void;
};

export function useWorkbenchHostRuntime(args: UseWorkbenchHostRuntimeArgs) {
  const { hostClient, state, dispatch, chrome, activeTheme, onThemeApplied, setHostLogEntries } =
    args;
  const {
    revealDocPreview,
    terminal,
    setSelectedModelKey,
    orchestrationSchemeId,
    setOrchestrationSchemeId,
  } = chrome;
  const { setPtyOutput } = terminal;
  const [, rawDispatchNotification] = useReducer(
    notificationReducer,
    undefined,
    createEmptyNotificationState,
  );
  const dispatchNotification = useCallback(
    (action: NotificationAction): void => {
      rawDispatchNotification(action);
      if (action.type === 'notify/push') {
        emitDesktopNotification(action.notification);
      } else if (action.type === 'notify/dismiss') {
        dismissDesktopNotification(action.id);
      }
    },
    [],
  );
  const artifactCanvas = useArtifactCanvas(state.activeSessionId);
  const sessionLineage = useSessionLineage(hostClient, state.activeSessionId);
  const forkCountsByMessageId = useMemo(
    () => getDirectForkCountsByMessageId(sessionLineage),
    [sessionLineage],
  );
  const {
    requestConfig,
    requestSubAgent,
    requestSkills,
    requestExtensions,
    requestPlugins,
    requestPrompts,
    requestMcp,
    requestGit,
    requestPet,
    requestPty,
    requestAutomation,
  } = useHostRequestAdapters(hostClient);

  const {
    jobs,
    jobLogsById,
    refreshJobs,
    loadJobLogs,
    stopJob,
    appendJobLog: appendJobLogBase,
  } = useJobs(hostClient, {
    refreshWhenVisible: shouldRefreshJobList({
      supportsJobList: hostClient.supportsCommand('job/list'),
      hasActiveSession: state.activeSessionId !== null,
    }),
    sessionId: state.activeSessionId,
  });
  const [selectedTerminalJobId, setSelectedTerminalJobId] = useState<string | null>(null);
  useEffect(() => {
    setSelectedTerminalJobId(null);
  }, [state.activeSessionId]);
  const viewJobLogs = useCallback(
    (jobId: string): void => {
      setSelectedTerminalJobId(jobId);
      void loadJobLogs(jobId);
    },
    [loadJobLogs],
  );
  const selectTerminalPty = useCallback((): void => {
    setSelectedTerminalJobId(null);
  }, []);
  const activeJobsForComposer = useMemo(() => {
    return jobs.filter(
      (job) => isJobActive(job.status) && job.ownerSessionId === state.activeSessionId,
    );
  }, [jobs, state.activeSessionId]);
  const terminalMonitorJobs = useMemo(() => {
    if (selectedTerminalJobId === null) {
      return activeJobsForComposer;
    }
    if (activeJobsForComposer.some((job) => job.jobId === selectedTerminalJobId)) {
      return activeJobsForComposer;
    }
    const leftover = jobs.find((job) => job.jobId === selectedTerminalJobId);
    return leftover === undefined ? activeJobsForComposer : [...activeJobsForComposer, leftover];
  }, [activeJobsForComposer, jobs, selectedTerminalJobId]);
  const terminalJobMonitor = useMemo<
    Omit<TerminalJobMonitorProps, 'children' | 'locale'>
  >(
    () => ({
      jobs: terminalMonitorJobs,
      selectedJobId: selectedTerminalJobId,
      logsById: jobLogsById,
      onSelectJob: viewJobLogs,
      onSelectPty: selectTerminalPty,
      onStopJob: (jobId) => {
        void stopJob(jobId);
      },
    }),
    [
      jobLogsById,
      selectTerminalPty,
      selectedTerminalJobId,
      stopJob,
      terminalMonitorJobs,
      viewJobLogs,
    ],
  );

  const backendServiceSessionIds = useMemo(() => {
    const sessionIds: Record<string, true> = {};
    for (const job of jobs) {
      if (job.kind !== 'service' || !isJobActive(job.status) || !job.ownerSessionId) {
        continue;
      }
      sessionIds[job.ownerSessionId] = true;
    }
    return sessionIds;
  }, [jobs]);

  const appendJobLog = useCallback(
    (jobId: string, text: string): void => {
      appendJobLogBase(jobId, text);
    },
    [appendJobLogBase],
  );

  const {
    hostStatus,
    config,
    setConfig,
    setActivePet,
    sessionPlan,
    extensionUiRequest,
    extensionUiQuestionSessionIds,
    extensionUiInput,
    setExtensionUiInput,
    clearExtensionUiRequest,
    backendUserInput,
    clearBackendUserInput,
    assemblySummariesByRunId,
    configuredChatModels,
    remoteCatchUpEpoch,
  } = useHostBootstrap({
    hostClient,
    activeSessionId: state.activeSessionId,
    dispatch,
    dispatchNotification,
    refreshJobs,
    appendJobLog,
    setPtyOutput,
    setHostLogEntries,
    setSelectedModelKey,
    onThemeResolved: onThemeApplied,
    ...(args.onActiveSessionCleared ? { onActiveSessionCleared: args.onActiveSessionCleared } : {}),
  });

  // No Repo identity for the whole workbench: Host path when hello exposes it,
  // opaque locator when the transport strips paths (remote / mobile).
  const generalWorkspacePath = resolveNoRepoWorkspaceKey({
    generalWorkspacePath: hostStatus?.generalWorkspacePath,
    generalWorkspaceProjectId: hostStatus?.generalWorkspaceProjectId,
  });
  const inspectorFileDiff = useInspectorFileDiff();
  const fileBrowseRoot = resolveFileBrowseRoot({
    projectPath: state.projectPath,
    generalWorkspacePath,
  });
  const { activeDocument, openDocument: openDocumentBase } = useActiveDocument({
    hostClient,
    revealPreview: revealDocPreview,
    activeSessionId: state.activeSessionId,
    projectPath: fileBrowseRoot,
    ...(hostStatus?.piwinRoot ? { piwinRoot: hostStatus.piwinRoot } : {}),
    messages: state.messages,
  });
  useCompactionContextRecovery(hostClient, state.contextTelemetry, dispatch);
  useRunReconcile({
    hostClient,
    dispatch,
    messages: state.messages,
    activeSessionId: state.activeSessionId,
    activeRunId: state.activeRunId,
    runLive:
      state.runPhase === 'streaming' ||
      state.runPhase === 'pausing' ||
      state.runPhase === 'aborting',
    hostReady: state.hostReady,
    catchUpEpoch: remoteCatchUpEpoch,
    foregroundAdmission: state.foregroundAdmission,
    compactionSettledKey:
      state.compactionActivity &&
      state.compactionActivity.phase !== 'running' &&
      state.compactionActivity.runId === state.activeRunId
        ? state.compactionActivity.operationId
        : null,
  });
  usePendingPermissionReconcile({
    hostClient,
    dispatch,
    hostReady: state.hostReady,
  });

  const executorChoices = useMemo(() =>
    (config ? buildEnabledModelOptions(config.providers) :
      modelOptionsFromConfiguredModels(configuredChatModels.models)).flatMap((model) => {
      const token = fusionExecutorSelection(model);
      return token ? [{ token, label: model.label }] : [];
    }),
  [config, configuredChatModels.models]);

  const orchestrationSchemeOptions = useMemo(() => {
    const offOption = {
      id: ORCHESTRATION_SCHEME_OFF_ID,
      name: 'Freehand',
      description: 'Freehand — no scheme prompt; delegation remains available',
      source: 'off' as const,
    };
    const schemes = listOrchestrationSchemes({
      schemes: config?.subagents?.schemes,
      maxConcurrency: config?.subagents?.maxConcurrency,
      maxTasksPerRun: config?.subagents?.maxTasksPerRun,
    });
    return [
      offOption,
      ...schemes.map((scheme) => {
        const unpinnedDefaultRole = resolveUnpinnedOrchestrationDefaultRole(scheme);
        return {
          id: scheme.id,
          name: scheme.name,
          description: scheme.description,
          source: scheme.source,
          ...(scheme.id === FUSION_SCHEME_ID ? { executorChoices } : {}),
          ...(unpinnedDefaultRole ? { unpinnedDefaultRole } : {}),
        };
      }),
    ];
  }, [
    config?.subagents?.schemes,
    config?.subagents?.maxConcurrency,
    config?.subagents?.maxTasksPerRun,
    executorChoices,
  ]);

  // ORCH §7.6: if the selected scheme was deleted from config, fall back to Off
  // before send so Desktop does not paint a bubble that Host will reject.
  // Persisted Fusion pins are the exception: a missing model needs an explicit
  // reset, not a silent switch to Freehand. Config arrives after first paint. Builtins are already in the empty-config
  // list; do not treat "config not loaded yet" as "scheme was deleted".
  useEffect(() => {
    if (!config) {
      return;
    }
    if (!orchestrationSchemeId || orchestrationSchemeId === ORCHESTRATION_SCHEME_OFF_ID) {
      return;
    }
    const stillAvailable = orchestrationSchemeOptions.some(
      (option) => option.id === orchestrationSchemeId,
    );
    if (!stillAvailable && !isFusionExecutorSelection(orchestrationSchemeId)) {
      setOrchestrationSchemeId(ORCHESTRATION_SCHEME_OFF_ID);
    }
  }, [config, orchestrationSchemeId, orchestrationSchemeOptions, setOrchestrationSchemeId]);

  const sessionDocuments = useMemo(
    () =>
      collectSessionDocuments({
        sessionPlan,
        messages: state.messages,
        ...(activeDocument
          ? {
              activeDocument: {
                title: activeDocument.title,
                ...(activeDocument.filePath !== undefined
                  ? { filePath: activeDocument.filePath }
                  : {}),
              },
            }
          : {}),
        walkthroughsByMessageId: state.walkthroughsByMessageId,
      }),
    [sessionPlan, state.messages, activeDocument, state.walkthroughsByMessageId],
  );

  const artifactThemeKey = `${activeTheme.mode}:${activeTheme.id}`;
  const modelOptions = useMemo(
    () =>
      configuredChatModels.models.length > 0
        ? modelOptionsFromConfiguredModels(configuredChatModels.models)
        : config !== null
          ? buildEnabledModelOptions(config.providers)
          : [],
    [config, configuredChatModels],
  );
  const defaultProviderId =
    configuredChatModels.defaultProviderId ?? config?.defaultProviderId;
  const defaultModelId = configuredChatModels.defaultModelId ?? config?.defaultModelId;
  const speechConfigured = useMemo(() => isSpeechConfigured(config), [config]);
  const { handleArtifactAction, handleGenerateWalkthrough, handleCancelWalkthrough } =
    useWorkbenchArtifactActions({
      hostClient,
      state,
      dispatch,
      dispatchNotification,
    });
  const {
    requestNotesPanel,
    requestCardsPanel,
    resolveConversationFlashcards,
    requestKnowledgeCenter,
    requestFileTree,
    speechRequest,
  } = useWorkbenchPanelRequests({ hostClient });
  const activeMedia = activeDocumentMedia(activeDocument);
  const readTranscriptMedia = useCallback(
    (input: { sessionId: string; assetId: string }) => readMediaPreviewViaHost(hostClient, input),
    [hostClient],
  );

  return {
    generalWorkspacePath,
    requestConfig,
    requestSubAgent,
    requestSkills,
    requestExtensions,
    requestPlugins,
    requestPrompts,
    requestMcp,
    requestGit,
    requestPet,
    requestPty,
    requestAutomation,
    jobs,
    stopJob,
    viewJobLogs,
    activeJobsForComposer,
    terminalJobMonitor,
    backendServiceSessionIds,
    hostStatus,
    config,
    setConfig,
    setActivePet,
    sessionPlan,
    extensionUiRequest,
    extensionUiQuestionSessionIds,
    extensionUiInput,
    setExtensionUiInput,
    clearExtensionUiRequest,
    backendUserInput,
    clearBackendUserInput,
    assemblySummariesByRunId,
    inspectorFileDiff,
    fileBrowseRoot,
    activeDocument,
    openDocumentBase,
    sessionDocuments,
    artifactThemeKey,
    modelOptions,
    defaultProviderId,
    defaultModelId,
    speechConfigured,
    handleArtifactAction,
    handleGenerateWalkthrough,
    handleCancelWalkthrough,
    requestNotesPanel,
    requestCardsPanel,
    resolveConversationFlashcards,
    requestKnowledgeCenter,
    requestFileTree,
    speechRequest,
    dispatchNotification,
    artifactCanvas,
    sessionLineage,
    forkCountsByMessageId,
    remoteCatchUpEpoch,
    orchestrationSchemeOptions,
    activeMedia,
    readTranscriptMedia,
  };
}

export type WorkbenchHostRuntime = ReturnType<typeof useWorkbenchHostRuntime>;
