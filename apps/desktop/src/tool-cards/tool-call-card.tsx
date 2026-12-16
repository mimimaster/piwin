/**
 * Collapsible tool-call card — Paper/Noir theme (docs/prototypes/proto-shell.css .tool block).
 * Write/edit tools with non-empty `changedPaths` render a DiffCard per path
 * once opened (the row shows +/− until then); the original raw output is
 * folded into a <details> below.
 */
import { useContext, useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { useTranscriptLocalFoldMeasure } from '../hooks/use-transcript-local-fold-measure.js';
import type { ToolCardUi } from '../conversation/chat-reducer';
import type { ToolCallDensity } from '../platform/ui-preferences';
import { CitationCards } from '../conversation/CitationCards';
import { parseToolCitations } from './tool-citations';
import { pathsReferToSameFile } from '../turn-changes/collect-message-changed-files';
import { DiffCard, type DiffCardRequest } from './diff-card';
import { CollapsibleContentBlock } from '../conversation/collapsible-content-block';
import { TokenSpans, useHighlight } from '../markdown/syntax-highlight';
import { IconChevronDown, IconMore } from './shell-icons';
import { toolCallKindIcon } from './tool-call-kind-icon';
import {
  extractCommandDescription,
  formatChainPreviewChip,
  formatPathChip,
  formatToolTimingParts,
  splitPathChipParts,
  isFetchLikeShellCommand,
  kindVerb,
  looksLikeArgsDumpSummary,
  recoverSummaryFromInputPreview,
  resolveFetchRequestPreview,
  resolveMcpHeaderPreview,
  resolveToolCallHeaderPreview,
  toolHasExpandableBody,
} from './tool-call-head';
import { formatToolOutputTruncation } from './tool-output-truncation-display.js';
import {
  behaviorTextClass,
  getBehaviorActivitySpec,
  localizeBehaviorAction,
  resolveToolBehaviorId,
  resolveToolBehaviorStateId,
} from '../run-activity/behavior-activity.js';
import {
  ContextMenuFromCatalog,
  useDesktopContextMenu,
  type ContextMenuTarget,
} from '../context-menu';
import { recoverToolArgsFromInputPreview } from './tool-call-arg-recovery';
import {
  documentTargetCoveragePaths,
  isRedundantPathArgsPreview,
  visibleTargetPaths,
} from './tool-path-coverage.js';
import { toolOutputDuplicatesError } from './tool-output-duplicates-error.js';
import { useToolEditDiffStats } from '../hooks/use-tool-edit-diff-stats';
import { inkLineNodeClass, toolStatusToNodeStatus } from '../session/session-node-status.js';
import { DesktopHealthToolCard } from '../devices/health-tool-card.js';
import {
  formatWebSearchFailureTag,
  WebSearchSourceAttempts,
} from '../browser/web-search-diagnostics-display';
import { shouldShowApprovedSeal } from './tool-approved-seal.js';
import { isShellFamilyTool } from '@piwin/session/shell-tool';
import { useThemeId } from '../theme/theme-id.js';
import { ShellToolBody, describeShellCommand } from './shell-tool-body.js';
import { LazyToolOutputPre } from './lazy-tool-output-pre.js';
import { ToolOutputMessageContext, ToolOutputReaderContext } from './tool-output-reader.js';


export type ToolCallCardProps = {
  tool: ToolCardUi;
  /** Default expanded while running; collapsed when done. */
  defaultExpanded?: boolean | undefined;
  /** Controlled disclosure state for virtualized or otherwise remounted cards. */
  expanded?: boolean | undefined;
  /** Records an explicit user disclosure choice. */
  onExpandedChange?: ((expanded: boolean) => void) | undefined;
  /** Whether this card should automatically hold expanded focus while running. */
  expandWhileRunning?: boolean | undefined;
  /**
   * Hold the running auto-expand back this long, so a burst of short commands
   * stays as collapsed rows instead of flashing open and shut. 0 = immediate.
   */
  expandWhileRunningDelayMs?: number | undefined;
  /** Collapse both successful and failed terminal calls back to a timeline row. */
  collapseWhenTerminal?: boolean | undefined;
  /** @deprecated prefer density */
  compact?: boolean | undefined;
  density?: ToolCallDensity | undefined;
  /** Project root for DiffCard git/diff-file requests. */
  projectPath?: string | null | undefined;
  /** Host request adapter for DiffCard (same signature as ChangesPanel). */
  request?: DiffCardRequest | undefined;
  /** Callback when user clicks a matched file in tool results. */
  onOpenFile?: ((absolutePath: string, relativePath?: string) => void) | undefined;
  /** Open this edit's file diff in the right inspector (Cursor-style). */
  onOpenDiff?: ((absolutePath: string, relativePath?: string) => void) | undefined;
  /**
   * Callback when user clicks a logical document target (skill / project file).
   * Carries the owning message/tool identity so Doc Preview can recover the
   * persisted tool snapshot for historical reads.
   */
  onOpenDocument?: ((input: DocumentOpenInput) => void) | undefined;
  /** Locale for the stable behavior label. */
  locale?: 'zh-CN' | 'en';
  /** Compact sub-row on the same ink line (explore/batch children). */
  inkLineSubrow?: boolean | undefined;
  /** Show the 17px approved seal on auto-authorized rows (S5.8). */
  showApprovedSeal?: boolean | undefined;
};

import {
  openPathLikeToolDocument,
  openResolvedToolPath,
  resolveToolOpenPath,
  ToolDocumentTargetList,
  ToolPathLinkList,
  type DocumentOpenInput,
} from './tool-call-path-links.js';

export { resolveToolOpenPath, type DocumentOpenInput } from './tool-call-path-links.js';

import { ToolStatusDot } from './tool-status-dot.js';
import { ToolboxCatalogCard } from './toolbox-catalog-card.js';
import { resolveToolboxCatalogView } from './toolbox-catalog-view.js';

export { ToolStatusDot };

function resolveDensity(
  density: ToolCallDensity | undefined,
  compact: boolean | undefined,
): ToolCallDensity {
  if (density) {
    return density;
  }
  if (compact) {
    return 'compact';
  }
  return 'comfortable';
}

function FetchCommandCode(props: { source: string }): ReactElement {
  const tokenLines = useHighlight(props.source, 'bash');
  return (
    <code>
      {tokenLines
        ? tokenLines.map((line, index) => (
            <span key={index} className="tool-call-command-line">
              <TokenSpans tokens={line} />
              {index < tokenLines.length - 1 ? '\n' : null}
            </span>
          ))
        : props.source}
    </code>
  );
}

export function ToolCallCard(props: ToolCallCardProps): ReactElement {
  const { tool } = props;
  const contextMenu = useDesktopContextMenu();
  const themeId = useThemeId();
  const density = resolveDensity(props.density, props.compact);
  const runningExpandDelayMs = props.expandWhileRunningDelayMs ?? 0;
  const [runningExpandGraceOver, setRunningExpandGraceOver] = useState(runningExpandDelayMs <= 0);
  useEffect(() => {
    if (tool.status !== 'running' || runningExpandGraceOver) {
      return;
    }
    const timer = setTimeout(() => setRunningExpandGraceOver(true), runningExpandDelayMs);
    return () => clearTimeout(timer);
  }, [tool.status, runningExpandDelayMs, runningExpandGraceOver]);
  const expandWhileRunning =
    props.expandWhileRunning !== false && runningExpandGraceOver;
  const terminalMustCollapse =
    props.collapseWhenTerminal === true && tool.status !== 'running';
  const hasExpandableBody = toolHasExpandableBody(tool);
  const isShellTool = isShellFamilyTool(tool);
  const toolOutputReader = useContext(ToolOutputReaderContext);
  const toolOutputMessage = useContext(ToolOutputMessageContext);
  const canLazyReadToolOutput = Boolean(toolOutputReader && toolOutputMessage);
  const displayName = tool.presentation?.title ?? tool.toolName;
  const kind = tool.presentation?.kind ?? 'unknown';
  const recoveredArgs = recoverToolArgsFromInputPreview(tool.presentation?.inputPreview);
  const documentTargets = tool.presentation?.documentTargets ?? [];
  const targetPaths =
    tool.presentation?.targetPaths && tool.presentation.targetPaths.length > 0
      ? tool.presentation.targetPaths
      : recoveredArgs.paths;
  const bodyTargetPaths = visibleTargetPaths(
    targetPaths,
    documentTargets,
    props.projectPath,
  );
  const command = tool.presentation?.command ?? recoveredArgs.command;
  // Prefer host changedPaths; fall back to write-like targetPaths so DiffCard
  // still works for older transcripts that only stored targetPaths.
  const isWriteLikeTool =
    tool.presentation?.actionVerb === 'Edited' || /write|edit|replace|patch/i.test(tool.toolName);
  const changedPaths =
    tool.status !== 'error' &&
    tool.presentation?.changedPaths &&
    tool.presentation.changedPaths.length > 0
      ? tool.presentation.changedPaths
      : tool.status !== 'error' && isWriteLikeTool
        ? targetPaths
        : [];
  const hasChangedPaths = changedPaths.length > 0;
  const canRenderDiffCard =
    tool.status !== 'error' &&
    hasChangedPaths &&
    Boolean(props.projectPath) &&
    Boolean(props.request);
  // Edits keep their diff closed: every one of a long chain's edits mounting a
  // highlighted DiffCard at once was most of the cost of opening 已工作.
  // Failed tools stay collapsed too so error rows only expand/lazy-load on click.
  const autoExpand = terminalMustCollapse
    ? false
    : (props.defaultExpanded ??
      ((tool.status === 'running' && expandWhileRunning && hasExpandableBody) ||
        (density === 'detailed' && hasExpandableBody)));
  const [internalExpanded, setInternalExpanded] = useState(autoExpand);
  const disclosureIntentRef = useRef<'automatic' | 'user-open' | 'user-closed'>('automatic');
  const expanded = props.expanded ?? internalExpanded;
  const foldMeasure = useTranscriptLocalFoldMeasure(expanded);

  useEffect(() => {
    if (props.expanded !== undefined) {
      return;
    }
    if (disclosureIntentRef.current !== 'automatic') {
      return;
    }
    if (props.collapseWhenTerminal === true && tool.status !== 'running') {
      setInternalExpanded(false);
      return;
    }
    if (props.defaultExpanded !== undefined) {
      return;
    }
    if (tool.status === 'running') {
      setInternalExpanded(expandWhileRunning && toolHasExpandableBody(tool));
    } else if (
      (tool.status === 'done' || tool.status === 'error') &&
      (density !== 'detailed' || !toolHasExpandableBody(tool))
    ) {
      setInternalExpanded(false);
    } else if (density === 'compact') {
      setInternalExpanded(false);
    } else if (density === 'detailed' && toolHasExpandableBody(tool)) {
      setInternalExpanded(true);
    }
  }, [
    tool.status,
    tool.output,
    density,
    props.collapseWhenTerminal,
    props.defaultExpanded,
    props.expanded,
    expandWhileRunning,
  ]);

  function toggleExpanded(): void {
    foldMeasure.onUserToggle();
    const nextExpanded = !expanded;
    disclosureIntentRef.current = nextExpanded ? 'user-open' : 'user-closed';
    if (props.expanded === undefined) {
      setInternalExpanded(nextExpanded);
    }
    props.onExpandedChange?.(nextExpanded);
  }

  const displayOutput = tool.presentation?.output?.text ?? tool.output;
  const outputTruncation = tool.presentation?.output?.truncation;
  const outputTruncated =
    tool.presentation?.output?.truncated === true || outputTruncation !== undefined;
  // Prefer the structured error row; hide the body pre when it only repeats that text.
  const bodyOutput = toolOutputDuplicatesError(displayOutput, tool.presentation?.error)
    ? undefined
    : displayOutput;
  const citations = parseToolCitations(tool.toolName, displayOutput);
  const rawActionVerb = tool.presentation?.actionVerb ?? kindVerb(kind, tool.toolName);
  const baseBehaviorId = resolveToolBehaviorId({
    kind,
    toolName: tool.toolName,
    actionVerb: rawActionVerb,
  });
  const behaviorId = resolveToolBehaviorStateId(baseBehaviorId, tool.status);
  const behaviorSpec = getBehaviorActivitySpec(behaviorId);
  const locale = props.locale ?? 'en';
  const truncationCopy = outputTruncated
    ? formatToolOutputTruncation({
        locale,
        isRead: baseBehaviorId === 'read',
        isWeb: kind === 'web' || baseBehaviorId === 'web.fetch',
        ...(outputTruncation !== undefined ? { truncation: outputTruncation } : {}),
      })
    : undefined;
  const webSearchDiagnostics = tool.presentation?.webSearch;
  const webSearchFailureTag = formatWebSearchFailureTag(webSearchDiagnostics, locale);
  const actionVerb = localizeBehaviorAction(behaviorId, locale, rawActionVerb);
  // Proto-01 labels the chain with tool ids (`read` / `grep` / `bash` / `write_file`),
  // not Deck's Title-Case behavior verbs (`Read` / `Search` / `Bash`).
  const inkstoneTheme = themeId.startsWith('piwin-inkstone');
  const displayActionVerb =
    inkstoneTheme && !tool.toolName.includes('__') ? tool.toolName : actionVerb;
  const multiPath = targetPaths.length > 1;
  const isQueryLike =
    baseBehaviorId === 'search' ||
    baseBehaviorId === 'explore' ||
    baseBehaviorId === 'web.search' ||
    baseBehaviorId === 'web.fetch' ||
    baseBehaviorId === 'image' ||
    baseBehaviorId === 'mcp.call' ||
    baseBehaviorId === 'mcp.discovery';
  const isPathLike =
    baseBehaviorId === 'read' || baseBehaviorId === 'edit' || baseBehaviorId === 'git';
  const isEditTool = baseBehaviorId === 'edit';
  const lineRange = tool.presentation?.lineRange ?? recoveredArgs.lineRange;
  const rawSummary =
    tool.status === 'error'
      ? (command ??
        (targetPaths.length > 0 ? targetPaths.join(', ') : displayName))
      : (tool.presentation?.summary ??
        command ??
        (targetPaths.length > 0 ? targetPaths.join(', ') : displayName));
  // Prefer host inputPreview; fall back when legacy presentations stuffed JSON into summary.
  const rawInputPreview =
    tool.presentation?.inputPreview ||
    (looksLikeArgsDumpSummary(rawSummary) ? rawSummary : undefined);
  const pathChipCoverage = [...documentTargetCoveragePaths(documentTargets), ...targetPaths];
  const inputPreview =
    rawInputPreview &&
    !isRedundantPathArgsPreview(rawInputPreview, pathChipCoverage, props.projectPath)
      ? rawInputPreview
      : undefined;
  // Legacy image_gen rows stored paths JSON as summary after tool/end; recover the
  // prompt from inputPreview so the header stays human-readable on old transcripts.
  const recoveredSummary =
    looksLikeArgsDumpSummary(rawSummary) || !rawSummary
      ? recoverSummaryFromInputPreview(tool.presentation?.inputPreview)
      : undefined;
  const summary = recoveredSummary ?? rawSummary;

  // Cursor-style head:
  //  - Read/Edited/Git path tools → file pill (single or "a and N other files")
  //  - Searched/Explored/Fetched/shell → mono query/command preview
  // Prefer the full Host path in the pill; basename-only hid too much for remote.
  const primaryPathLabel = targetPaths[0] ?? '';
  const summaryLooksLikeToolName = summary === displayName || summary === tool.toolName;
  const showFilePill =
    !isQueryLike &&
    (targetPaths.length >= 1 ||
      (isPathLike && Boolean(summary) && !summaryLooksLikeToolName));
  const pillLabel = multiPath || (isPathLike && !targetPaths[0]) ? summary : primaryPathLabel;
  const primaryTargetPath = targetPaths[0];
  const primaryOpenPath = primaryTargetPath
    ? resolveToolOpenPath(primaryTargetPath, props.projectPath)
    : null;
  const canOpenPath = Boolean(
    primaryTargetPath && (props.onOpenDocument || props.onOpenFile || props.onOpenDiff),
  );
  // The call's own change wins; the working-tree diff fetch is for older
  // transcripts and counts every edit to the file, not just this call's.
  const callChange = tool.presentation?.fileChange;
  const fetchedDiffStats = useToolEditDiffStats({
    enabled:
      isEditTool &&
      tool.status !== 'error' &&
      callChange === undefined &&
      Boolean(primaryOpenPath) &&
      Boolean(props.projectPath) &&
      Boolean(props.request),
    projectPath: props.projectPath,
    path: primaryOpenPath?.relativePath,
    request: props.request,
    fallback: isEditTool && tool.status !== 'error' ? recoveredArgs.diffStats : undefined,
  });
  const diffStats =
    callChange && tool.status !== 'error'
      ? { added: callChange.additions ?? 0, removed: callChange.deletions ?? 0 }
      : fetchedDiffStats;
  const isArgsDumpSummary =
    !recoveredSummary &&
    (Boolean(inputPreview && summary === inputPreview) || looksLikeArgsDumpSummary(summary));
  const isMcpBehavior = baseBehaviorId === 'mcp.call' || baseBehaviorId === 'mcp.discovery';
  const isFetchStyle =
    baseBehaviorId === 'web.fetch' ||
    (baseBehaviorId === 'shell' && isFetchLikeShellCommand(command));
  // Plain shell commands get the terminal sheet; fetch-like curl keeps its request surface.
  const isShellSheet = (isShellTool || baseBehaviorId === 'shell') && !isFetchStyle && Boolean(command);
  const fetchRequestPreview = isFetchStyle
    ? (command ?? resolveFetchRequestPreview(inputPreview, summary))
    : undefined;
  const shellShape = isShellSheet && command ? describeShellCommand(command) : undefined;
  // A multi-line command (heredoc, script) reads by its first line; the tag
  // beside the chip carries the rest (`python · 17 行` / `+N 行`).
  const shellFirstLine =
    shellShape && shellShape.lines > 1 && command && (summary === command || summary.includes('\n'))
      ? command.split('\n')[0]
      : undefined;
  const shellHeaderSummary =
    baseBehaviorId === 'shell'
      ? (extractCommandDescription(command) ?? shellFirstLine ?? summary)
      : summary;
  // Collapsed MCP rows append a short query snippet; expanded rows keep the
  // server/tool identity in the header while the body owns full args/result.
  const headerSummary = isMcpBehavior
    ? resolveMcpHeaderPreview({
        displayName,
        toolName: tool.toolName,
        summary: shellHeaderSummary,
        ...(inputPreview !== undefined && !expanded ? { inputPreview } : {}),
      })
    : shellHeaderSummary;
  const previewText = formatChainPreviewChip(
    resolveToolCallHeaderPreview({
      summary: headerSummary,
      displayName,
      showFilePill,
      pillLabel: pillLabel || '',
      singleBasename: primaryPathLabel || '',
      isPathLike,
      // MCP identity must remain visible while expanded (criterion: server / tool).
      expanded: isMcpBehavior ? false : expanded,
      isArgsDumpSummary: isMcpBehavior ? false : isArgsDumpSummary,
      keepTitlePreview: isMcpBehavior,
    }),
  );
  const displayPillLabel = !pillLabel
    ? ''
    : multiPath
      ? formatChainPreviewChip(pillLabel, 52)
      : formatPathChip(pillLabel, 52);
  const pillParts = !multiPath && displayPillLabel ? splitPathChipParts(displayPillLabel) : null;
  const previewClassName =
    isQueryLike || baseBehaviorId === 'shell' ? 'tool-call-preview is-query' : 'tool-call-preview';
  const behaviorClassName =
    tool.status === 'error'
      ? 'behavior-error'
      : behaviorTextClass(baseBehaviorId, tool.status === 'running');

  const hasBody =
    Boolean(bodyOutput) ||
    citations.kind !== 'none' ||
    Boolean(command) ||
    Boolean(inputPreview) ||
    targetPaths.length > 0 ||
    hasChangedPaths ||
    Boolean(tool.presentation?.error) ||
    Boolean(outputTruncation) ||
    (isShellTool && tool.status !== 'running' && canLazyReadToolOutput);

  function openPrimaryPath(): boolean {
    const path = primaryTargetPath;
    if (!path) {
      return false;
    }
    if (
      openPathLikeToolDocument({
        filePath: path,
        tool,
        ...(props.projectPath !== undefined ? { projectPath: props.projectPath } : {}),
        ...(props.onOpenDocument ? { onOpenDocument: props.onOpenDocument } : {}),
      })
    ) {
      return true;
    }
    if (props.onOpenFile) {
      openResolvedToolPath(path, props.projectPath, props.onOpenFile);
      return true;
    }
    return false;
  }

  function activateSummary(): void {
    if (hasBody) {
      toggleExpanded();
      return;
    }
    openPrimaryPath();
  }

  function activateFilePill(event: { preventDefault(): void; stopPropagation(): void }): void {
    event.preventDefault();
    event.stopPropagation();
    if (canOpenPath && openPrimaryPath()) {
      return;
    }
    if (hasBody) {
      toggleExpanded();
    }
  }

  // CM-13: tool-card surface menu. relatedPath prefers the first changed path.
  const toolTarget: ContextMenuTarget | null = contextMenu
    ? {
        surface: 'tool-card',
        toolCallId: tool.toolCallId,
        toolName: tool.toolName,
        outputText: displayOutput,
        ...(changedPaths[0] ? { relatedPath: changedPaths[0] as string } : {}),
        label: displayName,
        canRerun: false,
      }
    : null;

  const toolboxCatalog = resolveToolboxCatalogView(tool);
  if (toolboxCatalog) {
    return (
      <ToolboxCatalogCard
        tool={tool}
        view={toolboxCatalog}
        density={density}
        locale={locale}
        inkLineSubrow={props.inkLineSubrow}
      />
    );
  }

  if (kind === 'health') {
    return (
      <div data-testid="tool-call-card" data-tool-kind="health" data-tool-name={tool.toolName}>
        <DesktopHealthToolCard
          {...(tool.presentation === undefined ? {} : { presentation: tool.presentation })}
          toolStatus={tool.status}
        />
      </div>
    );
  }

  const missingLabel = tool.missingResult === 'interrupted'
    ? (locale === 'zh-CN' ? '回合已中断，结果未确认' : 'Turn interrupted, result unknown')
    : tool.missingResult === 'unconfirmed'
      ? (locale === 'zh-CN' ? '结果未确认' : 'Result unknown')
      : undefined;
  const inkNodeKind = missingLabel ? 'pending' : toolStatusToNodeStatus(tool.status);
  const inkNodeClass = inkLineNodeClass(inkNodeKind);
  const showApprovedSeal =
    props.showApprovedSeal !== false && shouldShowApprovedSeal(tool);
  const card = (
    <div
      ref={foldMeasure.setRoot}
      className={`tr tool-call-card density-${density} status-${tool.missingResult ?? tool.status}${
        expanded ? ' is-expanded' : ''
      }${isFetchStyle ? ' is-fetch-style' : ''}${props.inkLineSubrow === true ? ' sub' : ''}${
        tool.status === 'error' && !missingLabel ? ' fail' : ''
      }`}
      data-testid="tool-call-card"
      data-tool-name={tool.toolName}
      data-tool-kind={kind}
      data-tool-status={tool.missingResult ?? tool.status}
      data-action-verb={displayActionVerb}
      data-activity-id={behaviorId}
      data-activity-animation={behaviorSpec.animation}
      data-density={density}
      data-tool-visual={isFetchStyle ? 'fetch' : undefined}
    >
      {/*
        Summary is a div (not a <button>) so the openable file pill can be a
        real button without illegal nested interactive content.
      */}
      <div
        className={`tool-call-summary${hasBody ? ' has-body' : ''}`}
        onClick={activateSummary}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            activateSummary();
          }
        }}
        role="button"
        aria-expanded={expanded}
        aria-label={`${displayActionVerb} ${headerSummary || displayName} ${missingLabel ?? tool.status}`}
        tabIndex={0}
      >
        <span
          className={`node${props.inkLineSubrow === true ? ' sm' : ''}${inkNodeClass ? ` ${inkNodeClass}` : ''}`}
          data-kind={inkNodeKind}
          aria-hidden="true"
        />
        {toolCallKindIcon(kind, tool.toolName, rawActionVerb, baseBehaviorId)}
        <b className={`tool-call-action-verb ${behaviorClassName}`}>{displayActionVerb}</b>
        {((!expanded && showFilePill) || (isEditTool && showFilePill)) && displayPillLabel ? (
          <code
            className={`tool-call-file-pill${canOpenPath ? ' is-link' : ''}`}
            data-testid="tool-call-file-pill"
            title={primaryOpenPath?.absolutePath ?? pillLabel}
            {...(canOpenPath
              ? {
                  role: 'link' as const,
                  tabIndex: 0,
                  'aria-label':
                    locale === 'zh-CN'
                      ? `打开 ${pillParts?.file ?? displayPillLabel}`
                      : `Open ${pillParts?.file ?? displayPillLabel}`,
                  onClick: activateFilePill,
                  onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      activateFilePill(event);
                    }
                  },
                }
              : {})}
          >
            <span className="tool-call-file-path">
              {pillParts ? (
                <>
                  <span className="tool-call-file-dir">{pillParts.dir}</span>
                  <span className="tool-call-file-name">{pillParts.file}</span>
                </>
              ) : (
                <span className="tool-call-file-name">{displayPillLabel}</span>
              )}
            </span>
            {!multiPath && lineRange ? (
              <span className="tool-call-line-range" data-testid="tool-call-line-range">
                {lineRange}
              </span>
            ) : null}
          </code>
        ) : null}
        {previewText && (!expanded || isMcpBehavior) ? (
          <code className={previewClassName} title={headerSummary || previewText}>
            {previewText}
          </code>
        ) : null}
        {shellShape && shellShape.lines > 1 && !expanded ? (
          <span className="tool-call-shell-tag" data-testid="tool-call-shell-tag">
            {shellShape.heredocLang
              ? `${shellShape.heredocLang} · ${shellShape.lines}${locale === 'zh-CN' ? ' 行' : ' lines'}`
              : `+${shellShape.lines - 1}${locale === 'zh-CN' ? ' 行' : ' lines'}`}
          </span>
        ) : null}
        {missingLabel ? (
          <span className="tool-call-shell-tag" data-testid="tool-result-unknown">{missingLabel}</span>
        ) : tool.status === 'done' ? (
          <span
            className="tool-call-ok"
            data-kind="success"
            aria-label="done"
            data-testid="tool-call-ok"
          />
        ) : tool.status === 'error' ? (
          <span
            className="tool-call-err"
            data-kind="failed"
            aria-label="error"
            data-testid="tool-call-err"
          />
        ) : (
          <ToolStatusDot status={tool.status} />
        )}
        <span className="meta tool-call-meta">
          {diffStats && (diffStats.added > 0 || diffStats.removed > 0) ? (
            <span className="pm tool-call-diff-stats" data-testid="tool-call-diff-stats">
              {diffStats.added > 0 ? <span className="plus add">+{diffStats.added}</span> : null}
              {diffStats.removed > 0 ? (
                <span className="minus del">−{diffStats.removed}</span>
              ) : null}
            </span>
          ) : null}
          {truncationCopy ? (
            <span
              className="tool-call-truncated-tag"
              data-testid="tool-call-output-truncated"
              aria-label={truncationCopy.ariaLabel}
              title={truncationCopy.notice}
            >
              {truncationCopy.summary}
            </span>
          ) : null}
          {webSearchFailureTag ? (
            <span
              className="tool-call-web-search-tag"
              data-testid="tool-call-web-search-failed"
              title={webSearchFailureTag.title}
            >
              {webSearchFailureTag.summary}
            </span>
          ) : null}
          {showApprovedSeal ? (
            <span className="seal mini" title="已批准 · 允许一次" data-testid="tool-approved-seal">
              允
            </span>
          ) : null}
          {(() => {
            // Proto `.meta` is one mono string: `7 处 · 3 文件` / `1.2k 行 · 40ms`.
            const parts: string[] = [];
            if (!expanded && tool.presentation?.countTag) {
              parts.push(tool.presentation.countTag);
            }
            parts.push(
              ...formatToolTimingParts(
                tool.presentation?.durationMs,
                tool.presentation?.queuedMs,
              ),
            );
            if (parts.length > 0) {
              return (
                <span className="tool-call-duration" data-testid="tool-call-duration">
                  {parts.join(' · ')}
                </span>
              );
            }
            if (tool.status === 'running') {
              return <span className="tool-call-duration tool-call-duration-live">…</span>;
            }
            return null;
          })()}
          {hasBody ? (
            <span
              className="tool-call-chevron-hit chev"
              role="button"
              tabIndex={0}
              aria-label={expanded ? 'Collapse' : 'Expand'}
              onClick={(event) => {
                event.stopPropagation();
                toggleExpanded();
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  event.stopPropagation();
                  toggleExpanded();
                }
              }}
            >
              <IconChevronDown
                className={expanded ? 'tool-call-chevron open' : 'tool-call-chevron'}
              />
            </span>
          ) : null}
        </span>
      </div>
      {expanded && hasBody ? (
        <div
          className={`tool-call-body tb${tool.status === 'error' ? ' err' : ''}${
            isShellSheet ? ' has-shell-trail' : ''
          }`}
        >
          {truncationCopy && !isShellSheet ? (
            <div
              className="tool-call-output-notice"
              data-testid="tool-call-output-notice"
              role="status"
            >
              {truncationCopy.notice}
            </div>
          ) : null}
          {canRenderDiffCard
            ? changedPaths.map((path) => {
                const resolved = resolveToolOpenPath(path, props.projectPath);
                const change = tool.presentation?.fileChange;
                return (
                  <DiffCard
                    key={path}
                    projectPath={props.projectPath as string}
                    path={resolved.relativePath}
                    request={props.request as DiffCardRequest}
                    {...(change && pathsReferToSameFile(resolved.relativePath, change.path)
                      ? { change }
                      : {})}
                    {...(props.onOpenFile
                      ? {
                          onOpenFile: () =>
                            openResolvedToolPath(path, props.projectPath, props.onOpenFile),
                        }
                      : {})}
                    {...(props.onOpenDiff
                      ? {
                          onOpenDiff: () =>
                            props.onOpenDiff!(resolved.absolutePath, resolved.relativePath),
                        }
                      : {})}
                  />
                );
              })
            : null}
          {documentTargets.length > 0 ? (
            <ToolDocumentTargetList
              targets={documentTargets}
              toolCallId={tool.toolCallId}
              onOpenDocument={props.onOpenDocument}
              testId="tool-call-doc-targets"
            />
          ) : null}
          {bodyTargetPaths.length > 0 && !canRenderDiffCard ? (
            <ToolPathLinkList
              paths={bodyTargetPaths}
              projectPath={props.projectPath}
              onOpenFile={props.onOpenFile}
              onOpenDocument={props.onOpenDocument}
              toolCallId={tool.toolCallId}
              testId="tool-call-paths"
            />
          ) : null}
          {!canRenderDiffCard && hasChangedPaths ? (
            <ToolPathLinkList
              paths={changedPaths}
              projectPath={props.projectPath}
              onOpenFile={props.onOpenFile}
              onOpenDocument={props.onOpenDocument}
              toolCallId={tool.toolCallId}
              testId="tool-call-changed-paths"
              prefix="changed: "
            />
          ) : null}
          {isShellSheet && command ? (
            <ShellToolBody
              toolCallId={tool.toolCallId}
              command={command}
              output={bodyOutput}
              status={tool.status}
              exitCode={tool.presentation?.exitCode}
              error={tool.presentation?.error}
              truncation={outputTruncation}
              truncationNotice={truncationCopy?.notice}
              density={density}
              locale={locale}
            />
          ) : null}
          {tool.presentation?.error && !isShellSheet ? (
            <div className="tool-call-error" data-testid="tool-call-error" role="status">
              {tool.presentation.error.category}: {tool.presentation.error.message}
            </div>
          ) : null}
          {isFetchStyle && fetchRequestPreview ? (
            <div className="tool-call-fetch-panel" data-testid="tool-call-fetch-panel">
              <div className="tool-call-command is-fetch-command" data-testid="tool-call-command">
                <span className="tool-call-command-prompt" aria-hidden="true">
                  $
                </span>
                <FetchCommandCode source={fetchRequestPreview} />
                <span className="tool-call-command-menu" aria-hidden="true">
                  <IconMore />
                </span>
              </div>
            </div>
          ) : null}
          {webSearchDiagnostics ? (
            <WebSearchSourceAttempts
              diagnostics={webSearchDiagnostics}
              locale={locale}
              {...(citations.answer ? { answer: citations.answer } : {})}
            />
          ) : null}
          <CitationCards parsed={citations} />
          {!isFetchStyle &&
          !isShellSheet &&
          (command ||
            inputPreview ||
            (bodyOutput && citations.kind === 'none' && !canRenderDiffCard)) ? (
            <CollapsibleContentBlock maxCollapsedHeight={130} defaultCollapsed>
              {command ? (
                <div className="tool-call-command" data-testid="tool-call-command">
                  <code>{command}</code>
                  {typeof tool.presentation?.exitCode === 'number' ? (
                    <span className="dim"> exit {tool.presentation.exitCode}</span>
                  ) : null}
                </div>
              ) : null}
              {!command && inputPreview ? (
                <div className="tool-call-command" data-testid="tool-call-input-preview">
                  <code>{inputPreview}</code>
                </div>
              ) : null}
              {bodyOutput && citations.kind === 'none' && !canRenderDiffCard ? (
                <pre className="tool-call-output">
                  {(bodyOutput ?? '').slice(0, density === 'compact' ? 2000 : 8000)}
                </pre>
              ) : null}
            </CollapsibleContentBlock>
          ) : null}
          {isFetchStyle && bodyOutput && citations.kind === 'none' && !canRenderDiffCard ? (
            <CollapsibleContentBlock maxCollapsedHeight={130} defaultCollapsed>
              <pre className="tool-call-output">
                {(bodyOutput ?? '').slice(0, density === 'compact' ? 2000 : 8000)}
              </pre>
            </CollapsibleContentBlock>
          ) : null}
          {!isShellSheet &&
          isShellTool &&
          !bodyOutput &&
          citations.kind === 'none' &&
          !canRenderDiffCard &&
          tool.status !== 'running' ? (
            <LazyToolOutputPre
              toolCallId={tool.toolCallId}
              maxChars={density === 'compact' ? 2000 : 8000}
              locale={locale}
            />
          ) : null}
          {bodyOutput && citations.kind === 'none' && canRenderDiffCard ? (
            <details className="tool-call-raw-fold">
              <summary>raw output</summary>
              <pre className="tool-call-output">
                {(bodyOutput ?? '').slice(0, density === 'compact' ? 2000 : 8000)}
              </pre>
            </details>
          ) : null}
          {bodyOutput && citations.kind !== 'none' ? (
            <details open={density === 'detailed'} className="tool-call-raw-fold">
              <summary className="dim">raw tool output</summary>
              <pre className="tool-call-output">{(bodyOutput ?? '').slice(0, 4000)}</pre>
            </details>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  if (!toolTarget || !contextMenu) {
    return card;
  }
  return (
    <ContextMenuFromCatalog
      testId="tool-card-context-menu"
      target={toolTarget}
      caps={contextMenu.caps}
      dispatchers={contextMenu.dispatchers}
    >
      {card}
    </ContextMenuFromCatalog>
  );
}

export function collectSessionTools(messages: { tools: ToolCardUi[] }[]): ToolCardUi[] {
  const collected: ToolCardUi[] = [];
  for (const message of messages) {
    for (const tool of message.tools) {
      collected.push(tool);
    }
  }
  return collected;
}
