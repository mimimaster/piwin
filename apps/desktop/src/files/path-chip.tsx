import { useMemo, type ReactElement } from 'react';
import type { PromptContextRef } from '@piwin/contracts';
import { IconFile, IconFolder } from '../tool-cards/shell-icons.js';
import {
  ContextMenuFromCatalog,
  useDesktopContextMenu,
  type ContextMenuDispatchers,
} from '../context-menu';
import type { DesktopLocale } from '../i18n/desktop-locale';
import { useDesktopLocale } from '../i18n/desktop-locale-context';
import {
  revealLocalFileInFolder,
  resolveLocalFileAbsolutePath,
  saveAsResultNotice,
  saveLocalFileAs,
} from './local-file-actions.js';
import { useLocalFileActions } from './local-file-actions-context.js';
import {
  canRevealInLocalFileManager,
  revealDisabledHint,
} from './local-file-reveal-policy.js';
import { absolutePathForProjectMatch } from './resolve-project-file.js';
import { resolveProjectFilesystemRoot } from '../host/remote-session-hydrate.js';
import { resolveSessionPlanDiskPath } from '../plan/plan-document-path.js';

export type PathChipProps = {
  fullPath: string;
  onOpen: () => void;
  label?: string | undefined;
  className?: string | undefined;
  showIcon?: boolean | undefined;
  'data-testid'?: string | undefined;
  /** Optional project root — enables Add to Chat / relative path / resolve. */
  projectPath?: string | undefined;
  /** Optional path relative to project root. */
  relativePath?: string | undefined;
  onAddContextRef?: ((ref: PromptContextRef) => void) | undefined;
  /** Optional toast/notify hook for action results. */
  onNotify?: ((message: string, level: 'success' | 'error' | 'info') => void) | undefined;
};

export function fileNameFromPath(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/**
 * Visible chip text: keep the directory the path was written with.
 * `label` wins only when it is a real title, not the file basename.
 */
export function pathChipDisplayText(
  fullPath: string,
  label?: string | undefined,
): string {
  const visiblePath = resolveLocalFileAbsolutePath(fullPath) || fullPath.trim();
  if (label) {
    const trimmed = label.trim();
    if (
      trimmed &&
      trimmed !== fileNameFromPath(fullPath) &&
      trimmed !== fileNameFromPath(visiblePath)
    ) {
      return trimmed;
    }
  }
  return visiblePath;
}

function chipPathParts(displayText: string): { dir: string; file: string } | null {
  const file = fileNameFromPath(displayText);
  if (!file || file === displayText) {
    return null;
  }
  const dir = displayText.slice(0, displayText.length - file.length);
  return dir ? { dir, file } : null;
}

function relativePathFromFull(fullPath: string, projectPath: string | undefined): string {
  if (!projectPath) {
    return fullPath;
  }
  const normalizedRoot = resolveProjectFilesystemRoot(projectPath);
  if (!normalizedRoot) {
    return fullPath;
  }
  if (fullPath === normalizedRoot || fullPath === projectPath) {
    return '';
  }
  if (fullPath.startsWith(`${normalizedRoot}/`)) {
    return fullPath.slice(normalizedRoot.length + 1);
  }
  if (fullPath.startsWith(`${projectPath}/`)) {
    return fullPath.slice(projectPath.length + 1);
  }
  return fullPath;
}

/**
 * Renders a file path as a compact chip with distinct file-type icons & colors.
 * Left click opens the file; right click offers CM path-chip actions when wired.
 */
export function PathChip({
  fullPath,
  onOpen,
  label,
  className = 'md-doc-chip',
  showIcon = true,
  'data-testid': testId,
  projectPath,
  relativePath,
  onAddContextRef,
  onNotify,
}: PathChipProps): ReactElement {
  const { locale } = useDesktopLocale();
  const localFileActions = useLocalFileActions();
  const desktopMenu = useDesktopContextMenu();
  const displayText = pathChipDisplayText(fullPath, label);
  const displayParts = chipPathParts(displayText);
  const absolutePath =
    resolveSessionPlanDiskPath(fullPath, {
      piwinRoot: localFileActions?.piwinRoot,
      activeSessionId: localFileActions?.activeSessionId,
    }) ?? resolveLocalFileAbsolutePath(fullPath, projectPath);
  const resolvedRelative =
    relativePath ??
    (projectPath ? relativePathFromFull(absolutePath, projectPath) : fullPath);
  const addContextRef = onAddContextRef ?? desktopMenu?.dispatchers.addToChat;
  const notify = onNotify ?? desktopMenu?.dispatchers.notify;
  const hasProjectContext = Boolean(projectPath && addContextRef);
  // Absolute host paths (or project-resolved) can reveal / save-as.
  const canActOnDisk =
    absolutePath.startsWith('/') || /^[A-Za-z]:[\\/]/.test(absolutePath);

  const dispatchers: ContextMenuDispatchers = useMemo(
    () => ({
      addToChat: (ref) => {
        addContextRef?.(ref);
      },
      focusComposer: () => {
        const textarea = document.querySelector<HTMLTextAreaElement>(
          '[data-testid="composer-input"]',
        );
        textarea?.focus();
      },
      sendPreset: () => undefined,
      openPath: () => {
        onOpen();
      },
      revealPath: (path) => {
        void revealLocalFileInFolder(path).then(async (result) => {
          if (result.ok) {
            return;
          }
          if (result.reason === 'missing') {
            // A logical plan link for another session (`plans/<sessionId>.md`)
            // lives under `<piwinRoot>/sessions/<sessionId>/plan.json`, not in the repo.
            const fallbackPlanPath = resolveSessionPlanDiskPath(fullPath, {
              piwinRoot: localFileActions?.piwinRoot,
              allowAnySessionId: true,
            });
            if (
              fallbackPlanPath !== null &&
              fallbackPlanPath !== path &&
              (await revealLocalFileInFolder(fallbackPlanPath)).ok
            ) {
              return;
            }
            // The chip text was not a full path (bare file name / stale folder).
            // Ask the Host where the file really is before giving up.
            const lookup =
              localFileActions && projectPath
                ? await localFileActions
                    .resolveProjectFile({ projectPath, requestedPath: path })
                    .catch(() => null)
                : null;
            const resolvedPath =
              lookup?.kind === 'unique' && projectPath
                ? absolutePathForProjectMatch(projectPath, lookup.relativePath)
                : null;
            if (resolvedPath !== null && (await revealLocalFileInFolder(resolvedPath)).ok) {
              return;
            }
            notify?.(
              locale === 'zh-CN'
                ? `该路径下没有文件，它可能在项目其他目录：${path}`
                : `No file at that path — it may live in another project folder: ${path}`,
              'info',
            );
            return;
          }
          if (result.reason === 'not-desktop') {
            notify?.(
              locale === 'zh-CN'
                ? '当前是浏览器预览，无法打开 Finder。请用桌面窗口。'
                : 'Show in Finder needs the desktop window, not the browser preview.',
              'error',
            );
            return;
          }
          if (result.reason === 'not-local') {
            notify?.(revealDisabledHint(locale === 'zh-CN' ? 'zh-CN' : 'en'), 'info');
            return;
          }
          notify?.(
            locale === 'zh-CN' ? '无法在文件管理器中打开' : 'Could not show in file manager',
            'error',
          );
        });
      },
      savePathAs: (path) => {
        const save = localFileActions?.saveAs ?? ((target) => saveLocalFileAs(target));
        void save(path)
          .then((result) => {
            const notice = saveAsResultNotice(result, locale);
            if (notice) {
              notify?.(notice.message, notice.level);
            }
          })
          .catch(() => {
            notify?.(
              locale === 'zh-CN' ? '另存为失败' : 'Save As failed',
              'error',
            );
          });
      },
      copyText: (value) => {
        void navigator.clipboard.writeText(value).then(
          () => {
            notify?.(locale === 'zh-CN' ? '已复制' : 'Copied', 'success');
          },
          () => {
            notify?.(locale === 'zh-CN' ? '复制失败' : 'Could not copy', 'error');
          },
        );
      },
      quoteInComposer: () => undefined,
      retryMessage: () => undefined,
      forkMessage: () => undefined,
      openSideChat: () => undefined,
      notify: (message, level) => {
        notify?.(message, level);
      },
    }),
    [addContextRef, fullPath, locale, localFileActions, notify, onOpen, projectPath],
  );

  const canReveal = canActOnDisk && canRevealInLocalFileManager(absolutePath);
  const caps = {
    hasProject: hasProjectContext,
    canReveal,
    ...(canReveal
      ? {}
      : { revealDisabledHint: revealDisabledHint(locale === 'zh-CN' ? 'zh-CN' : 'en') }),
    canSaveAs: canActOnDisk,
    sideChatAvailable: false,
    applyAvailable: true,
    canSendPreset: false,
    locale: locale as DesktopLocale,
  };

  const targetProjectPath = projectPath ?? '';
  const chipClass = className
    ? className.includes('pc')
      ? className
      : `pc ${className}`
    : 'pc md-doc-chip';
  const isFolder = fullPath.endsWith('/') || displayText.endsWith('/');
  const icon = isFolder ? (
    <IconFolder className="i s12 path-chip-icon" />
  ) : (
    <IconFile className="i s12 path-chip-icon" />
  );

  const chip = (
    <a
      href="#"
      className={chipClass}
      title={absolutePath}
      data-testid={testId}
      data-full-path={absolutePath}
      onClick={(event) => {
        event.preventDefault();
        onOpen();
      }}
    >
      {showIcon ? icon : null}
      <span className="chip-text">
        {displayParts ? (
          <>
            <span className="chip-dir">{displayParts.dir}</span>
            <span className="chip-file">{displayParts.file}</span>
          </>
        ) : (
          displayText
        )}
      </span>
    </a>
  );

  return (
    <ContextMenuFromCatalog
      testId="path-chip-context-menu"
      target={{
        surface: 'path-chip',
        projectPath: targetProjectPath,
        relativePath: resolvedRelative,
        absolutePath,
        label: displayText,
      }}
      caps={caps}
      dispatchers={dispatchers}
    >
      {chip}
    </ContextMenuFromCatalog>
  );
}
