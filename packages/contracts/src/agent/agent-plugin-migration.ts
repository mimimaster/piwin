/**
 * 外部智能体插件会话绑定的版本兼容性评估与迁移确认。
 * 用于判断已有会话绑定与当前已安装插件版本是否直接可用，还是需要用户确认迁移。
 */
import type { SessionBackendBinding } from './agent-backend.js';
import type { AgentPluginInstallation } from './agent-plugin.js';

/** 会话绑定相对当前已安装插件的就绪状态（`ready` 直接可用、`unavailable` 不可用、`migration-required` 需迁移）。 */
export type AgentPluginBindingReadiness =
  | { state: 'ready'; revision: string }
  | { state: 'unavailable'; reason: 'wrong-agent' | 'disabled' | 'legacy-declaration' }
  | { state: 'migration-required'; expectedRevision: string | null; targetRevision: string; compatible: boolean };

/** 用户确认会话绑定跨版本迁移的请求参数（通过 `expectedRevision` 防止并发或误迁移）。 */
export type AgentPluginMigrationConfirmation = {
  sessionId: string;
  /** `null` 明确表示迁移之前未记录版本号的旧绑定，而不是匹配任意版本。 */
  /** null explicitly confirms a previously unversioned binding, not any revision. */
  expectedRevision: string | null;
  targetRevision: string;
};

/**
 * 会话绑定可指向的已安装后端目标（统一的通用结构）。
 * 无论是扩展提供的会话后端，还是早期下载式适配器安装记录，都会转换成该结构参与评估。
 */
/**
 * The installed implementation a binding may resolve to.
 *
 * Neutral between registries: an extension-provided session backend and the
 * retired downloaded-adapter inventory both project onto this shape.
 */
export type AgentPluginBindingTarget = {
  agentId: string;
  revision: string;
  enabled: boolean;
  unversionedBindingCompatible: boolean;
  compatibleRevisions: readonly string[];
};

/** 将早期下载式适配器安装记录转换为 `AgentPluginBindingTarget`；v1 旧版清单统一视为不兼容。 */
/** Project a retired downloaded-adapter installation onto the neutral target. */
export function agentPluginBindingTargetFromInstallation(
  installation: AgentPluginInstallation,
): AgentPluginBindingTarget {
  return {
    agentId: installation.agentId,
    revision: installation.revision,
    enabled: installation.enabled,
    unversionedBindingCompatible:
      installation.manifest.schemaVersion === 2
        ? installation.manifest.unversionedBindingCompatible
        : false,
    compatibleRevisions:
      installation.manifest.schemaVersion === 2 ? installation.manifest.compatibleRevisions : [],
  };
}

/**
 * 纯函数评估会话绑定与目标插件版本是否可直接运行或需要迁移。
 * 评估不会修改原绑定；只有经 Host 显式迁移确认后才会更新绑定中的版本号。
 */
/** Assessment never mutates a binding. Only explicit Host confirmation may perform a migration. */
export function assessAgentPluginBinding(
  binding: SessionBackendBinding,
  target: AgentPluginBindingTarget,
): AgentPluginBindingReadiness {
  if (binding.agentId !== target.agentId) return { state: 'unavailable', reason: 'wrong-agent' };
  if (!target.enabled) return { state: 'unavailable', reason: 'disabled' };
  if (binding.pluginRevision === target.revision) return { state: 'ready', revision: target.revision };
  return {
    state: 'migration-required', expectedRevision: binding.pluginRevision ?? null, targetRevision: target.revision,
    compatible: binding.pluginRevision === undefined
      ? target.unversionedBindingCompatible
      : target.compatibleRevisions.includes(binding.pluginRevision),
  };
}
