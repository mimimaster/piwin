/**
 * 原生后端向用户发起结构化提问（如选项确认、参数填写）的 Host 推送、客户端回传类型与入口校验。
 * 全程以 Host 分配的 `requestId` 关联请求与回答，屏蔽底层插件帧 ID，同时限制字段白名单和 JSON 大小。
 */
/**
 * Host wire for bounded native backend user-input (request push + respond).
 *
 * Correlation authority stays on the Host request id. Plugin frame request ids
 * remain a bridge detail and are never a second source of truth for clients.
 */
import { AGENT_CLI_MAX_SESSION_ID_CHARS } from './agent-cli.js';
import {
  BACKEND_USER_INPUT_MAX_JSON_BYTES,
  parseBackendUserInputRequest,
  parseBackendUserInputResult,
  type BackendUserInputRequest,
  type BackendUserInputResult,
} from './backend-user-input.js';

/** Host 推给客户端的后端提问事件，前端收到后弹出问答表单。 */
export type BackendUserInputRequestPush = {
  type: 'session/backend-input-request';
  /** 所属会话 ID。 */
  sessionId: string;
  /** Host 分配的请求 ID，客户端提交回答时必须原样回传。 */
  requestId: string;
  /** 对应的后端运行时实例编号，用来过滤旧实例残留的过期请求。 */
  generationId: string;
  /** 已通过校验的问题表单内容（标题与问题列表）。 */
  request: BackendUserInputRequest;
  /** 可选的关联 Run ID。 */
  runId?: string;
};

/** Host 广播给所有客户端的提问结束事件（如任一端提交或取消后，通知其他端关闭弹窗）。 */
export type BackendUserInputSettledPush = {
  type: 'session/backend-input-settled';
  sessionId: string;
  requestId: string;
  generationId: string;
  /** Host 最终采纳的结果（用户取消，或各题答案列表）。 */
  result: BackendUserInputResult;
  runId?: string;
};

/** 客户端发给 Host 的用户作答命令。 */
export type BackendUserInputRespondCommand = {
  /** 可选的命令追踪 ID。 */
  id?: string;
  type: 'session/backend-input-respond';
  sessionId: string;
  requestId: string;
  generationId: string;
  result: BackendUserInputResult;
  runId?: string;
};

const RESPOND_KEYS = ['id', 'type', 'sessionId', 'requestId', 'generationId', 'result', 'runId'] as const;

const textEncoder = new TextEncoder();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function isBoundedId(value: unknown): value is string {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= AGENT_CLI_MAX_SESSION_ID_CHARS &&
    !value.includes('\0') &&
    !/[\r\n]/.test(value);
}

function jsonByteLength(value: unknown): number {
  try {
    return textEncoder.encode(JSON.stringify(value)).byteLength;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/**
 * `session/backend-input-respond` 命令的入口校验。
 * 检查字段白名单、各 ID 长度与非法字符，以及 `result` 的 JSON 大小和基本结构（`cancelled: true` 或 `answers` 数组）；
 * 答案内容与原问题是否匹配会在 Host 结算阶段再做完整校验。
 */
/**
 * Remote/command admission for `session/backend-input-respond`.
 * Result is re-validated against the Host-held original request at settle time.
 */
export function isBackendUserInputRespondCommand(value: unknown): value is BackendUserInputRespondCommand {
  if (!isRecord(value) || value.type !== 'session/backend-input-respond' || !hasOnlyKeys(value, RESPOND_KEYS)) {
    return false;
  }
  if (value.id !== undefined && !isBoundedId(value.id)) {
    return false;
  }
  if (!isBoundedId(value.sessionId) || !isBoundedId(value.requestId) || !isBoundedId(value.generationId)) {
    return false;
  }
  if (value.runId !== undefined && !isBoundedId(value.runId)) {
    return false;
  }
  if (!isRecord(value.result) || jsonByteLength(value.result) > BACKEND_USER_INPUT_MAX_JSON_BYTES) {
    return false;
  }
  // Shape-only gate: cancelled or answers array. Exact match uses the stored request.
  if (value.result.cancelled === true) {
    return Object.keys(value.result).length === 1;
  }
  return Array.isArray(value.result.answers);
}

/**
 * 严格解析 `session/backend-input-request` 推送消息并重建干净对象，不透传白名单以外的字段；校验失败返回 `undefined`。
 */
/** Parse a push body for tests and remote guards without trusting unknown keys. */
export function parseBackendUserInputRequestPush(value: unknown): BackendUserInputRequestPush | undefined {
  if (!isRecord(value) || value.type !== 'session/backend-input-request') {
    return undefined;
  }
  if (!isBoundedId(value.sessionId) || !isBoundedId(value.requestId) || !isBoundedId(value.generationId)) {
    return undefined;
  }
  if (value.runId !== undefined && !isBoundedId(value.runId)) {
    return undefined;
  }
  const request = parseBackendUserInputRequest(value.request);
  if (request === undefined) {
    return undefined;
  }
  return {
    type: 'session/backend-input-request',
    sessionId: value.sessionId,
    requestId: value.requestId,
    generationId: value.generationId,
    request,
    ...(value.runId !== undefined ? { runId: value.runId } : {}),
  };
}

/**
 * 结合 Host 保存的原始 `request` 严格解析 `session/backend-input-settled` 推送消息。
 * 校验各 ID 边界，并调用 `parseBackendUserInputResult` 核对答案与原问题是否匹配；不合法时返回 `undefined`。
 */
export function parseBackendUserInputSettledPush(
  value: unknown,
  request: BackendUserInputRequest,
): BackendUserInputSettledPush | undefined {
  if (!isRecord(value) || value.type !== 'session/backend-input-settled') {
    return undefined;
  }
  if (!isBoundedId(value.sessionId) || !isBoundedId(value.requestId) || !isBoundedId(value.generationId)) {
    return undefined;
  }
  if (value.runId !== undefined && !isBoundedId(value.runId)) {
    return undefined;
  }
  const result = parseBackendUserInputResult(value.result, request);
  if (result === undefined) {
    return undefined;
  }
  return {
    type: 'session/backend-input-settled',
    sessionId: value.sessionId,
    requestId: value.requestId,
    generationId: value.generationId,
    result,
    ...(value.runId !== undefined ? { runId: value.runId } : {}),
  };
}
