/**
 * Session actions, branch tree, hydrate/restore, and settings-save queue.
 * Do not list hydrateSessions on the cold-start / folder-tree effect deps.
 */
import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import { type SessionListOrder } from '@piwin/contracts';
import type { HostLogEntry } from '../host/HostLogPanel';
import { listArchivedHydrationRequests } from '../workbench/workbench-chrome-assembly';
import { resolveSessionScopeHintFromSearchHits } from '../workbench/workbench-session-lifecycle';
import type { ChatUiAction, ChatUiState } from '../conversation/chat-reducer';
import type { HostClient } from '../host/host-client';
import { useBranchActions } from './use-branch-actions';
import { useSessionActions } from './use-session-actions';
import { useSettingsSaveQueue } from './use-settings-save-queue';
import { useWorkbenchDesktopConfig } from './use-workbench-desktop-config';
import { useWorkbenchSessionLifecycle } from './use-workbench-session-lifecycle';
import { useSessionListSnapshot } from './use-session-list-snapshot';
import { useSessionStartupCache } from './use-session-startup-cache.js';
import type { WorkbenchHostRuntime } from './use-workbench-host-runtime';
import type { WorkbenchShellChrome } from './use-workbench-shell-chrome';

export type UseWorkbenchSessionRuntimeArgs = {
  hostClient: HostClient;
  state: ChatUiState;
  dispatch: Dispatch<ChatUiAction>;
  chrome: WorkbenchShellChrome;
  host: WorkbenchHostRuntime;
  setHostLogEntries: Dispatch<SetStateAction<HostLogEntry[]>>;
};

export function useWorkbenchSessionRuntime(args: UseWorkbenchSessionRuntimeArgs) {
  const { hostClient, state, dispatch, chrome, host, setHostLogEntries } = args;
  const {
    projectInput,
    setProjectInput,
    sessionListChrome,
    sessionListQuery,
    selectedModelKey,
    thinkingLevel,
    sessionComposerProfileRestoredRef,
    sessionOrchestrationRestoredRef,
    setEditingMessageId,
    agentMode,
    orchestrationSchemeId,
    delegationDisabled,
    confirmForegroundReplace,
    desktopLocale,
    setSelectedModelKey,
    setPreferences,
  } = chrome;
  const { showArchivedSessions, sessionListOrder, setSessionListOrder, setRenameDraft, setProjectPickerOpen } =
    sessionListChrome;
  const { remoteSearchHitsByScope } = sessionListQuery;
  const resolveSessionScopeHint = useCallback(
    (sessionId: string) => resolveSessionScopeHintFromSearchHits(remoteSearchHitsByScope, sessionId),
    [remoteSearchHitsByScope],
  );
  const {
    hydrateSessions,
    transcriptHistoryLoading,
    loadUserMessageIndex,
    handleJumpToHistoryAnchor,
    handleLoadUserMessageIndexRange,
    handleJumpToTranscriptMessage,
    handleReturnToLiveTranscript,
    handleOpenWorkspaceClick,
    handleBrowseProject,
    handleOpenProject,
    handleTrustProject,
    ensureSession,
    handleNewSession,
    handleResumeSession,
    coldRestorePrompt,
    confirmColdRestore,
    clearColdRestorePrompt,
    handleLoadOlderTranscript,
    handleLoadNewerTranscript,
    handleRenameSession,
    handleDuplicateSession,
    handleContinueSessionInProject,
    handleForkSession,
    handleSessionMenuAction,
    confirmDeleteSession,
    handlePause,
    handleResumeRun,
    handleAbort,
    handleCompact,
    handleCompactAbort,
    handlePermission,
    bumpToDraft,
  } = useSessionActions({
    hostClient,
    state,
    dispatch,
    dispatchNotification: host.dispatchNotification,
    projectInput,
    setProjectInput,
    setProjectPickerOpen,
    showArchivedSessions,
    sessionListOrder,
    resolveSessionScopeHint,
    selectedModelKey,
    modelOptions: host.modelOptions,
    thinkingLevel,
    setRenameDraft,
    setHostLogEntries,
    onSessionComposerProfileRestored: (profile) => {
      sessionComposerProfileRestoredRef.current(profile);
    },
    onSessionOrchestrationRestored: (restore) => {
      sessionOrchestrationRestoredRef.current(restore);
    },
    generalWorkspacePath: host.generalWorkspacePath ?? null,
  });

  useSessionStartupCache({ hostClient, state, handleResumeSession });

  const { saveSettingsInOrder } = useSettingsSaveQueue({
    hostClient,
    desktopLocale,
    dispatchNotification: host.dispatchNotification,
  });
  const {
    effectiveRunMode,
    runModeForPrompt,
    runModeIsOverride,
    hostRunMode,
    handleRunModeChange,
    handleRunModeSetDefault,
    handleSettingsSaved,
    handleSettingsPreferencesChange,
  } = useWorkbenchDesktopConfig({
    config: host.config,
    setConfig: host.setConfig,
    setSelectedModelKey,
    setPreferences,
    saveSettingsInOrder,
    activeSessionId: state.activeSessionId,
    activeScope: state.activeScope,
  });

  const {
    branchPoints,
    switchBranch,
    branchResend,
    retryTurn,
    continueTurn,
    requestTruncateAfter,
    pendingTruncate,
    confirmTruncateAfter,
    cancelTruncateAfter,
    pendingSwitchConfirm,
    confirmSwitchBranch,
    stashThenSwitchBranch,
    cancelSwitchBranch,
    pendingRetryDiscard,
    confirmRetryDiscard,
    cancelRetryDiscard,
    pendingBranchLeaves,
    confirmBranchLeaves,
    cancelBranchLeaves,
  } = useBranchActions({
    hostClient,
    activeSessionId: state.activeSessionId,
    streaming: state.streaming,
    projectTrusted: state.projectTrusted,
    isGeneralScope: state.activeScope.kind === 'general' || !state.projectPath,
    transcriptOwnerSessionId: state.transcriptOwnerSessionId,
    visibleMessages: state.historyView?.messages ?? state.messages,
    dispatch,
    dispatchNotification: host.dispatchNotification,
    setEditingMessageId,
    locale: desktopLocale,
    selectedModelKey,
    modelOptions: host.modelOptions,
    thinkingLevel,
    agentMode,
    ...(runModeForPrompt !== undefined ? { permissionPreset: runModeForPrompt } : {}),
    orchestrationSchemeId,
    delegationDisabled,
    confirmForegroundReplace,
    projectPath: state.projectPath,
  });

  useEffect(() => {
    const sessionId = state.activeSessionId;
    if (!state.hostReady || !sessionId || (state.streaming && state.userMessageIndex !== null)) {
      return;
    }
    // The index is a small independent query. Keep transcript hydration and
    // the live tail responsive while it arrives.
    void loadUserMessageIndex(sessionId, state.userMessageIndexEpoch);
  }, [
    loadUserMessageIndex,
    state.activeSessionId,
    state.hostReady,
    state.streaming,
    state.userMessageIndexEpoch,
  ]);

  const { recentProjects, setRecentProjects, worktrees, handleRemoveProjectFromSidebar } =
    useWorkbenchSessionLifecycle({
      hostClient,
      hostReady: state.hostReady,
      projectPath: state.projectPath,
      activeSessionId: state.activeSessionId,
      config: host.config,
      setConfig: host.setConfig,
      dispatch,
      dispatchNotification: host.dispatchNotification,
      hydrateSessions,
      handleOpenProject,
      handleResumeSession,
      showArchivedSessions,
      remoteCatchUpEpoch: host.remoteCatchUpEpoch,
      saveSettingsInOrder,
      generalWorkspacePath: host.generalWorkspacePath ?? null,
    });
  useSessionListSnapshot({
    hostClient,
    hostReady: state.hostReady,
    generalSessions: state.generalSessions,
    projectSessionsByPath: state.projectSessionsByPath,
    recentProjects,
    setRecentProjects,
    dispatch,
  });
  const handleSessionListOrderChange = useCallback(
    (order: SessionListOrder): void => {
      setSessionListOrder(order);
      for (const request of listArchivedHydrationRequests({
        includeArchived: showArchivedSessions,
        order,
        recentProjects,
        activeProjectPath: state.projectPath,
      })) {
        void hydrateSessions(request.scope, request.options);
      }
    },
    [hydrateSessions, recentProjects, setSessionListOrder, showArchivedSessions, state.projectPath],
  );
  const handleResumeSessionRef = useRef(handleResumeSession);
  handleResumeSessionRef.current = handleResumeSession;
  const handleSettingsOpenSubagentSession = useCallback((sessionId: string): void => {
    void handleResumeSessionRef.current(sessionId);
  }, []);

  return {
    hydrateSessions,
    transcriptHistoryLoading,
    loadUserMessageIndex,
    handleJumpToHistoryAnchor,
    handleLoadUserMessageIndexRange,
    handleJumpToTranscriptMessage,
    handleReturnToLiveTranscript,
    handleOpenWorkspaceClick,
    handleBrowseProject,
    handleOpenProject,
    handleTrustProject,
    ensureSession,
    handleNewSession,
    handleResumeSession,
    coldRestorePrompt,
    confirmColdRestore,
    clearColdRestorePrompt,
    handleLoadOlderTranscript,
    handleLoadNewerTranscript,
    handleRenameSession,
    handleDuplicateSession,
    handleContinueSessionInProject,
    handleForkSession,
    handleSessionMenuAction,
    confirmDeleteSession,
    handlePause,
    handleResumeRun,
    handleAbort,
    handleCompact,
    handleCompactAbort,
    handlePermission,
    branchPoints,
    switchBranch,
    branchResend,
    retryTurn,
    continueTurn,
    requestTruncateAfter,
    pendingTruncate,
    confirmTruncateAfter,
    cancelTruncateAfter,
    pendingSwitchConfirm,
    confirmSwitchBranch,
    stashThenSwitchBranch,
    cancelSwitchBranch,
    pendingRetryDiscard,
    confirmRetryDiscard,
    cancelRetryDiscard,
    pendingBranchLeaves,
    confirmBranchLeaves,
    cancelBranchLeaves,
    handleSessionListOrderChange,
    handleSettingsOpenSubagentSession,
    recentProjects,
    worktrees,
    handleRemoveProjectFromSidebar,
    saveSettingsInOrder,
    effectiveRunMode,
    runModeForPrompt,
    runModeIsOverride,
    hostRunMode,
    handleRunModeChange,
    handleRunModeSetDefault,
    handleSettingsSaved,
    handleSettingsPreferencesChange,
    bumpToDraft,
  };
}

export type WorkbenchSessionRuntime = ReturnType<typeof useWorkbenchSessionRuntime>;
