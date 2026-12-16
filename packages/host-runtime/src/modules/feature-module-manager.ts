/**
 * Host-side Official Feature Module Registry, Migration, and Runtime Gate (ADR 0106).
 *
 * Single authority in `@piwin/host-runtime` that:
 * 1. Resolves the distribution preinstall manifest (`standard` or `full`).
 * 2. Discovers installed offline packages under `<piwinRoot>/modules/<id>/`.
 * 3. Migrates legacy `~/.piwin/config.json` without `modules` (creating a
 *    timestamped backup first, preserving explicit opt-outs, never touching
 *    orchestration schemes, pairing credentials, or relay config).
 * 4. Freezes the running Host's effective module set at boot so toggles and
 *    installs apply cleanly after Host restart (`restartRequired: true`)
 *    without interrupting in-flight runs or remote sessions.
 */
import {
  PIWIN_FEATURE_MODULE_API_VERSION,
  OFFICIAL_FEATURE_MODULE_IDS,
  createDefaultFeatureModulesConfig,
  getFeatureModuleDescriptor,
  getPreinstallManifest,
  getRequiredFeatureModulesForCommand,
  isFeatureModuleId,
  isPiwinEdition,
  type FeatureModuleId,
  type FeatureModuleInactiveReason,
  type FeatureModuleInstallOrigin,
  type FeatureModulePreinstallManifest,
  type FeatureModuleSetEnabledData,
  type FeatureModuleSnapshot,
  type FeatureModuleState,
  type FeatureModulesConfig,
  type HostPush,
  type OfficialModulePackageManifest,
  type PiwinEdition,
} from '@piwin/contracts';
import { copyFile, readFile } from 'node:fs/promises';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PIWIN_SETTINGS_SCHEMA_VERSION } from '@piwin/contracts';
import { normalizePiwinConfig } from '../config-store.js';
import { getPiwinConfigPath, getPiwinModulesDir } from '../paths.js';
import type { SettingsService } from '../settings/settings-service.js';

export type InstalledModuleInfo = {
  installed: boolean;
  installOrigin: FeatureModuleInstallOrigin;
  compatible: boolean;
  version?: string;
  entryPoint?: string;
  corrupted?: boolean;
  apiMismatch?: boolean;
  runtimeLoadFailed?: boolean;
  dependencies?: readonly FeatureModuleId[];
};

export type FeatureModuleCommandAccessResult =
  | { allowed: true }
  | {
      allowed: false;
      moduleId: FeatureModuleId;
      installed: boolean;
      reasons: readonly FeatureModuleInactiveReason[];
      restartRequired: boolean;
    };

export type FeatureModuleManagerOptions = {
  piwinRoot: string;
  settingsService: SettingsService;
  /** Override distribution edition (defaults to bundled manifest → PIWIN_EDITION → 'full' in dev). */
  distributionEdition?: PiwinEdition;
  /** Bundled assets root containing optional `distribution-manifest.json`. */
  bundledAssetsRoot?: string;
  /** Optional test override for installed module states. */
  installedModulesOverride?: Partial<Record<FeatureModuleId, InstalledModuleInfo>>;
  /** Optional Host push sink for `modules/updated`. */
  onPush?: (push: HostPush) => void;
};

/**
 * Resolve the active distribution install manifest.
 *
 * Priority:
 * 1. Explicit `options.distributionEdition`
 * 2. `<bundledAssetsRoot>/distribution-manifest.json`
 * 3. `process.env.PIWIN_EDITION` for development without a distribution manifest
 * 4. Monorepo dev fallback: `full` (all 8 workspace modules exist in source checkout)
 */
export function resolveDistributionManifest(options?: {
  distributionEdition?: PiwinEdition;
  bundledAssetsRoot?: string;
}): FeatureModulePreinstallManifest {
  if (options?.distributionEdition && isPiwinEdition(options.distributionEdition)) {
    return getPreinstallManifest(options.distributionEdition);
  }
  const assetsRoot =
    options?.bundledAssetsRoot?.trim() || process.env.PIWIN_BUNDLED_ASSETS_ROOT?.trim();
  if (assetsRoot) {
    const manifestPath = join(assetsRoot, 'distribution-manifest.json');
    if (existsSync(manifestPath)) {
      try {
        const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
        const edition = parsed['edition'];
        if (isPiwinEdition(edition)) {
          const rawPreinstalled = parsed['preinstalledModules'];
          const preinstalledModules = Array.isArray(rawPreinstalled)
            ? rawPreinstalled.filter(isFeatureModuleId)
            : [...getPreinstallManifest(edition).preinstalledModules];
          return {
            edition,
            apiVersion: PIWIN_FEATURE_MODULE_API_VERSION,
            preinstalledModules,
            description: getPreinstallManifest(edition).description,
          };
        }
      } catch {
        // Fall through to default if bundled manifest is malformed.
      }
    }
  }
  const envEdition = process.env.PIWIN_EDITION?.trim();
  return getPreinstallManifest(isPiwinEdition(envEdition) ? envEdition : 'full');
}

function formatBackupTimestamp(now: Date = new Date()): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return [
    now.getUTCFullYear(),
    pad(now.getUTCMonth() + 1),
    pad(now.getUTCDate()),
    'T',
    pad(now.getUTCHours()),
    pad(now.getUTCMinutes()),
    pad(now.getUTCSeconds()),
    '-',
    pad(now.getUTCMilliseconds(), 3),
  ].join('');
}

function validateRelativePackagePath(relPath: string): boolean {
  if (!relPath || relPath.includes('\\') || relPath.includes('\0') || relPath.includes(':')) return false;
  return relPath.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

/** Parse and validate an installed `<piwinRoot>/modules/<id>/module.manifest.json`. */
export function parseInstalledModuleManifest(
  expectedId: FeatureModuleId,
  raw: string,
): { ok: true; manifest: OfficialModulePackageManifest } | { ok: false; reason: 'corrupted' | 'api-mismatch' } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'corrupted' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, reason: 'corrupted' };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj['formatVersion'] !== 1) return { ok: false, reason: 'corrupted' };
  if (obj['moduleId'] !== expectedId) return { ok: false, reason: 'corrupted' };
  if (obj['target'] !== 'host') return { ok: false, reason: 'corrupted' };
  if (typeof obj['version'] !== 'string' || obj['version'].trim().length === 0) {
    return { ok: false, reason: 'corrupted' };
  }
  if (typeof obj['payloadSha256'] !== 'string' || !/^[a-f0-9]{64}$/i.test(obj['payloadSha256'])) {
    return { ok: false, reason: 'corrupted' };
  }
  if (typeof obj['apiVersion'] !== 'number') {
    return { ok: false, reason: 'corrupted' };
  }
  if (obj['apiVersion'] !== PIWIN_FEATURE_MODULE_API_VERSION) {
    return { ok: false, reason: 'api-mismatch' };
  }
  if (obj['entryPoint'] !== undefined) {
    if (typeof obj['entryPoint'] !== 'string' || !validateRelativePackagePath(obj['entryPoint'])) {
      return { ok: false, reason: 'corrupted' };
    }
  }
  if (obj['assets'] !== undefined) {
    if (
      !Array.isArray(obj['assets']) ||
      !obj['assets'].every((item) => typeof item === 'string' && validateRelativePackagePath(item))
    ) {
      return { ok: false, reason: 'corrupted' };
    }
  }
  const dependencies = Array.isArray(obj['dependencies'])
    ? obj['dependencies'].filter(isFeatureModuleId)
    : undefined;

  return {
    ok: true,
    manifest: {
      formatVersion: 1,
      moduleId: expectedId,
      version: obj['version'].trim(),
      apiVersion: obj['apiVersion'],
      target: 'host',
      payloadSha256: obj['payloadSha256'].toLowerCase(),
      ...(typeof obj['entryPoint'] === 'string' ? { entryPoint: obj['entryPoint'] } : {}),
      ...(Array.isArray(obj['assets']) ? { assets: obj['assets'] as string[] } : {}),
      ...(typeof obj['signature'] === 'string' ? { signature: obj['signature'] } : {}),
      ...(typeof obj['keyId'] === 'string' ? { keyId: obj['keyId'] } : {}),
      ...(dependencies ? { dependencies } : {}),
    },
  };
}

/**
 * Compute legacy-upgrade module preferences from a pre-modules `config.json`.
 * Preserves existing feature intent and respects explicit legacy opt-outs.
 */
function buildLegacyUpgradeModulesConfig(rawConfig: Record<string, unknown>): FeatureModulesConfig {
  const flashcardsRaw = rawConfig['flashcards'];
  const flashcardsDisabled =
    Boolean(flashcardsRaw && typeof flashcardsRaw === 'object') &&
    (flashcardsRaw as Record<string, unknown>)['enabled'] === false;

  const automationRaw = rawConfig['automation'];
  const automationDisabled =
    Boolean(automationRaw && typeof automationRaw === 'object') &&
    (automationRaw as Record<string, unknown>)['enabled'] === false;

  const entries: Partial<Record<FeatureModuleId, { enabled: boolean }>> = {};
  for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
    if (id === 'study') {
      entries[id] = { enabled: !flashcardsDisabled };
    } else if (id === 'automation') {
      entries[id] = { enabled: !automationDisabled };
    } else {
      entries[id] = { enabled: true };
    }
  }

  return {
    schemaVersion: 1,
    initializedFrom: 'legacy-upgrade',
    entries,
  };
}

function computeEffectiveSet(
  installedMap: ReadonlyMap<FeatureModuleId, InstalledModuleInfo>,
  configuredMap: ReadonlyMap<FeatureModuleId, boolean>,
): Set<FeatureModuleId> {
  // Keep the v1 'browser' capability ID for existing clients, but its runtime
  // now always comes from Core. Old Standard opt-outs or packages cannot shadow it.
  const candidates = new Set<FeatureModuleId>(['browser']);
  for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
    if (id === 'browser') continue;
    const info = installedMap.get(id);
    const configured = configuredMap.get(id) === true;
    if (info && info.installed && info.compatible && configured) {
      candidates.add(id);
    }
  }
  // Fixed-point dependency closure: drop any module whose hard dependency is inactive.
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...candidates]) {
      const descriptorDeps = getFeatureModuleDescriptor(id).dependencies;
      const pkgDeps = installedMap.get(id)?.dependencies ?? [];
      const allDeps = [...descriptorDeps, ...pkgDeps];
      if (allDeps.some((dep) => !candidates.has(dep))) {
        candidates.delete(id);
        changed = true;
      }
    }
  }
  return candidates;
}

export class FeatureModuleManager {
  private readonly distribution: FeatureModulePreinstallManifest;
  private readonly installedMap = new Map<FeatureModuleId, InstalledModuleInfo>();
  private readonly bootInstallFingerprint = new Map<FeatureModuleId, string>();
  private bootEffectiveSet = new Set<FeatureModuleId>();
  private configuredMap = new Map<FeatureModuleId, boolean>();
  private initialized = false;
  private mutationQueue: Promise<unknown> = Promise.resolve();
  private lastBackupPath: string | undefined;

  constructor(private readonly options: FeatureModuleManagerOptions) {
    this.distribution = resolveDistributionManifest({
      ...(options.distributionEdition !== undefined
        ? { distributionEdition: options.distributionEdition }
        : {}),
      ...(options.bundledAssetsRoot !== undefined
        ? { bundledAssetsRoot: options.bundledAssetsRoot }
        : {}),
    });
  }

  /** Path of the pre-migration config backup created during this boot (if any). */
  getMigrationBackupPath(): string | undefined {
    return this.lastBackupPath;
  }

  /** Distribution edition resolved for this Host process (informational only). */
  getDistributionEdition(): PiwinEdition {
    return this.distribution.edition;
  }

  async initialize(): Promise<FeatureModuleSnapshot> {
    if (this.initialized) {
      return this.getSnapshot();
    }

    await this.scanInstalledModules();
    await this.loadOrMigrateConfiguredPreferences();

    this.bootEffectiveSet = computeEffectiveSet(this.installedMap, this.configuredMap);
    this.bootInstallFingerprint.clear();
    for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
      this.bootInstallFingerprint.set(id, this.fingerprintInstallInfo(this.installedMap.get(id)));
    }
    this.initialized = true;
    return this.getSnapshot();
  }

  /**
   * Synchronous boot-time initialization used by `initializeHostRuntime` so
   * effective modules are resolved before any optional service is constructed.
   */
  initializeSync(): FeatureModuleSnapshot {
    if (this.initialized) {
      return this.getSnapshot();
    }

    this.scanInstalledModulesSync();
    this.loadOrMigrateConfiguredPreferencesSync();

    this.bootEffectiveSet = computeEffectiveSet(this.installedMap, this.configuredMap);
    this.bootInstallFingerprint.clear();
    for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
      this.bootInstallFingerprint.set(id, this.fingerprintInstallInfo(this.installedMap.get(id)));
    }
    this.initialized = true;
    return this.getSnapshot();
  }

  /** Check whether an official optional module is effective in this running Host process. */
  isEffective(id: FeatureModuleId): boolean {
    return this.bootEffectiveSet.has(id);
  }

  /** Revoke an unreadable or invalid installed package before any command uses it. */
  markRuntimeLoadFailed(id: FeatureModuleId): void {
    const info = this.installedMap.get(id);
    if (info?.installOrigin !== 'installed-package') return;
    const failed = { ...info, compatible: false, runtimeLoadFailed: true };
    this.installedMap.set(id, failed);
    this.bootInstallFingerprint.set(id, this.fingerprintInstallInfo(failed));
    this.bootEffectiveSet = computeEffectiveSet(
      this.installedMap,
      new Map([...this.bootEffectiveSet].map((runningId) => [runningId, true])),
    );
    this.options.onPush?.({ type: 'modules/updated', snapshot: this.getSnapshot() });
  }

  /** Ordered list of effective feature IDs in this running Host process. */
  getEffectiveModuleIds(): readonly FeatureModuleId[] {
    return OFFICIAL_FEATURE_MODULE_IDS.filter((id) => this.bootEffectiveSet.has(id));
  }

  /** Return boot-scanned installation metadata for one official module. */
  getInstalledInfo(id: FeatureModuleId): InstalledModuleInfo | undefined {
    return this.installedMap.get(id);
  }

  /** Return the `<piwinRoot>/modules` directory for installed packages. */
  getModulesDir(): string {
    return getPiwinModulesDir(this.options.piwinRoot);
  }

  /** Check whether a direct `HostCommand['type']` is allowed by effective modules. */
  checkCommandAccess(commandType: string): FeatureModuleCommandAccessResult {
    const required = getRequiredFeatureModulesForCommand(commandType);
    if (required.length === 0) {
      return { allowed: true };
    }
    const snapshot = this.getSnapshot();
    for (const moduleId of required) {
      if (!this.bootEffectiveSet.has(moduleId)) {
        const state = snapshot.modules.find((item) => item.id === moduleId);
        return {
          allowed: false,
          moduleId,
          installed: state?.installed ?? false,
          reasons: state?.inactiveReasons ?? ['disabled-by-user'],
          restartRequired: state?.restartRequired ?? false,
        };
      }
    }
    return { allowed: true };
  }

  /** Return the current snapshot comparing persisted/installed state against booted Host state. */
  getSnapshot(): FeatureModuleSnapshot {
    const projectedNextEffective = computeEffectiveSet(this.installedMap, this.configuredMap);
    const modules: FeatureModuleState[] = [];
    let anyRestartRequired = false;

    for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
      const descriptor = getFeatureModuleDescriptor(id);
      const info = this.installedMap.get(id) ?? {
        installed: false,
        installOrigin: 'missing' as const,
        compatible: false,
      };
      const configuredEnabled = id === 'browser' || this.configuredMap.get(id) === true;
      const effectiveEnabled = this.bootEffectiveSet.has(id);
      const nextEffective = projectedNextEffective.has(id);
      const currentFingerprint = this.fingerprintInstallInfo(info);
      const installChanged =
        this.initialized && this.bootInstallFingerprint.get(id) !== currentFingerprint;
      const restartRequired = nextEffective !== effectiveEnabled || installChanged;
      if (restartRequired) {
        anyRestartRequired = true;
      }

      const inactiveReasons: FeatureModuleInactiveReason[] = [];
      if (!effectiveEnabled) {
        if (!info.installed) {
          inactiveReasons.push('not-installed');
        } else if (info.runtimeLoadFailed) {
          inactiveReasons.push('runtime-load-failed');
        } else if (info.corrupted) {
          inactiveReasons.push('corrupted-manifest');
        } else if (info.apiMismatch || !info.compatible) {
          inactiveReasons.push('api-version-mismatch');
        } else if (!configuredEnabled) {
          inactiveReasons.push('disabled-by-user');
        } else {
          const allDeps = [...descriptor.dependencies, ...(info.dependencies ?? [])];
          const missingDep = allDeps.some((dep) => !this.bootEffectiveSet.has(dep));
          if (missingDep) {
            inactiveReasons.push('missing-dependency');
          } else {
            inactiveReasons.push('pending-restart');
          }
        }
      }

      modules.push({
        id,
        displayName: descriptor.displayName,
        displayNameZh: descriptor.displayNameZh,
        summary: descriptor.summary,
        summaryZh: descriptor.summaryZh,
        installed: info.installed,
        installOrigin: info.installOrigin,
        ...(info.version !== undefined ? { version: info.version } : {}),
        compatible: info.compatible,
        configuredEnabled,
        effectiveEnabled,
        restartRequired,
        inactiveReasons,
        dependencies: descriptor.dependencies,
        preservesUserData: true,
      });
    }

    return {
      apiVersion: PIWIN_FEATURE_MODULE_API_VERSION,
      distributionEdition: this.distribution.edition,
      restartRequired: anyRestartRequired,
      modules,
      effectiveModuleIds: this.getEffectiveModuleIds(),
    };
  }

  /**
   * Persist an enable/disable preference change for an official module.
   * Serialized to prevent concurrent save races; takes effect after Host restart.
   */
  async setEnabled(
    moduleId: FeatureModuleId,
    enabled: boolean,
  ): Promise<FeatureModuleSetEnabledData> {
    if (moduleId === 'browser') throw new Error('The native browser cannot be toggled as a module.');
    return this.enqueueMutation(async () => {
      const currentSettings = await this.options.settingsService.getSnapshot();
      const existingModules =
        currentSettings.config.modules ??
        this.buildConfigFromCurrentPreferences();

      const nextEntries: Partial<Record<FeatureModuleId, { enabled: boolean }>> = {
        ...existingModules.entries,
        [moduleId]: { enabled },
      };
      const nextModulesConfig: FeatureModulesConfig = {
        schemaVersion: 1,
        ...(existingModules.initializedFrom !== undefined
          ? { initializedFrom: existingModules.initializedFrom }
          : {}),
        entries: nextEntries,
      };

      await this.options.settingsService.apply({
        expectedRevision: currentSettings.revision,
        ...(currentSettings.domainRevisions.modules !== undefined
          ? { expectedDomainRevisions: { modules: currentSettings.domainRevisions.modules } }
          : {}),
        mutations: [
          {
            kind: 'replace-domain',
            domain: 'modules',
            value: nextModulesConfig,
          },
        ],
      });

      this.configuredMap.set(moduleId, enabled);
      const snapshot = this.getSnapshot();
      const state = snapshot.modules.find((item) => item.id === moduleId);
      if (!state) {
        throw new Error(`Unknown feature module: ${moduleId}`);
      }
      this.options.onPush?.({ type: 'modules/updated', snapshot });
      return {
        module: state,
        snapshot,
        restartRequired: snapshot.restartRequired,
      };
    });
  }

  /** Re-scan installed offline module packages (called after install/uninstall). */
  async refreshInstalledModules(): Promise<FeatureModuleSnapshot> {
    return this.enqueueMutation(async () => {
      await this.scanInstalledModules();
      const snapshot = this.getSnapshot();
      this.options.onPush?.({ type: 'modules/updated', snapshot });
      return snapshot;
    });
  }

  private enqueueMutation<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.mutationQueue.then(fn, fn);
    this.mutationQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private fingerprintInstallInfo(info: InstalledModuleInfo | undefined): string {
    if (!info) return 'missing';
    return `${info.installed}:${info.installOrigin}:${info.compatible}:${info.version ?? ''}`;
  }

  private buildConfigFromCurrentPreferences(): FeatureModulesConfig {
    const entries: Partial<Record<FeatureModuleId, { enabled: boolean }>> = {};
    for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
      entries[id] = { enabled: this.configuredMap.get(id) === true };
    }
    return {
      schemaVersion: 1,
      initializedFrom: this.distribution.edition,
      entries,
    };
  }

  private async scanInstalledModules(): Promise<void> {
    const preinstalled = new Set(this.distribution.preinstalledModules);
    const modulesDir = getPiwinModulesDir(this.options.piwinRoot);

    for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
      if (id === 'browser') {
        this.installedMap.set(id, { installed: true, installOrigin: 'bundled', compatible: true, version: 'bundled' });
        continue;
      }
      const override = this.options.installedModulesOverride?.[id];
      if (override !== undefined) {
        this.installedMap.set(id, override);
        continue;
      }

      // Check installed offline package first (takes precedence over bundled/missing).
      const manifestPath = join(modulesDir, id, 'module.manifest.json');
      if (existsSync(manifestPath)) {
        try {
          const raw = await readFile(manifestPath, 'utf8');
          const parsed = parseInstalledModuleManifest(id, raw);
          if (parsed.ok) {
            this.installedMap.set(id, {
              installed: true,
              installOrigin: 'installed-package',
              compatible: true,
              version: parsed.manifest.version,
              ...(parsed.manifest.entryPoint
                ? { entryPoint: parsed.manifest.entryPoint }
                : {}),
              ...(parsed.manifest.dependencies
                ? { dependencies: parsed.manifest.dependencies }
                : {}),
            });
          } else {
            this.installedMap.set(id, {
              installed: true,
              installOrigin: 'installed-package',
              compatible: false,
              corrupted: parsed.reason === 'corrupted',
              apiMismatch: parsed.reason === 'api-mismatch',
            });
          }
          continue;
        } catch {
          this.installedMap.set(id, {
            installed: true,
            installOrigin: 'installed-package',
            compatible: false,
            corrupted: true,
          });
          continue;
        }
      }

      if (preinstalled.has(id)) {
        this.installedMap.set(id, {
          installed: true,
          installOrigin: 'bundled',
          compatible: true,
          version: 'bundled',
        });
      } else {
        this.installedMap.set(id, {
          installed: false,
          installOrigin: 'missing',
          compatible: false,
        });
      }
    }
  }

  private async loadOrMigrateConfiguredPreferences(): Promise<void> {
    const configPath = getPiwinConfigPath(this.options.piwinRoot);
    const preinstalled = new Set(this.distribution.preinstalledModules);

    if (!existsSync(configPath)) {
      // Fresh install: apply the distribution preinstall manifest without writing a legacy backup.
      const defaults = createDefaultFeatureModulesConfig(this.distribution.edition);
      for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
        this.configuredMap.set(id, defaults.entries[id]?.enabled ?? preinstalled.has(id));
      }
      return;
    }

    let rawParsed: Record<string, unknown> | undefined;
    try {
      const rawText = await readFile(configPath, 'utf8');
      const parsed: unknown = JSON.parse(rawText);
      if (parsed && typeof parsed === 'object') {
        rawParsed = parsed as Record<string, unknown>;
      }
    } catch {
      // Corrupted config.json: fall back safely to distribution defaults without overwriting user file.
      for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
        this.configuredMap.set(id, preinstalled.has(id));
      }
      return;
    }

    const currentSnapshot = await this.options.settingsService.getSnapshot();
    const existingModules = currentSnapshot.config.modules;

    if (existingModules) {
      // Already migrated or explicitly configured: never overwrite user choices.
      for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
        const explicit = existingModules.entries[id]?.enabled;
        this.configuredMap.set(id, explicit ?? preinstalled.has(id));
      }
      return;
    }

    // Legacy config.json without `modules` block: create timestamped backup first, then migrate once.
    const backupPath = `${configPath}.pre-modules-${formatBackupTimestamp()}.bak`;
    await copyFile(configPath, backupPath);
    this.lastBackupPath = backupPath;

    const migrated = buildLegacyUpgradeModulesConfig(rawParsed ?? {});
    await this.options.settingsService.apply({
      expectedRevision: currentSnapshot.revision,
      mutations: [
        {
          kind: 'replace-domain',
          domain: 'modules',
          value: migrated,
        },
      ],
    });

    for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
      this.configuredMap.set(id, migrated.entries[id]?.enabled === true);
    }
  }

  private scanInstalledModulesSync(): void {
    const preinstalled = new Set(this.distribution.preinstalledModules);
    const modulesDir = getPiwinModulesDir(this.options.piwinRoot);

    for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
      if (id === 'browser') {
        this.installedMap.set(id, { installed: true, installOrigin: 'bundled', compatible: true, version: 'bundled' });
        continue;
      }
      const override = this.options.installedModulesOverride?.[id];
      if (override !== undefined) {
        this.installedMap.set(id, override);
        continue;
      }

      const manifestPath = join(modulesDir, id, 'module.manifest.json');
      if (existsSync(manifestPath)) {
        try {
          const raw = readFileSync(manifestPath, 'utf8');
          const parsed = parseInstalledModuleManifest(id, raw);
          if (parsed.ok) {
            this.installedMap.set(id, {
              installed: true,
              installOrigin: 'installed-package',
              compatible: true,
              version: parsed.manifest.version,
              ...(parsed.manifest.entryPoint
                ? { entryPoint: parsed.manifest.entryPoint }
                : {}),
              ...(parsed.manifest.dependencies
                ? { dependencies: parsed.manifest.dependencies }
                : {}),
            });
          } else {
            this.installedMap.set(id, {
              installed: true,
              installOrigin: 'installed-package',
              compatible: false,
              corrupted: parsed.reason === 'corrupted',
              apiMismatch: parsed.reason === 'api-mismatch',
            });
          }
          continue;
        } catch {
          this.installedMap.set(id, {
            installed: true,
            installOrigin: 'installed-package',
            compatible: false,
            corrupted: true,
          });
          continue;
        }
      }

      if (preinstalled.has(id)) {
        this.installedMap.set(id, {
          installed: true,
          installOrigin: 'bundled',
          compatible: true,
          version: 'bundled',
        });
      } else {
        this.installedMap.set(id, {
          installed: false,
          installOrigin: 'missing',
          compatible: false,
        });
      }
    }
  }

  private loadOrMigrateConfiguredPreferencesSync(): void {
    const configPath = getPiwinConfigPath(this.options.piwinRoot);
    const preinstalled = new Set(this.distribution.preinstalledModules);

    if (!existsSync(configPath)) {
      const defaults = createDefaultFeatureModulesConfig(this.distribution.edition);
      for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
        this.configuredMap.set(id, defaults.entries[id]?.enabled ?? preinstalled.has(id));
      }
      return;
    }

    let rawParsed: Record<string, unknown> | undefined;
    try {
      const rawText = readFileSync(configPath, 'utf8');
      const parsed: unknown = JSON.parse(rawText);
      if (parsed && typeof parsed === 'object') {
        rawParsed = parsed as Record<string, unknown>;
      }
    } catch {
      for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
        this.configuredMap.set(id, preinstalled.has(id));
      }
      return;
    }

    const normalized = normalizePiwinConfig(rawParsed);
    if (normalized.modules) {
      for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
        const explicit = normalized.modules.entries[id]?.enabled;
        this.configuredMap.set(id, explicit ?? preinstalled.has(id));
      }
      return;
    }

    // Legacy config without `modules`: backup first, then persist atomically without touching other sections.
    const backupPath = `${configPath}.pre-modules-${formatBackupTimestamp()}.bak`;
    copyFileSync(configPath, backupPath);
    this.lastBackupPath = backupPath;

    const migrated = buildLegacyUpgradeModulesConfig(rawParsed ?? {});
    const updated = {
      schemaVersion: PIWIN_SETTINGS_SCHEMA_VERSION,
      ...normalized,
      modules: migrated,
    };
    mkdirSync(dirname(configPath), { recursive: true });
    const tmpPath = `${configPath}.modules-migrate-${process.pid}.tmp`;
    writeFileSync(tmpPath, `${JSON.stringify(updated, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    renameSync(tmpPath, configPath);

    for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
      this.configuredMap.set(id, migrated.entries[id]?.enabled === true);
    }
  }
}
