/**
 * 会话运行时状态、内存驻留状态、设置过期域及重载命令定义（spec §12 / ADR 0040）。
 *
 * 用于在 Host 与客户端之间同步单个会话的底层 Agent 运行实例信息、
 * 内存驻留与回收原因、哪些设置变更后需要重建运行时，以及立即生效的安全限制。
 *
 * Session runtime status + reload contracts (spec §12).
 */

import type { ImmediateCapabilityRestriction, SettingsDomain } from '../config/settings.js';
import type { SessionPauseCheckpoint } from './session-pause.js';
import type { ExtensionSetRevision } from '../extensions/extensions.js';

/**
 * 单个会话的运行时兼容状态（spec §12.2）：如 `lazy-shell` 仅加载壳层、`live` 正常运行、`stale` 配置已过期、`rebuilding` 重建中。
 *
 * Live vs product-shell runtime state for one product session (spec §12.2).
 */
export type SessionRuntimeState =
  'none' | 'lazy-shell' | 'live' | 'stale' | 'rebuilding' | 'failed';

/**
 * Host 管理的单会话内存驻留状态（ADR 0040 §2）：如 `cold` 未启动、`resident-idle` 内存空闲、`resident-busy` 执行中。
 *
 * 驻留状态与设置是否过期相互独立：`state` 表示在线/过期/重建状态，
 * `residency` 专门描述运行时是否已加载到内存及忙闲情况；客户端不得通过设置过期来推断驻留状态。
 *
 * Host-owned residency state for one product session (ADR 0040 §2).
 *
 * Residency is orthogonal to Settings staleness: `state` continues to
 * describe the lazy-shell/live/stale/rebuilding compatibility projection,
 * while `residency` describes whether a runtime is materialized and how it
 * is being used. Clients must not infer residency from Settings staleness.
 */
export type SessionRuntimeResidency =
  'cold' | 'activating' | 'resident-idle' | 'resident-busy' | 'suspending';

/**
 * 运行时被挂起或回收为冷态的原因（ADR 0040 §2/§4、ADR 0055），如 `idle-ttl` 空闲超时、`memory-pressure` 内存紧张、`manual` 手动释放。
 *
 * Stable reasons a runtime was suspended (ADR 0040 §2/§4).
 */
export type SessionRuntimeEvictionReason =
  | 'idle-ttl'
  | 'max-idle'
  | 'max-resident'
  | 'memory-pressure'
  | 'manual'
  | 'host-dispose'
  /**
   * 活跃分支已切换，原回放上下文失效，需回收并重建（ADR 0055）。
   *
   * ADR 0055: the active branch changed; the replayed context is stale.
   */
  | 'branch-switch';

/** 单个会话的完整运行时状态快照，供客户端展示当前实例、过期设置项、扩展部署进度与暂停检查点。 */
export type SessionRuntimeStatus = {
  sessionId: string;
  state: SessionRuntimeState;
  /**
   * 运行时内存驻留状态（ADR 0040）；旧版 Host 可能省略。
   *
   * ADR 0040: optional residency projection. Absent for legacy hosts.
   */
  residency?: SessionRuntimeResidency;
  /**
   * 最近一次被回收为冷态的原因（ADR 0040）。
   *
   * ADR 0040: last eviction reason when the runtime became cold.
   */
  lastEvictionReason?: SessionRuntimeEvictionReason;
  /** 当前活跃运行实例的唯一标识。 */
  generationId?: string;
  /** 当前运行实例加载的设置版本号。 */
  settingsRevision?: string;
  /**
   * 当前活跃实例已加载的精确扩展集合版本。
   *
   * Exact extension revision set loaded by the active generation.
   */
  loadedExtensionSetRevision?: ExtensionSetRevision;
  /**
   * 待生效扩展部署的目标扩展集合版本。
   *
   * Exact extension revision set targeted by a pending deployment.
   */
  targetExtensionSetRevision?: ExtensionSetRevision;
  /**
   * 正在变更该会话扩展集合的 Host 部署任务 ID。
   *
   * Host deployment currently changing this session's extension set.
   */
  pendingExtensionDeploymentId?: string;
  /**
   * 无法确认旧运行实例的资源是否已完全清理，提示需要重启以彻底释放。
   *
   * Old generation cleanup could not be proven complete.
   */
  restartRequired?: boolean;
  /**
   * 最新已保存、等待该运行实例追平的目标设置版本号。
   *
   * Latest committed Settings revision awaiting this generation.
   */
  desiredSettingsRevision?: string;
  capabilitySnapshotId?: string;
  /** 已变更且需要重建运行时才能生效的设置域（如 `providers`、`skills`）。 */
  staleDomains: SettingsDomain[];
  /**
   * 已触发即时能力收紧（无需等待重建即生效）的设置域列表。
   *
   * Exact domains with an immediate capability restriction in effect.
   */
  immediateTighteningDomains?: SettingsDomain[];
  /**
   * 在旧运行实例排空期间被立即阻断的具体能力限制列表。
   *
   * Exact capabilities blocked while the old generation drains.
   */
  immediateRestrictions?: ImmediateCapabilityRestriction[];
  /** 运行时上下文重建方式：复用原生在线状态或从产品历史回放。 */
  reconstructionMode?: 'native-live' | 'product-history';
  /** 候选新运行实例在热切换过程中的构建阶段。 */
  candidateState?: 'compiling' | 'creating-backend' | 'rebuilding' | 'active' | 'failed';
  candidateError?: string;
  /**
   * 当前活跃的可续跑暂停检查点（仅在会话没有前台实时运行时存在）。
   *
   * Active resumable checkpoint, when the session has no live foreground run.
   */
  pauseCheckpoint?: SessionPauseCheckpoint;
};

/**
 * 修改后必须创建新 Agent 运行实例才能生效的设置域（spec §12.3），如 `providers`、`skills`、`permissions`、`network`。
 * 其余域（如外观、产物预览、视觉委派参数、媒体保存上限等）只需更新门控或无需重载。
 *
 * Domains whose changes require a new Agent Runtime generation (spec §12.3).
 * Everything else (appearance, artifact preview, vision delegation params,
 * media-save caps, automation execution, dynamic service health) only needs a
 * gate update or no action at all.
 */
export const RUNTIME_STALE_DOMAINS: ReadonlySet<SettingsDomain> = new Set<SettingsDomain>([
  'hostMode',
  'agentMock',
  'providers',
  'defaultProviderId',
  'defaultModelId',
  'compaction',
  'web',
  'codeSearch',
  'skills',
  'extensions',
  'prompts',
  'systemPrompts',
  'process',
  'notes',
  'flashcards',
  'knowledge',
  'permissions',
  'subagents',
  'codemode',
  // Agent workers inherit proxy variables at spawn; a new generation picks up a changed proxy.
  'network',
]);

/**
 * 在新运行实例替换完成前就会立即收紧安全限制的设置域（如 `permissions`、`web`、`process`）。
 *
 * Domains that tighten safety immediately even before runtime replacement.
 */
export const IMMEDIATE_TIGHTENING_DOMAINS: ReadonlySet<SettingsDomain> = new Set<SettingsDomain>([
  'permissions',
  'web',
  'process',
  'notes',
  'flashcards',
  'knowledge',
  'subagents',
]);

/** 判断指定设置域的变更是否会使当前 Agent 运行实例过期（需重建生效）。 */
export function isRuntimeStaleDomain(domain: SettingsDomain): boolean {
  return RUNTIME_STALE_DOMAINS.has(domain);
}

/** 判断指定设置域的变更是否需要立即应用安全能力收紧。 */
export function isImmediateTighteningDomain(domain: SettingsDomain): boolean {
  return IMMEDIATE_TIGHTENING_DOMAINS.has(domain);
}

/**
 * 请求重载指定会话运行时的命令（spec §12.6），支持立即重载（`now`）或在当前回合结束后重载（`after-current-run`）。
 *
 * Contracts-first reload command (spec §12.6).
 */
export type SessionReloadRuntimeCommand = {
  type: 'session/reload-runtime';
  sessionId: string;
  /**
   * @deprecated 请改用 Host 侧维护的目标设置版本号与实例 CAS 校验。
   * Use the Host-owned desired revision and generation CAS.
   */
  expectedSettingsRevision: string;
  when: 'now' | 'after-current-run';
};
