#!/usr/bin/env node
/**
 * Build all 7 standalone official optional module packages (`dist-modules/<id>/`)
 * conforming to ADR 0106 `OfficialModulePackageManifest`.
 *
 * Each built directory contains:
 *   - `module.manifest.json` (formatVersion: 1, apiVersion: 1, deterministic payloadSha256,
 *     and Ed25519 signature by default)
 *   - `payload/host-entry.mjs` (bundled `OfficialHostModuleEntry` runtime code)
 *   - `payload/bundled-assets/...` (module-exclusive skills, extensions, themes, pets)
 *   - `payload/node_modules/...` (if an optional module needs exclusive npm dependencies)
 *
 * Usage:
 *   node scripts/build-official-modules.mjs [--outdir dist-modules] [--version 0.2.20] [--archives]
 */
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { cp, lstat, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import {
  MODULE_BUILD_ASSETS,
  OPTIONAL_MODULE_IDS,
  PIWIN_MODULE_API_VERSION,
} from './lib/edition-manifest.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const EXCLUSIVE_EXTERNAL_VERSIONS = {
  'playwright-core': '1.61.1',
  '@medv/finder': '4.0.2',
};

/**
 * Host-shared external packages that live in `dist-host/node_modules/`.
 * Because installed module payloads live under `~/.piwin/modules/<id>/payload/`
 * outside `dist-host/`, `host-entry.mjs` cannot resolve bare imports for these
 * packages via standard ancestor `node_modules` walks; instead we resolve them
 * via `PIWIN_HOST_NODE_MODULES` at runtime.
 */
const HOST_SHARED_EXTERNALS = [
  '@earendil-works/pi-coding-agent',
  '@earendil-works/pi-codemode',
  '@earendil-works/pi-ai',
  '@earendil-works/pi-tui',
  '@silvia-odwyer/photon-node',
  'esbuild',
  'node-pty',
  'sharp',
  'undici',
  'google-auth-library',
];

function readArg(argv, flag) {
  const idx = argv.indexOf(flag);
  return idx !== -1 ? argv[idx + 1] : undefined;
}

function run(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, {
    cwd: options.cwd ?? root,
    stdio: 'inherit',
    env: options.env ?? process.env,
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed with status ${result.status}`);
  }
}

async function pathExists(p) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function computePayloadSha256(payloadDir) {
  const absRoot = resolve(payloadDir);
  const files = [];
  async function walk(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(dir, entry.name);
      const st = await lstat(full);
      if (st.isSymbolicLink()) {
        throw new Error(`Refusing symlink in module payload: ${full}`);
      }
      if (st.isDirectory()) {
        await walk(full);
      } else if (st.isFile()) {
        files.push(full);
      }
    }
  }
  if (await pathExists(absRoot)) {
    await walk(absRoot);
  }
  const sorted = files
    .map((absPath) => ({
      absPath,
      relPosix: relative(absRoot, absPath).split('\\').join('/'),
    }))
    .sort((a, b) => (a.relPosix < b.relPosix ? -1 : a.relPosix > b.relPosix ? 1 : 0));

  const hash = createHash('sha256');
  for (const item of sorted) {
    const bytes = await readFile(item.absPath);
    hash.update(item.relPosix, 'utf8');
    hash.update('\0');
    hash.update(String(bytes.byteLength), 'utf8');
    hash.update('\0');
    hash.update(bytes);
    hash.update('\n');
  }
  return hash.digest('hex');
}

async function copyAssetIfPresent(fromAbs, toAbs) {
  if (!(await pathExists(fromAbs))) return false;
  await mkdir(dirname(toAbs), { recursive: true });
  await cp(fromAbs, toAbs, { recursive: true, force: true });
  return true;
}

/**
 * Prune non-runtime metadata and `.bin` symlinks from `payload/node_modules`
 * while preserving all runtime JS/JSON/native files.
 */
async function cleanModuleNodeModules(nodeModulesDir) {
  await rm(join(nodeModulesDir, '.bin'), { recursive: true, force: true });
  await rm(join(nodeModulesDir, '.package-lock.json'), { force: true });

  async function walk(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(dir, entry.name);
      const st = await lstat(full);
      if (st.isSymbolicLink()) {
        await rm(full, { recursive: true, force: true });
        continue;
      }
      if (st.isDirectory()) {
        await walk(full);
        continue;
      }
      if (
        entry.name.endsWith('.d.ts') ||
        entry.name.endsWith('.d.mts') ||
        entry.name.endsWith('.d.cts') ||
        entry.name.endsWith('.map')
      ) {
        await rm(full, { force: true });
      }
    }
  }
  if (await pathExists(nodeModulesDir)) {
    await walk(nodeModulesDir);
  }
}

function isValidIdent(key) {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key);
}

/**
 * Esbuild plugin rewriting Host-shared external imports (like `sharp`,
 * `@earendil-works/pi-ai`, `undici`) inside standalone `host-entry.mjs` bundles
 * into dynamic loaders anchored on `PIWIN_HOST_NODE_MODULES`.
 */
async function createHostSharedExternalShimPlugin() {
  const sortedPrefixes = [...HOST_SHARED_EXTERNALS].sort((a, b) => b.length - a.length);
  const exportCache = new Map();

  async function getShimCode(specifier, resolvedPath) {
    const cacheKey = `${specifier}\0${resolvedPath}`;
    if (exportCache.has(cacheKey)) {
      return exportCache.get(cacheKey);
    }
    let modKeys = [];
    let hasDefault = false;
    try {
      const loaded = await import(pathToFileURL(resolvedPath).href);
      hasDefault = 'default' in loaded;
      modKeys = Object.keys(loaded).filter(
        (key) => key !== 'default' && key !== '__esModule' && isValidIdent(key),
      );
    } catch {
      hasDefault = true;
    }

    const lines = [
      'const hostImport = typeof globalThis.__piwinImportHostModule === "function"',
      '  ? globalThis.__piwinImportHostModule',
      '  : (spec) => import(spec);',
      `const mod = await hostImport(${JSON.stringify(specifier)});`,
    ];
    if (hasDefault) {
      lines.push('export default mod.default ?? mod;');
    }
    for (const key of modKeys) {
      lines.push(`export const ${key} = mod[${JSON.stringify(key)}];`);
    }
    const code = `${lines.join('\n')}\n`;
    exportCache.set(cacheKey, code);
    return code;
  }

  return {
    name: 'piwin-module-host-external-shim',
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /^[^./]/ }, async (args) => {
        if (args.namespace === 'piwin-host-ext' || args.pluginData?.skipHostShim) {
          return undefined;
        }
        const matched = sortedPrefixes.some(
          (pkg) => args.path === pkg || args.path.startsWith(`${pkg}/`),
        );
        if (!matched) {
          return undefined;
        }
        const resolved = await pluginBuild.resolve(args.path, {
          resolveDir: args.resolveDir || dirname(args.importer || root),
          kind: args.kind || 'import-statement',
          pluginData: { skipHostShim: true },
        });
        if (resolved.errors.length > 0 || !resolved.path) {
          return { errors: resolved.errors };
        }
        return {
          path: args.path,
          namespace: 'piwin-host-ext',
          pluginData: { resolvedPath: resolved.path },
        };
      });

      pluginBuild.onLoad({ filter: /.*/, namespace: 'piwin-host-ext' }, async (args) => {
        const contents = await getShimCode(args.path, args.pluginData.resolvedPath);
        return {
          contents,
          loader: 'js',
          resolveDir: root,
        };
      });
    },
  };
}

function canonicalizeManifestForSignature(manifest) {
  const unsigned = {
    formatVersion: manifest.formatVersion,
    moduleId: manifest.moduleId,
    version: manifest.version,
    apiVersion: manifest.apiVersion,
    target: manifest.target,
    payloadSha256: manifest.payloadSha256,
    ...(manifest.entryPoint !== undefined ? { entryPoint: manifest.entryPoint } : {}),
    ...(manifest.assets !== undefined ? { assets: [...manifest.assets] } : {}),
    ...(manifest.dependencies !== undefined ? { dependencies: [...manifest.dependencies] } : {}),
    ...(manifest.keyId !== undefined ? { keyId: manifest.keyId } : {}),
  };
  return Buffer.from(JSON.stringify(unsigned), 'utf8');
}

async function resolveSigningKey(argv) {
  if (argv.includes('--allow-unsigned')) {
    return null;
  }
  const keyId =
    readArg(argv, '--key-id') ??
    process.env.PIWIN_MODULE_SIGNING_KEY_ID?.trim() ??
    'official-v1';

  const inlinePem = process.env.PIWIN_MODULE_SIGNING_PRIVATE_KEY?.trim();
  if (inlinePem) {
    return { keyId, privateKey: createPrivateKey(inlinePem) };
  }

  const explicitPath =
    readArg(argv, '--signing-key') ?? process.env.PIWIN_MODULE_SIGNING_PRIVATE_KEY_PATH?.trim();
  const candidates = explicitPath
    ? [resolve(explicitPath)]
    : [join(homedir(), '.piwin', 'keys', 'official-module-v1.pem')];

  for (const candidate of candidates) {
    if (await pathExists(candidate)) {
      const pem = await readFile(candidate, 'utf8');
      return { keyId, privateKey: createPrivateKey(pem) };
    }
  }

  throw new Error(
    `Ed25519 signing key not found (checked ${candidates.join(', ')}). ` +
      'Provide PIWIN_MODULE_SIGNING_PRIVATE_KEY / PIWIN_MODULE_SIGNING_PRIVATE_KEY_PATH, ' +
      'or pass --allow-unsigned for unsigned local tests.',
  );
}

async function main() {
  const argv = process.argv.slice(2);
  const outdir = resolve(root, readArg(argv, '--outdir') ?? 'dist-modules');
  const rootPkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const version = readArg(argv, '--version') ?? rootPkg.version ?? '0.0.0';
  const signing = await resolveSigningKey(argv);
  const archives = argv.includes('--archives');
  if (archives && (!signing || !/^[0-9]+(?:\.[0-9]+){2}(?:-[0-9A-Za-z][0-9A-Za-z.-]*)?$/.test(version))) {
    throw new Error('Release archives require signing and a valid --version.');
  }
  const hostShimPlugin = await createHostSharedExternalShimPlugin();

  await rm(outdir, { recursive: true, force: true });
  await mkdir(outdir, { recursive: true });

  const builtSummary = [];
  for (const moduleId of OPTIONAL_MODULE_IDS) {
    const moduleDir = join(outdir, moduleId);
    const payloadDir = join(moduleDir, 'payload');
    await mkdir(payloadDir, { recursive: true });

    const assetSpec = MODULE_BUILD_ASSETS[moduleId];
    const copiedAssets = [];

    for (const skillId of assetSpec.skills) {
      const destRel = `bundled-assets/skills/${skillId}`;
      if (await copyAssetIfPresent(join(root, 'skills', skillId), join(payloadDir, destRel))) {
        copiedAssets.push(destRel);
      }
    }
    for (const extFile of assetSpec.bundledExtensions) {
      const destRel = `bundled-assets/agent-host/bundled-extensions/${extFile}`;
      if (
        await copyAssetIfPresent(
          join(root, 'packages/agent-host/bundled-extensions', extFile),
          join(payloadDir, destRel),
        )
      ) {
        copiedAssets.push(destRel);
      }
    }
    for (const standaloneId of assetSpec.standaloneExtensions) {
      const destRel = `bundled-assets/agent-host/standalone-extensions/${standaloneId}`;
      if (
        await copyAssetIfPresent(
          join(root, 'packages/agent-host/standalone-extensions', standaloneId),
          join(payloadDir, destRel),
        )
      ) {
        copiedAssets.push(destRel);
      }
    }
    for (const dirRel of assetSpec.assetDirs) {
      const sourceRel =
        dirRel === 'theme/bundled'
          ? 'packages/theme/bundled'
          : dirRel === 'pet/bundled'
            ? 'packages/pet/bundled'
            : dirRel;
      const destRel = `bundled-assets/${dirRel}`;
      if (await copyAssetIfPresent(join(root, sourceRel), join(payloadDir, destRel))) {
        copiedAssets.push(destRel);
      }
    }

    // Install module-exclusive npm dependencies, if any. Browser dependencies are Core.
    if (assetSpec.exclusiveExternals.length > 0) {
      const dependencies = {};
      for (const dep of assetSpec.exclusiveExternals) {
        const depVersion = EXCLUSIVE_EXTERNAL_VERSIONS[dep];
        if (!depVersion) {
          throw new Error(`Missing pinned version for exclusive external "${dep}" in module "${moduleId}"`);
        }
        dependencies[dep] = depVersion;
      }
      await writeFile(
        join(payloadDir, 'package.json'),
        `${JSON.stringify(
          {
            name: `piwin-module-${moduleId}`,
            type: 'module',
            private: true,
            dependencies,
          },
          null,
          2,
        )}\n`,
        'utf8',
      );
      console.log(
        `[build-official-modules] installing exclusive deps for ${moduleId}: ${assetSpec.exclusiveExternals.join(', ')}`,
      );
      run('npm', ['install', '--omit=dev', '--no-package-lock', '--no-fund', '--no-audit'], {
        cwd: payloadDir,
        env: { ...process.env, npm_config_ignore_scripts: 'false' },
      });
      await cleanModuleNodeModules(join(payloadDir, 'node_modules'));
      for (const dep of assetSpec.exclusiveExternals) {
        if (!(await pathExists(join(payloadDir, 'node_modules', dep, 'package.json')))) {
          throw new Error(`Missing installed exclusive dependency "${dep}" in ${moduleId}/payload/node_modules`);
        }
      }
    }

    const entryPoint = 'host-entry.mjs';
    const entrySource = join(
      root,
      'packages/host-runtime/src/modules/entries',
      `${moduleId}-module-entry.ts`,
    );
    await build({
      entryPoints: [entrySource],
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      outfile: join(payloadDir, entryPoint),
      packages: 'bundle',
      external: assetSpec.exclusiveExternals,
      plugins: [hostShimPlugin],
      banner: {
        js: "import { createRequire as __piwinCreateRequire } from 'node:module'; const require = __piwinCreateRequire(import.meta.url);",
      },
      logLevel: 'warning',
    });

    await writeFile(
      join(payloadDir, 'module.mjs'),
      `export const OFFICIAL_MODULE = ${JSON.stringify(
        {
          moduleId,
          version,
          apiVersion: PIWIN_MODULE_API_VERSION,
          exclusiveExternals: assetSpec.exclusiveExternals,
        },
        null,
        2,
      )};\n`,
      'utf8',
    );

    const payloadSha256 = await computePayloadSha256(payloadDir);
    const manifest = {
      formatVersion: 1,
      moduleId,
      version,
      apiVersion: PIWIN_MODULE_API_VERSION,
      target: 'host',
      payloadSha256,
      entryPoint,
      assets: copiedAssets,
    };

    if (signing) {
      manifest.keyId = signing.keyId;
      const canonical = canonicalizeManifestForSignature(manifest);
      manifest.signature = sign(null, canonical, signing.privateKey).toString('base64url');
    }

    await writeFile(
      join(moduleDir, 'module.manifest.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
      'utf8',
    );
    const archive = archives ? `piwin-module-${moduleId}-${version}.tar.gz` : undefined;
    if (archive) {
      run('tar', ['-czf', archive, moduleId], {
        cwd: outdir, env: { ...process.env, COPYFILE_DISABLE: '1' },
      });
    }
    builtSummary.push({
      moduleId,
      ...(archive ? { archive } : {}),
      version,
      payloadSha256,
      assetCount: copiedAssets.length,
      signed: Boolean(signing),
      ...(signing ? { keyId: signing.keyId } : {}),
    });
  }

  await writeFile(
    join(outdir, 'index.json'),
    `${JSON.stringify({ apiVersion: PIWIN_MODULE_API_VERSION, version, modules: builtSummary }, null, 2)}\n`,
    'utf8',
  );
  console.log(
    `[build-official-modules] built ${builtSummary.length} official module packages in ${relative(root, outdir)} (signed=${Boolean(signing)})`,
  );
}

main().catch((err) => {
  console.error('[build-official-modules] FAILED:', err);
  process.exit(1);
});
