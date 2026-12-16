import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDistributionManifest,
  filterExternalDepsForEdition,
  getPreinstalledModulesForEdition,
  OFFICIAL_MODULE_IDS,
  OPTIONAL_MODULE_IDS,
  resolveBuildEdition,
  shouldIncludeBundledAsset,
} from './edition-manifest.mjs';

describe('edition-manifest (ADR 0106 Step 15)', () => {
  it('resolves edition from CLI flags, env, and safe defaults', () => {
    assert.equal(resolveBuildEdition([], {}), 'full');
    assert.equal(resolveBuildEdition(['--edition', 'standard'], {}), 'standard');
    assert.equal(resolveBuildEdition(['--edition=standard'], {}), 'standard');
    assert.equal(resolveBuildEdition([], { PIWIN_EDITION: 'standard' }), 'standard');
    assert.equal(resolveBuildEdition(['--edition', 'full'], { PIWIN_EDITION: 'standard' }), 'full');
    assert.throws(() => resolveBuildEdition(['--edition', 'lite'], {}), /Invalid edition/);
  });

  it('keeps Browser native in Standard and all seven optional modules bundled in Full', () => {
    assert.deepEqual(getPreinstalledModulesForEdition('standard'), ['browser']);
    assert.equal(OPTIONAL_MODULE_IDS.length, 7);
    assert.equal(OPTIONAL_MODULE_IDS.includes('browser'), false);
    assert.deepEqual(getPreinstalledModulesForEdition('full'), [...OFFICIAL_MODULE_IDS]);

    const stdManifest = buildDistributionManifest('standard');
    assert.equal(stdManifest.edition, 'standard');
    assert.equal(stdManifest.apiVersion, 1);
    assert.deepEqual(stdManifest.preinstalledModules, ['browser']);
  });

  it('preserves native Browser dependencies alongside Core externals in both editions', () => {
    const allDeps = {
      '@earendil-works/pi-coding-agent': '1.8.0',
      'node-pty': '1.2.0-beta.12',
      sharp: '0.35.4',
      'playwright-core': '1.61.1',
      '@medv/finder': '4.0.2',
    };
    const stdDeps = filterExternalDepsForEdition(allDeps, 'standard');
    assert.equal(stdDeps['playwright-core'], '1.61.1');
    assert.equal(stdDeps['@medv/finder'], '4.0.2');
    assert.equal(stdDeps['@earendil-works/pi-coding-agent'], '1.8.0');
    assert.equal(stdDeps['node-pty'], '1.2.0-beta.12');
    assert.equal(stdDeps['sharp'], '0.35.4');

    const fullDeps = filterExternalDepsForEdition(allDeps, 'full');
    assert.equal(fullDeps['playwright-core'], '1.61.1');
    assert.equal(fullDeps['@medv/finder'], '4.0.2');
  });

  it('prunes optional bundled skills, extensions, themes, and pets in standard while preserving Core & Fusion assets', () => {
    // Optional assets excluded in standard
    assert.equal(shouldIncludeBundledAsset('skills/imagegen/SKILL.md', 'standard'), false);
    assert.equal(shouldIncludeBundledAsset('skills/videogen/SKILL.md', 'standard'), false);
    assert.equal(shouldIncludeBundledAsset('skills/generate-flashcards/SKILL.md', 'standard'), false);
    assert.equal(shouldIncludeBundledAsset('skills/llm-wiki/SKILL.md', 'standard'), false);
    assert.equal(shouldIncludeBundledAsset('agent-host/bundled-extensions/llm-wiki.ts', 'standard'), false);
    assert.equal(shouldIncludeBundledAsset('theme/bundled/piwin-inkstone/theme.json', 'standard'), false);
    assert.equal(shouldIncludeBundledAsset('pet/bundled/README.md', 'standard'), false);

    // Core & orchestration assets preserved in standard
    assert.equal(shouldIncludeBundledAsset('skills/writing-plans/SKILL.md', 'standard'), true);
    assert.equal(shouldIncludeBundledAsset('skills/subagent-driven-development/SKILL.md', 'standard'), true);
    assert.equal(shouldIncludeBundledAsset('skills/using-git-worktrees/SKILL.md', 'standard'), true);
    assert.equal(shouldIncludeBundledAsset('agent-host/bundled-extensions/goal.ts', 'standard'), true);
    assert.equal(shouldIncludeBundledAsset('agent-host/bundled-prompts/review.md', 'standard'), true);
    assert.equal(shouldIncludeBundledAsset('model-catalog/models.json', 'standard'), true);

    // All included in full
    assert.equal(shouldIncludeBundledAsset('skills/imagegen/SKILL.md', 'full'), true);
    assert.equal(shouldIncludeBundledAsset('agent-host/bundled-extensions/llm-wiki.ts', 'full'), true);
    assert.equal(shouldIncludeBundledAsset('pet/bundled/README.md', 'full'), true);
  });
});
