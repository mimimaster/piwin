/**
 * @module embedded-tui
 * 嵌入式终端界面（Embedded TUI）的启动参数、OSC 777 会话切换通知编解码，以及 Host 托管 `tui/open` 命令校验（ADR 0102）。
 * 用于桌面端本地 PTY 跟随终端内切换的会话，以及手机/浏览器等无本地终端的环境请求 Host 代启嵌入式 TUI。
 */
import { AGENT_CLI_MAX_PROJECT_PATH_CHARS, isValidTerminalSize } from '../agent/agent-cli.js';
import type { HostAttachTarget } from './host-attach-target.js';

/** 桌面端原生 PTY 启动嵌入式 TUI 的参数；省略 `remoteTarget` 时连接本机 sidecar Host。 */
/** Desktop's native PTY launch; absent remoteTarget means its own sidecar. */
export type EmbeddedTuiLaunch = {
  sessionId?: string;
  projectPath?: string;
  projectId?: string;
  remoteTarget?: HostAttachTarget;
};

/** 嵌入式 TUI 向外层终端通知当前会话 ID 所用的 OSC 编号（`777`）。 */
/**
 * An embedded TUI tells the terminal emulator around it which session it now
 * shows, as an OSC 777 string only that emulator reads (`piwin;session;<id>`).
 * Desktop follows it, so a conversation started in the terminal becomes the
 * conversation Desktop has open. Other terminals ignore unknown OSC strings.
 */
/** The OSC number the announcement travels under. */
export const TUI_SESSION_OSC = 777;
const PREFIX = 'piwin;session;';

/**
 * 将 `sessionId` 编码为 OSC 777 转义序列（如 `\x1b]777;piwin;session;sess-123\x07`）。
 * 会过滤掉 `[A-Za-z0-9._-]` 之外的字符，防止异常字符提前截断或注入终端控制序列。
 */
export function formatTuiSessionAnnouncement(sessionId: string): string {
  // The id rides inside an escape sequence: anything that could end it early is dropped.
  const safe = sessionId.replace(/[^A-Za-z0-9._-]/g, '');
  return `\x1b]${TUI_SESSION_OSC};${PREFIX}${safe}\x07`;
}

/**
 * 从 OSC 777 正文（`777;` 之后的部分，如 `piwin;session;sess-123`）中提取会话 ID。
 * 仅当以 `piwin;session;` 开头且 ID 只含安全字符时返回该 ID，其他 OSC 777 内容返回 `undefined`。
 */
/** The session id in an OSC 777 payload (what follows `777;`), or undefined for any other 777 string. */
export function parseTuiSessionAnnouncement(payload: string): string | undefined {
  if (!payload.startsWith(PREFIX)) return undefined;
  const sessionId = payload.slice(PREFIX.length);
  return /^[A-Za-z0-9._-]+$/.test(sessionId) ? sessionId : undefined;
}

/**
 * Host 托管嵌入式 TUI（`tui/open`）的请求参数（ADR 0102）。
 * 客户端只传会话/项目标识和终端行列数；实际启动的程序、参数、环境变量和工作目录均由 Host 控制。
 */
/**
 * Host-run terminal shell (ADR 0102). Shells that cannot open a terminal
 * themselves (the phone, a browser) ask the Host to start `piwin tui
 * --embedded` in a terminal on its own machine and stream it like a native
 * agent CLI (`pty/output`, `pty/write`, `pty/resize`, `pty/close`).
 * The client names only a session or project and a grid size: program,
 * arguments, environment and working directory stay on the Host.
 */
export type EmbeddedTuiOpenInput = {
  /** Absent: a new conversation, created by the first message. */
  sessionId?: string;
  /** Local project path or opaque remote project id; ignored once a session is named. */
  projectPath?: string;
  cols: number;
  rows: number;
};

/** `tui/open` 命令的返回结果，包含新创建或复用的终端 `ptyId`。 */
export type EmbeddedTuiOpenData = {
  ptyId: string;
  /** True when the Host handed back a running terminal instead of starting one. */
  reattached?: boolean;
};

/** 发给 Host 的 `tui/open` 命令消息结构。 */
export type EmbeddedTuiHostCommand = { id?: string; type: 'tui/open'; input: EmbeddedTuiOpenInput };

const EMBEDDED_TUI_OPEN_KEYS = ['sessionId', 'projectPath', 'cols', 'rows'] as const;

/**
 * 检查值是否为可安全传给 CLI 的 TUI 会话 ID（如 `sess_01`）。
 * 要求非空、长度 ≤ 128、不以 `-` 开头（防止被当成命令行选项），且只含 `[A-Za-z0-9._:-]`。
 */
/** Same rule as the native launcher: a session id becomes a CLI argument. */
export function isSafeTuiSessionId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 &&
    !value.startsWith('-') && /^[A-Za-z0-9._:-]+$/.test(value);
}

/**
 * 校验未知输入是否符合 {@link EmbeddedTuiOpenInput} 格式（拒绝多余字段、非法终端行列数、不安全会话 ID 或含 `\0`/超长的路径）。
 * 仅做格式检查，项目绑定和信任校验仍由 Host 执行。
 */
/** Syntactic gate only; the Host still binds the project and checks trust. */
export function isEmbeddedTuiOpenInput(value: unknown): value is EmbeddedTuiOpenInput {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (!Object.keys(record).every((key) => (EMBEDDED_TUI_OPEN_KEYS as readonly string[]).includes(key))) {
    return false;
  }
  if (!isValidTerminalSize(record.cols, record.rows)) return false;
  if (record.sessionId !== undefined && !isSafeTuiSessionId(record.sessionId)) return false;
  const projectPath = record.projectPath;
  return projectPath === undefined || (
    typeof projectPath === 'string' && projectPath.length > 0 &&
    projectPath.length <= AGENT_CLI_MAX_PROJECT_PATH_CHARS && !projectPath.includes('\0')
  );
}
