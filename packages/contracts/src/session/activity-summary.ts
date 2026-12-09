/**
 * Host 全局的实时活动摘要，供收件箱（Inbox）与驾驶舱（Cockpit）展示正在运行的会话状态（如排队中、执行中、等待审批）。
 * 仅携带会话/运行 ID 与状态值，不暴露 Host 文件路径或权限命令详情等敏感信息。
 */
import type { SessionRunPhase } from '../host/host.js';

/** 默认最多返回的活跃会话条数（32 条）。 */
/** Default page size for Host-wide live activity. */
export const ACTIVITY_SUMMARY_DEFAULT_MAX_ITEMS = 32;

/** `activity/summary.maxItems` 的上限（64 条），本地和远程调用统一生效。 */
/** Hard ceiling for `activity/summary.maxItems` (local and remote). */
export const ACTIVITY_SUMMARY_MAX_ITEMS = 64;

/** 正在进行中的会话运行状态（如 `queued` 排队中、`running` 执行中、`cancelling` 取消中）。 */
export type ActivityRunStatus = 'queued' | 'running' | 'cancelling';

/**
 * 单个会话的实时工作摘要，供 Inbox / Cockpit 列表展示。
 * 只包含不透明 ID 和受限的动作分类名（如 `bash`），不包含文件路径或命令原文。
 */
/**
 * One session's live work for Inbox / cockpit. Opaque ids only — never Host
 * filesystem paths or permission `detail` (those often contain commands/paths).
 */
export type ActivitySummaryItem = {
  /** 所属产品会话的 ID。 */
  sessionId: string;
  /** 当前运行的 ID；如果仅在等待权限审批（无活跃运行），可省略。 */
  runId?: string;
  /** 当前运行的排队、执行或取消状态。 */
  status?: ActivityRunStatus;
  /** 当前所处的执行阶段（如 `streaming` 流式输出、`tool-running` 工具执行、`waiting-permission` 等待审批）。 */
  phase?: SessionRunPhase;
  /** 是否有待用户审批的权限请求。 */
  pendingPermission: boolean;
  /** 待审批权限请求的 ID（仅 `pendingPermission` 为 true 时有效）。 */
  permissionRequestId?: string;
  /** 经白名单正则过滤后的权限动作名（如 `bash`、`network:web_search`）。 */
  permissionAction?: string;
};

/** Host 实时活动摘要的返回数据。 */
export type ActivitySummaryData = {
  /** 校验通过并按上限截断后的活动项列表。 */
  items: ActivitySummaryItem[];
  /** 上游标记已截断，或原始条数超过上限（64 条）时为 true。 */
  truncated: boolean;
};

const ACTIVITY_RUN_STATUSES = new Set<string>(['queued', 'running', 'cancelling']);

const SESSION_RUN_PHASES = new Set<string>([
  'accepted',
  'preparing',
  'connecting-model',
  'waiting-first-token',
  'streaming',
  'tool-running',
  'waiting-permission',
  'pausing',
  'cancelling',
  'waiting-resource',
  'waiting-subagents',
]);

/** Classifier tokens such as `bash` or `network:web_search`, not paths. */
const ACTIVITY_PERMISSION_ACTION = /^[a-z][a-z0-9:_-]{0,63}$/;

/** 检查未知值是否为合法的运行状态（如 `'queued'`、`'running'`、`'cancelling'`）。 */
export function isActivityRunStatus(value: unknown): value is ActivityRunStatus {
  return typeof value === 'string' && ACTIVITY_RUN_STATUSES.has(value);
}

/** 检查未知值是否为合法的执行阶段（如 `'streaming'`、`'tool-running'`）。 */
export function isActivitySessionRunPhase(value: unknown): value is SessionRunPhase {
  return typeof value === 'string' && SESSION_RUN_PHASES.has(value);
}

/**
 * 按白名单正则（小写字母开头，仅含字母、数字、冒号、下划线或连字符，最长 64 字符）过滤权限动作名；
 * 合法值原样返回（如 `bash`、`network:web_search`），含路径或命令片段时返回 `undefined` 防止泄露。
 */
export function sanitizeActivityPermissionAction(action: string): string | undefined {
  return ACTIVITY_PERMISSION_ACTION.test(action) ? action : undefined;
}

/**
 * 从不可信输入中安全提取 `ActivitySummaryData`：
 * 过滤无效条目、按 `ACTIVITY_SUMMARY_MAX_ITEMS`（64 条）截断，并清洗权限动作名；
 * 输入结构不对时返回空列表。
 */
export function readActivitySummaryData(value: unknown): ActivitySummaryData {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    return { items: [], truncated: false };
  }
  const items: ActivitySummaryItem[] = [];
  for (const raw of value.items) {
    if (items.length >= ACTIVITY_SUMMARY_MAX_ITEMS) {
      break;
    }
    const item = readActivitySummaryItem(raw);
    if (item !== undefined) {
      items.push(item);
    }
  }
  return {
    items,
    truncated: value.truncated === true || value.items.length > items.length,
  };
}

/** 严格校验未知值是否为完整的 `ActivitySummaryData`（所有条目都必须合法且未被丢弃）。 */
export function isActivitySummaryData(value: unknown): value is ActivitySummaryData {
  const projected = readActivitySummaryData(value);
  return isRecord(value) && Array.isArray(value.items) && projected.items.length === value.items.length;
}

function readActivitySummaryItem(value: unknown): ActivitySummaryItem | undefined {
  if (!isRecord(value) || typeof value.sessionId !== 'string' || value.sessionId.length === 0) {
    return undefined;
  }
  const pendingPermission = value.pendingPermission === true;
  const runId = typeof value.runId === 'string' && value.runId.length > 0 ? value.runId : undefined;
  if (runId === undefined && !pendingPermission) {
    return undefined;
  }
  const item: ActivitySummaryItem = {
    sessionId: value.sessionId,
    pendingPermission,
  };
  if (runId !== undefined) {
    item.runId = runId;
  }
  if (isActivityRunStatus(value.status)) {
    item.status = value.status;
  }
  if (isActivitySessionRunPhase(value.phase)) {
    item.phase = value.phase;
  }
  if (pendingPermission && typeof value.permissionRequestId === 'string' && value.permissionRequestId.length > 0) {
    item.permissionRequestId = value.permissionRequestId;
  }
  if (pendingPermission && typeof value.permissionAction === 'string') {
    const action = sanitizeActivityPermissionAction(value.permissionAction);
    if (action !== undefined) {
      item.permissionAction = action;
    }
  }
  return item;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
