import { useMemo, useRef, type ReactElement } from 'react';
import { DropdownMenu, DropdownMenuItem, EmptyState, FileTypeIcon, IconButton } from '@piwin/ui-kit';
import {
  IconChat,
  IconCopy,
  IconDownload,
  IconClose,
  IconFolder,
  IconLink,
  IconMore,
} from '../tool-cards/shell-icons';
import { EnhancedMarkdownView, type LineCommentItem } from '../markdown/EnhancedMarkdownView';
import { CodePreviewView } from '../markdown/code-preview-view';
import type { DesktopLocale } from '../i18n/desktop-locale';
import type { DocumentProvenance } from './active-document';
import type { DocumentPathAttempt } from '@piwin/contracts';
import type { ArtifactThemeVariables } from '@piwin/artifact';
import { MarkupPreviewView, markupPreviewKind } from '../markdown/markup-preview-view';
import { PreviewUnavailable } from '../artifact/PreviewUnavailable';
import {
  isOpaqueRemoteProjectId,
  remoteProjectFilesystemRoot,
} from '../host/remote-session-hydrate.js';
import { useDesktopContextMenu } from '../context-menu';
import { documentRelativePath, isAbsoluteDiskPath } from './doc-path-actions.js';
import { lineIdForSelectionRange, selectionQuoteForComment } from './doc-line-anchor.js';
import { copyMarkdownSelection } from '../markdown/markdown-selection-copy.js';
import { selectionRangeToMarkdown } from '../selection/selection-markdown.js';
import { resolveLocalFileAbsolutePath } from '../files/local-file-actions.js';
import { useLocalFileActions } from '../files/local-file-actions-context.js';
import { canRevealInLocalFileManager } from '../files/local-file-reveal-policy.js';
import { resolveSessionPlanDiskPath } from '../plan/plan-document-path.js';
import {
  TranscriptSelectionToolbar,
  type SelectionToolbarComment,
} from '../conversation/transcript-selection-toolbar.js';

/** Markdown / plaintext files render through the enhanced Markdown viewer.
 *  HTML/SVG render visually. Everything else renders as code with line numbers. */
const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown', 'mdx', 'txt', 'text']);

function isMarkdownPath(path: string): boolean {
  const extMatch = /\.([a-zA-Z0-9]+)$/.exec(path);
  const ext = extMatch && extMatch[1] ? extMatch[1].toLowerCase() : '';
  return ext === '' || MARKDOWN_EXTENSIONS.has(ext);
}

/** Expand `project-<hash>/rel` to a Host absolute path when the root is known. */
export function resolveCopiedDocumentPath(rawPath: string): string {
  const raw = rawPath.trim();
  if (!raw) return raw;
  const normalized = raw.replace(/\\/g, '/');
  const slash = normalized.indexOf('/');
  if (slash <= 0) return raw;
  const head = normalized.slice(0, slash);
  const rest = normalized.slice(slash + 1);
  if (!isOpaqueRemoteProjectId(head) || !rest) return raw;
  const root = remoteProjectFilesystemRoot(head);
  return root ? `${root}/${rest}` : raw;
}

export type SessionDocItem = {
  id: string;
  title: string;
  path?: string | undefined;
  iconKind?: 'doc' | 'book' | 'plan' | undefined;
};

export type DocPreviewPanelProps = {
  title?: string | undefined;
  content?: string | undefined;
  filePath?: string | null | undefined;
  /** loading | ready | unavailable — when omitted, treat as ready with content. */
  status?: 'loading' | 'ready' | 'unavailable' | undefined;
  displayRef?: string | undefined;
  provenance?: DocumentProvenance | undefined;
  warning?: string | undefined;
  skillId?: string | undefined;
  skillSource?: string | undefined;
  unavailableReason?: string | undefined;
  /** Project root for relative chips inside a Markdown preview. */
  projectPath?: string | undefined;
  suggestion?: string | undefined;
  byteSize?: number | undefined;
  maxBytes?: number | undefined;
  /** Routes the Host tried during path resolution (ADR 0052 §6). */
  attempts?: readonly DocumentPathAttempt[] | undefined;
  /** Trusted-domain preview badge (ADR 0052 Slice 3). */
  readOnly?: boolean | undefined;
  sessionDocuments?: SessionDocItem[] | undefined;
  onSelectDocument?: ((doc: { title: string; path?: string }) => void) | undefined;
  onClose?: (() => void) | undefined;
  onOpenFile?: ((filePath: string) => void) | undefined;
  comments?: LineCommentItem[] | undefined;
  onAddComment?:
    ((comment: { lineId: string; lineText: string; commentText: string }) => void) | undefined;
  onEditComment?: ((id: string, commentText: string) => void) | undefined;
  onDeleteComment?: ((id: string) => void) | undefined;
  onCommentLine?: ((lineContent: string) => void) | undefined;
  locale?: DesktopLocale | undefined;
  artifactTheme?: ArtifactThemeVariables | undefined;
};

export function DocPreviewPanel({
  title = 'Implementation Plan',
  content = '',
  filePath = null,
  status = 'ready',
  displayRef,
  provenance,
  warning,
  projectPath,
  skillId,
  skillSource,
  unavailableReason,
  byteSize,
  maxBytes,
  attempts,
  readOnly = false,
  onClose,
  onOpenFile,
  comments = [],
  onAddComment,
  onEditComment,
  onDeleteComment,
  onCommentLine,
  locale = 'zh-CN',
  artifactTheme,
}: DocPreviewPanelProps): ReactElement {
  const rawTitle = title || 'Implementation Plan';
  const cleanName = rawTitle.split(/[\\/]/).pop() || rawTitle;
  const displayTitle = cleanName.replace(/\.md$/i, '');
  const defaultContent =
    content ||
    `# ${displayTitle}\n\n*${locale === 'zh-CN' ? '暂无文档内容' : 'No document content available'}*`;

  const targetPath = filePath || (title && title.includes('.') ? title : `${displayTitle}.md`);
  const tooltipPath = displayRef || filePath || rawTitle;
  const commentCount = comments.length;
  const markupKind = markupPreviewKind(targetPath);
  const showSkillChip = Boolean(skillId);
  const showReadOnlyChip = readOnly || provenance === 'trusted-config';
  const showLoadingChip = status === 'loading';
  const showCommentBadge = commentCount > 0;
  const showMeta = showSkillChip || showReadOnlyChip || showLoadingChip || showCommentBadge;

  const canCopyExport = status === 'ready' && Boolean(content);
  const isZh = locale === 'zh-CN';
  const bodyRef = useRef<HTMLDivElement>(null);
  const desktopMenu = useDesktopContextMenu();
  const localFileActions = useLocalFileActions();
  const isMarkdownDoc = !markupKind && isMarkdownPath(targetPath);
  const selectionEnabled = status === 'ready' && !markupKind;

  const copiedPath = resolveCopiedDocumentPath(filePath || `${displayTitle}.md`);
  const absolutePath =
    resolveSessionPlanDiskPath(copiedPath, {
      piwinRoot: localFileActions?.piwinRoot,
      activeSessionId: localFileActions?.activeSessionId,
    }) ?? resolveLocalFileAbsolutePath(copiedPath, projectPath);
  const relativePath = documentRelativePath(absolutePath, projectPath);
  const canReveal =
    desktopMenu !== null &&
    isAbsoluteDiskPath(absolutePath) &&
    canRevealInLocalFileManager(absolutePath);

  function copyText(text: string): void {
    if (desktopMenu) {
      desktopMenu.dispatchers.copyText(text);
      return;
    }
    navigator.clipboard.writeText(text).catch((error: unknown) => {
      console.warn('[piwin] copy failed', error);
    });
  }

  function handleCopy(): void {
    if (!canCopyExport || !content) return;
    copyText(content);
  }

  function handleCopyPath(): void {
    copyText(copiedPath);
  }

  function handleCopyRelativePath(): void {
    if (relativePath) copyText(relativePath);
  }

  function handleReveal(): void {
    desktopMenu?.dispatchers.revealPath(absolutePath);
  }

  // A selection comment anchors to the block it starts in and quotes the exact text.
  const selectionComment = useMemo<SelectionToolbarComment | undefined>(() => {
    if (!onAddComment || !isMarkdownDoc) return undefined;
    return {
      blockedReason: (range) => {
        const lineId = lineIdForSelectionRange(range);
        if (!lineId) return isZh ? '无法定位到这段内容' : 'Cannot anchor this selection';
        return comments.some((comment) => comment.lineId === lineId)
          ? isZh
            ? '这一段已有评论，请从段落右侧的图标编辑'
            : 'This block already has a comment; edit it from the icon beside the block'
          : null;
      },
      submit: ({ range, quote, commentText }) => {
        const lineId = lineIdForSelectionRange(range);
        if (!lineId) return;
        const lineText = selectionQuoteForComment(quote);
        onAddComment({ lineId, lineText, commentText });
        onCommentLine?.(`[${lineText}] "${commentText}"`);
      },
    };
  }, [comments, isMarkdownDoc, isZh, onAddComment, onCommentLine]);

  function handleExportArtifact(): void {
    if (!canCopyExport || !content) return;
    try {
      const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${displayTitle}.md`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="doc-preview-panel" data-testid="doc-preview-panel">
      <header className="doc-preview-header doc-h">
        <div className="doc-preview-title-group">
          <FileTypeIcon filePathOrExt={targetPath} />
          <h2 className="doc-preview-title" title={tooltipPath}>
            {displayTitle}
          </h2>
          {showMeta ? (
            <div className="doc-preview-meta" data-testid="doc-preview-meta">
              {showSkillChip ? (
                <span className="doc-preview-chip" data-testid="doc-preview-skill-id">
                  Skill · {skillId}
                  {skillSource ? ` · ${skillSource}` : ''}
                </span>
              ) : null}
              {showReadOnlyChip ? (
                <span className="doc-preview-chip" data-testid="doc-preview-readonly">
                  {locale === 'zh-CN' ? '项目外 · 只读' : 'Outside project · read-only'}
                </span>
              ) : null}
              {showLoadingChip ? (
                <span className="doc-preview-chip" data-testid="doc-preview-loading">
                  {locale === 'zh-CN' ? '加载中…' : 'Loading…'}
                </span>
              ) : null}
              {showCommentBadge ? (
                <span className="doc-comment-badge">
                  · {commentCount}
                  <IconChat width={12} height={12} />
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="doc-preview-actions">
          {onClose ? (
            <IconButton
              label={locale === 'zh-CN' ? '返回会话' : 'Back to conversation'}
              title={locale === 'zh-CN' ? '返回会话' : 'Back to conversation'}
              data-testid="doc-preview-close"
              onClick={onClose}
            >
              <IconClose width={14} height={14} />
            </IconButton>
          ) : null}
          <DropdownMenu
            trigger={
              <IconButton label={locale === 'zh-CN' ? '更多选项' : 'More options'}>
                <IconMore width={14} height={14} />
              </IconButton>
            }
          >
            <DropdownMenuItem onSelect={handleCopy} testId="doc-menu-copy">
              <span className="doc-menu-item-content">
                <IconCopy width={14} height={14} /> {isZh ? '复制全文' : 'Copy'}
              </span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={handleCopyPath} testId="doc-menu-copy-path">
              <span className="doc-menu-item-content">
                <IconLink width={14} height={14} /> {isZh ? '复制路径' : 'Copy Path'}
              </span>
            </DropdownMenuItem>
            {relativePath ? (
              <DropdownMenuItem onSelect={handleCopyRelativePath} testId="doc-menu-copy-relative-path">
                <span className="doc-menu-item-content">
                  <IconLink width={14} height={14} /> {isZh ? '复制相对路径' : 'Copy Relative Path'}
                </span>
              </DropdownMenuItem>
            ) : null}
            {canReveal ? (
              <DropdownMenuItem onSelect={handleReveal} testId="doc-menu-reveal">
                <span className="doc-menu-item-content">
                  <IconFolder width={14} height={14} /> {isZh ? '在 Finder 中显示' : 'Show in Finder'}
                </span>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onSelect={handleExportArtifact} testId="doc-menu-export">
              <span className="doc-menu-item-content">
                <IconDownload width={14} height={14} /> {isZh ? '导出为文件' : 'Export Artifact'}
              </span>
            </DropdownMenuItem>
          </DropdownMenu>
        </div>
      </header>

      <div className="doc-preview-container">

        <div
          className="doc-preview-body"
          ref={bodyRef}
          onCopy={
            isMarkdownDoc
              ? (event) => {
                  copyMarkdownSelection(event, bodyRef.current);
                }
              : undefined
          }
        >
          {status === 'loading' ? (
            <div className="preview-unavailable" data-testid="doc-preview-state-loading">
              <EmptyState
                title={locale === 'zh-CN' ? '正在加载预览…' : 'Loading preview…'}
              />
            </div>
          ) : status === 'unavailable' ? (
            <PreviewUnavailable
              reason={unavailableReason || 'unavailable'}
              locale={locale}
              fileName={targetPath}
              {...(byteSize !== undefined ? { byteSize } : {})}
              {...(maxBytes !== undefined ? { maxBytes } : {})}
              {...(attempts !== undefined ? { attempts } : {})}
              testId="doc-preview-state-unavailable"
            />
          ) : (
            <>
              {warning ? (
                <div className="doc-preview-warning" data-testid="doc-preview-warning">
                  {warning}
                </div>
              ) : null}
              {markupKind ? (
                <MarkupPreviewView
                  source={defaultContent}
                  kind={markupKind}
                  locale={locale}
                  {...(artifactTheme ? { theme: artifactTheme } : {})}
                />
              ) : isMarkdownPath(targetPath) ? (
                <EnhancedMarkdownView
                  text={defaultContent}
                  docTitle={displayTitle}
                  filePath={targetPath}
                  {...(projectPath ? { projectPath } : {})}
                  onOpenFile={onOpenFile}
                  comments={comments}
                  onAddComment={onAddComment}
                  onEditComment={onEditComment}
                  onDeleteComment={onDeleteComment}
                  onCommentLine={onCommentLine}
                />
              ) : (
                <CodePreviewView code={defaultContent} filePath={targetPath} />
              )}
            </>
          )}
        </div>
      </div>
      {selectionEnabled ? (
        <TranscriptSelectionToolbar
          containerRef={bodyRef}
          {...(projectPath ? { projectPath } : {})}
          locale={locale}
          copyable
          serializeRange={isMarkdownDoc ? selectionRangeToMarkdown : undefined}
          comment={selectionComment}
        />
      ) : null}
    </div>
  );
}
