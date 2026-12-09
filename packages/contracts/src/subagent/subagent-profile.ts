/**
 * 基于配置的 Subagent Profile 定义（CE-SUB-PROF）。
 * Profile 保存在 `PiwinConfig.subagents` 中（如 `explorer`、`implementer`），只引用已配置好的 `ModelRef`，不定义 Provider。
 * Host 合并内置 Profile 与用户覆盖项后，在创建子会话时冻结为 `SubagentRuntimeSnapshot`；
 * 之后改 Settings 只影响新创建的子会话，恢复旧会话仍按当时的快照运行。
 *
 * CE-SUB-PROF: Settings-backed subagent profile contracts.
 *
 * Profiles are user-authored recipes stored in `PiwinConfig.subagents`. They
 * never define providers/models; they only reference `ModelRef` values that
 * already exist in `PiwinConfig.providers`. The Host merges built-in profiles
 * with Settings overrides and resolves an immutable `SubagentRuntimeSnapshot`
 * at child creation time. Settings edits affect only future children; resume
 * uses the persisted snapshot.
 */

import type { ModelRef, ThinkingLevel } from '../host/host.js';
import type { SubagentIsolationMode } from './subagent.js';

/**
 * 写入 Settings 的子代理能力标签（如 `read`、`write`、`execute`、`browser`）。
 * 仅 `@piwin/agent-host` 负责把它们映射为具体的工具名；运行时权限引擎仍会逐次把关。
 *
 * Product-layer capability ids that cross the Settings boundary.
 *
 * Settings stores these ids; `@piwin/agent-host` is the only place that maps
 * them to concrete Pi/native/custom tool names. Permission evaluation remains
 * a runtime deny/ask/allow gate and is never replaced by this allowlist.
 */
export type SubagentCapability =
  'read' | 'write' | 'execute' | 'network' | 'mcp' | 'browser' | 'planning' | 'delegate';

/**
 * 所有合法的子代理能力标签列表，供配置校验与 Settings 下拉选项使用。
 * All valid capability ids, for validation/UI enumeration.
 */
export const SUBAGENT_CAPABILITIES: readonly SubagentCapability[] = [
  'read',
  'write',
  'execute',
  'network',
  'mcp',
  'browser',
  'planning',
  'delegate',
];

/**
 * 存放在 `~/.piwin/config.json` 中的单个自定义 Profile 配置（含模型、能力白名单、技能白名单与隔离模式）。
 * User-authored profile recipe persisted in `~/.piwin/config.json`.
 */
export type SubagentProfileSettings = {
  id: string;
  description: string;
  /**
   * Reference to a provider/model already configured in `PiwinConfig.providers`.
   * Omitted means inherit the parent/default configured model.
   */
  model?: ModelRef;
  thinkingLevel?: ThinkingLevel;
  /**
   * Product capability allowlist. The Host maps these to concrete tool ids;
   * the permission engine still evaluates each action at runtime.
   */
  capabilities?: SubagentCapability[];
  /**
   * Skill allowlist. Omitted means inherit globally enabled skills; present
   * means intersect with globally enabled skills.
   */
  skillIds?: string[];
  isolation: SubagentIsolationMode;
};

/**
 * 合并后的完整 Profile，附带来源标记（`builtin` 内置或 `settings` 用户覆盖）。
 * Resolved profile (builtin or settings) with origin metadata.
 */
export type SubagentProfile = SubagentProfileSettings & {
  source: 'builtin' | 'settings';
};

/**
 * 供 UI 下拉列表展示的内置 Profile 摘要（仅含 `id` 与 `description`，如 `explorer`、`reviewer`、`implementer`、`tester`）。
 * 完整的能力与隔离定义由 Host 持有，Settings 覆盖按 `id` 合并，避免前端依赖 `@piwin/agent-host`。
 *
 * Built-in profile metadata for UI display. The Host (`@piwin/agent-host`)
 * owns the full built-in definitions (capabilities, isolation); this list
 * only carries id + description so the UI can render a dropdown without
 * importing the host package. Settings overrides merge by id.
 */
export const BUILTIN_SUBAGENT_PROFILE_SUMMARIES: readonly {
  id: string;
  description: string;
}[] = [
  { id: 'explorer', description: 'Read-only codebase exploration, symbol discovery, and evidence gathering' },
  { id: 'reviewer', description: 'Read-only diff analysis, bug finding, and code review' },
  { id: 'implementer', description: 'Isolated code implementation with write and run permissions in a git worktree' },
  { id: 'tester', description: 'Isolated test suite execution and test fixture generation in a git worktree' },
];

/**
 * 调用方在 spawn/run/plan 入口传入的 Profile 选择参数。
 * 单次调用可临时覆盖 `model` 或 `thinkingLevel`，但绝不能放宽该 Profile 的能力、技能或隔离限制。
 *
 * Caller-side selection passed to spawn/run/plan surfaces. A per-call `model`
 * or `thinkingLevel` overrides the profile's value but cannot widen
 * capabilities, skills, or isolation.
 */
export type SubagentProfileSelector = {
  profileId?: string;
  model?: ModelRef;
  thinkingLevel?: ThinkingLevel;
};

/**
 * 子会话创建时冻结并随会话索引持久化的运行时快照（记录最终生效的模型、能力、隔离模式与工作目录）。
 * 恢复会话时直接按此快照重建，不重新读取最新的 Settings。
 *
 * Immutable effective recipe captured at child creation time and persisted
 * with the session index. Resume reconstructs the child from this snapshot
 * rather than re-resolving current Settings.
 */
export type SubagentRuntimeSnapshot = {
  profileId?: string;
  model?: ModelRef;
  thinkingLevel?: ThinkingLevel;
  capabilities?: SubagentCapability[];
  skillIds?: string[];
  isolation: SubagentIsolationMode;
  /** Resolved cwd (project root or worktree path) at child creation time. */
  workingDirectory: string;
};
