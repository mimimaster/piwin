/**
 * Dynamic runtime loader for Official Feature Module entries (ADR 0106).
 *
 * - Bundled feature entries bind synchronously. Standard bundles only the
 *   native Browser; Full also bundles the optional Host implementations.
 * - Installed packages are verified again on boot before their code or
 *   asset directories participate in Host composition.
 */
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { FeatureModuleId } from '@piwin/contracts';
import type { HostRuntimeKernel } from '../host-runtime-kernel.js';
import type { HostRuntimeOptions } from '../host-runtime-types.js';
import {
  getBundledModuleEntrySync,
  loadBundledModuleEntry,
} from './bundled-module-loader.js';
import type { FeatureModuleManager } from './feature-module-manager.js';
import type { OfficialHostModuleEntry } from './module-entry-types.js';
import { verifyInstalledOfficialModulePackage } from './feature-module-installer.js';
import { getTrustedModulePublicKeys } from './official-module-keys.js';

export const PIWIN_MODULE_ASSETS_ROOTS_ENV = 'PIWIN_MODULE_ASSETS_ROOTS';
const PIWIN_MODULE_NODE_PATH_ENV = 'PIWIN_MODULE_NODE_PATH';
const PIWIN_HOST_NODE_MODULES_ENV = 'PIWIN_HOST_NODE_MODULES';

const localRequire = createRequire(import.meta.url);

function appendEnvPathList(envKey: string, additions: readonly string[]): void {
  if (additions.length === 0) return;
  const existing = (process.env[envKey] ?? '')
    .split(delimiter)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  const merged = [...existing];
  for (const item of additions) {
    if (!merged.includes(item)) {
      merged.push(item);
    }
  }
  process.env[envKey] = merged.join(delimiter);
}

function resolveHostNodeModulesRoot(): string | undefined {
  try {
    const pkgPath = localRequire.resolve('esbuild/package.json');
    return dirname(dirname(pkgPath));
  } catch {
    return undefined;
  }
}

export class ModuleRuntimeLoader {
  private readonly entries = new Map<FeatureModuleId, OfficialHostModuleEntry>();
  private loadPromise: Promise<void> = Promise.resolve();

  constructor(private readonly featureModules: FeatureModuleManager) {}

  /**
   * Synchronously bind bundled entries, export module payload asset/dependency
   * search paths, and kick off async loading for installed offline packages.
   */
  initializeSync(
    deps: HostRuntimeKernel,
    options: HostRuntimeOptions,
  ): HostRuntimeOptions {
    // The loader owns these paths. In-process restarts must not reuse assets
    // or dependencies from an earlier, possibly disabled, module instance.
    delete process.env[PIWIN_MODULE_ASSETS_ROOTS_ENV];
    delete process.env[PIWIN_MODULE_NODE_PATH_ENV];
    let nextOptions = options;
    const effectiveIds = this.featureModules.getEffectiveModuleIds();
    const modulesDir = this.featureModules.getModulesDir();
    const pendingInstalled: Array<{ id: FeatureModuleId; packageDir: string }> = [];

    for (const id of effectiveIds) {
      const info = this.featureModules.getInstalledInfo(id);
      if (!info || !info.installed || !info.compatible) continue;

      if (info.installOrigin === 'installed-package') {
        pendingInstalled.push({ id, packageDir: join(modulesDir, id) });
        continue;
      }

      if (info.installOrigin === 'bundled') {
        const entry = getBundledModuleEntrySync(id);
        if (entry) {
          this.entries.set(id, entry);
          const updated = entry.initSync?.(deps, nextOptions);
          if (updated) {
            nextOptions = updated;
          }
        }
      }
    }

    const hostNm = resolveHostNodeModulesRoot();
    if (hostNm) {
      appendEnvPathList(PIWIN_HOST_NODE_MODULES_ENV, [hostNm]);
    }
    const g = globalThis as Record<string, unknown>;
    if (typeof g.__piwinImportHostModule !== 'function') {
      g.__piwinImportHostModule = (specifier: string) => import(specifier);
    }

    if (pendingInstalled.length > 0) {
      this.loadPromise = this.loadInstalledEntries(deps, pendingInstalled);
    }

    return nextOptions;
  }

  private async loadInstalledEntries(
    deps: HostRuntimeKernel,
    items: ReadonlyArray<{ id: FeatureModuleId; packageDir: string }>,
  ): Promise<void> {
    const trustedKeys = getTrustedModulePublicKeys();
    const verified = await Promise.all(items.map(async (item) => {
      try {
        const entryPath = await verifyInstalledOfficialModulePackage(item.packageDir, item.id, trustedKeys);
        return { ...item, entryPath };
      } catch (error) {
        this.rejectPackage(deps, item.id, error);
        return null;
      }
    }));
    for (const item of verified) {
      if (!item || !this.featureModules.isEffective(item.id)) continue;
      try {
        const mod = (await import(pathToFileURL(item.entryPath).href)) as {
          default?: OfficialHostModuleEntry;
          entry?: OfficialHostModuleEntry;
        };
        const entry = mod.default ?? mod.entry;
        if (!entry || entry.id !== item.id) throw new Error('Package does not expose the requested Host module.');
        const payloadDir = join(item.packageDir, 'payload');
        const dependencies = join(payloadDir, 'node_modules');
        const assets = join(payloadDir, 'bundled-assets');
        if (existsSync(dependencies)) appendEnvPathList(PIWIN_MODULE_NODE_PATH_ENV, [dependencies]);
        if (existsSync(assets)) appendEnvPathList(PIWIN_MODULE_ASSETS_ROOTS_ENV, [assets]);
        this.entries.set(item.id, entry);
        const updated = entry.initSync?.(deps, deps.options);
        if (updated) deps.options = updated;
      } catch (error) {
        this.rejectPackage(deps, item.id, error);
      }
    }
  }

  private rejectPackage(deps: HostRuntimeKernel, id: FeatureModuleId, error: unknown): void {
    this.entries.delete(id);
    this.featureModules.markRuntimeLoadFailed(id);
    deps.push({
      type: 'host/log',
      level: 'warn',
      message: `failed to load installed module "${id}": ${error instanceof Error ? error.message : String(error)}`,
    });
  }

  async ensureLoaded(): Promise<void> {
    await this.loadPromise;
  }

  getEntrySync(id: FeatureModuleId): OfficialHostModuleEntry | null {
    if (!this.featureModules.isEffective(id)) return null;
    return this.entries.get(id) ?? null;
  }

  async loadEntry(id: FeatureModuleId): Promise<OfficialHostModuleEntry | null> {
    await this.loadPromise;
    return this.getEntrySync(id);
  }

  getEffectiveEntriesSync(): readonly OfficialHostModuleEntry[] {
    const out: OfficialHostModuleEntry[] = [];
    for (const id of this.featureModules.getEffectiveModuleIds()) {
      const entry = this.entries.get(id);
      if (entry) out.push(entry);
    }
    return out;
  }
}

/**
 * Helper for standalone callers/tests (like `buildSessionHostTools`) that may run
 * without a full `HostRuntime`.
 */
export async function resolveModuleEntryForToolComposition(
  id: FeatureModuleId,
  loader?: ModuleRuntimeLoader,
): Promise<OfficialHostModuleEntry | null> {
  if (loader) {
    return loader.loadEntry(id);
  }
  return loadBundledModuleEntry(id);
}
