import { useEffect, useMemo, useState, type ReactElement } from 'react';
import type { ArtifactActionMessage } from '@piwin/artifact';
import type {
  FlashcardReviewCard,
  MediaAttachmentRef,
  ModelProviderConfig,
  ModelRef,
  ThemeManifest,
} from '@piwin/contracts';
import { extractInlinePiwinMediaIds } from '../markdown/piwin-media-markdown.js';
import { useTurnMediaAttachments } from '../media/turn-media-context.js';
import { AgentLocatorMark } from '../agents/agent-locator.js';
import { pickArtifactFenceSecurity } from '../artifact/artifact-fence-security';
import type { ArtifactCanvasTarget } from '../artifact/artifact-canvas-model';
import type { ChatMessageUi, RunRecordUi, ToolCardUi } from './chat-reducer';
import type { ModelOption } from '../models/model-options';
import { useReplyWriterDisplayText } from './reply-writer-chip';
import {
  ConversationMessageHeader,
  type ConversationReplyWriterSource,
  type ConversationUsageChipData,
} from './conversation-message-header';
import {
  resolveConversationMessageModel,
  resolveModelDisplayName,
} from './conversation-message-identity';
import { CitationCards } from './CitationCards';
import { InkstoneMessageIdentity } from './inkstone-message-identity.js';
import { ImageGenerationProgress } from '../media/image-generation-progress';
import { MessageAttachments } from './message-attachments';
import { extractFlashcardItemIdsFromText } from '../flashcards/resolve-conversation-flashcards.js';
import { FlashcardResultProjection } from '../flashcards/FlashcardResultProjection';
import { extractFlashcardRecords } from '../flashcards/flashcard-result-extract.js';
import { collectKnowledgeCitations } from '../knowledge/knowledge-citation-collect.js';
import { citationsForRefs, citedKnowledgeRefs } from '../knowledge/knowledge-citations.js';
import { KnowledgeCitationSources } from '../knowledge/KnowledgeCitationSources.js';
import { MarkdownView } from '../markdown/MarkdownView';
import { mapThemeToArtifactVariables } from '../artifact/artifact-theme-map';
import { resolveAssistantRenderingPhase } from './streaming-caret';
import type { DocumentOpenInput } from '../tool-cards/tool-call-card';
import type { DiffCardRequest } from '../tool-cards/diff-card.js';
import { WorkFoldHeader } from './work-fold-header.js';
import { behaviorTextClass, getBehaviorActivitySpec } from '../run-activity/behavior-activity.js';
import { buildTurnPresentation } from '../run-activity/run-presentation.js';
import { runtimeStatusText } from '../run-activity/run-activity-strings.js';
import { TurnToolGroup } from '../turn-changes/turn-tool-group.js';
import { ExploreFlowCapsule } from './explore-flow-capsule.js';
import type { ExploreFlowRole } from './explore-flow.js';
import {
  getGenerationStatus,
  getGenerationTool,
  resolveGenerationToolKind,
  shouldRenderGenerationProgress,
} from '../media/generation-tool-kind.js';
import { VideoGenerationProgress } from '../media/video-generation-progress';
import type { ToolCallDensity } from '../platform/ui-preferences.js';

export {
  collectFlashcardToolsFromMessages,
  extractFlashcardRecords,
  isFlashcardCreateTool,
  messageHasFlashcardToolResult,
} from '../flashcards/flashcard-result-extract.js';

export function ConversationResponseContent(props: {
  message: ChatMessageUi;
  sessionId?: string;
  messageIndex: number;
  showStreamingCaret: boolean;
  activeTheme: ThemeManifest | null;
  artifactThemeKey: string | number;
  runRecordsById: Record<string, RunRecordUi>;
  activeRunId: string | null;
  locale: 'zh-CN' | 'en';
  livePromptModel?: ModelRef | null;
  /** Latest visible Conversation reply (regenerate / copy dock). */
  isLatestAssistantResponse?: boolean;
  modelOptions?: readonly ModelOption[];
  configProviders?: readonly ModelProviderConfig[];
  usageChip?: ConversationUsageChipData | null;
  isStreaming?: boolean;
  artifactInlineEnabled: boolean;
  /** Canvas capability. Omitted → follows the Inline value. */
  artifactCanvasEnabled?: boolean;
  artifactCodeFirst?: boolean;
  artifactMaxBytes?: number;
  artifactBlockExternalScripts?: boolean;
  artifactBlockExternalResources?: boolean;
  onArtifactAction?: (action: ArtifactActionMessage) => void;
  onOpenArtifactCanvas?: (target: ArtifactCanvasTarget) => void;
  onOpenDocument?: ((input: DocumentOpenInput) => void) | undefined;
  /** Active project root for path chips (Save As / Reveal / absolute copy). */
  projectPath?: string | null | undefined;
  toolDensity?: ToolCallDensity;
  toolDiffRequest?: DiffCardRequest;
  onOpenFile?: ((absolutePath: string, relativePath?: string) => void) | undefined;
  onOpenDiff?: ((absolutePath: string, relativePath?: string) => void) | undefined;
  /** When false, skip in-message flip cards (used for earlier tool-only rows). */
  renderExtractedFlashcards?: boolean;
  /** Extra tool cards to scan (turn-level flashcard creates). */
  sourceTools?: readonly ToolCardUi[];
  /** Fallback when tool output was stripped: resolve card ids from the reply text. */
  onResolveFlashcards?: (itemIds: string[]) => Promise<FlashcardReviewCard[]>;
  /** False for later completions in the same Conversation turn. Default true. */
  showHeader?: boolean;
  /** Turn row whose Reply Writer state the header chip shows. */
  replyWriterSource?: ConversationReplyWriterSource;
  /** Supplementary panes bypass ChatMessageRow, so they opt into media chrome here. */
  renderMediaChrome?: boolean;
  /** Cross-message explore-flow role (anchor capsule / suppressed member). */
  exploreRole?: ExploreFlowRole;
  showThinking?: boolean;
  /** Abort the live session run (same as composer Stop). */
  onCancelGeneration?: () => void;
}): ReactElement {
  const { message, locale } = props;
  const presentation = buildTurnPresentation({
    message,
    runRecordsById: props.runRecordsById,
    activeRunId: props.activeRunId,
    permissionPrompt: null,
    locale,
  });

  const [thinkingIntent, setThinkingIntent] = useState<'automatic' | 'user-open' | 'user-closed'>(
    'automatic',
  );
  const exploreRole = props.exploreRole;
  const isFlowAnchor = exploreRole?.kind === 'anchor';
  const isFlowMember = exploreRole?.kind === 'member';
  const isFoldThought = exploreRole?.kind === 'fold-thought';
  const hasThinking =
    props.showThinking !== false &&
    message.thinking.trim().length > 0 &&
    !isFlowMember &&
    !isFoldThought &&
    !(isFlowAnchor && message.text.trim().length === 0);
  const liveStreaming = props.isStreaming === true;
  // Durable `status=streaming` after a missed terminal must not keep the
  // spinner. Auto-open follows this flag so the body collapses when reasoning
  // ends, not at message/end.
  const thinkingStreaming =
    liveStreaming &&
    message.status === 'streaming' &&
    hasThinking &&
    message.thinkingEndedAt === undefined;
  const thinkingOpen =
    thinkingIntent === 'user-open' || (thinkingIntent === 'automatic' && thinkingStreaming);
  const composingToolArgs =
    liveStreaming &&
    message.status === 'streaming' &&
    message.tools.length === 0 &&
    message.text.trim().length === 0 &&
    (message.toolArgsProgress !== undefined ||
      (hasThinking && message.thinkingEndedAt !== undefined));
  const composingLabel = formatToolArgsProgressLabel({
    locale,
    argumentCharCount: message.toolArgsProgress?.argumentCharCount ?? 0,
    ...(message.toolArgsProgress?.toolName !== undefined
      ? { toolName: message.toolArgsProgress.toolName }
      : {}),
  });

  const extractedCards =
    props.renderExtractedFlashcards === false
      ? []
      : extractFlashcardRecords(message, props.sourceTools);
  const [resolvedCards, setResolvedCards] = useState<FlashcardReviewCard[]>([]);
  useEffect(() => {
    if (props.renderExtractedFlashcards === false) {
      setResolvedCards([]);
      return;
    }
    if (extractedCards.length > 0 || !props.onResolveFlashcards) {
      setResolvedCards([]);
      return;
    }
    const itemIds = extractFlashcardItemIdsFromText(message.text);
    if (itemIds.length === 0) {
      setResolvedCards([]);
      return;
    }
    let cancelled = false;
    void props.onResolveFlashcards(itemIds).then((cards) => {
      if (!cancelled) setResolvedCards(cards);
    });
    return () => {
      cancelled = true;
    };
  }, [
    extractedCards.length,
    message.text,
    props.onResolveFlashcards,
    props.renderExtractedFlashcards,
  ]);
  const displayCards = extractedCards.length > 0 ? extractedCards : resolvedCards;
  const knowledgeCitations = useMemo(
    () => collectKnowledgeCitations(message, props.sourceTools),
    [message, props.sourceTools],
  );
  const citedKnowledgeSources = useMemo(
    () => citationsForRefs(knowledgeCitations, citedKnowledgeRefs(message.text, knowledgeCitations)),
    [knowledgeCitations, message.text],
  );
  const conversationTools =
    isFlowAnchor || isFlowMember
      ? []
      : message.tools.filter((tool) => resolveGenerationToolKind(tool) === null);
  const imageGenerationStatus = getGenerationStatus(message, 'image');
  const videoGenerationStatus = getGenerationStatus(message, 'video');
  const imageGenerationTool = getGenerationTool(message, 'image');
  const videoGenerationTool = getGenerationTool(message, 'video');
  const resolvedModel = resolveConversationMessageModel({
    message,
    livePromptModel: props.livePromptModel ?? null,
    isStreaming: liveStreaming,
  });

  const modelDisplay = resolvedModel
    ? resolveModelDisplayName({
        model: resolvedModel,
        ...(props.modelOptions !== undefined ? { modelOptions: props.modelOptions } : {}),
        ...(props.configProviders !== undefined ? { configProviders: props.configProviders } : {}),
      })
    : undefined;

  const showHeader = props.showHeader !== false;
  // Toggled from the turn header; only this row's body text swaps.
  const displayText = useReplyWriterDisplayText(message);
  const mediaAttachments = useMemo(
    () =>
      message.attachments.filter(
        (attachment): attachment is MediaAttachmentRef => attachment.kind === 'media',
      ),
    [message.attachments],
  );
  const turnMedia = useTurnMediaAttachments();
  const inlineMediaIds = useMemo(
    () => extractInlinePiwinMediaIds(displayText),
    [displayText],
  );
  const trailingAttachments = useMemo(
    () =>
      inlineMediaIds.size === 0 && turnMedia.inlineMediaIds.size === 0
        ? message.attachments
        : message.attachments.filter(
            (attachment) =>
              attachment.kind !== 'media' ||
              (!inlineMediaIds.has(attachment.id) && !turnMedia.inlineMediaIds.has(attachment.id)),
          ),
    [message.attachments, inlineMediaIds, turnMedia.inlineMediaIds],
  );
  const renderMediaChrome = props.renderMediaChrome === true;

  return (
    <div
      className={`conversation-response${showHeader ? '' : ' is-continuation'}`}
      data-testid="conversation-response"
    >
      {showHeader ? <InkstoneMessageIdentity message={message} locale={locale} /> : null}
      {showHeader ? (
        <ConversationMessageHeader
          message={message}
          {...(props.replyWriterSource ? { replyWriterSource: props.replyWriterSource } : {})}
          {...(resolvedModel !== undefined ? { model: resolvedModel } : {})}
          {...(modelDisplay?.providerName !== undefined
            ? { providerName: modelDisplay.providerName }
            : {})}
          {...(modelDisplay?.shortModelName !== undefined
            ? { shortModelName: modelDisplay.shortModelName }
            : {})}
          {...(modelDisplay?.modelLabel !== undefined
            ? { modelLabel: modelDisplay.modelLabel }
            : {})}
          {...(props.usageChip !== undefined ? { usageChip: props.usageChip } : {})}
          locale={locale}
        />
      ) : null}
      {hasThinking ? (
        <div
          className={`conversation-thinking-wrapper${thinkingOpen ? ' is-open' : ' is-collapsed'}`}
          data-testid="conversation-thinking-wrapper"
        >
          <WorkFoldHeader
            state={thinkingStreaming ? 'running' : 'done'}
            locale={locale}
            className="turn-work-details-summary conversation-thinking-summary"
            testId="conversation-thinking-summary"
            ariaLabel={locale === 'zh-CN' ? '思考过程' : 'Thoughts'}
            doneIcon="brain"
            open={thinkingOpen}
            onToggle={() => setThinkingIntent(thinkingOpen ? 'user-closed' : 'user-open')}
            {...(thinkingStreaming && message.thinkingStartedAt !== undefined
              ? { runningSince: message.thinkingStartedAt }
              : !thinkingStreaming && presentation.thoughtSeconds !== undefined
                ? { elapsedMs: presentation.thoughtSeconds * 1000 }
                : {})}
          >
            {thinkingStreaming
              ? runtimeStatusText('thinking', locale)
              : locale === 'zh-CN'
                ? '思考过程'
                : 'Thoughts'}
          </WorkFoldHeader>
          {thinkingOpen ? (
            <div className="turn-work-details-body conversation-thinking-body">
              <div
                className={`turn-thinking${thinkingStreaming ? ' is-streaming' : ''}`}
                data-testid="conversation-thinking"
              >
                <pre>{message.thinking}</pre>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {composingToolArgs ? (
        <div
          className="conversation-thinking-wrapper is-open"
          data-testid="conversation-tool-args-progress"
        >
          <div
            className="turn-work-details-summary conversation-thinking-summary"
            data-activity-id="tool.compose"
            data-activity-animation={getBehaviorActivitySpec('tool.compose').animation}
            data-tool-status="running"
          >
            <span className="turn-summary-active-animation" aria-hidden="true">
              <AgentLocatorMark
                animation="radial-bellow"
                locale={locale}
                size="sm"
                label={composingLabel}
                testId="conversation-tool-args-radial-bellow"
              />
            </span>
            <span className={`turn-work-details-label ${behaviorTextClass('tool.compose', true)}`}>
              {composingLabel}
            </span>
          </div>
        </div>
      ) : null}

      {displayText.trim().length > 0 ? (
        <MarkdownView
          text={displayText}
          renderingPhase={resolveAssistantRenderingPhase(
            message,
            props.runRecordsById,
            props.activeRunId,
          )}
          artifactTheme={mapThemeToArtifactVariables(props.activeTheme)}
          initPriorityBase={props.messageIndex * 10}
          artifactThemeKey={`${props.activeTheme?.id ?? 'none'}:${props.artifactThemeKey}`}
          showStreamingCaret={props.showStreamingCaret}
          locale={locale}
          artifactInlineEnabled={props.artifactInlineEnabled}
          artifactCanvasEnabled={props.artifactCanvasEnabled ?? props.artifactInlineEnabled}
          {...(props.artifactCodeFirst !== undefined
            ? { artifactCodeFirst: props.artifactCodeFirst }
            : {})}
          {...pickArtifactFenceSecurity(props)}
          {...(props.onArtifactAction ? { onArtifactAction: props.onArtifactAction } : {})}
          {...(props.sessionId
            ? { artifactOrigin: { sessionId: props.sessionId, messageId: message.id } }
            : {})}
          {...(props.onOpenArtifactCanvas
            ? { onOpenArtifactCanvas: props.onOpenArtifactCanvas }
            : {})}
          {...(props.onOpenDocument ? { onOpenDocument: props.onOpenDocument } : {})}
          {...(props.projectPath ? { projectPath: props.projectPath } : {})}
          knowledgeCitations={knowledgeCitations}
          mediaAttachments={mediaAttachments}
        />
      ) : null}

      {isFlowAnchor && exploreRole?.kind === 'anchor' ? (
        <div className="thread turn-tool-sequence">
          <ExploreFlowCapsule
            group={exploreRole.group}
            locale={locale}
            {...(props.showThinking !== undefined ? { showThinking: props.showThinking } : {})}
            {...(props.projectPath !== undefined ? { projectPath: props.projectPath } : {})}
            {...(props.toolDiffRequest !== undefined ? { request: props.toolDiffRequest } : {})}
            {...(props.onOpenFile !== undefined ? { onOpenFile: props.onOpenFile } : {})}
            {...(props.onOpenDiff !== undefined ? { onOpenDiff: props.onOpenDiff } : {})}
            {...(props.onOpenDocument !== undefined
              ? { onOpenDocument: props.onOpenDocument }
              : {})}
          />
        </div>
      ) : conversationTools.length > 0 ? (
        <TurnToolGroup
          tools={conversationTools}
          density={props.toolDensity ?? 'compact'}
          locale={locale}
          {...(props.modelOptions !== undefined ? { modelOptions: props.modelOptions } : {})}
          {...(props.projectPath !== undefined ? { projectPath: props.projectPath } : {})}
          {...(props.toolDiffRequest !== undefined ? { request: props.toolDiffRequest } : {})}
          {...(props.onOpenFile !== undefined ? { onOpenFile: props.onOpenFile } : {})}
          {...(props.onOpenDiff !== undefined ? { onOpenDiff: props.onOpenDiff } : {})}
          {...(props.onOpenDocument !== undefined ? { onOpenDocument: props.onOpenDocument } : {})}
        />
      ) : null}

      <KnowledgeCitationSources citations={citedKnowledgeSources} locale={locale} />

      <FlashcardResultProjection
        cards={displayCards}
        locale={locale}
        {...(props.onArtifactAction ? { onAction: props.onArtifactAction } : {})}
      />

      {message.searchEvidence !== undefined ? (
        <CitationCards evidence={message.searchEvidence} />
      ) : null}
      {renderMediaChrome &&
      imageGenerationStatus &&
      shouldRenderGenerationProgress(imageGenerationStatus, message.attachments) ? (
        <ImageGenerationProgress
          locale={locale}
          status={imageGenerationStatus}
          {...(imageGenerationTool ? { tool: imageGenerationTool } : {})}
          {...(liveStreaming && imageGenerationStatus === 'running' && props.onCancelGeneration
            ? { onCancel: props.onCancelGeneration }
            : {})}
        />
      ) : null}
      {renderMediaChrome &&
      videoGenerationStatus &&
      shouldRenderGenerationProgress(videoGenerationStatus, message.attachments) ? (
        <VideoGenerationProgress
          locale={locale}
          status={videoGenerationStatus}
          {...(videoGenerationTool ? { tool: videoGenerationTool } : {})}
          {...(liveStreaming && videoGenerationStatus === 'running' && props.onCancelGeneration
            ? { onCancel: props.onCancelGeneration }
            : {})}
        />
      ) : null}
      {renderMediaChrome ? (
        <MessageAttachments
          attachments={trailingAttachments}
          {...(message.contextRefs ? { contextRefs: message.contextRefs } : {})}
          role="assistant"
          locale={locale}
        />
      ) : null}
    </div>
  );
}

function formatToolArgsProgressLabel(input: {
  locale: 'zh-CN' | 'en';
  argumentCharCount: number;
  toolName?: string;
}): string {
  const sizeLabel = formatArgumentCharCount(input.argumentCharCount);
  if (input.locale === 'zh-CN') {
    if (input.toolName !== undefined && sizeLabel !== undefined) {
      return `正在生成 ${input.toolName}… ${sizeLabel}`;
    }
    if (input.toolName !== undefined) {
      return `正在生成 ${input.toolName}…`;
    }
    return sizeLabel !== undefined ? `正在生成内容… ${sizeLabel}` : '正在生成内容…';
  }
  if (input.toolName !== undefined && sizeLabel !== undefined) {
    return `Composing ${input.toolName}… ${sizeLabel}`;
  }
  if (input.toolName !== undefined) {
    return `Composing ${input.toolName}…`;
  }
  return sizeLabel !== undefined ? `Composing content… ${sizeLabel}` : 'Composing content…';
}

function formatArgumentCharCount(count: number): string | undefined {
  if (count <= 0) {
    return undefined;
  }
  if (count < 1000) {
    return `${count}`;
  }
  const thousands = count / 1000;
  if (thousands < 100) {
    return `${thousands.toFixed(1).replace(/\.0$/, '')}k`;
  }
  return `${Math.round(thousands)}k`;
}

