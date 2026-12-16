/**
 * Desktop feature module availability resolution (ADR 0106).
 *
 * Both editions ship the same trusted, deferred UI. Only the connected
 * Host's effective modules (or legacy capabilities) decide what can mount.
 */
import {
  getFeatureModuleDescriptor,
  OFFICIAL_FEATURE_MODULE_IDS,
  type FeatureModuleId,
  type FeatureModuleSnapshot,
  type FeatureModuleState,
  type HostStatusData,
} from '@piwin/contracts';

/**
 * Determine whether an official optional module is available in the current
 * Desktop session using its Host’s effective features.
 *
 * Legacy Hosts without `hostStatus.modules` or explicit capability flags remain
 * permissive (`true`) so older Hosts keep working cleanly.
 */
export function isFeatureModuleAvailable(
  hostStatus: HostStatusData | null | undefined,
  moduleId: FeatureModuleId,
): boolean {
  if (!hostStatus) {
    return true;
  }

  if (hostStatus.modules) {
    return hostStatus.modules.effectiveModuleIds.includes(moduleId);
  }

  const caps = hostStatus.capabilities;
  if (!caps) {
    return true;
  }
  switch (moduleId) {
    case 'health':
      return caps.health !== false;
    case 'study':
      return caps.flashcardStudy !== false;
    case 'knowledge':
      return caps.knowledgeBases !== false;
    case 'creative':
      return caps.creative !== false;
    case 'browser':
      return caps.browser !== false;
    case 'personalization':
      return caps.personalization !== false;
    case 'automation':
      return caps.automation !== false;
    case 'agent-backends':
      return caps.agentBackends !== false;
  }
}

/** Return the set of currently available official optional modules. */
export function getAvailableFeatureModuleSet(
  hostStatus: HostStatusData | null | undefined,
): ReadonlySet<FeatureModuleId> {
  const available = new Set<FeatureModuleId>();
  for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
    if (isFeatureModuleAvailable(hostStatus, id)) {
      available.add(id);
    }
  }
  return available;
}

/** Lookup the Host-reported state for one official module (if present). */
export function getFeatureModuleState(
  hostStatus: HostStatusData | null | undefined,
  moduleId: FeatureModuleId,
): FeatureModuleState | undefined {
  return hostStatus?.modules?.modules.find((mod) => mod.id === moduleId);
}

/** Format human-readable status label for a module state. */
export function formatFeatureModuleStatusLabel(
  state: FeatureModuleState | undefined,
  locale: 'zh-CN' | 'en',
): string {
  const isZh = locale === 'zh-CN';
  if (!state) {
    return isZh ? '未启用' : 'Unavailable';
  }
  if (state.restartRequired) {
    return isZh ? '待重启生效' : 'Restart required';
  }
  if (state.effectiveEnabled) {
    return isZh ? '已启用' : 'Enabled';
  }
  if (!state.installed) {
    return isZh ? '未安装' : 'Not installed';
  }
  if (state.inactiveReasons.includes('runtime-load-failed')) {
    return isZh ? '载入失败，可重新安装' : 'Load failed; reinstall the package';
  }
  if (!state.compatible) {
    return isZh ? '不兼容' : 'Incompatible';
  }
  return isZh ? '已停用' : 'Disabled';
}

/** Resolve localized display name for an official module ID. */
export function getFeatureModuleDisplayName(
  moduleId: FeatureModuleId,
  locale: 'zh-CN' | 'en',
): string {
  const descriptor = getFeatureModuleDescriptor(moduleId);
  return locale === 'zh-CN' ? descriptor.displayNameZh : descriptor.displayName;
}

export type { FeatureModuleSnapshot, FeatureModuleState };
