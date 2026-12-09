/**
 * Host 托管的外部智能体原生终端（PTY）接口定义（如在应用内打开 Grok 原生 CLI）。
 * 可执行路径、工作目录、环境变量和进程启动均由 Host 控制，客户端只能传后端 ID、可选会话/项目标识和终端行列数。
 * 写入所有权仅在单个产品会话内由 Host 协调（Desktop 与附着的原生 PTY 互斥），不是系统级 CLI 锁。
 */
/**
 * Host-owned native agent terminal contracts.
 *
 * Executable path, trusted cwd, env and spawn stay on the Host. Clients may
 * only name an external backend id, an optional product session/project, and a
 * bounded terminal grid. Ownership below is Host-managed for one product
 * session (Desktop vs attached native PTY writer), not an OS-wide CLI lease.
 */
import { isAgentPluginId } from './agent-plugin-manifest.js';

/** 原生 CLI 终端当前观测到的活跃状态（如 `'idle'` 空闲、`'running'` 执行中、`'waiting'` 等待输入）。 */
export type AgentCliActivity = 'unknown' | 'idle' | 'running' | 'waiting';

/** 打开或附着外部智能体原生 CLI 终端的请求参数。 */
export type AgentCliOpenInput = {
  /** 外部后端 ID（如 `'grok'`，需满足 `isAgentPluginId`）；`'pi'` 不走原生 CLI。 */
  /** External backend id (`isAgentPluginId`). Pi is not a native-CLI agent id. */
  agentId: string;
  /** 可选的产品会话 ID；传入时恢复或附着到对应会话。 */
  sessionId?: string;
  /** 本地项目路径或远程不透明项目 ID；恢复已有会话时忽略。 */
  /** Local project path or opaque remote project id; ignored for a resumed session. */
  projectPath?: string;
  /** 终端列数（范围 2..1000，如 `120`）。 */
  cols: number;
  /** 终端行数（范围 1..500，如 `36`）。 */
  rows: number;
};

/** 打开原生 CLI 终端的返回数据（保持与早期 Grok 结构兼容）。 */
/** Open response stays backward compatible with the Grok-era shape. */
export type AgentCliOpenData = {
  ptyId: string;
  sessionId: string;
  /** 仅发给当前附着客户端的有界终端历史输出，用于恢复屏幕内容。 */
  /** Bounded terminal replay for this attaching client only. */
  initialOutput?: string;
  /** `initialOutput` 覆盖到的输出流序号，便于后续增量输出无缝衔接。 */
  initialOutputThrough?: number;
  /** Host 管理的写入所有权状态；由 Host 返回，客户端不可自行设置。 */
  /** Host-managed writer ownership; clients never set this. */
  ownership?: AgentCliOwnership;
};

/** 同步或刷新快照的返回数据，可回传写入所有权，不泄露二进制路径或环境变量。 */
/** Sync / status responses may echo ownership without disclosing binary/env. */
export type AgentCliSyncData = {
  sessionId: string;
  ownership?: AgentCliOwnership;
};

/** 查询单个产品会话原生 CLI 写入所有权的返回数据。 */
export type AgentCliStatusData = {
  ownership: AgentCliOwnership;
};

/**
 * Host 管理的单会话写入所有权状态（Desktop 与原生 PTY 互斥，支持切换中状态）。
 * 这不是持久化的系统锁，也不是独立 CLI 进程的独占租约。
 */
/**
 * Host-managed writer ownership for one product session.
 * Not a durable OS lock and not a standalone CLI process lease.
 */
export type AgentCliOwnership =
  | { kind: 'desktop'; sessionId: string }
  | { kind: 'native'; sessionId: string; ptyId: string; activity?: AgentCliActivity }
  | { kind: 'switching'; sessionId: string; target: 'desktop' | 'native'; ptyId?: string };

/** 原生 CLI 相关 Host 命令的错误码列表（如 `'writer-busy'` 写入端被占用、`'not-ready'` 后端未就绪）。 */
export const AGENT_CLI_FAILURE_CODES = [
  'cli-unsupported',
  'not-ready',
  'session-unavailable',
  'writer-busy',
  'transition-failed',
] as const;

/** 原生 CLI 错误码类型。 */
export type AgentCliFailureCode = (typeof AGENT_CLI_FAILURE_CODES)[number];

/** 客户端发往 Host 的原生 CLI 控制命令（打开终端、同步/交接、只读快照、查询状态）。 */
export type AgentCliHostCommand =
  | { id?: string; type: 'agents/cli-open'; input: AgentCliOpenInput }
  /** `preserveNative` 为 true 时仅同步原生输出并保留原生写入权；否则将写入权交还 Desktop。 */
  /** Read a native snapshot when preserving the writer; otherwise hand off to Desktop. */
  | { id?: string; type: 'agents/cli-sync'; sessionId: string; preserveNative?: boolean }
  /** 显式只读刷新命令；不支持该命令的旧版 Host 必须拒绝，不能误触发所有权交接。 */
  /** Explicit read-only view refresh; older Hosts must reject rather than perform a handoff. */
  | { id?: string; type: 'agents/cli-snapshot'; sessionId: string }
  /** 查询指定产品会话当前的写入所有权状态。 */
  /** Read Host-managed writer ownership for one product session. */
  | { id?: string; type: 'agents/cli-status'; sessionId: string };

/** 单次向原生 CLI 终端写入输入的最大字符数（64 KiB）。 */
export const AGENT_CLI_MAX_INPUT_CHARS = 64 * 1024;
/** `sessionId` 与 `ptyId` 允许的最大字符数（256）。 */
export const AGENT_CLI_MAX_SESSION_ID_CHARS = 256;
/** `projectPath` 允许的最大字符数（4096）。 */
export const AGENT_CLI_MAX_PROJECT_PATH_CHARS = 4096;

const AGENT_CLI_OPEN_KEYS = ['agentId', 'sessionId', 'projectPath', 'cols', 'rows'] as const;
const AGENT_CLI_FAILURE_CODE_SET: ReadonlySet<string> = new Set(AGENT_CLI_FAILURE_CODES);

/** 校验终端行列数是否为合法范围内的安全整数（列 2..1000，行 1..500）。 */
export function isValidTerminalSize(cols: unknown, rows: unknown): boolean {
  return typeof cols === 'number' && Number.isSafeInteger(cols) && cols >= 2 && cols <= 1000 &&
    typeof rows === 'number' && Number.isSafeInteger(rows) && rows >= 1 && rows <= 500;
}

/** 检查未知值是否为合法的 `AgentCliFailureCode` 错误码（如 `'cli-unsupported'`）。 */
export function isAgentCliFailureCode(value: unknown): value is AgentCliFailureCode {
  return typeof value === 'string' && AGENT_CLI_FAILURE_CODE_SET.has(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function isBoundedOptionalText(value: unknown, maxChars: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxChars && !value.includes('\0');
}

/**
 * 仅校验 `AgentCliOpenInput` 的字段格式与边界（白名单字段、插件 ID、终端尺寸、长度及 NUL 字符）。
 * 校验通过不代表 Host 已安装或就绪该后端，实际可用性检查在后续 Host 步骤完成。
 */
/**
 * Syntactic open-input gate only. Does not prove the Host installed, trusted,
 * or readiness-checked the named backend (that is a later Host step).
 */
export function isAgentCliOpenInput(value: unknown): value is AgentCliOpenInput {
  if (!isRecord(value) || !hasOnlyKeys(value, AGENT_CLI_OPEN_KEYS)) {
    return false;
  }
  if (!isAgentPluginId(value.agentId) || !isValidTerminalSize(value.cols, value.rows)) {
    return false;
  }
  if (value.sessionId !== undefined && !isBoundedOptionalText(value.sessionId, AGENT_CLI_MAX_SESSION_ID_CHARS)) {
    return false;
  }
  if (value.projectPath !== undefined && !isBoundedOptionalText(value.projectPath, AGENT_CLI_MAX_PROJECT_PATH_CHARS)) {
    return false;
  }
  return true;
}

/** 严格校验未知值是否为合法的 `AgentCliOwnership` 对象（按 `kind` 校验白名单字段、长度及 NUL 字符）。 */
export function isAgentCliOwnership(value: unknown): value is AgentCliOwnership {
  if (!isRecord(value) || typeof value.kind !== 'string' || typeof value.sessionId !== 'string' ||
      value.sessionId.length === 0 || value.sessionId.length > AGENT_CLI_MAX_SESSION_ID_CHARS ||
      value.sessionId.includes('\0')) {
    return false;
  }
  if (value.kind === 'desktop') {
    return hasOnlyKeys(value, ['kind', 'sessionId']);
  }
  if (value.kind === 'native') {
    return hasOnlyKeys(value, ['kind', 'sessionId', 'ptyId', 'activity']) &&
      (value.activity === undefined || value.activity === 'unknown' || value.activity === 'idle' || value.activity === 'running' || value.activity === 'waiting') &&
      typeof value.ptyId === 'string' && value.ptyId.length > 0 &&
      value.ptyId.length <= AGENT_CLI_MAX_SESSION_ID_CHARS && !value.ptyId.includes('\0');
  }
  if (value.kind === 'switching') {
    if ((value.target !== 'desktop' && value.target !== 'native') ||
        !hasOnlyKeys(value, ['kind', 'sessionId', 'target', 'ptyId'])) {
      return false;
    }
    if (value.ptyId === undefined) {
      return true;
    }
    return typeof value.ptyId === 'string' && value.ptyId.length > 0 &&
      value.ptyId.length <= AGENT_CLI_MAX_SESSION_ID_CHARS && !value.ptyId.includes('\0');
  }
  return false;
}

/** 判断当前是否应禁止 Desktop 提交消息（原生终端持有写入权或正在切换时返回 true）。 */
/** Desktop prompt admission is blocked while native owns the session or a handoff is in flight. */
export function isAgentCliDesktopWriterBlocked(ownership: AgentCliOwnership): boolean {
  return ownership.kind === 'native' || ownership.kind === 'switching';
}
