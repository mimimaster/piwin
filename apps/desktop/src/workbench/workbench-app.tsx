/**
 * Workbench composition root: shell chrome + host/session owners + slot tree.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createHostLogStore } from '../host/host-log-context';
import type { ThemeManifest } from '@piwin/contracts';
import { focusComposerInput } from '../context-menu/desktop-context-menu-value';
import { useWorkbenchMedia } from '../hooks/use-workbench-media.js';
import { chatUiReducer } from '../conversation/chat-reducer';
import type { HostClient } from '../host/host-client.js';
import { createSessionStartupState } from '../session/session-startup-cache.js';
import { sessionCacheHostKey } from '../session/session-cache-host.js';
import { useWorkbenchHostClient } from '../hooks/use-workbench-host-client';
import { useSubagentReviewLoopValue } from '../agents/subagent-review-loop-context';
import { useWorkbenchShellChrome } from '../hooks/use-workbench-shell-chrome';
import { useWorkbenchStableValues } from '../hooks/use-workbench-stable-values';
import { useWorkbenchAppModel } from '../hooks/use-workbench-app-model';
import { useShellSessionOpen } from '../hooks/use-shell-session-open';
import { useWindowsShellOffer } from '../hooks/use-windows-shell-offer';
import { scheduleIdleTask } from '../automation/schedule-idle-task';
import { loadStreamdownMathPlugin } from '../markdown/streamdown-math-plugin.js';
import { startMemoryDiagnosticsReporter } from '../notes/memory-diagnostics.js';
import { readComposerDraftPartitionId } from '../composer/composer-draft-persistence.js';
import { installMemoryAutoRecycle } from '../notes/memory-auto-recycle.js';
import { installContentUnitPolicyObserver } from '../content-surface/content-unit-policy.js';
import { sessionRenderResources } from '../session/session-render-resources.js';
import {
  configureRendererRecovery,
  persistedDraftStateReader,
} from '../platform/renderer-recovery.js';
import { WorkbenchWorkspaceProviders } from './workbench-workspace-providers';
import { WorkbenchShellFrame } from './workbench-shell-slots';
import { WorkbenchShellOverlays, WorkbenchStageMounts } from './workbench-stage-slots';
import { deriveSubagentOrchestrationView } from '../agents/subagent-orchestration-view';
import { SessionContextRow } from '../session/session-context-row';
import { WorkbenchComposerColumn } from './workbench-conversation';
import { resolveFocusedConversationSessionId } from '../conversation/conversation-pane-layout';
import {
  useConversationPaneLayout,
  useConversationPaneSubscriptions,
} from '../hooks/use-conversation-pane-layout';
import { isDockingWorkspaceEnabled } from './docking/flag.js';
import { useDockingWorkspace } from './docking/use-docking-workspace.js';
import { useLiveSessionInventoryWriter } from './live-session-inventory.js';
import {
  inspectorTabToToolKind,
  toolKindToInspectorTab,
} from './docking/docking-tool-bridge.js';
import { findViewGroupId, isStageGroupId } from './docking/topology.js';
import { sessionScopeKey } from '../session/session-scope-key';
import { useWorkbenchKnowledge } from '../hooks/use-workbench-knowledge';
import { isInkstoneThemeId } from '../theme/appearance-tokens';
import { ScreenCaptureLayer } from '../screen-capture/screen-capture-layer';
import { useSessionRenderReclamation } from '../hooks/use-session-render-reclamation.js';
import { useBrowserInspectorReveal } from '../hooks/use-browser-inspector-reveal.js';
import { isFeatureModuleAvailable } from '../modules/feature-module-availability.js';
import { useWarmSessionCacheBridge } from '../hooks/use-warm-session-cache-bridge.js';
import { globalMemoryGovernor } from '../notes/memory-governor.js';
import { selectVisibleSessionIds } from './docking/visible-sessions.js';
import { useTrayQuotaSync } from '../tray-quota/use-tray-quota-sync.js';
import { hasLiveXtermPty } from '../terminal/live-pty-registry.js';

export type AppProps = {
  /** Resolved active manifest owned by DesktopThemeRoot. */
  activeTheme: ThemeManifest;
  /** Root callback that resolves, applies document tokens, and stores a manifest. */
  onThemeApplied: (theme: ThemeManifest) => void;
};

export function AppWorkbench({ activeTheme, onThemeApplied }: AppProps) {
  const hostClient = useWorkbenchHostClient();
  return (
    <HostWorkbench
      key={sessionCacheHostKey(hostClient) ?? hostClient.getTransport()}
      hostClient={hostClient}
      activeTheme={activeTheme}
      onThemeApplied={onThemeApplied}
    />
  );
}

function HostWorkbench({
  hostClient,
  activeTheme,
  onThemeApplied,
}: AppProps & { hostClient: HostClient }) {
  const [state, dispatch] = useReducer(chatUiReducer, hostClient, createSessionStartupState);
  useWarmSessionCacheBridge(state.warmSessionCache, dispatch);
  // KaTeX stays out of the cold start, but the first reply that mounts before
  // it loads paints without math and then reflows. Warm it once the shell is idle.
  useEffect(
    () =>
      scheduleIdleTask(() => {
        void loadStreamdownMathPlugin();
      }),
    [],
  );
  // S02: push native+renderer memory diagnostics to the Host once a minute.
  // No-op outside Tauri (mock/browser dev) so the effect is always safe.
  useEffect(() => startMemoryDiagnosticsReporter(hostClient), [hostClient]);
  // S07: renderer-recovery dep wiring. Draft durability is probed against the
  // PERSISTED draft store — the live draft set is owned by (dirty) composer
  // hooks this file must not touch, and the relaunch-event veto inside
  // prepareRendererRelaunch remains the authoritative live-state gate.
  const runActiveRef = useRef(state.streaming || state.activeRunId !== null);
  runActiveRef.current = state.streaming || state.activeRunId !== null;
  useEffect(() => {
    configureRendererRecovery({
      getDraftState: persistedDraftStateReader(() => readComposerDraftPartitionId(hostClient)),
      isRunActive: () => runActiveRef.current,
    });
  }, [hostClient]);
  // Outside React state: a `host/log` push must not re-render this root.
  const [hostLogStore] = useState(createHostLogStore);
  const setHostLogEntries = hostLogStore.setEntries;
  const chrome = useWorkbenchShellChrome({ hostClient, state });
  const { activeSubPage, closeSubPage, desktopLocale, isOverlayPresentation, layoutMode } = chrome;
  const { openKnowledge, rightPanelOpen, rightPanelResize, rightPanelTab } = chrome;
  const { sessionListChrome, sessionListQuery, setActiveSubPage, shell, terminal } = chrome;
  const protectedSurfaceRef = useRef(false);
  protectedSurfaceRef.current =
    chrome.settingsOpen || activeSubPage !== null || hasLiveXtermPty();
  const activeSessionIdRef = useRef<string | null>(state.activeSessionId);
  activeSessionIdRef.current = state.activeSessionId;
  // Phase 1 protection hardening: keep automatic whole-window recycle paused
  // until native/renderer joint receipts and child-webview reclamation are validated.
  useEffect(
    () =>
      installMemoryAutoRecycle({
        enabled: false,
        isRunActive: () => runActiveRef.current,
        isProtectedSurfaceActive: () => protectedSurfaceRef.current,
      }),
    [],
  );
  // Phase 3 rollout: observe content-unit eligibility & protection skip reasons
  // without destroying views; rollback flips only the policy mode flag while
  // keeping committed checkpoints readable.
  useEffect(() => {
    return installContentUnitPolicyObserver({
      getSessionContext: () => {
        const partitionId = readComposerDraftPartitionId(hostClient);
        return {
          sessionId: activeSessionIdRef.current,
          partitionId,
          hostInstanceId: hostClient.getHostInstanceId?.() ?? partitionId,
        };
      },
      getProtectionInput: () => {
        const visible = typeof document !== 'undefined' && document.visibilityState === 'visible';
        const focused = typeof document !== 'undefined' && document.hasFocus();
        const activeTag = typeof document === 'undefined' ? '' : (document.activeElement?.tagName ?? '');
        const activeInput =
          activeTag === 'TEXTAREA' ||
          activeTag === 'INPUT' ||
          (typeof document !== 'undefined' &&
            (document.activeElement as HTMLElement | null)?.isContentEditable === true);
        return {
          visible,
          focused,
          activeInput,
          imeComposing: false,
          draftWriting: false,
          // Fail closed until live composer draft/IME/recording signals are wired.
          draftState: undefined,
          activeRunConfirmation: runActiveRef.current,
          recording: false,
          activePty: hasLiveXtermPty(),
          restoring: sessionRenderResources.restoringCount() > 0,
        };
      },
    });
  }, [hostClient]);
  const conversationPanesEnabled =
    state.activeScope.kind === 'general' || state.activeScope.kind === 'project';
  const dockingEnabled = isDockingWorkspaceEnabled();
  // S04a: the one live-subscription writer. Pane and docking layouts declare
  // their sets on this inventory; only this hook calls updateSubscriptions.
  const { inventory: liveSessionInventory } = useLiveSessionInventoryWriter(hostClient);
  const conversationPaneController = useConversationPaneLayout({
    enabled: conversationPanesEnabled && !dockingEnabled,
    primarySessionId: conversationPanesEnabled && !dockingEnabled ? state.activeSessionId : null,
    ...(conversationPanesEnabled ? { scopeKey: sessionScopeKey(state.activeScope) } : {}),
  });
  const dockingActive = conversationPanesEnabled && dockingEnabled;
  const dockingWorkspace = useDockingWorkspace({
    enabled: dockingActive,
    inventory: liveSessionInventory,
    inspectorTab: rightPanelOpen ? rightPanelTab : null,
    rightPanelOpen,
    onRevealRightTool: (kind) => shell.openInspector(toolKindToInspectorTab(kind)),
    ...(conversationPanesEnabled ? { scopeKey: sessionScopeKey(state.activeScope) } : {}),
  });
  // Docked tools are tabs of the right panel itself. The one exception is a
  // tool the user moved onto the stage: the docking hook above focuses it
  // there, so drop the inspector tab, and fold the panel away again when it
  // was opened only to show that tool.
  const requestedDockTool =
    dockingActive && rightPanelOpen ? inspectorTabToToolKind(rightPanelTab) : null;
  const requestedDockToolOnStage =
    requestedDockTool !== null &&
    Object.values(dockingWorkspace.state.views).some((view) => {
      if (view.kind !== requestedDockTool) return false;
      const groupId = findViewGroupId(dockingWorkspace.state, view.viewId);
      return groupId !== null && isStageGroupId(dockingWorkspace.state, groupId);
    });
  const inspectorWasOpenRef = useRef(rightPanelOpen);
  useEffect(() => {
    const wasOpen = inspectorWasOpenRef.current;
    inspectorWasOpenRef.current = rightPanelOpen;
    if (!requestedDockToolOnStage) return;
    shell.setInspectorTab(null);
    if (!wasOpen) shell.closeOverlay();
  }, [requestedDockToolOnStage, rightPanelOpen, shell]);
  const dockingScopeReady = dockingActive && dockingWorkspace.scopeSynced !== false;
  const liveSessionId = dockingEnabled
    ? (dockingScopeReady
        ? (dockingWorkspace.state.sessionTargetId ?? state.activeSessionId)
        : state.activeSessionId)
    : conversationPanesEnabled
      ? resolveFocusedConversationSessionId({
          layout: conversationPaneController.layout,
          primarySessionId: state.activeSessionId,
        })
      : state.activeSessionId;
  const knowledgeMountsRef = useRef<{
    mountedIds: readonly string[];
    clearDraft: () => void;
  } | null>(null);
  const model = useWorkbenchAppModel({
    hostClient,
    state,
    dispatch,
    chrome,
    activeTheme,
    onThemeApplied,
    setHostLogEntries,
    liveSessionId,
    knowledgeMountsRef,
  });
  // S04b: the terminal job monitor is the only job/log subscriber. The prop
  // object exists even while the terminal tab is closed, so the opt-in is the
  // user's selected job — a session switch or PTY select clears it again.
  const monitoredJobId = model.terminalJobMonitor?.selectedJobId ?? null;
  useEffect(() => {
    liveSessionInventory.setJobLogInterests(monitoredJobId === null ? null : [monitoredJobId]);
  }, [liveSessionInventory, monitoredJobId]);
  useSessionRenderReclamation({
    hostKey: sessionCacheHostKey(hostClient) ?? 'mock',
    visibleSessionIds: [
      liveSessionId,
      state.activeSessionId,
      ...selectVisibleSessionIds({
        dockingState: dockingScopeReady ? dockingWorkspace.state : null,
        paneLayout: conversationPanesEnabled && !dockingActive ? conversationPaneController.layout : null,
        activeSessionId: state.activeSessionId,
        conversationCovered: false,
        phoneSinglePane: layoutMode === 'phone',
      }),
    ],
    sideChatTab: rightPanelOpen && rightPanelTab !== null && state.activeSessionId !== null
      ? { mainSessionId: state.activeSessionId, tabId: rightPanelTab } : null,
  });
  const { activeComments, activeDocument, activeMedia, activeSessionName } = model;
  const { addExistingMediaAttachment, addWebElement, artifactCanvas, artifactThemeKey } = model;
  const { composerCard, config, desktopContextMenuValue, dispatchNotification } = model;
  useEffect(() => {
    const memory = config?.memory;
    const maxWarm =
      memory?.enabled !== false &&
      memory?.mode === 'enforce' &&
      typeof memory.maxSessionsInMemory === 'number'
        ? Math.max(0, memory.maxSessionsInMemory - 1)
        : undefined;
    globalMemoryGovernor.setConfiguredMaxWarmSessions(maxWarm);
    return () => {
      globalMemoryGovernor.setConfiguredMaxWarmSessions(undefined);
    };
  }, [config?.memory]);
  const { ensureSession, handleInspectSubagent, handleLocaleChange, handleOpenDocument } = model;
  const { handleOpenProject, handleResumeSession, handleSessionMenuAction } = model;
  const { handleStartNewSession, handleTrustProject, hostStatus, inspectorFileDiff } = model;
  // One listener lives above both inspector implementations, even when the
  // right rail is closed. Reuse an existing docked/staged view, never add a
  // second mirror. Phones keep their non-obscuring activity indicator.
  useBrowserInspectorReveal(hostClient, (tab) => {
    if (dockingActive) dockingWorkspace.openToolView('browser');
    else shell.openInspector(tab);
  }, {
    sessionId: state.activeSessionId,
    enabled: conversationPanesEnabled && layoutMode !== 'phone' &&
      isFeatureModuleAvailable(hostStatus, 'browser') && hostClient.supportsCommand('browser/start'),
  });
  const { openRightTab, openSettingsSection, readTranscriptMedia, recentProjects } = model;
  const { requestConfig, requestGit, requestSubAgent, sessionDocuments, setComposer } = model;
  const { subagentInspectorPanel, subagentInspectorToggle, subagentStop } = model;
  useTrayQuotaSync({
    hostClient,
    hostReady: state.hostReady,
    locale: desktopLocale,
    themeMode: activeTheme.mode === 'light' ? 'light' : 'dark',
    openSettingsSection,
  });
  const windowsShellOffer = useWindowsShellOffer({ hostClient, config, requestConfig });
  const openSessionFromShell = useShellSessionOpen({
    setActiveSubPage,
    isOverlayPresentation,
    shell,
    state,
    conversationPanesEnabled,
    dockingEnabled,
    layoutMode,
    dockingWorkspace,
    conversationPaneController,
    handleResumeSession,
  });
  const parentSessionId = state.activeSessionId;
  const tasksActiveCount = useMemo(
    () =>
      parentSessionId
        ? deriveSubagentOrchestrationView({
            parentSessionId,
            invocations: state.subagentInvocations,
            children: state.subagentChildren,
            streams: state.subagentStreams,
          }).activeCount
        : 0,
    [parentSessionId, state.subagentInvocations, state.subagentChildren, state.subagentStreams],
  );
  const tasksChildren = useMemo(
    () =>
      Object.values(state.subagentChildren).filter(
        (child) => !parentSessionId || child.parentSessionId === parentSessionId,
      ),
    [parentSessionId, state.subagentChildren],
  );
  const reviewLoop = useSubagentReviewLoopValue({
    enabled: hostStatus?.capabilities.subagentReviewLoopV1 === true,
    parentSessionId,
    results: state.subagentResults,
    verifications: state.subagentVerifications,
    taskResults: state.subagentTaskResults,
    reviews: state.subagentReviews,
    hostClient,
    onInspect: handleInspectSubagent,
  });
  const mediaStudioOpen =
    activeSubPage === 'library' || activeSubPage === 'images' || activeSubPage === 'videos';
  const studioOpen =
    mediaStudioOpen || activeSubPage === 'flashcards' || activeSubPage === 'knowledge';
  const knowledgeSupported = hostStatus?.capabilities.knowledgeBases === true;
  const activeSessionListItem =
    state.sessions.find((session) => session.id === state.activeSessionId) ??
    state.generalSessions.find((session) => session.id === state.activeSessionId);
  const openReviewTab = useCallback(() => openRightTab('review'), [openRightTab]);
  const reportKnowledgeError = useCallback(
    (message: string) => {
      dispatchNotification({ type: 'notify/push', notification: { level: 'error', message } });
    },
    [dispatchNotification],
  );
  const knowledge = useWorkbenchKnowledge({
    hostClient,
    supported: knowledgeSupported,
    activeSessionId: state.activeSessionId,
    sessionMountedIds: activeSessionListItem?.knowledgeBaseIds,
    openKnowledge,
    closeSubPage,
    focusComposer: focusComposerInput,
    openDocument: handleOpenDocument,
    reportError: reportKnowledgeError,
  });
  knowledgeMountsRef.current = knowledgeSupported
    ? { mountedIds: knowledge.mounts.mountedIds, clearDraft: knowledge.mounts.clearDraft }
    : null;
  const { mediaLibraryEpoch, handleRemixToComposer } = useWorkbenchMedia({
    streaming: state.streaming,
    addExistingMediaAttachment,
    setComposer,
    closeSubPage,
  });
  const composerColumn = (
    <WorkbenchComposerColumn
      state={state}
      activeSessionName={activeSessionName}
      composerCard={composerCard}
      onTrustProject={handleTrustProject}
      onUnarchiveSession={(sessionId) => void handleSessionMenuAction(sessionId, 'unarchive')}
      onNewSession={handleStartNewSession}
    />
  );

  const sessionContextRow =
    hostClient.supportsCommand('git/status') &&
    state.activeScope.kind === 'project' &&
    state.activeScope.projectPath ? (
      <SessionContextRow
        projectPath={state.activeScope.projectPath}
        recentProjects={recentProjects}
        request={requestGit}
        onOpenProject={(path) => void handleOpenProject(path)}
        onOpenWorktreeProject={(path) => handleOpenProject(path, { switchSession: true })}
        projectSwitchLocked={state.messages.length > 0 || state.awaitingTranscript}
        disabled={state.streaming}
        onOpenChanges={openReviewTab}
      />
    ) : null;
  const inkstoneStage = isInkstoneThemeId(activeTheme.id) || activeTheme.visualStyle === 'paper';

  useConversationPaneSubscriptions({
    inventory: liveSessionInventory,
    activeSessionId: state.activeSessionId,
    paneLayout: conversationPaneController.layout,
    panesEnabled: conversationPanesEnabled && !dockingEnabled,
  });
  const handleCreatePaneConversation = useCallback(
    async (_paneId: string): Promise<string | null> => {
      const scope =
        state.activeScope.kind === 'project'
          ? { kind: 'project' as const, projectPath: state.activeScope.projectPath }
          : { kind: 'general' as const };
      return ensureSession({ scope, activate: false });
    },
    [ensureSession, state.activeScope],
  );

  // Root context values. Each of these was a fresh object (or closure) on every
  // render, i.e. on every streamed token, and a changed context value makes
  // React walk the whole tree below it looking for consumers.
  const {
    requestLocalFile,
    stableInspectorToggle,
    stableInspectorPanel,
    stableKnowledgeMounts,
    stableCitationActions,
    dockToolHosts,
    inspectorShell,
    inspectorResize,
    inspectorSessionDocuments,
    inspectorComments,
    tasksContent,
  } = useWorkbenchStableValues({
    hostClient,
    subagentInspectorToggle,
    subagentInspectorPanel,
    knowledgeSupported,
    knowledge,
    setComposer,
    state,
    desktopLocale,
    activeTheme,
    artifactThemeKey,
    requestGit,
    addWebElement,
    artifactCanvas,
    activeDocument,
    inspectorFileDiff,
    activeMedia,
    shell,
    rightPanelResize,
    sessionDocuments,
    activeComments,
    handleResumeSession,
    parentSessionId,
    requestSubAgent,
    tasksChildren,
  });

  const screenCapture = model.screenCapture;
  const screenCaptureEntry = useMemo(
    () => ({
      supported: screenCapture.supported,
      enabled: screenCapture.enabled,
      start: screenCapture.start,
    }),
    [screenCapture.supported, screenCapture.enabled, screenCapture.start],
  );

  return (
    <WorkbenchWorkspaceProviders
      locale={desktopLocale}
      onLocaleChange={handleLocaleChange}
      hostLogStore={hostLogStore}
      requestLocalFile={requestLocalFile}
      piwinRoot={hostStatus?.piwinRoot}
      mediaPreviewSessionId={state.activeSessionId}
      readMedia={readTranscriptMedia}
      desktopContextMenuValue={desktopContextMenuValue}
      inspectorToggle={stableInspectorToggle}
      inspectorPanel={stableInspectorPanel}
      dockToolHosts={dockToolHosts}
      hostClient={hostClient}
      subagentStop={subagentStop}
      reviewLoop={reviewLoop}
      knowledgeMounts={stableKnowledgeMounts}
      knowledgeCitationActions={stableCitationActions}
      onOpenReview={openReviewTab}
      screenCapture={screenCaptureEntry}
    >
      <WorkbenchShellFrame
        state={state}
        dispatch={dispatch}
        hostClient={hostClient}
        activeTheme={activeTheme}
        chrome={chrome}
        sessionListChrome={sessionListChrome}
        sessionListQuery={sessionListQuery}
        terminal={terminal}
        model={model}
        inspectorShell={inspectorShell}
        inspectorResize={inspectorResize}
        inspectorSessionDocuments={inspectorSessionDocuments}
        inspectorComments={inspectorComments}
        tasksContent={tasksContent}
        tasksActiveCount={tasksActiveCount}
        sessionContextRow={sessionContextRow}
        composerColumn={composerColumn}
        inkstoneStage={inkstoneStage}
        studioOpen={studioOpen}
        dockingActive={dockingActive}
        dockingEnabled={dockingEnabled}
        conversationPanesEnabled={conversationPanesEnabled}
        dockingWorkspace={dockingWorkspace}
        conversationPaneController={conversationPaneController}
        windowsShellOffer={windowsShellOffer}
        openSessionFromShell={openSessionFromShell}
        openReviewTab={openReviewTab}
        handleCreatePaneConversation={handleCreatePaneConversation}
      >
        <WorkbenchShellOverlays
          state={state}
          hostClient={hostClient}
          chrome={chrome}
          sessionListChrome={sessionListChrome}
          sessionListQuery={sessionListQuery}
          model={model}
          liveSessionId={liveSessionId}
        />
      </WorkbenchShellFrame>
      <WorkbenchStageMounts
        state={state}
        hostClient={hostClient}
        chrome={chrome}
        model={model}
        activeTheme={activeTheme}
        knowledge={knowledge}
        knowledgeSupported={knowledgeSupported}
        mediaLibraryEpoch={mediaLibraryEpoch}
        handleRemixToComposer={handleRemixToComposer}
        onThemeApplied={onThemeApplied}
      />
      <ScreenCaptureLayer controller={screenCapture} />
    </WorkbenchWorkspaceProviders>
  );
}
