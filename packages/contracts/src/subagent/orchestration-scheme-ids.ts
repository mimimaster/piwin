/**
 * 编排方案与角色的标识符规范、边界常量、校验函数及统一错误类型（如 `ultra-code`、`fusion`、`scout`）。
 *
 * 作为编排方案子系统的底层基础模块，被内置方案定义、设置迁移、解析与子代理派发共同引用，避免循环依赖。
 */
import type { OrchestrationLeadReviewLimit } from './orchestration-scheme-types.js';

/** 设置页允许配置的主代理自审规模阈值上下界（`maxFiles`: 1–50，`maxChangedLines`: 10–5000），防止手改配置关闭门禁或使其不可达。 */
/** Bounds Settings may set; the builtin default sits inside them. */
export const LEAD_REVIEW_LIMIT_BOUNDS = {
  maxFiles: { min: 1, max: 50 },
  maxChangedLines: { min: 10, max: 5000 },
} as const;

function clampWholeNumber(value: unknown, bounds: { min: number; max: number }): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return Math.min(bounds.max, Math.max(bounds.min, Math.round(value)));
}

/**
 * 将用户设置中的自审阈值覆写值安全合并到基础阈值上。
 * 缺失或非有限数字的字段沿用基础值，其余字段四舍五入并钳位到 {@link LEAD_REVIEW_LIMIT_BOUNDS} 内。
 */
/**
 * Merge a Settings override onto a base limit. A field that is missing or not
 * a finite number keeps the base value; the rest is rounded and clamped, so a
 * hand-edited config can neither disable the gate (0 / Infinity) nor make it
 * unreachable.
 */
export function normalizeLeadReviewLimit(
  base: OrchestrationLeadReviewLimit,
  override: Partial<OrchestrationLeadReviewLimit> | undefined,
): OrchestrationLeadReviewLimit {
  return {
    maxFiles: clampWholeNumber(override?.maxFiles, LEAD_REVIEW_LIMIT_BOUNDS.maxFiles) ?? base.maxFiles,
    maxChangedLines:
      clampWholeNumber(override?.maxChangedLines, LEAD_REVIEW_LIMIT_BOUNDS.maxChangedLines) ??
      base.maxChangedLines,
  };
}

/** 表示关闭编排方案的保留标识，不得作为自定义方案 ID 注册。 */
export const ORCHESTRATION_SCHEME_OFF_ID = 'off' as const;

/** 内置 Ultra Code 编排方案的稳定唯一标识。 */
export const ULTRA_CODE_SCHEME_ID = 'ultra-code' as const;

/** 内置 Ultra Code 方案的只读侦察角色名（不使用 `researcher`，将其保留给用户研究包）。 */
/** Builtin Ultra Code scout role. Not researcher — that name is reserved for user research packs. */
export const ULTRA_CODE_SCOUT_ROLE = 'scout' as const;

/** Ultra Code 更名前的历史角色名，仅在 `ultra-code` 方案下向后兼容映射到 `scout`。 */
/** Pre-rename Ultra Code role; aliased to scout only on scheme id ultra-code. */
export const LEGACY_ULTRA_CODE_SCOUT_ROLE = 'searcher';

/** 合法编排方案 ID 的格式约束：小写字母与数字组成的 kebab-case（如 `ultra-code`、`my-team-1`）。 */
/** Scheme ids are lowercase kebab tokens (builtins: ultra-code, reviewed-delivery, fusion, auto). */
export const ORCHESTRATION_SCHEME_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 合法成员角色 ID 的格式约束：以小写字母开头，允许小写字母、数字、连字符与下划线（如 `scout`、`code_reviewer`）。 */
/** Role ids: start with a letter; lowercase alnum, hyphen, underscore. */
export const ORCHESTRATION_ROLE_ID_PATTERN = /^[a-z][a-z0-9_-]*$/;

/** 校验字符串是否为合法的编排方案 ID（自动排除保留字 `off`）。 */
/** True when id matches the scheme id character set (excludes `off`). */
export function isValidOrchestrationSchemeId(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed === ORCHESTRATION_SCHEME_OFF_ID) return false;
  return ORCHESTRATION_SCHEME_ID_PATTERN.test(trimmed);
}

/** 校验字符串是否为合法的方案成员角色标识。 */
/** True when role is a valid member role token. */
export function isValidOrchestrationRoleId(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  return ORCHESTRATION_ROLE_ID_PATTERN.test(trimmed);
}

/** 编排方案解析与派发边界使用的稳定错误名称，便于 Host/RPC 跨边界识别。 */
/** Stable error name for unknown / invalid scheme ids on prompt. */
export const ORCHESTRATION_SCHEME_ERROR_NAME = 'OrchestrationSchemeError';

/**
 * 编排方案解析或角色派发失败时抛出的结构化错误。
 * 通过 `code` 区分未知方案（`unknown-scheme`）、非法配置（`invalid-scheme`）、缺失档案（`missing-profile`）与未知角色（`unknown-role`），不会静默降级为关闭。
 */
export class OrchestrationSchemeError extends Error {
  /** 结构化错误码，用于上层精准映射用户提示。 */
  readonly code: 'unknown-scheme' | 'invalid-scheme' | 'missing-profile' | 'unknown-role';

  constructor(
    code: OrchestrationSchemeError['code'],
    message: string,
  ) {
    super(message);
    this.name = ORCHESTRATION_SCHEME_ERROR_NAME;
    this.code = code;
  }
}
