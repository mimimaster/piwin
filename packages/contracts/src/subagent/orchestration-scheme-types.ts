/**
 * 编排方案（Orchestration Scheme）核心类型定义，用于单次发送按需启用子代理协作。
 *
 * 编排方案打包主代理派发纪律、角色花名册（如 `scout`、`worker`、`reviewer`）和并发上限，本身不定义模型供应商。
 * 发送时省略或设为 `off` 即完全跳过编排逻辑；桌面端的默认方案仅预选新建会话的输入框，不自动注入规则。
 */
/**
 * ORCH: Orchestration Scheme type surface (per-send opt-in subagent orchestration).
 *
 * Spec: docs/specs/orchestration-scheme.md (v1 shell)
 * Enhancement: docs/specs/orchestration-scheme-v2-enhancement.md (members / role)
 *
 * Schemes package main-agent spawn discipline + role roster + concurrency
 * ceilings. They never define providers. Off / omit on a send means zero
 * scheme work. The Desktop default scheme only preselects the composer for a
 * new conversation; it does not inject discipline by itself.
 */

import type { ModelRef, ThinkingLevel } from '../host/host.js';
import type { SubagentIsolationMode } from './subagent.js';

/** 并行子代理的等待策略：`await-all` 等同轮全部完成，`fire-and-continue` 启动后立即继续。 */
/** Wait policy for orchestration schemes. */
export type OrchestrationWaitPolicy = 'await-all' | 'fire-and-continue';

/** 成员在启动前被判定不可用时的降级策略：`main` 退回父代理自行处理，`none` 直接报错或跳过。 */
/** Spawn-before unavailability handling for a scheme member. */
export type OrchestrationMemberFallback = 'main' | 'none';

/** 允许主代理（Lead）跳过独立审查员、自行批准候选变更的规模阈值（如最多 3 个文件、120 行改动）。 */
/** Size bound under which the Lead may approve a candidate without a reviewer. */
export type OrchestrationLeadReviewLimit = {
  /** 允许主代理自审的最大变更文件数。 */
  maxFiles: number;
  /** 允许主代理自审的最大变更行数。 */
  maxChangedLines: number;
};

/**
 * 由 Host 强制执行的内置成员交付策略。
 * 仅在解析阶段按 `(schemeId, role)` 从内置配方注入，用户设置与模型入参均无法伪造或覆盖。
 */
/**
 * Host-owned delivery behavior of a builtin member. Taken only from builtin
 * recipes (by scheme id + role) at resolve; Settings and models cannot set it.
 */
export type OrchestrationMemberBehavior = {
  /**
   * 常驻写入通道（Fusion sidekick 模式）：启用简报信封隔离、禁止嵌套启动子代理、
   * 强制候选+显式应用、授予主代理自审权，并在同一保留子会话上连续续跑。
   */
  /**
   * Persistent writer lane (Fusion sidekick semantics): brief envelope, no
   * nested delegate, candidate + explicit apply, Lead review authority, and
   * continuation of the same retained child.
   */
  lane?: 'persistent';
  /** 仅锁定为候选产出+显式应用模式，不启用常驻通道（如 Reviewed Delivery 的 `worker`）。 */
  /** Candidate + explicit apply without the lane (Reviewed Delivery worker). */
  deliveryLock?: 'candidate-explicit';
  /**
   * 超过该规模的候选变更必须交由独立 `reviewer` 审查，Host 会拒绝主代理自审；
   * 缺省表示主代理始终可自审（Fusion 默认行为）。
   */
  /**
   * Lane candidates larger than this need an independent reviewer; the Lead
   * review is refused. Omit = the Lead may always review (Fusion).
   */
  leadReviewLimit?: OrchestrationLeadReviewLimit;
  /**
   * 脱离父轮次生命周期：父轮次结束时不等待其完成，新用户消息打断当前轮次时也不自动取消，
   * 完成后异步回传报告块（如 Auto 的 `tester`）。
   */
  /**
   * Survives the parent run: not joined at settlement, not cancelled when a
   * new user message replaces the run. Result is delivered later.
   */
  detached?: boolean;
};

/** 跨方案角色引用，指向另一方案中的成员（如 `{ schemeId: 'ultra-code', role: 'scout' }`）以复用其模型、profile 与汇报格式。 */
/** Points a member at another scheme's member for model / profile / contract. */
export type OrchestrationMemberRef = {
  schemeId: string;
  role: string;
};

/**
 * 编排方案内的单个可调用角色定义（主代理在启动子代理时通过 `role` 指定）。
 * 必须填写 `description`，以便主代理根据花名册判断何时委派该角色。
 */
/**
 * One callable role inside a scheme (main agent points at `role`).
 * description is required so the main agent knows when to delegate (Claude-style).
 */
export type OrchestrationSchemeMember = {
  /** 主代理调用该角色时使用的标识，在同一方案内唯一（如 `scout`）。 */
  /** Main-agent call name, unique within the scheme (e.g. scout). */
  role: string;
  /** 委派场景说明，会注入模型可见的方案花名册。 */
  /** When to use this role — injected into the scheme roster. */
  description: string;
  /** 可选的全局 `SubagentProfile` 模板 ID。 */
  /** Optional global SubagentProfile template id. */
  profileId?: string;
  /** 成员固定使用的模型；缺省时依次继承 profile 模型与父会话模型。 */
  /** Pinned model; omit inherits profile then parent session model. */
  model?: ModelRef;
  thinkingLevel?: ThinkingLevel;
  isolation?: SubagentIsolationMode;
  /** 不可用时的默认降级策略（默认 `'main'`，退回父代理自行完成任务）。 */
  /** Default `main`: tell parent to do the work itself when spawn is impossible. */
  fallback?: OrchestrationMemberFallback;
  /**
   * 注入到子代理首条用户消息中的输出格式要求（如首行输出 `complete` / `blocked`）；留空则不注入。
   */
  /**
   * Scout return format injected into the child's first user message.
   * Empty/omit = no contract block. Ultra Code scout has a builtin default.
   */
  reportContract?: string;
  /**
   * 从其他方案成员单层继承 profile、model、thinking、isolation 和 reportContract（当前成员显式填写的字段优先）；
   * 不支持多级链式继承。
   */
  /**
   * Take profile / model / thinking / isolation / reportContract from another
   * scheme's member (after its Settings overlay). Fields set here win. One
   * level only: the target member may not inherit itself.
   */
  inheritFrom?: OrchestrationMemberRef;
  /** 仅由内置配方提供，从用户设置反序列化时会被忽略。 */
  /** Builtin recipes only; ignored when it comes from Settings. */
  behavior?: OrchestrationMemberBehavior;
};

/**
 * 持久化在用户设置中的编排方案配置（v2 使用 `members` 花名册，保留 `defaultProfileId` 以兼容 v1 迁移）。
 */
/**
 * Settings-backed orchestration scheme recipe.
 * v2: members[] is the roster; defaultProfileId remains for v1 migration.
 */
export type OrchestrationSchemeSettings = {
  id: string;
  name: string;
  description: string;
  /** 仅在选中该方案时注入的主代理编排纪律提示词。 */
  /**
   * Main-agent discipline (AGENTS.md analogue). Injected only when selected.
   */
  systemPreamble: string;
  /** 方案角色花名册；为空或缺失时在解析阶段从 `defaultProfileId` 自动迁移生成。 */
  /**
   * Scheme roster. Empty/missing is migrated from defaultProfileId at resolve.
   */
  members?: OrchestrationSchemeMember[];
  /** 调用方省略 `role` 时的默认角色名（如 `scout`），迁移后必须存在于 `members` 中。 */
  /**
   * Default role when spawn omits role (or soft-generic). Must exist in members
   * after migration.
   */
  defaultRole?: string;
  /** v1 兼容字段：无 `members` 时的默认 profile ID；新 UI 应优先使用 `defaultRole` + `members`。 */
  /**
   * v1 compatibility: default profile when members are absent.
   * Prefer defaultRole + members in new UI.
   */
  defaultProfileId?: string;
  /** v1 兼容字段：可选的允许 profile 白名单；v2 优先以 `members` 列表为准。 */
  /**
   * Optional allowlist of profile ids (v1). Prefer members for allow-set.
   */
  allowedProfileIds?: string[];
  /** 为 `false` 时隐藏自由启动所需的模型/思考等级元数据，由 Host 按角色花名册统一决定。 */
  /**
   * When false, hide model/thinking from free-form spawn; Host uses role/member.
   * Role remains the product call name.
   */
  exposeSpawnMetadata: boolean;
  maxConcurrency?: number;
  /** 单批次/活跃单任务的并发上限（如 8），不是父会话整轮的累计配额。 */
  /** Per-batch / active single-task ceiling; never a cumulative parent-turn quota. */
  maxTasksPerRun?: number;
  waitPolicy: OrchestrationWaitPolicy;
  maxSubagentThinkingLevel?: ThinkingLevel;
};

/** 带来源标记（`builtin` 内置或 `settings` 用户设置）的完整编排方案定义。 */
export type OrchestrationScheme = OrchestrationSchemeSettings & {
  source: 'builtin' | 'settings';
};

/**
 * 编排方案解析所需的最小配置片段，用于避免与完整 `PiwinConfig` 产生循环依赖。
 */
/**
 * Minimal config slice for scheme resolve (avoids contracts circular import
 * with full PiwinConfig).
 */
export type OrchestrationSchemeConfigSlice = {
  schemes?: OrchestrationSchemeSettings[] | undefined;
  maxConcurrency?: number | undefined;
  maxTasksPerRun?: number | undefined;
  /**
   * 设置中对主代理自审规模阈值的数值微调（策略本身仍仅限内置），
   * 解析时会经 {@link normalizeLeadReviewLimit} 做上下限校验。
   */
  /**
   * Settings override of the Lead review size bound (Auto sidekick). Behavior
   * itself stays builtin-only; this only tunes the number, and is validated
   * with {@link normalizeLeadReviewLimit} at resolve.
   */
  leadReviewLimit?: Partial<OrchestrationLeadReviewLimit> | undefined;
};

/** 调用 `resolveOrchestrationScheme` 时的运行时上限与已知 profile/模型集合。 */
export type ResolveOrchestrationSchemeOptions = {
  knownProfileIds?: ReadonlySet<string> | readonly string[] | undefined;
  globalMaxConcurrency?: number | undefined;
  globalMaxTasksPerRun?: number | undefined;
  /**
   * 可选的已配置模型键集合（格式 `"providerId::modelId"`，如 `"openai::gpt-5"`）；
   * 提供该集合时，引用未配置模型的成员会被标记为不可用。
   */
  /**
   * Optional set of "providerId::modelId" keys known to be configured.
   * When set, member.model not in the set marks the member unavailable.
   */
  knownModelKeys?: ReadonlySet<string> | readonly string[] | undefined;
};
