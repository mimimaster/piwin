/**
 * piwin 统一错误处理模块（Node 端与桌面端通用）。
 *
 * 提供跨 IPC 边界的错误分类（{@link PiwinErrorCategory}，如 `not-found`、`permission`）、
 * 可序列化错误视图（{@link PiwinErrorView}）、支持跨包 `instanceof` 的领域错误基类（{@link PiwinError}），
 * 以及统一的错误文本提取与用户取消判断函数。
 */
/**
 * Unified error handling contracts for piwin.
 *
 * Every layer (CLI, Desktop, host-runtime, agent-host) normalizes caught
 * values through {@link formatError} and maps structured errors to
 * user-facing messages via {@link toUserMessage}. Domain-specific Error
 * subclasses extend {@link PiwinError} to carry a stable `code` and optional
 * `cause` without each package reinventing the pattern.
 *
 * Design constraints:
 * - Contracts must stay leaf (no runtime deps on other @piwin/* packages).
 * - The module is importable from both Node (CLI/host) and browser (Desktop).
 * - `PiwinError` is a real class (not just a type) so `instanceof` works
 *   across package boundaries without symbol-based branding.
 */

/**
 * 跨 IPC 边界的通用错误分类（如 `config`、`permission`、`not-found`、`network`）。
 * 各领域包可在子类上携带更细的 `code`（如 `session-not-found`），由 Host 归入此分类集。
 */
/**
 * Stable, coarse-grained error categories that cross the IPC boundary.
 *
 * These are intentionally broader than domain-specific codes (e.g.
 * `ToolResultErrorCode`, `WalkthroughErrorCode`). Domain packages may
 * carry finer-grained codes on their own Error subclasses; the host
 * maps them to one of these categories when building a `HostResponse`.
 */
export type PiwinErrorCategory =
  | 'config'
  | 'permission'
  | 'not-found'
  | 'validation'
  | 'network'
  | 'timeout'
  | 'cancelled'
  | 'provider'
  | 'execution'
  | 'unknown';

/**
 * 可安全放进 IPC 响应或推送事件的结构化错误视图，剥离内部堆栈与敏感信息。
 */
/**
 * Structured error view that can be embedded in IPC responses or push
 * events without leaking internal stack traces or secrets.
 */
export type PiwinErrorView = {
  category: PiwinErrorCategory;
  message: string;
  /** Stable domain code when available (e.g. 'tool-disabled', 'session-not-found'). */
  code?: string;
  /** True when the caller may retry the same operation. */
  retryable?: boolean;
};

/**
 * 所有 piwin 领域错误的基类，携带稳定的 `code`（如 `'session-not-found'`）、`category` 与 `retryable` 标记，
 * 并显式设置原型链以确保跨包 `instanceof PiwinError` 生效。
 */
/**
 * Base class for all piwin domain errors.
 *
 * Subclasses set a stable `code` and optionally a `category`. The `message`
 * is safe for user display (no secrets, no raw provider bodies).
 *
 * @example
 * ```ts
 * class SessionNotFoundError extends PiwinError {
 *   constructor(sessionId: string) {
 *     super('session-not-found', `Session "${sessionId}" was not found.`, {
 *       category: 'not-found',
 *     });
 *   }
 * }
 * ```
 */
export class PiwinError extends Error {
  readonly code: string;
  readonly category: PiwinErrorCategory;
  readonly retryable: boolean;

  constructor(
    code: string,
    message: string,
    options?: {
      category?: PiwinErrorCategory;
      cause?: unknown;
      retryable?: boolean;
    },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = code;
    this.category = options?.category ?? 'unknown';
    this.retryable = options?.retryable ?? false;
    // Maintain proper prototype chain when transpiled to ES5
    Object.setPrototypeOf(this, new.target.prototype);
  }

  /**
   * 转换为可序列化的 {@link PiwinErrorView}，供 IPC 响应或推送事件传输。
   */
  /**
   * Convert to a serializable {@link PiwinErrorView} for IPC / push events.
   */
  toView(): PiwinErrorView {
    return {
      category: this.category,
      message: this.message,
      code: this.code,
      ...(this.retryable ? { retryable: true } : {}),
    };
  }
}

/**
 * 将任意捕获到的错误值（`PiwinError`、`Error`、字符串或未知对象）转为安全可读的文本；永不抛异常且不返回空串。
 */
/**
 * Normalize any caught value (Error, PiwinError, string, unknown) into a
 * safe user-facing message string.
 *
 * This replaces the ad-hoc `error instanceof Error ? error.message : String(error)`
 * pattern duplicated 140+ times across the codebase.
 *
 * - `PiwinError` → uses its `.message` (already curated for users)
 * - `Error` → uses `.message`, trimming if non-empty
 * - `string` → returned as-is (trimmed)
 * - everything else → `String(value)` with a fallback
 */
export function formatError(error: unknown): string {
  if (error instanceof PiwinError) {
    return error.message;
  }
  if (error instanceof Error) {
    const message = error.message.trim();
    if (message !== '') {
      return message;
    }
    // Fall back to the error name if message is empty
    return error.name !== 'Error' ? error.name : 'An unexpected error occurred.';
  }
  if (typeof error === 'string') {
    const trimmed = error.trim();
    return trimmed !== '' ? trimmed : 'An unexpected error occurred.';
  }
  if (error === null || error === undefined) {
    return 'An unexpected error occurred.';
  }
  try {
    const str = String(error);
    return str !== '' ? str : 'An unexpected error occurred.';
  } catch {
    return 'An unexpected error occurred.';
  }
}

/**
 * 从任意捕获值提取 {@link PiwinErrorView}；若为 `PiwinError` 则保留原有字段，否则归类为 `'unknown'` 并格式化消息。
 */
/**
 * Extract a {@link PiwinErrorView} from any caught value.
 *
 * When the value is a `PiwinError`, its structured fields are preserved.
 * For plain `Error` or other values, the category defaults to `'unknown'`
 * and the message is normalized via {@link formatError}.
 */
export function toErrorView(error: unknown): PiwinErrorView {
  if (error instanceof PiwinError) {
    return error.toView();
  }
  return {
    category: 'unknown',
    message: formatError(error),
  };
}

/**
 * 判断捕获到的错误是否属于用户主动取消或中止（如 `category === 'cancelled'`、`AbortError` 或消息含 aborted/cancelled），
 * 方便上层隐藏非故障类的错误弹窗。
 */
/**
 * True when the caught value represents a cancellation / abort rather than
 * a real failure. Useful for suppressing error UI on user-initiated cancels.
 */
export function isCancellation(error: unknown): boolean {
  if (error instanceof PiwinError) {
    return error.category === 'cancelled';
  }
  if (error instanceof Error) {
    return (
      error.name === 'AbortError' ||
      error.message.toLowerCase().includes('aborted') ||
      error.message.toLowerCase().includes('cancelled')
    );
  }
  if (typeof error === 'string') {
    const lower = error.toLowerCase();
    return lower.includes('aborted') || lower.includes('cancelled');
  }
  return false;
}

/**
 * 生成带命令名上下文前缀的 `HostResponse` 错误文本（如 `host command 'session/get' failed: ...`），统一 Host 与客户端的报错格式。
 */
/**
 * Build a `HostResponse`-compatible error string with a command context prefix.
 *
 * Used by the host serve dispatcher and desktop host-client to wrap caught
 * errors into the `HostResponse` `error` field.
 */
export function formatHostError(commandType: string, error: unknown): string {
  const message = formatError(error);
  return `host command '${commandType}' failed: ${message}`;
}
