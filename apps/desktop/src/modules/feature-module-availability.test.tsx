import { describe, expect, it } from 'vitest';
import {
  OFFICIAL_FEATURE_MODULE_IDS,
  PIWIN_FEATURE_MODULE_API_VERSION,
  type HostStatusData,
} from '@piwin/contracts';
import {
  formatFeatureModuleStatusLabel,
  getAvailableFeatureModuleSet,
  isFeatureModuleAvailable,
} from './feature-module-availability';
import { visibleSettingsSections } from '../settings/section-registry';
import {
  isHomeLauncherSection,
  isPlusMenuSection,
  SECTION_META,
} from '../right-panel/right-panel-sections';

function makeHostStatus(overrides?: Partial<HostStatusData>): HostStatusData {
  return {
    mode: 'sdk',
    ready: true,
    mock: false,
    piwinRoot: '/tmp/piwin',
    generalWorkspacePath: '/tmp/piwin/workspace',
    activeSessionIds: [],
    capabilities: {
      customTools: true,
      mcpLifecycle: true,
      productTranscript: true,
      compaction: true,
      extensions: true,
      prompts: true,
    },
    ...overrides,
  };
}

describe('Desktop feature module availability & UI gating (ADR 0106 Step 06)', () => {
  it('treats legacy Hosts without modules snapshot as permissive while honoring explicit capability flags', () => {
    const legacy = makeHostStatus();
    for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
      expect(isFeatureModuleAvailable(legacy, id)).toBe(true);
    }

    const partialLegacy = makeHostStatus({
      capabilities: {
        customTools: true,
        mcpLifecycle: true,
        productTranscript: true,
        compaction: true,
        extensions: true,
        prompts: true,
        knowledgeBases: false,
        flashcardStudy: false,
        automation: false,
      },
    });
    expect(isFeatureModuleAvailable(partialLegacy, 'knowledge')).toBe(false);
    expect(isFeatureModuleAvailable(partialLegacy, 'study')).toBe(false);
    expect(isFeatureModuleAvailable(partialLegacy, 'automation')).toBe(false);
    expect(isFeatureModuleAvailable(partialLegacy, 'health')).toBe(true);
  });

  it('renders the shared UI for any active signed Host module after restart', () => {
    const standardHost = makeHostStatus({
      modules: {
        apiVersion: PIWIN_FEATURE_MODULE_API_VERSION,
        distributionEdition: 'standard',
        restartRequired: false,
        modules: [],
        effectiveModuleIds: ['browser'],
      },
    });
    expect([...getAvailableFeatureModuleSet(standardHost)]).toEqual(['browser']);
    expect(isFeatureModuleAvailable(standardHost, 'knowledge')).toBe(false);

    const fullHost = makeHostStatus({
      modules: {
        apiVersion: PIWIN_FEATURE_MODULE_API_VERSION,
        distributionEdition: 'full',
        restartRequired: false,
        modules: [],
        effectiveModuleIds: [...OFFICIAL_FEATURE_MODULE_IDS],
      },
    });
    expect([...getAvailableFeatureModuleSet(fullHost)]).toEqual([...OFFICIAL_FEATURE_MODULE_IDS]);

    const activatedStandard = makeHostStatus({
      modules: {
        apiVersion: PIWIN_FEATURE_MODULE_API_VERSION,
        distributionEdition: 'standard',
        restartRequired: false,
        modules: [],
        effectiveModuleIds: ['browser', 'knowledge', 'study', 'personalization'],
      },
    });
    const available = getAvailableFeatureModuleSet(activatedStandard);
    expect(visibleSettingsSections(available).map(({ id }) => id)).toContain('knowledge');
    expect(SECTION_META.filter((section) => isPlusMenuSection(section, available)).map(({ id }) => id))
      .toEqual(expect.arrayContaining(['browser', 'notes', 'cards']));
  });

  it('hides optional settings sections and right-panel tools in standard while keeping Fusion & Remote visible', () => {
    const standardModules = new Set(['browser'] as const);
    const stdSections = visibleSettingsSections(standardModules).map((s) => s.id);
    expect(stdSections).not.toContain('knowledge');
    expect(stdSections).not.toContain('hooks');
    expect(stdSections).not.toContain('agent-backends');
    // Core differentiators stay visible!
    expect(stdSections).toContain('subagents');
    expect(stdSections).toContain('connection');
    expect(stdSections).toContain('extensions');
    expect(stdSections).toContain('general');

    const homeIds = SECTION_META.filter((e) => isHomeLauncherSection(e, standardModules)).map(
      (e) => e.id,
    );
    expect(homeIds).toContain('browser');
    expect(homeIds).toContain('review');
    expect(homeIds).toContain('files');
    expect(homeIds).toContain('terminal');

    const plusIds = SECTION_META.filter((e) => isPlusMenuSection(e, standardModules)).map(
      (e) => e.id,
    );
    expect(plusIds).toContain('browser');
    expect(plusIds).not.toContain('notes');
    expect(plusIds).not.toContain('cards');
    expect(plusIds).toContain('sideChat');
  });

  it('formats module status labels cleanly', () => {
    expect(formatFeatureModuleStatusLabel(undefined, 'zh-CN')).toBe('未启用');
    expect(
      formatFeatureModuleStatusLabel(
        {
          id: 'health',
          displayName: 'Health',
          displayNameZh: '健康数据',
          summary: '',
          summaryZh: '',
          installed: true,
          installOrigin: 'bundled',
          compatible: true,
          configuredEnabled: true,
          effectiveEnabled: false,
          restartRequired: true,
          inactiveReasons: ['pending-restart'],
          dependencies: [],
          preservesUserData: true,
        },
        'zh-CN',
      ),
    ).toBe('待重启生效');
  });
});
