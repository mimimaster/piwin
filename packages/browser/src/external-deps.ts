/**
 * Resolve optional external packages (`playwright-core`, `@medv/finder`, `esbuild`)
 * both from the local package graph (`full` / monorepo) and from installed
 * official module payload directories (`PIWIN_MODULE_NODE_PATH` /
 * `PIWIN_HOST_NODE_MODULES` when running in `standard` edition, ADR 0106).
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PIWIN_MODULE_NODE_PATH_ENV = 'PIWIN_MODULE_NODE_PATH';
export const PIWIN_HOST_NODE_MODULES_ENV = 'PIWIN_HOST_NODE_MODULES';

const localRequire = createRequire(import.meta.url);

function extraSearchRoots(envKeys: readonly string[]): string[] {
  const roots: string[] = [];
  for (const key of envKeys) {
    const raw = process.env[key]?.trim();
    if (!raw) continue;
    for (const part of raw.split(delimiter)) {
      const trimmed = part.trim();
      if (trimmed.length > 0 && !roots.includes(trimmed)) {
        roots.push(trimmed);
      }
    }
  }
  return roots;
}

function isModuleNotFound(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  if (code === 'MODULE_NOT_FOUND' || code === 'ERR_MODULE_NOT_FOUND') {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes('Cannot find module') ||
    message.includes('Cannot find package')
  );
}

function resolveFromExtraRoots(
  specifier: string,
  envKeys: readonly string[],
): string | undefined {
  for (const root of extraSearchRoots(envKeys)) {
    const anchor = join(root, '__piwin_resolve_anchor__.cjs');
    const scopedRequire = createRequire(anchor);
    try {
      return scopedRequire.resolve(specifier);
    } catch {
      // Try next configured module root.
    }
  }
  return undefined;
}

/** Resolve `playwright-core/package.json` from local or installed module `node_modules`. */
export function resolvePlaywrightCorePackageJson(): string {
  try {
    return localRequire.resolve('playwright-core/package.json');
  } catch (error) {
    if (isModuleNotFound(error)) {
      const resolved = resolveFromExtraRoots('playwright-core/package.json', [
        PIWIN_MODULE_NODE_PATH_ENV,
        PIWIN_HOST_NODE_MODULES_ENV,
      ]);
      if (resolved) return resolved;
    }
    throw error;
  }
}

/** Resolve `@medv/finder` entry path from local or installed module `node_modules`. */
export function resolveFinderEntryFromModules(): string {
  try {
    return localRequire.resolve('@medv/finder');
  } catch (error) {
    if (isModuleNotFound(error)) {
      const resolved = resolveFromExtraRoots('@medv/finder', [
        PIWIN_MODULE_NODE_PATH_ENV,
        PIWIN_HOST_NODE_MODULES_ENV,
      ]);
      if (resolved) return resolved;
    }
    throw error;
  }
}

/** Dynamically import `playwright-core`, falling back to `PIWIN_MODULE_NODE_PATH`. */
export async function importPlaywrightCore(): Promise<typeof import('playwright-core')> {
  try {
    return await import('playwright-core');
  } catch (error) {
    if (!isModuleNotFound(error)) {
      throw error;
    }
    const pkgJsonPath = resolvePlaywrightCorePackageJson();
    const pkgDir = dirname(pkgJsonPath);
    const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as {
      main?: string;
      module?: string;
    };
    const relEntry = pkg.module ?? pkg.main ?? 'index.mjs';
    const entryCandidates = [
      resolve(pkgDir, relEntry),
      resolve(pkgDir, 'index.mjs'),
      resolve(pkgDir, 'index.js'),
    ];
    const target = entryCandidates.find((candidate) => existsSync(candidate));
    if (!target) {
      throw error;
    }
    return (await import(pathToFileURL(target).href)) as typeof import('playwright-core');
  }
}

/** Load `esbuild.buildSync` from local `node_modules` or `PIWIN_HOST_NODE_MODULES`. */
export function loadEsbuildBuildSync(): typeof import('esbuild').buildSync {
  try {
    const mod = localRequire('esbuild') as typeof import('esbuild');
    return mod.buildSync;
  } catch (error) {
    if (isModuleNotFound(error)) {
      const resolved = resolveFromExtraRoots('esbuild', [
        PIWIN_HOST_NODE_MODULES_ENV,
        PIWIN_MODULE_NODE_PATH_ENV,
      ]);
      if (resolved) {
        const mod = localRequire(resolved) as typeof import('esbuild');
        return mod.buildSync;
      }
    }
    throw error;
  }
}
