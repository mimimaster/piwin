/**
 * Shared build-time edition manifest & pruning rules for `bundle-host.mjs`,
 * `package-desktop.mjs`, `smoke-bundled-host.mjs`, and `build-official-modules.mjs`
 * (ADR 0106).
 *
 * Pure ESM with zero workspace build prerequisites so `node scripts/...` and
 * `node --test scripts/lib/*.test.mjs` run directly.
 */

export const PIWIN_MODULE_API_VERSION = 1;

export const OFFICIAL_MODULE_IDS = Object.freeze([
  'health',
  'study',
  'knowledge',
  'creative',
  'browser',
  'personalization',
  'automation',
  'agent-backends',
]);

export const OPTIONAL_MODULE_IDS = Object.freeze(OFFICIAL_MODULE_IDS.filter((id) => id !== 'browser'));

/**
 * Per-feature assets and external dependencies. Optional assets are stripped from `standard`
 * builds and packaged into standalone official module packages (`dist-modules/<id>`).
 */
export const MODULE_BUILD_ASSETS = Object.freeze({
  health: Object.freeze({
    skills: [],
    bundledExtensions: [],
    standaloneExtensions: [],
    assetDirs: [],
    exclusiveExternals: [],
  }),
  study: Object.freeze({
    skills: ['generate-flashcards'],
    bundledExtensions: [],
    // Study Space is a separate marketplace extension, not shipped by Full or the Study module.
    standaloneExtensions: [],
    assetDirs: [],
    exclusiveExternals: [],
  }),
  knowledge: Object.freeze({
    skills: ['llm-wiki'],
    bundledExtensions: ['llm-wiki.ts'],
    standaloneExtensions: [],
    assetDirs: [],
    exclusiveExternals: [],
  }),
  creative: Object.freeze({
    skills: ['imagegen', 'videogen'],
    bundledExtensions: [],
    standaloneExtensions: [],
    assetDirs: [],
    exclusiveExternals: [],
  }),
  browser: Object.freeze({
    skills: [],
    bundledExtensions: [],
    standaloneExtensions: [],
    assetDirs: [],
    exclusiveExternals: ['playwright-core', '@medv/finder'],
  }),
  personalization: Object.freeze({
    skills: [],
    bundledExtensions: [],
    standaloneExtensions: [],
    assetDirs: ['theme/bundled', 'pet/bundled'],
    exclusiveExternals: [],
  }),
  automation: Object.freeze({
    skills: [],
    bundledExtensions: [],
    standaloneExtensions: [],
    assetDirs: [],
    exclusiveExternals: [],
  }),
  'agent-backends': Object.freeze({
    skills: [],
    bundledExtensions: [],
    standaloneExtensions: [],
    assetDirs: [],
    exclusiveExternals: [],
  }),
});

/**
 * Resolve build edition from CLI args (`--edition standard|full`) or env
 * (`PIWIN_EDITION`). Defaults to `'full'` when unspecified so legacy scripts
 * keep existing full behavior unless explicitly targeting `standard`.
 */
export function resolveBuildEdition(argv = process.argv.slice(2), env = process.env) {
  let raw;
  const idx = argv.indexOf('--edition');
  if (idx !== -1 && typeof argv[idx + 1] === 'string') {
    raw = argv[idx + 1].trim();
  } else {
    const eqArg = argv.find((arg) => arg.startsWith('--edition='));
    if (eqArg) {
      raw = eqArg.slice('--edition='.length).trim();
    } else if (typeof env.PIWIN_EDITION === 'string' && env.PIWIN_EDITION.trim().length > 0) {
      raw = env.PIWIN_EDITION.trim();
    }
  }
  if (raw === undefined) {
    return 'full';
  }
  if (raw !== 'standard' && raw !== 'full') {
    throw new Error(`Invalid edition "${raw}". Expected "standard" or "full".`);
  }
  return raw;
}

/** Return preinstalled module IDs for the given edition. */
export function getPreinstalledModulesForEdition(edition) {
  if (edition === 'standard') return ['browser'];
  if (edition === 'full') return [...OFFICIAL_MODULE_IDS];
  throw new Error(`Invalid edition "${edition}".`);
}

/** Build the JSON object written to `dist-host/bundled-assets/distribution-manifest.json`. */
export function buildDistributionManifest(edition) {
  return {
    edition,
    apiVersion: PIWIN_MODULE_API_VERSION,
    preinstalledModules: getPreinstalledModulesForEdition(edition),
  };
}

/** Return the set of external npm package names excluded for the given edition. */
export function getExcludedExternalsForEdition(edition) {
  const preinstalled = new Set(getPreinstalledModulesForEdition(edition));
  const excluded = new Set();
  for (const id of OFFICIAL_MODULE_IDS) {
    if (preinstalled.has(id)) continue;
    for (const dep of MODULE_BUILD_ASSETS[id].exclusiveExternals) {
      excluded.add(dep);
    }
  }
  return excluded;
}

/** Filter a dependency map `{ pkg: version }` for the target edition. */
export function filterExternalDepsForEdition(allExternalDeps, edition) {
  const excluded = getExcludedExternalsForEdition(edition);
  const filtered = {};
  for (const [dep, version] of Object.entries(allExternalDeps)) {
    if (!excluded.has(dep)) {
      filtered[dep] = version;
    }
  }
  return filtered;
}

/**
 * Determine whether a relative path under `bundled-assets/` should be included
 * in the target edition build.
 */
export function shouldIncludeBundledAsset(relPosixPath, edition) {
  const norm = relPosixPath.replaceAll('\\', '/').replace(/^\/+/, '');
  const preinstalled = new Set(getPreinstalledModulesForEdition(edition));

  for (const id of OFFICIAL_MODULE_IDS) {
    if (preinstalled.has(id)) continue;
    const assets = MODULE_BUILD_ASSETS[id];
    for (const skillId of assets.skills) {
      if (norm === `skills/${skillId}` || norm.startsWith(`skills/${skillId}/`)) {
        return false;
      }
    }
    for (const extFile of assets.bundledExtensions) {
      if (
        norm === `agent-host/bundled-extensions/${extFile}` ||
        norm.startsWith(`agent-host/bundled-extensions/${extFile.replace(/\.ts$/, '')}/`)
      ) {
        return false;
      }
    }
    for (const dirRel of assets.assetDirs) {
      if (norm === dirRel || norm.startsWith(`${dirRel}/`)) {
        return false;
      }
    }
  }
  return true;
}
