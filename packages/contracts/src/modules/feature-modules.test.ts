import { describe, expect, it } from 'vitest';
import {
  buildSettingsDomainMutations,
  createDefaultFeatureModulesConfig,
  getFeatureModuleDescriptor,
  getFeatureModuleForBundledExtension,
  getFeatureModuleForBundledSkill,
  getFeatureModuleForDesktopRoute,
  getFeatureModuleForStandaloneExtension,
  getFeatureModuleForTool,
  getFeatureModuleForToolboxFamily,
  getPreinstallManifest,
  getRequiredFeatureModulesForCommand,
  isFeatureModuleId,
  isOptionalFeatureModuleId,
  isPiwinEdition,
  normalizeFeatureModulesConfig,
  OFFICIAL_FEATURE_MODULE_CATALOG,
  OFFICIAL_FEATURE_MODULE_IDS,
  OFFICIAL_PREINSTALL_MANIFESTS,
  PIWIN_FEATURE_MODULE_API_VERSION,
  SETTINGS_DOMAINS,
  type HostCommand,
  type HostPush,
  type ModuleNotInstalledProblem,
  type ModuleUnavailableProblem,
  type PiwinConfig,
} from '../index.js';

describe('official feature modules contract (ADR 0106)', () => {
  it('defines seven optional modules plus the native Browser ID and two shared-kernel manifests', () => {
    expect(PIWIN_FEATURE_MODULE_API_VERSION).toBe(1);
    expect(OFFICIAL_FEATURE_MODULE_IDS).toEqual([
      'health',
      'study',
      'knowledge',
      'creative',
      'browser',
      'personalization',
      'automation',
      'agent-backends',
    ]);
    expect(OFFICIAL_PREINSTALL_MANIFESTS.standard.preinstalledModules).toEqual(['browser']);
    expect(OFFICIAL_PREINSTALL_MANIFESTS.full.preinstalledModules).toEqual(
      OFFICIAL_FEATURE_MODULE_IDS,
    );
    expect(getPreinstallManifest('standard').edition).toBe('standard');
    expect(getPreinstallManifest('full').edition).toBe('full');
  });

  it('validates module IDs and editions with type guards', () => {
    for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
      expect(isFeatureModuleId(id)).toBe(true);
      expect(isOptionalFeatureModuleId(id)).toBe(id !== 'browser');
      expect(getFeatureModuleDescriptor(id).id).toBe(id);
      expect(OFFICIAL_FEATURE_MODULE_CATALOG[id].preservesUserData).toBe(true);
    }
    expect(isFeatureModuleId('core')).toBe(false);
    expect(isFeatureModuleId('orchestration')).toBe(false);
    expect(isFeatureModuleId('remote')).toBe(false);
    expect(isFeatureModuleId(null)).toBe(false);

    expect(isPiwinEdition('standard')).toBe(true);
    expect(isPiwinEdition('full')).toBe(true);
    expect(isPiwinEdition('lite')).toBe(false);
  });

  it('keeps Core, Fusion orchestration, mobile/relay remote access, and media vault outside optional modules', () => {
    const coreCommands = [
      'host/status',
      'modules/list',
      'modules/set-enabled',
      'session/create',
      'session/prompt',
      'plan/create',
      'subagent/start',
      'host/pairing-create',
      'host/remote-access-status',
      'media/save',
      'media/read',
      'theme/list',
      'theme/get-active',
      'theme/set-active',
      'extensions/list',
      'job/list',
    ];
    for (const cmd of coreCommands) {
      expect(getRequiredFeatureModulesForCommand(cmd)).toEqual([]);
    }

    const coreTools = [
      'web_search',
      'web_fetch',
      'code_search',
      'piwin_subagent_start',
      'piwin_scheme_playbook',
    ];
    for (const tool of coreTools) {
      expect(getFeatureModuleForTool(tool)).toBeUndefined();
    }
  });

  it('maps each optional module commands, tools, skills, extensions, and cross-module doccards accurately', () => {
    expect(getRequiredFeatureModulesForCommand('health/status')).toEqual(['health']);
    expect(getRequiredFeatureModulesForCommand('flashcards/study/start')).toEqual(['study']);
    expect(getRequiredFeatureModulesForCommand('knowledge/bases/list')).toEqual(['knowledge']);
    expect(getRequiredFeatureModulesForCommand('knowledge/collections/list')).toEqual([
      'knowledge',
    ]);
    expect(getRequiredFeatureModulesForCommand('doccards/generate')).toEqual([
      'knowledge',
      'study',
    ]);
    expect(getRequiredFeatureModulesForCommand('media/list')).toEqual(['creative']);
    expect(getRequiredFeatureModulesForCommand('browser/navigate')).toEqual(['browser']);
    expect(getRequiredFeatureModulesForCommand('pet/list')).toEqual(['personalization']);
    expect(getRequiredFeatureModulesForCommand('theme/install-local')).toEqual([
      'personalization',
    ]);
    expect(getRequiredFeatureModulesForCommand('cron/list')).toEqual(['automation']);
    expect(getRequiredFeatureModulesForCommand('agents/cli-open')).toEqual(['agent-backends']);

    expect(getFeatureModuleForTool('health_read_context')).toBe('health');
    expect(getFeatureModuleForTool('flashcard_create')).toBe('study');
    expect(getFeatureModuleForTool('study_space')).toBe('study');
    expect(getFeatureModuleForTool('knowledge_search')).toBe('knowledge');
    expect(getFeatureModuleForTool('note_write')).toBe('knowledge');
    expect(getFeatureModuleForTool('image_gen')).toBe('creative');
    expect(getFeatureModuleForTool('video_gen')).toBe('creative');
    expect(getFeatureModuleForTool('browser_navigate')).toBe('browser');

    expect(getFeatureModuleForToolboxFamily('device-health')).toBe('health');
    expect(getFeatureModuleForToolboxFamily('flashcards-read')).toBe('study');
    expect(getFeatureModuleForToolboxFamily('notes-write')).toBe('knowledge');
    expect(getFeatureModuleForToolboxFamily('image-generation')).toBe('creative');
    expect(getFeatureModuleForToolboxFamily('browser')).toBe('browser');

    expect(getFeatureModuleForBundledSkill('generate-flashcards')).toBe('study');
    expect(getFeatureModuleForBundledSkill('llm-wiki')).toBe('knowledge');
    expect(getFeatureModuleForBundledSkill('imagegen')).toBe('creative');
    expect(getFeatureModuleForBundledSkill('videogen')).toBe('creative');
    expect(getFeatureModuleForBundledSkill('writing-plans')).toBeUndefined();

    expect(getFeatureModuleForBundledExtension('llm-wiki')).toBe('knowledge');
    expect(getFeatureModuleForStandaloneExtension('study-space')).toBe('study');
    expect(getFeatureModuleForDesktopRoute('library')).toBe('creative');
    expect(getFeatureModuleForDesktopRoute('knowledge')).toBe('knowledge');
    expect(getFeatureModuleForDesktopRoute('flashcards')).toBe('study');
    expect(getFeatureModuleForDesktopRoute('browser')).toBe('browser');
  });

  it('normalizes persisted module preferences safely and integrates with SettingsDomain', () => {
    const standardDefault = createDefaultFeatureModulesConfig('standard');
    expect(standardDefault.initializedFrom).toBe('standard');
    expect(standardDefault.entries.health).toEqual({ enabled: false });

    const fullDefault = createDefaultFeatureModulesConfig('full');
    expect(fullDefault.entries.health).toEqual({ enabled: true });

    const normalized = normalizeFeatureModulesConfig({
      schemaVersion: 1,
      initializedFrom: 'legacy-upgrade',
      entries: {
        health: { enabled: true },
        study: { enabled: false },
        bogus: { enabled: true },
        knowledge: { enabled: 'yes' },
      },
    });
    expect(normalized).toEqual({
      schemaVersion: 1,
      initializedFrom: 'legacy-upgrade',
      entries: {
        health: { enabled: true },
        study: { enabled: false },
      },
    });
    expect(normalizeFeatureModulesConfig(null)).toBeUndefined();

    expect(SETTINGS_DOMAINS).toContain('modules');
    const prev = { hostMode: 'sdk', providers: [], media: {}, artifact: {} } as unknown as PiwinConfig;
    const next = { ...prev, modules: standardDefault };
    const mutations = buildSettingsDomainMutations(prev, next);
    expect(mutations).toEqual([
      { kind: 'replace-domain', domain: 'modules', value: standardDefault },
    ]);
  });

  it('exposes typed IPC commands, pushes, and structured HostProblems', () => {
    const listCmd: HostCommand = { type: 'modules/list' };
    const toggleCmd: HostCommand = { type: 'modules/set-enabled', moduleId: 'health', enabled: true };
    const installCmd: HostCommand = { type: 'modules/install', packagePath: '/tmp/health.pkg' };
    const uninstallCmd: HostCommand = { type: 'modules/uninstall', moduleId: 'health' };
    expect([listCmd.type, toggleCmd.type, installCmd.type, uninstallCmd.type]).toEqual([
      'modules/list',
      'modules/set-enabled',
      'modules/install',
      'modules/uninstall',
    ]);

    const push: HostPush = {
      type: 'modules/updated',
      snapshot: {
        apiVersion: 1,
        distributionEdition: 'standard',
        restartRequired: true,
        modules: [],
        effectiveModuleIds: [],
      },
    };
    expect(push.type).toBe('modules/updated');

    const unavailable: ModuleUnavailableProblem = {
      code: 'module-unavailable',
      data: {
        moduleId: 'health',
        command: 'health/status',
        reasons: ['disabled-by-user'],
        restartRequired: false,
      },
    };
    const notInstalled: ModuleNotInstalledProblem = {
      code: 'module-not-installed',
      data: {
        moduleId: 'health',
        command: 'health/status',
      },
    };
    expect(unavailable.code).toBe('module-unavailable');
    expect(notInstalled.code).toBe('module-not-installed');
  });
});
