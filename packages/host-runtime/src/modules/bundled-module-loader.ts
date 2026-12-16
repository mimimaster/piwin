/**
 * Bundled official module entry registry for `full` builds and workspace tests.
 *
 * In `standard` builds, `scripts/bundle-host.mjs` replaces this file at bundle
 * time with a registry containing only the native browser. Optional Host
 * implementations and assets stay outside the Standard distribution (ADR 0106).
 */
import type { FeatureModuleId } from '@piwin/contracts';
import type { OfficialHostModuleEntry } from './module-entry-types.js';
import { healthModuleEntry } from './entries/health-module-entry.js';
import { studyModuleEntry } from './entries/study-module-entry.js';
import { knowledgeModuleEntry } from './entries/knowledge-module-entry.js';
import { creativeModuleEntry } from './entries/creative-module-entry.js';
import { browserModuleEntry } from './entries/browser-module-entry.js';
import { personalizationModuleEntry } from './entries/personalization-module-entry.js';
import { automationModuleEntry } from './entries/automation-module-entry.js';
import { agentBackendsModuleEntry } from './entries/agent-backends-module-entry.js';

const BUNDLED_MODULE_ENTRIES: Readonly<Record<FeatureModuleId, OfficialHostModuleEntry>> = {
  health: healthModuleEntry,
  study: studyModuleEntry,
  knowledge: knowledgeModuleEntry,
  creative: creativeModuleEntry,
  browser: browserModuleEntry,
  personalization: personalizationModuleEntry,
  automation: automationModuleEntry,
  'agent-backends': agentBackendsModuleEntry,
};

export function getBundledModuleEntrySync(
  id: FeatureModuleId,
): OfficialHostModuleEntry | null {
  return BUNDLED_MODULE_ENTRIES[id] ?? null;
}

export async function loadBundledModuleEntry(
  id: FeatureModuleId,
): Promise<OfficialHostModuleEntry | null> {
  return getBundledModuleEntrySync(id);
}
