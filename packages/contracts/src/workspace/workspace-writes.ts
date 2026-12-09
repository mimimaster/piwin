/**
 * 对话树分支切换时的工作区写入判定与汇总工具（ADR 0055 Stage 5）。
 * 保持纯函数实现，避免 `contracts` 反向依赖 `agent-host`。
 *
 * 与 `agent-host` 的 `isWriteLikeTool` 保持一致：Host 直接上报的 `changedPaths` 优先于动作词推断；
 * Shell 命令仅把已知写命令（如重定向 `>`、`rm`、`git commit`、`pnpm add`）记为未知写入，
 * 避免 `ls`、`cat` 等只读命令频繁弹出分支切换确认框。
 */
/**
 * Workspace-write classification for the conversation-tree write boundary
 * (ADR 0055 Stage 5). Pure — contracts must not import agent-host.
 *
 * Keep aligned with agent-host `isWriteLikeTool` (`tool-presentation.ts`):
 * the filesystem edit family, which reaches us as `actionVerb: 'Edited'`.
 * Host-reported `changedPaths` always wins over any verb guess.
 *
 * Shell is the hard case: the command can write anything, and the presentation
 * carries no paths. Marking every shell call as a write would fire the switch
 * confirmation on any turn that ran `ls`, which trains users to click through
 * it — so only recognized mutating commands count, and only as an unknown
 * write. A missed write still surfaces in the git snapshot at calibration.
 */

import type { ToolPresentation } from '../host/host.js';
import type { SessionTranscriptMessage } from '../session/session-transcript.js';

/** 汇总后的工作区写入记录：已知改动的文件路径列表，以及是否存在无法列出具体路径的未知写入。 */
export type WorkspaceWrites = {
  /** 去重后的已知写入文件路径列表（如 `src/index.ts`）。 */
  files: string[];
  /** 是否包含无法精确列出路径的写操作（如写类 Shell 命令或未回报路径的编辑工具）。 */
  hasUnknownWrites: boolean;
};

/** agent-host emits `Edited`; other backends may phrase it differently. */
const EDIT_VERB = /^(edit|wr[io]te|creat|modif|patch|append|delet|remov)/i;

const SHELL_WRITE_COMMANDS = new Set([
  'chmod',
  'chown',
  'cp',
  'dd',
  'ln',
  'mkdir',
  'mv',
  'patch',
  'rm',
  'rmdir',
  'tee',
  'touch',
  'truncate',
]);

const GIT_WRITE_SUBCOMMANDS = new Set([
  'add',
  'am',
  'apply',
  'checkout',
  'cherry-pick',
  'clean',
  'commit',
  'merge',
  'mv',
  'pull',
  'rebase',
  'reset',
  'restore',
  'revert',
  'rm',
  'stash',
  'switch',
]);

const PACKAGE_MANAGERS = new Set([
  'bun',
  'cargo',
  'gem',
  'go',
  'npm',
  'pip',
  'pip3',
  'pnpm',
  'poetry',
  'yarn',
]);

const PACKAGE_WRITE_SUBCOMMANDS = new Set([
  'add',
  'i',
  'install',
  'link',
  'remove',
  'uninstall',
  'update',
  'upgrade',
]);

/**
 * 从单个 `ToolPresentation` 提取工作区写入记录；只读工具返回 `null`。
 * 判断顺序：Host 直接上报的 `changedPaths` > `filesystem` 编辑动作词（如 `Edited`） > `shell` 写命令检测。
 */
export function collectWorkspaceWrites(presentation: ToolPresentation): WorkspaceWrites | null {
  const files = uniquePaths([
    ...(presentation.changedPaths ?? []),
    ...(presentation.targetPaths ?? []),
  ]);
  // Host-authoritative: a tool that reported changed paths wrote them.
  if ((presentation.changedPaths?.length ?? 0) > 0) {
    return { files, hasUnknownWrites: false };
  }
  if (presentation.kind === 'filesystem') {
    return EDIT_VERB.test(presentation.actionVerb ?? '')
      ? { files, hasUnknownWrites: files.length === 0 }
      : null;
  }
  if (presentation.kind === 'shell') {
    return isShellWriteCommand(presentation.command) ? { files, hasUnknownWrites: true } : null;
  }
  return null;
}

/**
 * 保守判断 Shell 命令是否包含工作区写操作（排除 `>/dev/null` 与 `2>&1`）。
 * 识别输出重定向、`rm`/`mv`/`cp` 等文件变更命令、`sed -i`/`perl -i`、Git 写子命令（如 `git commit`）及包管理器安装/卸载命令。
 */
/** Conservative: recognized mutating commands only, never "any shell call". */
export function isShellWriteCommand(command: string | undefined): boolean {
  if (command === undefined || command.trim().length === 0) {
    return false;
  }
  // `2>&1` and `>/dev/null` are not workspace writes.
  const normalized = command.replace(/>>?\s*\/dev\/null/g, ' ');
  if (/>>?\s*[^&|\s]/.test(normalized)) {
    return true;
  }
  for (const segment of normalized.split(/\|\||&&|[;|\n]/)) {
    const tokens = segment.trim().split(/\s+/).filter((token) => token.length > 0);
    let index = 0;
    while (
      index < tokens.length &&
      (tokens[index] === 'sudo' || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[index] ?? ''))
    ) {
      index += 1;
    }
    const head = tokens[index];
    if (head === undefined) {
      continue;
    }
    const name = (head.split('/').pop() ?? '').toLowerCase();
    if (SHELL_WRITE_COMMANDS.has(name)) {
      return true;
    }
    const rest = tokens.slice(index + 1).map((token) => token.toLowerCase());
    if ((name === 'sed' || name === 'perl') && rest.some((token) => token.startsWith('-i'))) {
      return true;
    }
    const subcommand = rest.find((token) => !token.startsWith('-'));
    if (subcommand === undefined) {
      continue;
    }
    if (name === 'git' && GIT_WRITE_SUBCOMMANDS.has(subcommand)) {
      return true;
    }
    if (PACKAGE_MANAGERS.has(name) && PACKAGE_WRITE_SUBCOMMANDS.has(subcommand)) {
      return true;
    }
  }
  return false;
}

/** 合并两份 `WorkspaceWrites`：文件路径去重合并，`hasUnknownWrites` 取逻辑或。 */
export function mergeWorkspaceWrites(
  current: WorkspaceWrites | null | undefined,
  incoming: WorkspaceWrites,
): WorkspaceWrites {
  return {
    files: uniquePaths([...(current?.files ?? []), ...incoming.files]),
    hasUnknownWrites: Boolean(current?.hasUnknownWrites || incoming.hasUnknownWrites),
  };
}

/**
 * 提取单条会话消息的工作区写入：优先读取已持久化的 `message.workspaceWrites`，
 * 历史消息缺少该字段时回退遍历 `message.tools` 的 `presentation` 重新推算。
 */
/** Prefer persisted metadata; fall back to tool presentations on older rows. */
export function workspaceWritesFromMessage(
  message: SessionTranscriptMessage,
): WorkspaceWrites | null {
  if (message.workspaceWrites) {
    return message.workspaceWrites;
  }
  let merged: WorkspaceWrites | null = null;
  for (const tool of message.tools ?? []) {
    if (tool.presentation === undefined) {
      continue;
    }
    const writes = collectWorkspaceWrites(tool.presentation);
    if (writes) {
      merged = mergeWorkspaceWrites(merged, writes);
    }
  }
  return merged;
}

/** 汇总多条会话消息的工作区写入；若全程没有任何写入则返回 `null`。 */
/** Fold rows into one write set; null when nothing was written. */
export function collectWorkspaceWritesFromMessages(
  messages: readonly SessionTranscriptMessage[],
): WorkspaceWrites | null {
  let merged: WorkspaceWrites | null = null;
  for (const message of messages) {
    const writes = workspaceWritesFromMessage(message);
    if (writes) {
      merged = mergeWorkspaceWrites(merged, writes);
    }
  }
  if (merged === null || (merged.files.length === 0 && !merged.hasUnknownWrites)) {
    return null;
  }
  return merged;
}

/**
 * 内存版离路径写入汇总（供持有完整对话树的客户端或 Mock Host 使用；真实 Host 直接查 SQLite）。
 * 沿 `parentById` 找到目标消息与当前 `activePath` 的最近公共祖先（LCA），
 * 汇总将被切走的当前分支后缀产生的工作区写入；若目标已在当前活跃路径上则返回 `null`。
 */
/**
 * In-memory variant for clients that already hold the whole tree (the Desktop
 * mock Host). The real Host reads only the abandoned rows out of SQLite.
 */
export function collectOffPathWorkspaceWrites(input: {
  activePath: readonly SessionTranscriptMessage[];
  targetMessageId: string;
  parentById: Readonly<Record<string, string | null | undefined>>;
}): WorkspaceWrites | null {
  const indexById = new Map(input.activePath.map((message, index) => [message.id, index]));
  if (indexById.has(input.targetMessageId)) {
    return null;
  }
  let lcaIndex = -1;
  let cursor: string | null | undefined = input.parentById[input.targetMessageId];
  const seen = new Set<string>();
  while (typeof cursor === 'string' && cursor.length > 0 && !seen.has(cursor)) {
    seen.add(cursor);
    const index = indexById.get(cursor);
    if (index !== undefined) {
      lcaIndex = index;
      break;
    }
    cursor = input.parentById[cursor];
  }
  return collectWorkspaceWritesFromMessages(input.activePath.slice(lcaIndex + 1));
}

function uniquePaths(paths: readonly string[]): string[] {
  const seen = new Set<string>();
  const files: string[] = [];
  for (const path of paths) {
    const trimmed = path.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    files.push(trimmed);
  }
  return files;
}
