import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ensureBundledExtensionsInstalled } from './ensure-bundled-extensions.js';

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

describe('ensureBundledExtensionsInstalled', () => {
  it('includes extension assets made available by a verified optional module without losing Core or user files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'piwin-optional-ext-'));
    const piwinRoot = join(root, 'piwin');
    const core = join(root, 'core');
    const dual = join(root, 'knowledge-assets');
    const layout = join('agent-host', 'bundled-extensions');
    for (const path of [join(core, layout), join(dual, layout), join(piwinRoot, 'extensions')]) {
      await mkdir(path, { recursive: true });
    }
    const marker = '// @piwin-bundled-extension';
    await writeFile(join(core, layout, 'core.ts'), marker + '\n// core');
    await writeFile(join(dual, layout, 'llm-wiki.ts'), marker + '\n// wiki');
    await writeFile(join(piwinRoot, 'extensions', 'user.ts'), '// user-owned');
    vi.stubEnv('PIWIN_BUNDLED_ASSETS_ROOT', core);
    vi.stubEnv('PIWIN_MODULE_ASSETS_ROOTS', dual);
    try {
      expect(await ensureBundledExtensionsInstalled(piwinRoot)).toEqual(['core', 'llm-wiki']);
      vi.stubEnv('PIWIN_MODULE_ASSETS_ROOTS', '');
      await ensureBundledExtensionsInstalled(piwinRoot);
      expect(await exists(join(piwinRoot, 'extensions', 'llm-wiki.ts'))).toBe(false);
      expect(await exists(join(piwinRoot, 'extensions', 'core.ts'))).toBe(true);
      expect(await exists(join(piwinRoot, 'extensions', 'user.ts'))).toBe(true);
    } finally {
      vi.unstubAllEnvs();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refreshes package dirs when npm fingerprint changes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'piwin-bundled-ext-'));
    const bundled = join(root, 'bundled');
    const piwinRoot = join(root, 'piwin');
    const pkg = join(bundled, 'pi-anthropic-auth');
    await mkdir(pkg, { recursive: true });
    await writeFile(join(pkg, 'index.ts'), 'export default async function () {}');
    await writeFile(
      join(pkg, 'package.json'),
      JSON.stringify({
        name: '@gotgenes/pi-anthropic-auth',
        version: '2.0.8',
        piwin: { bundledFrom: 'npm:@gotgenes/pi-anthropic-auth', npmVersion: '2.0.8' },
      }),
    );

    const first = await ensureBundledExtensionsInstalled(piwinRoot, bundled);
    expect(first).toContain('pi-anthropic-auth');

    const targetPkg = join(piwinRoot, 'extensions', 'pi-anthropic-auth', 'package.json');
    expect(JSON.parse(await readFile(targetPkg, 'utf8')).version).toBe('2.0.8');

    // Same fingerprint → no reinstall
    const second = await ensureBundledExtensionsInstalled(piwinRoot, bundled);
    expect(second).toEqual([]);

    // Bump version → refresh
    await writeFile(
      join(pkg, 'package.json'),
      JSON.stringify({
        name: '@gotgenes/pi-anthropic-auth',
        version: '2.0.9',
        piwin: { bundledFrom: 'npm:@gotgenes/pi-anthropic-auth', npmVersion: '2.0.9' },
      }),
    );
    await writeFile(join(pkg, 'index.ts'), 'export default async function () { /* v2.0.9 */ }');
    const third = await ensureBundledExtensionsInstalled(piwinRoot, bundled);
    expect(third).toContain('pi-anthropic-auth');
    expect(JSON.parse(await readFile(targetPkg, 'utf8')).version).toBe('2.0.9');
  });

  it('removes bundled modules that are no longer shipped', async () => {
    const root = await mkdtemp(join(tmpdir(), 'piwin-bundled-ext-unship-'));
    const bundled = join(root, 'bundled');
    const piwinRoot = join(root, 'piwin');
    const compactPkg = join(bundled, 'compact');
    await mkdir(compactPkg, { recursive: true });
    await writeFile(
      join(compactPkg, 'index.ts'),
      '/**\n * @piwin-bundled-extension\n */\nexport default async function () {}\n',
    );
    await writeFile(
      join(compactPkg, 'package.json'),
      JSON.stringify({
        name: 'compact',
        version: '1.1.0',
        piwin: { bundledFrom: 'piwin:compact', npmVersion: '1.1.0' },
      }),
    );
    await writeFile(
      join(bundled, 'path-guard.ts'),
      '/**\n * @piwin-bundled-extension\n */\nexport default async function () {}\n',
    );

    await ensureBundledExtensionsInstalled(piwinRoot, bundled);
    const extensionsDir = join(piwinRoot, 'extensions');
    expect(await exists(join(extensionsDir, 'compact', 'index.ts'))).toBe(true);
    expect(await exists(join(extensionsDir, 'path-guard.ts'))).toBe(true);

    await writeFile(join(extensionsDir, 'mine.ts'), 'export default function () {}\n');
    await writeFile(
      join(extensionsDir, 'compact.ts'),
      '/**\n * @piwin-bundled-extension\n */\nexport default async function () {}\n',
    );

    await rm(compactPkg, { recursive: true, force: true });
    const after = await ensureBundledExtensionsInstalled(piwinRoot, bundled);
    expect(after).toEqual([]);
    expect(await exists(join(extensionsDir, 'compact'))).toBe(false);
    expect(await exists(join(extensionsDir, 'compact.ts'))).toBe(false);
    expect(await exists(join(extensionsDir, 'path-guard.ts'))).toBe(true);
    expect(await exists(join(extensionsDir, 'mine.ts'))).toBe(true);
  });

  it('refreshes a single-file module only when a higher bundled version ships and it is still ours', async () => {
    const root = await mkdtemp(join(tmpdir(), 'piwin-bundled-ext-single-'));
    const bundled = join(root, 'bundled');
    const piwinRoot = join(root, 'piwin');
    await mkdir(bundled, { recursive: true });
    const shipped = join(bundled, 'goal.ts');
    const installed = join(piwinRoot, 'extensions', 'goal.ts');
    const withVersion = (version: number | null, body: string): string =>
      `/**\n * @piwin-bundled-extension\n${version === null ? '' : ` * @piwin-bundled-version ${version}\n`} */\n${body}\n`;

    await writeFile(shipped, withVersion(null, 'export const v = 1;'));
    expect(await ensureBundledExtensionsInstalled(piwinRoot, bundled)).toContain('goal');

    // Same (untagged) version: left alone.
    expect(await ensureBundledExtensionsInstalled(piwinRoot, bundled)).toEqual([]);

    // A tagged, higher version refreshes an untagged install.
    await writeFile(shipped, withVersion(2, 'export const v = 2;'));
    expect(await ensureBundledExtensionsInstalled(piwinRoot, bundled)).toContain('goal');
    expect(await readFile(installed, 'utf8')).toContain('export const v = 2;');

    // A user copy without the marker is never overwritten.
    await writeFile(installed, 'export const mine = true;\n');
    await writeFile(shipped, withVersion(3, 'export const v = 3;'));
    expect(await ensureBundledExtensionsInstalled(piwinRoot, bundled)).toEqual([]);
    expect(await readFile(installed, 'utf8')).toBe('export const mine = true;\n');
    await rm(root, { recursive: true, force: true });
  });

  it('refreshes a vendored package when only the piwin patch number changes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'piwin-bundled-ext-patch-'));
    const bundled = join(root, 'bundled');
    const piwinRoot = join(root, 'piwin');
    const pkg = join(bundled, 'pi-deepseek-cache');
    await mkdir(pkg, { recursive: true });
    const manifest = (patch?: number): string =>
      JSON.stringify({
        name: 'pi-deepseek-cache',
        version: '1.0.4',
        piwin: {
          bundledFrom: 'npm:@rohaquinlop/pi-deepseek-cache',
          npmVersion: '1.0.4',
          ...(patch ? { patch } : {}),
        },
      });
    await writeFile(join(pkg, 'index.ts'), 'export default () => "upstream";');
    await writeFile(join(pkg, 'package.json'), manifest());
    expect(await ensureBundledExtensionsInstalled(piwinRoot, bundled)).toContain('pi-deepseek-cache');

    await writeFile(join(pkg, 'index.ts'), 'export default () => "patched";');
    await writeFile(join(pkg, 'package.json'), manifest(1));
    expect(await ensureBundledExtensionsInstalled(piwinRoot, bundled)).toContain('pi-deepseek-cache');
    expect(await readFile(join(piwinRoot, 'extensions', 'pi-deepseek-cache', 'index.ts'), 'utf8')).toContain(
      'patched',
    );
    expect(await ensureBundledExtensionsInstalled(piwinRoot, bundled)).toEqual([]);
    await rm(root, { recursive: true, force: true });
  });
});
