import type { ReactElement } from 'react';
import type {
  HostCommand,
  HostPush,
  HostResponse,
  HostServerMessage,
  HostStatusData,
  KnowledgeCitation,
  MediaLibraryItem,
} from '@piwin/contracts';
import type { HostRequestOptions } from '@piwin/host-client';
import type { DesktopLocale } from '../i18n/desktop-locale';
import {
  getFeatureModuleState,
  isFeatureModuleAvailable,
} from '../modules/feature-module-availability';
import { ModuleUnavailableView } from '../modules/ModuleUnavailableView';
import {
  DeferredKnowledgeWorkspaceView,
  DeferredLibraryWorkspaceView,
  DeferredMarketplaceWorkspaceView,
  DeferredSurfaceBoundary,
} from '../conversation/deferred-desktop-surfaces.js';

export type WorkbenchSubpageStageProps = {
  activeSubPage:
    | 'chat'
    | 'library'
    | 'images'
    | 'videos'
    | 'flashcards'
    | 'knowledge'
    | 'marketplace'
    | null;
  locale: DesktopLocale;
  onClose: () => void;
  request: (command: HostCommand) => Promise<HostResponse>;
  requestFlashcards: (command: HostCommand, options?: HostRequestOptions) => Promise<HostResponse>;
  refreshToken?: number;
  projectPath?: string | null | undefined;
  sessionId?: string | null | undefined;
  onConfigureEmbedding?: (() => void) | undefined;
  /** Marketplace → Settings → Extensions, where MCP servers are configured. */
  onOpenMcpSettings?: (() => void) | undefined;
  onOpenModules?: (() => void) | undefined;
  subscribePush?: (listener: (push: HostPush) => void) => () => void;
  subscribeKnowledgePush?: (listener: (push: HostPush) => void) => () => void;
  subscribeConnected?: (listener: (connected: boolean) => void) => () => void;
  /** Unfiltered Host stream; pages pick the pushes they own (marketplace inventory). */
  subscribeHostMessages?: (listener: (message: HostServerMessage) => void) => () => void;
  hasStudyCapability?: () => boolean;
  flashcardsEntry?: 'gallery' | 'produce';
  flashcardsFolderPath?: string | undefined;
  onOpenSession?: ((sessionId: string) => void) | undefined;
  onRemixToComposer?: (input: { text: string; item?: MediaLibraryItem }) => void;
  knowledgeSupported?: boolean;
  /** Host exposes `knowledge/documents/*`; without it the library lists sources only. */
  knowledgeDocumentsSupported?: boolean;
  onOpenIngest?: (folderPath: string) => void;
  onUseKnowledgeInChat?: (baseId: string) => void;
  onOpenKnowledgeCitation?: (citation: KnowledgeCitation) => void;
  /** ADR 0106: Host status used to gate optional module subpages without mounting them. */
  hostStatus?: HostStatusData | null | undefined;
};

/**
 * Library, Flashcards, and Knowledge jump to a full-window page.
 * Sidebar, titleband, and chat stage hide; back returns to the session.
 */
export function WorkbenchSubpageStage(props: WorkbenchSubpageStageProps): ReactElement | null {
  if (!props.activeSubPage || props.activeSubPage === 'chat') {
    return null;
  }

  if (
    props.activeSubPage === 'library' ||
    props.activeSubPage === 'images' ||
    props.activeSubPage === 'videos'
  ) {
    if (!isFeatureModuleAvailable(props.hostStatus, 'creative')) {
      return (
        <ModuleUnavailableView
          moduleId="creative"
          moduleState={getFeatureModuleState(props.hostStatus, 'creative')}
          locale={props.locale}
          onBack={props.onClose}
          onOpenModules={props.onOpenModules}
        />
      );
    }
    return (
      <DeferredSurfaceBoundary label={props.locale === 'en' ? 'Library' : '资料库'}>
        <DeferredLibraryWorkspaceView
          onClose={props.onClose}
          request={props.request}
          locale={props.locale}
          initialKind={props.activeSubPage === 'videos' ? 'video' : 'image'}
          {...(props.subscribeConnected !== undefined
            ? { subscribeConnected: props.subscribeConnected }
            : {})}
          {...(props.refreshToken !== undefined ? { refreshToken: props.refreshToken } : {})}
          {...(props.onRemixToComposer !== undefined
            ? { onRemixToComposer: props.onRemixToComposer }
            : {})}
        />
      </DeferredSurfaceBoundary>
    );
  }

  if (props.activeSubPage === 'flashcards' || props.activeSubPage === 'knowledge') {
    const knowledgeAvail = isFeatureModuleAvailable(props.hostStatus, 'knowledge');
    const studyAvail = isFeatureModuleAvailable(props.hostStatus, 'study');
    if (props.activeSubPage === 'flashcards' && !studyAvail) {
      return (
        <ModuleUnavailableView
          moduleId="study"
          moduleState={getFeatureModuleState(props.hostStatus, 'study')}
          locale={props.locale}
          onBack={props.onClose}
          onOpenModules={props.onOpenModules}
        />
      );
    }
    if (
      !knowledgeAvail &&
      ((props.activeSubPage === 'knowledge' && !studyAvail) ||
        (props.activeSubPage === 'flashcards' && props.flashcardsEntry === 'produce'))
    ) {
      return (
        <ModuleUnavailableView
          moduleId="knowledge"
          moduleState={getFeatureModuleState(props.hostStatus, 'knowledge')}
          locale={props.locale}
          onBack={props.onClose}
          onOpenModules={props.onOpenModules}
        />
      );
    }
    const initialTab =
      props.activeSubPage === 'flashcards' && props.flashcardsEntry !== 'produce'
        ? 'flashcards'
        : props.flashcardsFolderPath || props.flashcardsEntry === 'produce'
          ? 'documents'
          : 'overview';
    return (
      <DeferredSurfaceBoundary label={props.locale === 'en' ? 'Knowledge' : '知识空间'}>
        <DeferredKnowledgeWorkspaceView
          key={props.flashcardsFolderPath ?? props.activeSubPage}
          locale={props.locale === 'en' ? 'en' : 'zh-CN'}
          onClose={props.onClose}
          request={props.request}
          studyRequest={props.requestFlashcards}
          initialTab={initialTab}
          initialFolderPath={props.flashcardsFolderPath}
          projectPath={props.projectPath}
          subscribePush={props.subscribePush}
          subscribeKnowledgePush={props.subscribeKnowledgePush}
          subscribeConnected={props.subscribeConnected}
          hasStudyCapability={props.hasStudyCapability}
          knowledgeSupported={props.knowledgeSupported === true}
          knowledgeDocumentsSupported={props.knowledgeDocumentsSupported === true}
          onOpenIngest={(folderPath) => props.onOpenIngest?.(folderPath)}
          onUseInChat={(baseId) => props.onUseKnowledgeInChat?.(baseId)}
          onSendToChat={(text) => props.onRemixToComposer?.({ text })}
          onOpenCitation={(citation) => props.onOpenKnowledgeCitation?.(citation)}
          onConfigureEmbedding={props.onConfigureEmbedding}
          onOpenSession={props.onOpenSession}
        />
      </DeferredSurfaceBoundary>
    );
  }

  if (props.activeSubPage === 'marketplace') {
    return (
      <DeferredSurfaceBoundary label={props.locale === 'en' ? 'Marketplace' : '扩展市场'}>
        <DeferredMarketplaceWorkspaceView
          locale={props.locale}
          onClose={props.onClose}
          request={props.request}
          sessionId={props.sessionId}
          subscribeHostMessages={props.subscribeHostMessages}
          onUseExample={(text) => props.onRemixToComposer?.({ text })}
          onOpenMcpSettings={props.onOpenMcpSettings}
        />
      </DeferredSurfaceBoundary>
    );
  }

  return null;
}
