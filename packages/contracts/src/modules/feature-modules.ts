/**
 * Official Feature Modules & Shared-Kernel Editions contract (ADR 0106).
 *
 * Defines the stable feature IDs (including the native browser compatibility ID), two install manifests (`standard`
 * and `full`), persisted user preferences, runtime resolution status, offline
 * official package manifest, and Host IPC response payloads.
 *
 * Domain code MUST inspect effective module state (`effectiveEnabled`), never
 * branch on `edition === 'standard' | 'full'`.
 */

/** Stable Host/Client module contract API version. */
export const PIWIN_FEATURE_MODULE_API_VERSION = 1 as const;

/** Stable feature IDs reported over IPC, including the native browser. */
export const OFFICIAL_FEATURE_MODULE_IDS = [
  'health',
  'study',
  'knowledge',
  'creative',
  'browser',
  'personalization',
  'automation',
  'agent-backends',
] as const;

/** Union of the feature IDs understood by Host and Desktop. */
export type FeatureModuleId = (typeof OFFICIAL_FEATURE_MODULE_IDS)[number];

/** Shared-kernel distribution install manifest identifiers. */
export type PiwinEdition = 'standard' | 'full';

/** Declarative preinstall manifest describing which optional modules ship with an edition. */
export type FeatureModulePreinstallManifest = {
  edition: PiwinEdition;
  apiVersion: typeof PIWIN_FEATURE_MODULE_API_VERSION;
  preinstalledModules: readonly FeatureModuleId[];
  description: string;
};

/** Boot manifests: native Browser in both editions, optional modules preinstalled only in Full. */
export const OFFICIAL_PREINSTALL_MANIFESTS: Record<
  PiwinEdition,
  FeatureModulePreinstallManifest
> = {
  standard: {
    edition: 'standard',
    apiVersion: PIWIN_FEATURE_MODULE_API_VERSION,
    preinstalledModules: ['browser'],
    description:
      'Core workbench, including the native browser, Fusion and remote access.',
  },
  full: {
    edition: 'full',
    apiVersion: PIWIN_FEATURE_MODULE_API_VERSION,
    preinstalledModules: [...OFFICIAL_FEATURE_MODULE_IDS],
    description:
      'Core workbench plus all 7 official optional feature modules preinstalled.',
  },
};

const OFFICIAL_MODULE_ID_SET: ReadonlySet<string> = new Set(OFFICIAL_FEATURE_MODULE_IDS);

/** Type guard checking whether an unknown value is a valid official module ID. */
export function isFeatureModuleId(value: unknown): value is FeatureModuleId {
  return typeof value === 'string' && OFFICIAL_MODULE_ID_SET.has(value);
}

/** Optional official module IDs excluding the built-in native browser. */
export type OptionalFeatureModuleId = Exclude<FeatureModuleId, 'browser'>;

/** The old Browser module ID remains on the wire, not in the installable catalog. */
export function isOptionalFeatureModuleId(value: unknown): value is OptionalFeatureModuleId {
  return isFeatureModuleId(value) && value !== 'browser';
}

/** Type guard checking whether an unknown value is a valid edition identifier. */
export function isPiwinEdition(value: unknown): value is PiwinEdition {
  return value === 'standard' || value === 'full';
}

/** Return the official preinstall manifest for the given edition. */
export function getPreinstallManifest(
  edition: PiwinEdition,
): FeatureModulePreinstallManifest {
  return OFFICIAL_PREINSTALL_MANIFESTS[edition];
}

/** Persisted per-module user preference under `PiwinConfig.modules.entries`. */
export type FeatureModulePreference = {
  enabled: boolean;
};

/** Persisted module configuration block in `~/.piwin/config.json`. */
export type FeatureModulesConfig = {
  schemaVersion: 1;
  /** Informational origin of initial population; never used for runtime branching. */
  initializedFrom?: PiwinEdition | 'legacy-upgrade';
  /** Explicit per-module user preference (changes apply after Host restart). */
  entries: Partial<Record<FeatureModuleId, FeatureModulePreference>>;
};

/** Where an installed official module's code/assets come from. */
export type FeatureModuleInstallOrigin = 'bundled' | 'installed-package' | 'missing';

/** Structured reason explaining why a module is not currently effective. */
export type FeatureModuleInactiveReason =
  | 'not-installed'
  | 'api-version-mismatch'
  | 'corrupted-manifest'
  | 'runtime-load-failed'
  | 'missing-dependency'
  | 'disabled-by-user'
  | 'pending-restart';

/** Runtime status of one feature reported by Host. */
export type FeatureModuleState = {
  id: FeatureModuleId;
  displayName: string;
  displayNameZh: string;
  summary: string;
  summaryZh: string;
  /** Whether the module's runtime assets/code exist locally on this Host. */
  installed: boolean;
  installOrigin: FeatureModuleInstallOrigin;
  /** Semantic version of the installed package or Host build. */
  version?: string;
  /** Whether installed API version matches Host `PIWIN_FEATURE_MODULE_API_VERSION`. */
  compatible: boolean;
  /** Persisted user preference (what takes effect on next Host restart). */
  configuredEnabled: boolean;
  /** Whether the module is active in the CURRENT running Host process. */
  effectiveEnabled: boolean;
  /** True when persisted or installed state differs from the booted Host state. */
  restartRequired: boolean;
  /** Explicit reason(s) when `effectiveEnabled` is false. */
  inactiveReasons: readonly FeatureModuleInactiveReason[];
  /** Hard dependencies on other official modules. */
  dependencies: readonly FeatureModuleId[];
  /** Uninstalling or disabling never deletes user data on disk. */
  preservesUserData: true;
};

/** Complete Host snapshot of all 8 official modules and restart state. */
export type FeatureModuleSnapshot = {
  apiVersion: typeof PIWIN_FEATURE_MODULE_API_VERSION;
  /** Distribution manifest of the running Host binary (informational only). */
  distributionEdition: PiwinEdition;
  /** True when at least one module toggle/install/uninstall awaits Host restart. */
  restartRequired: boolean;
  /** Ordered list of all 8 official module states. */
  modules: readonly FeatureModuleState[];
  /** Convenience sorted list of currently active module IDs in this Host process. */
  effectiveModuleIds: readonly FeatureModuleId[];
};

/**
 * Offline official module package manifest (`module.manifest.json`) verified
 * before atomic installation on Host or Client (ADR 0106 §5).
 */
export type OfficialModulePackageManifest = {
  formatVersion: 1;
  moduleId: FeatureModuleId;
  version: string;
  apiVersion: number;
  target: 'host' | 'desktop';
  /** Lowercase hex SHA-256 over the canonical sorted payload file manifest. */
  payloadSha256: string;
  /** Relative entry module inside `payload/` (must not traverse). */
  entryPoint?: string;
  /** Relative asset paths inside `payload/` (must not traverse). */
  assets?: readonly string[];
  /** Optional Ed25519 signature (base64url) over canonical manifest payload. */
  signature?: string;
  /** Signing key identifier matching a trusted official key. */
  keyId?: string;
  /** Hard dependencies on other official modules. */
  dependencies?: readonly FeatureModuleId[];
};

/** Result returned by `modules/list`. */
export type FeatureModuleListData = {
  snapshot: FeatureModuleSnapshot;
};

/** Result returned by `modules/set-enabled`. */
export type FeatureModuleSetEnabledData = {
  module: FeatureModuleState;
  snapshot: FeatureModuleSnapshot;
  restartRequired: boolean;
};

/** Result returned by `modules/install`. */
export type FeatureModuleInstallData = {
  module: FeatureModuleState;
  snapshot: FeatureModuleSnapshot;
  restartRequired: boolean;
  previousVersion?: string;
};

/** Result returned by `modules/uninstall`. */
export type FeatureModuleUninstallData = {
  moduleId: FeatureModuleId;
  snapshot: FeatureModuleSnapshot;
  restartRequired: boolean;
  userDataPreserved: true;
};

/** Create a clean `FeatureModulesConfig` initialized from an edition manifest. */
export function createDefaultFeatureModulesConfig(
  edition: PiwinEdition = 'standard',
): FeatureModulesConfig {
  const preinstalled = new Set(getPreinstallManifest(edition).preinstalledModules);
  const entries: Partial<Record<FeatureModuleId, FeatureModulePreference>> = {};
  for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
    entries[id] = { enabled: preinstalled.has(id) };
  }
  return {
    schemaVersion: 1,
    initializedFrom: edition,
    entries,
  };
}

/** Normalize an untrusted persisted `FeatureModulesConfig` value safely. */
export function normalizeFeatureModulesConfig(
  raw: unknown,
): FeatureModulesConfig | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }
  const record = raw as Record<string, unknown>;
  const rawEntries = record['entries'];
  const entries: Partial<Record<FeatureModuleId, FeatureModulePreference>> = {};
  if (rawEntries && typeof rawEntries === 'object') {
    for (const [key, value] of Object.entries(rawEntries as Record<string, unknown>)) {
      if (!isFeatureModuleId(key)) continue;
      if (value && typeof value === 'object') {
        const enabled = (value as Record<string, unknown>)['enabled'];
        if (typeof enabled === 'boolean') {
          entries[key] = { enabled };
        }
      }
    }
  }
  const initializedFromRaw = record['initializedFrom'];
  const initializedFrom: PiwinEdition | 'legacy-upgrade' | undefined =
    initializedFromRaw === 'standard' ||
    initializedFromRaw === 'full' ||
    initializedFromRaw === 'legacy-upgrade'
      ? initializedFromRaw
      : undefined;

  return {
    schemaVersion: 1,
    ...(initializedFrom !== undefined ? { initializedFrom } : {}),
    entries,
  };
}
