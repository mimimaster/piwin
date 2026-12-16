/**
 * Standard edition's bundled registry (ADR 0106): native Browser, no bundled optional modules.
 *
 * `scripts/lib/bundle-cli-entry.mjs` aliases `./bundled-module-loader.js`
 * to this file for Standard. Optional implementations are loaded from signed
 * packages; the native browser is identical to Full.
 */
import type { FeatureModuleId } from '@piwin/contracts';
import type { OfficialHostModuleEntry } from './module-entry-types.js';
import { browserModuleEntry } from './entries/browser-module-entry.js';

export function getBundledModuleEntrySync(
  id: FeatureModuleId,
): OfficialHostModuleEntry | null {
  return id === 'browser' ? browserModuleEntry : null;
}

export async function loadBundledModuleEntry(
  id: FeatureModuleId,
): Promise<OfficialHostModuleEntry | null> {
  return getBundledModuleEntrySync(id);
}
