/**
 * 编排方案在启动子代理（spawn）阶段的参数解析与角色查找。
 *
 * 当会话启用了编排方案时，按角色花名册解析最终生效的 profile、模型、思考等级上限、
 * 隔离模式（如 `worktree`、`readonly`）、汇报格式与内置交付策略，并在角色未知或不可用时给出降级指示。
 */
import type { ModelRef, ThinkingLevel } from '../host/host.js';
import type { SubagentIsolationMode } from './subagent.js';
import { canonicalizeOrchestrationRole } from './orchestration-scheme-builtin.js';
import { clampThinkingLevelToMax } from './orchestration-scheme-resolved.js';
import { migrateSchemeMembers } from './orchestration-scheme-members.js';
import type {
  ResolvedOrchestrationMember,
  ResolvedOrchestrationScheme,
} from './orchestration-scheme-resolved.js';
import type {
  OrchestrationMemberBehavior,
  OrchestrationMemberFallback,
  OrchestrationSchemeSettings,
} from './orchestration-scheme-types.js';

/** 将编排方案规则应用到单次子代理启动入参后的最终执行配置。 */
export type SchemeSpawnApplication = {
  role?: string;
  profileId?: string;
  model?: ModelRef;
  thinkingLevel?: ThinkingLevel;
  isolation?: SubagentIsolationMode;
  reportContract?: string;
  /** Host 针对该内置成员必须强制执行的交付行为（如锁定候选显式应用、常驻写入通道）。 */
  /** Builtin member delivery behavior the Host enforces for this spawn. */
  behavior?: OrchestrationMemberBehavior;
  /** 为 `true` 表示已清除或覆盖调用方自行传入的模型，防止绕过方案的模型配置。 */
  clearedModel: boolean;
  /** 为 `true` 表示最终 `profileId` 由方案指定或与调用方传入值不同。 */
  forcedProfile: boolean;
  /** 存在该字段时，Host 不启动子代理，直接向父代理返回对应的降级结果（如 `main` 退回父代理自行处理）。 */
  /** When set, Host should not spawn — return fallback tool result instead. */
  fallback?: {
    kind: OrchestrationMemberFallback;
    role: string;
    reason: string;
  };
};

/**
 * 将已解析的编排方案规则应用到子代理启动入参上。
 * 方案启用时优先按 `role`（先做历史别名归一化）查表决定 profile、模型、思考上限和隔离模式；
 * 若角色不存在或不可用，则返回 `fallback` 指示 Host 中止启动并通知父代理。
 */
/**
 * Soft-generic + role roster application for subagent spawn.
 * When scheme is active, prefer `role` → member resolution over free model picks.
 */
export function applySchemeToSubagentSpawnInput(
  resolved: ResolvedOrchestrationScheme | undefined,
  input: {
    role?: string;
    profileId?: string;
    model?: ModelRef | unknown;
    thinkingLevel?: ThinkingLevel;
  },
): SchemeSpawnApplication {
  if (!resolved) {
    const result: SchemeSpawnApplication = {
      clearedModel: false,
      forcedProfile: false,
    };
    if (input.role?.trim()) result.role = input.role.trim();
    if (input.profileId) result.profileId = input.profileId;
    if (input.thinkingLevel) result.thinkingLevel = input.thinkingLevel;
    return result;
  }

  const requestedRole = input.role?.trim();
  const role = canonicalizeOrchestrationRole(
    resolved.schemeId,
    requestedRole || resolved.defaultRole,
  );
  const member = resolved.members.find((item) => item.role === role);

  if (!member) {
    return {
      role,
      clearedModel: true,
      forcedProfile: true,
      fallback: {
        kind: 'main',
        role,
        reason: `unknown role "${role}" in scheme "${resolved.schemeId}"`,
      },
    };
  }

  if (!member.available) {
    const kind = member.fallback;
    return {
      role: member.role,
      ...(member.profileId ? { profileId: member.profileId } : {}),
      clearedModel: true,
      forcedProfile: true,
      fallback: {
        kind,
        role: member.role,
        reason: member.unavailableReason ?? 'member unavailable',
      },
    };
  }

  const thinkingCeiling =
    member.thinkingLevel !== undefined
      ? clampThinkingLevelToMax(member.thinkingLevel, resolved.maxSubagentThinkingLevel)
      : resolved.maxSubagentThinkingLevel;

  const thinkingLevel = resolved.exposeSpawnMetadata
    ? clampThinkingLevelToMax(input.thinkingLevel ?? member.thinkingLevel, thinkingCeiling)
    : clampThinkingLevelToMax(member.thinkingLevel ?? input.thinkingLevel, thinkingCeiling);

  const profileId =
    member.profileId ||
    (resolved.exposeSpawnMetadata ? input.profileId : undefined) ||
    resolved.defaultProfileId;

  const allowInputModel =
    resolved.exposeSpawnMetadata &&
    input.model &&
    typeof input.model === 'object' &&
    input.model !== null &&
    'providerId' in input.model &&
    'modelId' in input.model;

  const model: ModelRef | undefined = member.model
    ? member.model
    : allowInputModel
      ? (input.model as ModelRef)
      : undefined;

  return {
    role: member.role,
    ...(profileId ? { profileId } : {}),
    ...(model ? { model } : {}),
    ...(thinkingLevel !== undefined ? { thinkingLevel } : {}),
    ...(member.isolation ? { isolation: member.isolation } : {}),
    ...(member.reportContract ? { reportContract: member.reportContract } : {}),
    ...(member.behavior ? { behavior: member.behavior } : {}),
    clearedModel: !resolved.exposeSpawnMetadata || Boolean(member.model),
    forcedProfile: !input.profileId || input.profileId !== profileId,
  };
}

/**
 * 返回方案中“未固定专属模型（将继承主会话模型）”的默认角色名（如 `worker`），用于 UI 提示费用继承风险；
 * 若方案无成员或默认成员已显式固定模型，则返回 `undefined`。
 */
/**
 * Default roster role when the member has no pinned model (inherits composer).
 * Undefined when Off-equivalent, empty, or the default member already pins one.
 */
export function resolveUnpinnedOrchestrationDefaultRole(
  scheme: Pick<OrchestrationSchemeSettings, 'members' | 'defaultProfileId' | 'defaultRole' | 'id'>,
): string | undefined {
  const members = migrateSchemeMembers(scheme);
  const defaultRoleRaw = scheme.defaultRole?.trim();
  const defaultRole =
    defaultRoleRaw && members.some((member) => member.role === defaultRoleRaw)
      ? defaultRoleRaw
      : members[0]?.role;
  if (!defaultRole) return undefined;
  const member = members.find((item) => item.role === defaultRole);
  if (!member || member.model) return undefined;
  return defaultRole;
}

/** 在已解析的编排方案中按角色名查找成员（`role` 缺省或为空白时回退为 `resolved.defaultRole`）。 */
/** Look up a resolved member by role (Host helper). */
export function findResolvedSchemeMember(
  resolved: ResolvedOrchestrationScheme,
  role: string | undefined,
): ResolvedOrchestrationMember | undefined {
  const key = role?.trim() || resolved.defaultRole;
  return resolved.members.find((member) => member.role === key);
}
