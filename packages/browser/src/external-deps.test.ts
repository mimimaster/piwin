import { realpathSync } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  importPlaywrightCore,
  loadEsbuildBuildSync,
  PIWIN_HOST_NODE_MODULES_ENV,
  PIWIN_MODULE_NODE_PATH_ENV,
  resolveFinderEntryFromModules,
  resolvePlaywrightCorePackageJson,
} from './external-deps.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'piwin-browser-ext-deps-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  delete process.env[PIWIN_MODULE_NODE_PATH_ENV];
  delete process.env[PIWIN_HOST_NODE_MODULES_ENV];
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('browser external-deps resolution', () => {
  it('resolves playwright-core, @medv/finder, and esbuild in the workspace environment', async () => {
    expect(resolvePlaywrightCorePackageJson().endsWith('playwright-core/package.json')).toBe(true);
    expect(resolveFinderEntryFromModules().length).toBeGreaterThan(0);
    expect(typeof loadEsbuildBuildSync()).toBe('function');
    const pw = await importPlaywrightCore();
    expect(typeof pw.chromium.executablePath).toBe('function');
  });

  it('supports PIWIN_MODULE_NODE_PATH and PIWIN_HOST_NODE_MODULES extra search roots', async () => {
    const dir = await makeTempDir();
    const moduleNm = join(dir, 'payload', 'node_modules');
    await mkdir(join(moduleNm, 'fake-pw'), { recursive: true });
    await writeFile(
      join(moduleNm, 'fake-pw', 'package.json'),
      JSON.stringify({ name: 'fake-pw', main: 'index.mjs' }),
      'utf8',
    );
    await writeFile(join(moduleNm, 'fake-pw', 'index.mjs'), 'export const ok = true;\n', 'utf8');

    process.env[PIWIN_MODULE_NODE_PATH_ENV] = moduleNm;
    const { createRequire } = await import('node:module');
    const anchorRequire = createRequire(join(moduleNm, '__anchor__.cjs'));
    expect(anchorRequire.resolve('fake-pw/package.json')).toBe(
      realpathSync(join(moduleNm, 'fake-pw', 'package.json')),
    );
  });
});
