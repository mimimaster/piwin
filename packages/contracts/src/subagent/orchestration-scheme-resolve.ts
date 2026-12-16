/**
 * 编排方案的运行时解析入口。
 *
 * 负责在新建会话时选定默认方案 ID（如 `reviewed-delivery` 或 `off`），
 * 并在每次发送消息前将 `schemeId` 展开为包含最终成员列表、profile 校验与并发上限的 `ResolvedOrchestrationScheme`。
 */
import { parseFusionExecutorSelection } from './fusion-executor-selection.js';
import { FUSION_SCHEME_ID, FUSION_SIDEKICK_ROLE } from './orchestration-scheme-fusion.js';
import { isThinkingLevel } from '../host/host.js';
import { listOrchestrationSchemes } from './orchestration-scheme-builtin.js';
import {
  isValidOrchestrationSchemeId,
  ORCHESTRATION_SCHEME_OFF_ID,
  OrchestrationSchemeError,
} from './orchestration-scheme-ids.js';
import {
  applyBuiltinMemberRecipe,
  expandInheritedMembers,
  knownIdSet,
  migrateSchemeMembers,
  resolveMembers,
} from './orchestration-scheme-members.js';
import type { ResolvedOrchestrationScheme } from './orchestration-scheme-resolved.js';
import type {
  OrchestrationScheme,
  OrchestrationSchemeConfigSlice,
  ResolveOrchestrationSchemeOptions,
} from './orchestration-scheme-types.js';

/**
 * 计算新建会话输入框默认应选中的编排方案 ID（如 `ultra-code` 或 `off`）。
 * 遇到未知、已删除、格式不合法或关闭状态时回退为 {@link ORCHESTRATION_SCHEME_OFF_ID}；
 * 内置方案即使未在设置中自定义也视为有效。
 */
/**
 * Scheme id for a new conversation's composer.
 * Unknown, deleted, and Off ids resolve to {@link ORCHESTRATION_SCHEME_OFF_ID}.
 * Builtins count even when Settings has no overlay for them.
 */
export function resolveNewSessionOrchestrationSchemeId(
  config: (OrchestrationSchemeConfigSlice & { defaultSchemeId?: string | undefined }) | undefined,
): string {
  const raw = config?.defaultSchemeId?.trim() ?? '';
  if (!raw || !isValidOrchestrationSchemeId(raw)) return ORCHESTRATION_SCHEME_OFF_ID;
  const known = listOrchestrationSchemes(config ?? {}).some((scheme) => scheme.id === raw);
  return known ? raw : ORCHESTRATION_SCHEME_OFF_ID;
}

/**
 * 按单次发送传入的 `schemeId` 解析完整编排方案。
 *
 * 处理规则：
 * - 缺省、空串或 `off` 返回 `undefined`，调用方跳过所有编排逻辑；
 * - 格式不合法（如含大写或下划线）、未知方案、缺失 profile 或 `systemPreamble` 为空时直接抛出 `OrchestrationSchemeError`，不静默降级为关闭；
 * - 自动兼容无 `members` 的 v1 方案，展开跨方案继承的成员并应用内置角色规则，并发与任务上限取方案值与全局值的较小值。
 */
/**
 * Resolve a per-send scheme id.
 *
 * - omit / empty / `off` → `undefined` (caller skips all scheme work)
 * - unknown id → throws OrchestrationSchemeError (never silent Off)
 * - migrates v1 schemes without members
 */
export function resolveOrchestrationScheme(
  config: OrchestrationSchemeConfigSlice,
  schemeId: string | undefined,
  options: ResolveOrchestrationSchemeOptions = {},
): ResolvedOrchestrationScheme | undefined {
  if (schemeId === undefined) return undefined;
  const selection = schemeId.trim();
  const sessionExecutorModel = parseFusionExecutorSelection(selection);
  const trimmed = sessionExecutorModel ? FUSION_SCHEME_ID : selection;
  if (!trimmed || trimmed === ORCHESTRATION_SCHEME_OFF_ID) return undefined;

  if (!isValidOrchestrationSchemeId(trimmed)) {
    throw new OrchestrationSchemeError(
      'invalid-scheme',
      `invalid orchestration scheme id "${trimmed}" (expected [a-z0-9-]+)`,
    );
  }

  const schemes = listOrchestrationSchemes(config);
  const scheme = schemes.find((item) => item.id === trimmed);
  if (!scheme) {
    throw new OrchestrationSchemeError(
      'unknown-scheme',
      `unknown orchestration scheme "${trimmed}"`,
    );
  }

  const baseMembers = expandInheritedMembers(trimmed, migrateSchemeMembers(scheme), schemes);
  const migratedMembers = sessionExecutorModel
    ? baseMembers.map((member) => member.role.trim() === FUSION_SIDEKICK_ROLE
        ? { ...member, model: sessionExecutorModel, fallback: 'none' as const } : member)
    : baseMembers;
  const members = applyBuiltinMemberRecipe(
    trimmed,
    resolveMembers(trimmed, migratedMembers, options),
    config.leadReviewLimit,
  );

  if (sessionExecutorModel) {
    const executor = members.find((member) => member.role === FUSION_SIDEKICK_ROLE);
    if (!executor?.available || executor.isolation !== 'worktree') {
      throw new OrchestrationSchemeError(
        'invalid-scheme',
        'Fusion executor is unavailable. Choose an enabled chat model and a worktree sidekick, or reset to the Fusion default.',
      );
    }
  }

  const defaultRoleRaw = scheme.defaultRole?.trim();
  const defaultRole =
    defaultRoleRaw && members.some((member) => member.role === defaultRoleRaw)
      ? defaultRoleRaw
      : members[0]!.role;

  const defaultMember = members.find((member) => member.role === defaultRole) ?? members[0]!;
  const defaultProfileId =
    defaultMember.profileId?.trim() || scheme.defaultProfileId?.trim() || 'explorer';

  const known = knownIdSet(options.knownProfileIds);
  if (known && defaultMember.profileId && !known.has(defaultMember.profileId)) {
    // Member already marked unavailable; scheme can still resolve for injection.
  } else if (known && scheme.defaultProfileId?.trim() && !scheme.members?.length) {
    const legacyProfile = scheme.defaultProfileId.trim();
    if (!known.has(legacyProfile)) {
      throw new OrchestrationSchemeError(
        'missing-profile',
        `orchestration scheme "${trimmed}" references unknown profile "${legacyProfile}"`,
      );
    }
  }

  if (scheme.allowedProfileIds) {
    for (const allowedId of scheme.allowedProfileIds) {
      if (known && !known.has(allowedId)) {
        throw new OrchestrationSchemeError(
          'missing-profile',
          `orchestration scheme "${trimmed}" allowlist references unknown profile "${allowedId}"`,
        );
      }
    }
  }

  const globalMaxConcurrency = options.globalMaxConcurrency ?? config.maxConcurrency ?? 4;
  const globalMaxTasksPerRun = options.globalMaxTasksPerRun ?? config.maxTasksPerRun ?? 8;
  const schemeConcurrency = scheme.maxConcurrency ?? globalMaxConcurrency;
  const schemeTasks = scheme.maxTasksPerRun ?? globalMaxTasksPerRun;

  const preamble = scheme.systemPreamble.trim();
  if (!preamble) {
    throw new OrchestrationSchemeError(
      'invalid-scheme',
      `orchestration scheme "${trimmed}" has empty systemPreamble`,
    );
  }

  // Attach migrated members onto scheme view for consumers that read scheme.members.
  const schemeWithMembers: OrchestrationScheme = {
    ...scheme,
    members: migratedMembers,
    defaultRole,
    defaultProfileId,
  };

  const resolved: ResolvedOrchestrationScheme = {
    schemeId: scheme.id,
    scheme: schemeWithMembers,
    defaultProfileId,
    defaultRole,
    members,
    exposeSpawnMetadata: scheme.exposeSpawnMetadata,
    maxConcurrency: Math.max(1, Math.min(schemeConcurrency, globalMaxConcurrency)),
    maxTasksPerRun: Math.max(1, Math.min(schemeTasks, globalMaxTasksPerRun)),
    // waitPolicy stays `await-all` for structured in-turn concurrency (start + wait), not fire-and-forget.
    waitPolicy: 'await-all',
    systemPreamble: sessionExecutorModel
      ? `${preamble}

The user pinned an executor model for this conversation. The Host selects it; do not choose a replacement or take over for unavailability. If an earlier candidate blocks switching executors, ask the user to resolve it first.`
      : preamble,
    ...(sessionExecutorModel ? { sessionExecutorModel } : {}),
  };
  if (scheme.maxSubagentThinkingLevel && isThinkingLevel(scheme.maxSubagentThinkingLevel)) {
    resolved.maxSubagentThinkingLevel = scheme.maxSubagentThinkingLevel;
  }
  return resolved;
}
