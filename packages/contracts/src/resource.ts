/**
 * 统一资源标识、目录扫描与会话启用策略（spec §8.3–8.5）。
 * 将 `skill`、`extension`、`prompt`、`instruction`、`context-file` 统一用规范化 ID 编址并处理同名覆盖，
 * 供设置页、扫描器、子代理配置和 Pi 适配器共用。
 *
 * Canonical resource identity + catalog contracts (spec §8.3–8.5).
 */

import type { SkillSource } from './skills.js';

/**
 * 可注入 Pi 会话的资源类别；每类对应一个或多个 Pi 加载根目录，通过目录层统一编址。
 *
 * Resource families that can be injected into a Pi session. Each family maps
 * to one or more Pi loader roots; the catalog unifies them under one ID.
 */
export type ResourceKind = 'skill' | 'extension' | 'prompt' | 'instruction' | 'context-file';

/** 资源发现来源：复用技能来源并扩展 `pi-native`（如 `~/.pi/agent` 原生目录）。 */
export type ResourceSource = SkillSource | 'pi-native';

/** 经 {@link normalizeResourceId} 规范化后的逻辑资源标识。 */
export type ResourceId = string;

/**
 * 规范化资源 ID（spec §8.3），保证同一资源在设置页、扫描器、子代理配置和 UI 中始终得到相同字符串。
 * 规则：去首尾空白并转小写，把 `[a-z0-9-]` 以外的字符折叠为单个 `-`，去掉首尾 `-`（如 `"My Skill v2!"` → `"my-skill-v2"`）；
 * 结果为空时抛出异常，防止写入无效 ID。
 *
 * Canonical, collision-safe resource ID normalization. Shared by Settings,
 * inventory scanners, subagent profiles, SDK/RPC blueprints, and UI so a
 * logical ID always maps to the same string everywhere (spec §8.3).
 *
 * Rules:
 * - trim; lowercase
 * - any run of characters outside `[a-z0-9-]` collapses to a single `-`
 * - leading/trailing `-` stripped
 * - empty result throws so callers never persist an unusable ID
 */
export function normalizeResourceId(value: string): ResourceId {
  const collapsed = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (collapsed.length === 0) {
    throw new Error(`Cannot normalize empty resource id from: ${JSON.stringify(value)}`);
  }
  return collapsed;
}

/**
 * 同名资源覆盖或重复 ID 的诊断记录（spec §8.4），标明生效方（winner）与被覆盖方（loser）的路径和来源。
 * Stable diagnostics for shadowing/precedence collisions (spec §8.4).
 */
export type ResourceShadowDiagnostic = {
  /** 冲突类型：`shadowed` 表示高优先级来源覆盖低优先级；`duplicate-id` 表示同层重复 ID。 */
  kind: 'shadowed' | 'duplicate-id';
  resourceKind: ResourceKind;
  resourceId: ResourceId;
  /** 胜出资源的本地路径。 */
  winnerPath: string;
  /** 胜出资源的来源。 */
  winnerSource: ResourceSource;
  /** 被遮蔽资源的本地路径。 */
  loserPath: string;
  /** 被遮蔽资源的来源。 */
  loserSource: ResourceSource;
};

/**
 * 尚未应用启用策略前的单个候选资源扫描记录。
 * One discovered resource candidate, before activation policy is applied.
 */
export type ResourceCatalogEntry = {
  resourceId: ResourceId;
  kind: ResourceKind;
  name: string;
  description?: string;
  path: string;
  source: ResourceSource;
  /** Host 可计算出的内容版本标识（如哈希或时间戳）。Immutable content identity when the Host can determine one. */
  contentRevision?: string;
  /** 拥有独立注册表的扫描器捕获的用户开关意图。User intent captured by scanners that own a separate registry. */
  configuredEnabled?: boolean;
  /** Pi 原生根目录标记（如 `~/.pi/agent`）；产品目录来源时为 undefined。Pi-native root marker (e.g. `~/.pi/agent`); undefined for product roots. */
  piNativeRoot?: string;
};

/** 带版本号的资源扫描目录（包含全部候选条目和同名冲突诊断）。 */
export type ResourceCatalog = {
  version: 1;
  entries: ResourceCatalogEntry[];
  diagnostics: ResourceShadowDiagnostic[];
};

/**
 * 单个资源在当前会话中的启用结果。
 * 区分用户在设置里配的开关（`configuredEnabled`）与经过项目信任、禁用列表和白名单过滤后的实际状态（`effectiveEnabled`）。
 *
 * Compiled per-session activation decision for a single resource. Separates
 * `configured` (user intent) from `effective` (what the Host will actually
 * pass to Pi after trust/disable/allowlist policy).
 */
export type ResourceActivation = {
  resourceId: ResourceId;
  kind: ResourceKind;
  name: string;
  description?: string;
  path: string;
  source: ResourceSource;
  /** 用户在设置中配置的开关状态。User-visible state from Settings. */
  configuredEnabled: boolean;
  /** 经信任、禁用列表与白名单计算后的实际生效状态。Host-resolved state after policy (trust, disabledIds, allowlist). */
  effectiveEnabled: boolean;
  /** 当资源未生效时的具体拦截原因（项目未受信任、显式禁用或不在白名单中）。 */
  blockedReason?: 'project-untrusted' | 'disabled' | 'not-allowed';
};

/**
 * 单个资源类别的会话筛选策略（spec §8.5），用于决定哪些资源进入生效清单，被拦截或被覆盖的不传给 Pi。
 *
 * Compiled per-session selection policy for one resource family (spec §8.5).
 * The manifest contains only active instances; blocked/shadowed entries stay
 * in the catalog/status API but are never passed to Pi.
 */
export type ResourceSelectionPolicy = {
  /** 无论来自哪个来源均强制禁用的逻辑资源 ID 列表。Logical IDs disabled regardless of source copy. */
  disabledIds: ResourceId[];
  /** 允许参与加载的来源集合（例如未受信任项目会排除 `project`）。Sources allowed to contribute instances (e.g. excludes 'project' when untrusted). */
  allowedSources: ResourceSource[];
  /** 非 null 时启用白名单模式，仅列表内的 ID 可生效（空数组表示全部禁止）。When non-null, only these IDs may be active (empty array = none allowed). */
  allowlistedIds: ResourceId[] | null;
};

/**
 * 会话级综合资源策略（spec §8.5），由设置与项目信任状态纯函数编译得出，适配器据此翻译为 Pi 加载器选项。
 *
 * Compiled per-session resource policy (spec §8.5). Resolved purely from
 * settings + trust inputs; adapters translate this to Pi loader options.
 */
export type ResourcePolicy = {
  skills: ResourceSelectionPolicy;
  extensions: ResourceSelectionPolicy;
  prompts: ResourceSelectionPolicy;
};
