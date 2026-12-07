/**
 * 结构化的智能体错误信息（AgentFailure）。
 * 错误文本仅用于界面展示，不作为错误分类依据；
 * 所有文本都会脱敏并截断，不包含 API Key、请求头或原始响应体。
 */
/**
 * Structured Agent failure. Prose is display detail, never classification
 * authority. API keys, request headers, and raw response bodies stay out.
 */

/** 失败来源层列表：模型供应商（`provider`）、传输层（`transport`）、协议层（`protocol`）、运行时（`runtime`）。 */
export const AGENT_FAILURE_ORIGINS = ['provider', 'transport', 'protocol', 'runtime'] as const;

/** 失败来源层类型。 */
export type AgentFailureOrigin = (typeof AGENT_FAILURE_ORIGINS)[number];

/** 稳定的失败错误码列表（如 `'provider-rate-limit'` 限流、`'context-limit-exceeded'` 上下文超限），供界面提示与重试判断使用。 */
export const AGENT_FAILURE_CODES = [
  'provider-authentication',
  'provider-quota',
  'provider-rate-limit',
  'provider-http-error',
  'provider-image-input-rejected',
  'provider-unavailable',
  'model-request-timeout',
  'model-stream-missing-finish',
  'model-stream-stalled',
  'context-limit-exceeded',
  'backend-worker-crash',
  'backend-protocol-error',
  'unknown-agent-failure',
] as const;

/** 智能体失败错误码类型。 */
export type AgentFailureCode = (typeof AGENT_FAILURE_CODES)[number];

/** `AgentFailure.message` 和 `AgentErrorEvent.message` 的最大保留长度（500 字符）。 */
export const AGENT_FAILURE_MESSAGE_MAX_CHARS = 500;
/** `AgentFailure.nativeName` 的最大保留长度（80 字符）。 */
export const AGENT_FAILURE_NATIVE_NAME_MAX_CHARS = 80;

/** 在 Host 与客户端之间传递的结构化失败信息。 */
export type AgentFailure = {
  /** 用于程序判断的失败错误码（如 `'provider-authentication'`、`'model-request-timeout'`）。 */
  code: AgentFailureCode;
  /** 失败发生的层级（如 `'provider'`、`'runtime'`）。 */
  origin: AgentFailureOrigin;
  /** 已脱敏并截断的展示文案。 */
  message: string;
  /** 该错误是否可以重试（如限流或超时通常为 true，鉴权失败为 false）。 */
  retriable: boolean;
  /** 可选的上游 HTTP 状态码（如 `429`、`503`）。 */
  httpStatus?: number;
  /** 可选的底层异常名称（如 `'AbortError'`，已脱敏并截断）。 */
  nativeName?: string;
};

const ORIGIN_SET: ReadonlySet<string> = new Set(AGENT_FAILURE_ORIGINS);
const CODE_SET: ReadonlySet<string> = new Set(AGENT_FAILURE_CODES);

const SECRET_FRAGMENT =
  /(?:sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._~+/-]+=*|api[_-]?key\s*[:=]\s*\S+)/gi;

/** 检查未知值是否为合法的失败来源层（如 `'provider'`、`'transport'`）。 */
export function isAgentFailureOrigin(value: unknown): value is AgentFailureOrigin {
  return typeof value === 'string' && ORIGIN_SET.has(value);
}

/** 检查未知值是否为合法的失败错误码（如 `'provider-quota'`）。 */
export function isAgentFailureCode(value: unknown): value is AgentFailureCode {
  return typeof value === 'string' && CODE_SET.has(value);
}

/** 将文本中的疑似密钥（`sk-*`、`Bearer ...`、`api_key=...`）替换为 `[redacted]`，并按 `maxChars` 截断。 */
export function boundAgentFailureText(value: string, maxChars: number): string {
  const redacted = value.replace(SECRET_FRAGMENT, '[redacted]');
  if (redacted.length <= maxChars) {
    return redacted;
  }
  return redacted.slice(0, maxChars);
}

/** 生成兜底的 `unknown-agent-failure` 失败对象（来源记为 `runtime`，消息会脱敏并截断）。 */
export function createUnknownAgentFailure(
  message: string,
  options?: { retriable?: boolean },
): AgentFailure {
  return {
    code: 'unknown-agent-failure',
    origin: 'runtime',
    message: boundAgentFailureText(message, AGENT_FAILURE_MESSAGE_MAX_CHARS),
    retriable: options?.retriable === true,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** 检查未知值是否符合 `AgentFailure` 的字段结构与类型。 */
export function isAgentFailure(value: unknown): value is AgentFailure {
  if (!isRecord(value)) {
    return false;
  }
  if (!isAgentFailureCode(value.code) || !isAgentFailureOrigin(value.origin)) {
    return false;
  }
  if (typeof value.message !== 'string' || typeof value.retriable !== 'boolean') {
    return false;
  }
  if (value.httpStatus !== undefined && typeof value.httpStatus !== 'number') {
    return false;
  }
  if (value.nativeName !== undefined && typeof value.nativeName !== 'string') {
    return false;
  }
  return true;
}

/** 对已有的 `AgentFailure` 做脱敏、截断和有限数值过滤；保留原 `code`，不凭空改成更细的错误码。 */
/** Bound and redact a known failure; never invent a more specific code. */
export function sanitizeAgentFailure(failure: AgentFailure): AgentFailure {
  const httpStatus =
    typeof failure.httpStatus === 'number' && Number.isFinite(failure.httpStatus)
      ? failure.httpStatus
      : undefined;
  const nativeName =
    typeof failure.nativeName === 'string' && failure.nativeName.length > 0
      ? boundAgentFailureText(failure.nativeName, AGENT_FAILURE_NATIVE_NAME_MAX_CHARS)
      : undefined;
  return {
    code: failure.code,
    origin: failure.origin,
    message: boundAgentFailureText(failure.message, AGENT_FAILURE_MESSAGE_MAX_CHARS),
    retriable: failure.retriable,
    ...(httpStatus === undefined ? {} : { httpStatus }),
    ...(nativeName === undefined ? {} : { nativeName }),
  };
}

/**
 * 兼容解码失败信息：若是合法的 `AgentFailure` 则清洗后返回；
 * 否则（如旧版事件缺少 `failure` 字段）统一归为 `unknown-agent-failure`，禁止调用方根据文案猜测错误码。
 */
/**
 * Compatibility decode. Legacy frames without a structured failure become
 * `unknown-agent-failure`. Callers must not guess a more specific code from prose.
 */
export function normalizeAgentFailure(value: unknown, fallbackMessage = ''): AgentFailure {
  if (isAgentFailure(value)) {
    return sanitizeAgentFailure(value);
  }
  return createUnknownAgentFailure(fallbackMessage);
}

/** 通过事件流下发的智能体错误事件（`type: 'error'`）。 */
export type AgentErrorEvent = {
  type: 'error';
  message: string;
  retriable?: boolean;
  runId?: string;
  failure?: AgentFailure;
};

/** 规范化 `AgentErrorEvent`：补齐 `failure` 和 `retriable` 字段，并对 `message` 做脱敏与截断。 */
export function normalizeAgentErrorEvent(event: AgentErrorEvent): AgentErrorEvent {
  const failure = normalizeAgentFailure(event.failure, event.message);
  return {
    type: 'error',
    message: boundAgentFailureText(event.message, AGENT_FAILURE_MESSAGE_MAX_CHARS),
    retriable: event.retriable ?? failure.retriable,
    failure,
    ...(event.runId === undefined ? {} : { runId: event.runId }),
  };
}
