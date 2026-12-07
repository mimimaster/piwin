/**
 * 只读沙箱脚本模式（Codemode，ADR 0087）的资源上限、配置归一化与调用上下文定义。
 * 为 Host 内置工具 `piwin_codemode` 限定超时、QuickJS 堆内存、嵌套调用次数、并发数与输出长度的硬上限；
 * 缺失或越界的配置一律回退到默认值，不会放宽限制。
 */
/**
 * Default-enabled read-only Codemode config (ADR 0087).
 *
 * Explicit false is an operator rollback override. Omitted, malformed, or
 * out-of-range values use defaults without widening a limit past its hard cap.
 */

/** Codemode 在 Host 中注册的工具名。 */
export const CODEMODE_TOOL_NAME = 'piwin_codemode';

/** 单次脚本执行超时毫秒数的默认值（30 秒）与允许范围（1 ms ～ 120 秒，含嵌套工具耗时）。 */
export const CODEMODE_TIMEOUT_MS = { default: 30_000, min: 1, max: 120_000 } as const;
/** QuickJS 沙箱堆内存上限的默认值（64 MiB）与允许范围（1 MiB ～ 256 MiB）。 */
export const CODEMODE_MEMORY_LIMIT_BYTES = {
  default: 64 * 1024 * 1024,
  min: 1_048_576,
  max: 256 * 1024 * 1024,
} as const;
/** 单次脚本允许发起的嵌套 Host/MCP 工具调用总次数默认值（32）与允许范围（1 ～ 128）。 */
export const CODEMODE_MAX_CALLS = { default: 32, min: 1, max: 128 } as const;
/** 单次脚本同时在途执行的嵌套工具并发数默认值（4）与允许范围（1 ～ 8）。 */
export const CODEMODE_MAX_CONCURRENCY = { default: 4, min: 1, max: 8 } as const;
/** 返回给模型的脚本总输出字符数默认值（16,000）与允许范围（256 ～ 32,000）。 */
export const CODEMODE_MAX_OUTPUT_CHARS = { default: 16_000, min: 256, max: 32_000 } as const;
/** 单次脚本允许调用的只读 Host 工具数量默认值（32）与允许范围（1 ～ 64）。 */
export const CODEMODE_MAX_TOOLS = { default: 32, min: 1, max: 64 } as const;

/** Codemode 沙箱执行器的完整配置。 */
export type CodemodeConfig = {
  /** 默认开启；显式设为 `false` 可作为回滚开关，从会话中移除该工具。 */
  /** Enabled by default; explicit false removes the tool for operator rollback. */
  enabled: boolean;
  /** 单次脚本执行的超时上限（毫秒，包含嵌套工具耗时）。 */
  /** Hard deadline for one script, including nested tool time. */
  timeoutMs: number;
  /** QuickJS 堆内存上限（字节）；超出后在脚本内触发内存分配失败。 */
  /** QuickJS heap cap. Allocations beyond it fail inside the script. */
  memoryLimitBytes: number;
  /** 单次脚本最多可发起的嵌套 Host/MCP 工具调用次数。 */
  /** Nested Host/MCP calls one script may start. */
  maxCalls: number;
  /** 允许同时执行的嵌套工具调用最大并发数。 */
  /** Nested calls allowed to be in flight at once. */
  maxConcurrency: number;
  /** 返回给模型的脚本输出字符上限（嵌套调用的中间结果不直接计入此处）。 */
  /** Model-facing script output cap. Nested payloads are not copied here. */
  maxOutputChars: number;
  /** 单次脚本允许调用的只读 Host 工具数量上限（不含 `piwin_codemode` 自身）。 */
  /** Admitted read-only Host tools one script may call, excluding the toolbox shell. */
  maxTools: number;
};

/** `validateCodemodeConfig` 返回的单条校验问题。 */
export type CodemodeConfigIssue = {
  /** 出错字段的点分路径（如 `codemode.timeoutMs`）。 */
  path: string;
  /** 面向用户的错误说明（如 `timeoutMs must be an integer from 1 to 120000`）。 */
  message: string;
};

/**
 * 标识一次由只读脚本沙箱发起的嵌套工具调用。
 * `admittedToolNames` 必须由 Host 构造，模型入参不能指定或扩充该白名单。
 */
export type ScriptReadonlyInvocation = {
  kind: 'script-readonly';
  /** 触发该脚本执行的外层 `piwin_codemode` 工具调用 ID。 */
  parentToolCallId: string;
  /**
   * Host 为本次脚本调用构建的只读工具白名单（如 `['read', 'grep']`）；不在名单内的工具派发时一律拒绝。
   */
  /**
   * Host-built allowlist for this invocation. A model argument cannot supply
   * or widen it. Names outside the list are denied at dispatch.
   */
  admittedToolNames: readonly string[];
};

const LIMITS = {
  timeoutMs: CODEMODE_TIMEOUT_MS,
  memoryLimitBytes: CODEMODE_MEMORY_LIMIT_BYTES,
  maxCalls: CODEMODE_MAX_CALLS,
  maxConcurrency: CODEMODE_MAX_CONCURRENCY,
  maxOutputChars: CODEMODE_MAX_OUTPUT_CHARS,
  maxTools: CODEMODE_MAX_TOOLS,
} as const;

/** 返回默认的 Codemode 配置（默认开启，各项使用推荐上限）。 */
export function createDefaultCodemodeConfig(): CodemodeConfig {
  return {
    enabled: true,
    timeoutMs: CODEMODE_TIMEOUT_MS.default,
    memoryLimitBytes: CODEMODE_MEMORY_LIMIT_BYTES.default,
    maxCalls: CODEMODE_MAX_CALLS.default,
    maxConcurrency: CODEMODE_MAX_CONCURRENCY.default,
    maxOutputChars: CODEMODE_MAX_OUTPUT_CHARS.default,
    maxTools: CODEMODE_MAX_TOOLS.default,
  };
}

/**
 * 将未知输入整理为合法的 {@link CodemodeConfig}。
 * 缺失、非整数或超出 `[min, max]` 范围的字段均回退到默认值，绝不放宽上限。
 */
export function normalizeCodemodeConfig(value: unknown): CodemodeConfig {
  const defaults = createDefaultCodemodeConfig();
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return defaults;
  }
  const record = value as Record<string, unknown>;
  return {
    enabled: typeof record.enabled === 'boolean' ? record.enabled : defaults.enabled,
    timeoutMs: clampInteger(record.timeoutMs, LIMITS.timeoutMs, defaults.timeoutMs),
    memoryLimitBytes: clampInteger(
      record.memoryLimitBytes,
      LIMITS.memoryLimitBytes,
      defaults.memoryLimitBytes,
    ),
    maxCalls: clampInteger(record.maxCalls, LIMITS.maxCalls, defaults.maxCalls),
    maxConcurrency: clampInteger(
      record.maxConcurrency,
      LIMITS.maxConcurrency,
      defaults.maxConcurrency,
    ),
    maxOutputChars: clampInteger(
      record.maxOutputChars,
      LIMITS.maxOutputChars,
      defaults.maxOutputChars,
    ),
    maxTools: clampInteger(record.maxTools, LIMITS.maxTools, defaults.maxTools),
  };
}

/**
 * 校验用户配置的 Codemode 对象并返回所有非法字段问题（`undefined` 视为合法缺省，返回空数组）。
 * 用于配置加载告警与设置校验；实际运行仍由 {@link normalizeCodemodeConfig} 回退到安全默认值。
 */
/** Report unusable values; normalization uses defaults without widening limits. */
export function validateCodemodeConfig(value: unknown): CodemodeConfigIssue[] {
  if (value === undefined) {
    return [];
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return [{ path: 'codemode', message: 'codemode must be an object' }];
  }
  const record = value as Record<string, unknown>;
  const issues: CodemodeConfigIssue[] = [];
  if (record.enabled !== undefined && typeof record.enabled !== 'boolean') {
    issues.push({ path: 'codemode.enabled', message: 'enabled must be a boolean' });
  }
  for (const key of Object.keys(LIMITS) as Array<keyof typeof LIMITS>) {
    const raw = record[key];
    if (raw === undefined) {
      continue;
    }
    const bounds = LIMITS[key];
    if (!isSafeInteger(raw) || raw < bounds.min || raw > bounds.max) {
      issues.push({
        path: `codemode.${key}`,
        message: `${key} must be an integer from ${bounds.min} to ${bounds.max}`,
      });
    }
  }
  return issues;
}

function clampInteger(
  value: unknown,
  bounds: { readonly min: number; readonly max: number },
  fallback: number,
): number {
  if (!isSafeInteger(value) || value < bounds.min || value > bounds.max) {
    return fallback;
  }
  return value;
}

function isSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}
