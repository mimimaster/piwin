/**
 * Settings section registry — single source of truth for section ids, nav
 * grouping, and label lookup. The settings shell nav and the shell-navigation
 * routes both read this table; adding a section means adding one row here
 * plus its page component.
 *
 * Section components: Basic (`general`) registers with the shell; Advanced
 * pages register through `ensureSettingsLazyLoaded()` (Chromium lazy_load).
 */
import type { ComponentType } from 'react';
import type { FeatureModuleId } from '@piwin/contracts';
import type { DesktopTranslator } from '../i18n/desktop-locale';

export type SettingsSectionId =
  | 'general'
  | 'connection'
  | 'notifications'
  | 'permissions'
  | 'models'
  | 'oauth'
  | 'system-prompts'
  | 'hooks'
  | 'subagents'
  | 'agent'
  | 'agent-backends'
  | 'artifact'
  | 'extensions'
  | 'web'
  | 'code-search'
  | 'knowledge'
  | 'session'
  | 'cold-storage'
  | 'usage'
  | 'archive';

/** Legacy settings deep links that now redirect to a canonical section. */
export const LEGACY_SETTINGS_REDIRECTS: Readonly<Record<string, SettingsSectionId>> = {
  // Alias redirects
  rules: 'extensions',
  agents: 'agent',
  'image-generation': 'models',

  // Consolidated sections into General
  appearance: 'general',
  shortcuts: 'general',
  pets: 'general',
  animations: 'general',

  // Host target, phone access, relay and proxy left General for their own page
  'phone-access': 'connection',
  'mobile-access': 'connection',
  'remote-access': 'connection',
  'remote-host': 'connection',
  proxy: 'connection',

  // Consolidated sections into Models
  vision: 'models',

  // Consolidated sections into Extensions
  skills: 'extensions',
  tools: 'extensions',
  plugins: 'extensions',
  prompts: 'extensions',
  modules: 'extensions',

  // Consolidated sections into Agent
  automation: 'agent',

  // Playground lives inside the Artifact section (render pane first).
  'artifact-playground': 'artifact',

  // Consolidated sections into Session
  runtime: 'session',
} as const;

export type LegacySettingsSectionId = keyof typeof LEGACY_SETTINGS_REDIRECTS;

export type SettingsGroupId = 'application' | 'agent' | 'integrations' | 'system';

export type SettingsSectionMeta = {
  id: SettingsSectionId;
  group: SettingsGroupId;
  /** Key into translator.settings.nav — not always equal to the section id. */
  labelKey: keyof DesktopTranslator['settings']['nav'];
  beta?: boolean;
  /** Registered and deep-linkable, but omitted from the settings sidebar. */
  hidden?: boolean;
  /** ADR 0106: optional official feature module required to show this section. */
  requiredModule?: FeatureModuleId;
};

/** Nav order within each group follows array order. */
export const SETTINGS_SECTIONS: readonly SettingsSectionMeta[] = [
  { id: 'general', group: 'application', labelKey: 'general' },
  { id: 'connection', group: 'application', labelKey: 'connection' },
  { id: 'notifications', group: 'application', labelKey: 'notifications' },
  { id: 'permissions', group: 'application', labelKey: 'permissions' },
  { id: 'models', group: 'agent', labelKey: 'models' },
  { id: 'oauth', group: 'agent', labelKey: 'oauth' },
  { id: 'system-prompts', group: 'agent', labelKey: 'systemPrompts' },
  { id: 'hooks', group: 'agent', labelKey: 'hooks', requiredModule: 'automation' },
  { id: 'subagents', group: 'agent', labelKey: 'subagents' },
  { id: 'agent-backends', group: 'agent', labelKey: 'agentBackends', requiredModule: 'agent-backends' },
  { id: 'agent', group: 'agent', labelKey: 'agent', hidden: true },
  { id: 'artifact', group: 'agent', labelKey: 'artifact' },
  { id: 'extensions', group: 'integrations', labelKey: 'extensions' },
  { id: 'web', group: 'integrations', labelKey: 'web' },
  { id: 'code-search', group: 'integrations', labelKey: 'codeSearch' },
  { id: 'knowledge', group: 'integrations', labelKey: 'knowledge', requiredModule: 'knowledge' },
  { id: 'session', group: 'system', labelKey: 'session' },
  { id: 'cold-storage', group: 'system', labelKey: 'coldStorage' },
  { id: 'usage', group: 'system', labelKey: 'usage' },
  { id: 'archive', group: 'system', labelKey: 'archive' },
] as const;

/** Group display order for the settings nav. */
export const SETTINGS_GROUPS: readonly {
  id: SettingsGroupId;
  labelKey: keyof Pick<
    DesktopTranslator['settings'],
    'application' | 'agent' | 'integrations' | 'system'
  >;
}[] = [
  { id: 'application', labelKey: 'application' },
  { id: 'agent', labelKey: 'agent' },
  { id: 'integrations', labelKey: 'integrations' },
  { id: 'system', labelKey: 'system' },
] as const;

export function isSettingsSectionId(value: string): value is SettingsSectionId {
  return SETTINGS_SECTIONS.some((section) => section.id === value);
}

export function isLegacySettingsSectionId(value: string): value is LegacySettingsSectionId {
  return Object.prototype.hasOwnProperty.call(LEGACY_SETTINGS_REDIRECTS, value);
}

/** Resolve legacy deep links (e.g. `rules`, `agents`) to their canonical section. */
export function normalizeSettingsSection(value: string): SettingsSectionId {
  const redirect = LEGACY_SETTINGS_REDIRECTS[value];
  if (redirect) {
    return redirect;
  }
  if (isSettingsSectionId(value)) {
    return value;
  }
  return 'general';
}

export function sectionsForGroup(group: SettingsGroupId): SettingsSectionMeta[] {
  return SETTINGS_SECTIONS.filter((section) => section.group === group);
}

/** Sidebar entries. Hidden or module-gated sections stay registered for deep links. */
export function visibleSettingsSections(
  availableModules?: ReadonlySet<FeatureModuleId>,
): SettingsSectionMeta[] {
  return SETTINGS_SECTIONS.filter((section) => {
    if (section.hidden === true) return false;
    if (
      section.requiredModule !== undefined &&
      availableModules !== undefined &&
      !availableModules.has(section.requiredModule)
    ) {
      return false;
    }
    return true;
  });
}

/**
 * Section page components, registered per migration wave. Pages read their
 * dependencies via useSettings() — no props are passed through the registry.
 */
export type SettingsSectionComponent = ComponentType;

const sectionComponents = new Map<SettingsSectionId, SettingsSectionComponent>();

export function registerSettingsSection(
  id: SettingsSectionId,
  component: SettingsSectionComponent,
): void {
  sectionComponents.set(id, component);
}

export function getSettingsSection(id: SettingsSectionId): SettingsSectionComponent | undefined {
  return sectionComponents.get(id);
}
