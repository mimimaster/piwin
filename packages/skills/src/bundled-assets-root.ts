import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PIWIN_BUNDLED_ASSETS_ROOT_ENV = 'PIWIN_BUNDLED_ASSETS_ROOT';
export const PIWIN_MODULE_ASSETS_ROOTS_ENV = 'PIWIN_MODULE_ASSETS_ROOTS';

export function resolveBundledAssetsRoot(options: {
  layoutPath: string;
  moduleUrl: string;
  relativeFallback: string;
  env?: NodeJS.ProcessEnv;
}): string {
  const env = options.env ?? process.env;
  const root = env[PIWIN_BUNDLED_ASSETS_ROOT_ENV]?.trim();
  if (root) {
    return join(root, options.layoutPath);
  }
  return join(dirname(fileURLToPath(options.moduleUrl)), options.relativeFallback);
}

export function resolveModuleBundledAssetsDirs(
  layoutPath: string,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const raw = env[PIWIN_MODULE_ASSETS_ROOTS_ENV]?.trim();
  if (!raw) return [];
  const out: string[] = [];
  for (const root of raw.split(delimiter)) {
    const trimmed = root.trim();
    if (!trimmed) continue;
    const candidate = join(trimmed, layoutPath);
    if (!out.includes(candidate)) {
      out.push(candidate);
    }
  }
  return out;
}

export function resolveBundledSkillsRoot(env?: NodeJS.ProcessEnv): string {
  return resolveBundledAssetsRoot({
    layoutPath: 'skills',
    moduleUrl: import.meta.url,
    relativeFallback: '../../../skills',
    ...(env ? { env } : {}),
  });
}

export function resolveBundledSkillsRoots(env?: NodeJS.ProcessEnv): string[] {
  const primary = resolveBundledSkillsRoot(env);
  const extras = resolveModuleBundledAssetsDirs('skills', env);
  return [primary, ...extras.filter((dir) => dir !== primary)];
}
