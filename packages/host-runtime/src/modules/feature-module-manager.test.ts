import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OFFICIAL_FEATURE_MODULE_IDS,
  PIWIN_FEATURE_MODULE_API_VERSION,
  type HostPush,
} from '@piwin/contracts';
import { SettingsService } from '../settings/settings-service.js';
import { FeatureModuleManager, resolveDistributionManifest } from './feature-module-manager.js';

const tempDirs: string[] = [];

async function makeTempRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'piwin-feature-modules-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('FeatureModuleManager (ADR 0106 Step 03)', () => {
  it('applies preinstall manifest on fresh standard and full installs without creating legacy backups', async () => {
    const standardRoot = await makeTempRoot();
    const standardManager = new FeatureModuleManager({
      piwinRoot: standardRoot,
      settingsService: new SettingsService({ piwinRoot: standardRoot }),
      distributionEdition: 'standard',
    });
    const standardSnap = await standardManager.initialize();
    expect(standardSnap.distributionEdition).toBe('standard');
    expect(standardSnap.effectiveModuleIds).toEqual(['browser']);
    expect(standardSnap.restartRequired).toBe(false);
    expect(standardManager.getMigrationBackupPath()).toBeUndefined();
    for (const mod of standardSnap.modules) {
      if (mod.id === 'browser') {
        expect(mod).toMatchObject({ installed: true, installOrigin: 'bundled', configuredEnabled: true, effectiveEnabled: true });
        continue;
      }
      expect(mod.installed).toBe(false);
      expect(mod.configuredEnabled).toBe(false);
      expect(mod.effectiveEnabled).toBe(false);
      expect(mod.inactiveReasons).toEqual(['not-installed']);
    }

    const fullRoot = await makeTempRoot();
    const fullManager = new FeatureModuleManager({
      piwinRoot: fullRoot,
      settingsService: new SettingsService({ piwinRoot: fullRoot }),
      distributionEdition: 'full',
    });
    const fullSnap = await fullManager.initialize();
    expect(fullSnap.distributionEdition).toBe('full');
    expect(fullSnap.effectiveModuleIds).toEqual([...OFFICIAL_FEATURE_MODULE_IDS]);
    expect(fullSnap.restartRequired).toBe(false);
    expect(fullManager.getMigrationBackupPath()).toBeUndefined();
    for (const mod of fullSnap.modules) {
      expect(mod.installed).toBe(true);
      expect(mod.installOrigin).toBe('bundled');
      expect(mod.effectiveEnabled).toBe(true);
      expect(mod.inactiveReasons).toEqual([]);
    }
  });

  it('does not let a developer edition variable pretend a built Standard Host bundles every module', async () => {
    const assets = await makeTempRoot();
    await writeFile(join(assets, 'distribution-manifest.json'), JSON.stringify({
      edition: 'standard', apiVersion: PIWIN_FEATURE_MODULE_API_VERSION, preinstalledModules: ['browser'],
    }));
    vi.stubEnv('PIWIN_EDITION', 'full');
    try {
      expect(resolveDistributionManifest({ bundledAssetsRoot: assets })).toMatchObject({
        edition: 'standard', preinstalledModules: ['browser'],
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('backs up legacy config before migrating, honors explicit opt-outs, preserves orchestration/remote, and is idempotent', async () => {
    const root = await makeTempRoot();
    const configPath = join(root, 'config.json');
    const legacyConfig = {
      schemaVersion: 2,
      hostMode: 'sdk',
      providers: [],
      flashcards: { enabled: false },
      automation: { enabled: false },
      subagents: {
        maxConcurrency: 4,
        schemes: [{ id: 'fusion', enabled: true }],
      },
      network: { proxyUrl: 'http://127.0.0.1:7890' },
    };
    const originalRaw = `${JSON.stringify(legacyConfig, null, 2)}\n`;
    await writeFile(configPath, originalRaw, 'utf8');
    const pairingPath = join(root, 'remote-access.json');
    await writeFile(pairingPath, JSON.stringify({ pairedDevices: [{ id: 'phone-1' }] }), 'utf8');

    const settingsService = new SettingsService({ piwinRoot: root });
    const manager = new FeatureModuleManager({
      piwinRoot: root,
      settingsService,
      distributionEdition: 'full',
    });
    const snap = await manager.initialize();

    const backupPath = manager.getMigrationBackupPath();
    expect(backupPath).toBeTruthy();
    expect(await readFile(backupPath!, 'utf8')).toBe(originalRaw);

    // Explicit legacy opt-outs honored; other features preserved.
    expect(manager.isEffective('study')).toBe(false);
    expect(manager.isEffective('automation')).toBe(false);
    expect(manager.isEffective('health')).toBe(true);
    expect(manager.isEffective('knowledge')).toBe(true);
    expect(manager.isEffective('creative')).toBe(true);
    expect(snap.modules.find((m) => m.id === 'study')?.inactiveReasons).toEqual([
      'disabled-by-user',
    ]);

    // Orchestration & remote config remain untouched.
    const saved = await settingsService.getSnapshot();
    expect(saved.config.modules?.initializedFrom).toBe('legacy-upgrade');
    expect(saved.config.subagents?.maxConcurrency).toBe(4);
    expect(saved.config.network?.proxyUrl).toBe('http://127.0.0.1:7890');
    expect(JSON.parse(await readFile(pairingPath, 'utf8'))).toEqual({
      pairedDevices: [{ id: 'phone-1' }],
    });

    // Repeated boot (idempotent): no second backup, user toggles never overwritten.
    await manager.setEnabled('health', false);
    const manager2 = new FeatureModuleManager({
      piwinRoot: root,
      settingsService: new SettingsService({ piwinRoot: root }),
      distributionEdition: 'full',
    });
    await manager2.initialize();
    expect(manager2.getMigrationBackupPath()).toBeUndefined();
    expect(manager2.isEffective('health')).toBe(false);
    expect(manager2.isEffective('study')).toBe(false);
    const backups = (await readdir(root)).filter((f) => f.includes('.pre-modules-'));
    expect(backups).toHaveLength(1);
  });

  it('reports not-installed on standard upgrade without auto-downloading, and handles corrupted/incompatible manifests', async () => {
    const root = await makeTempRoot();
    await writeFile(
      join(root, 'config.json'),
      JSON.stringify({ schemaVersion: 2, hostMode: 'sdk', providers: [] }),
      'utf8',
    );

    // Corrupted manifest for knowledge, wrong API version for study, valid package for health.
    const modulesDir = join(root, 'modules');
    await mkdir(join(modulesDir, 'knowledge'), { recursive: true });
    await writeFile(join(modulesDir, 'knowledge', 'module.manifest.json'), '{not-json', 'utf8');

    await mkdir(join(modulesDir, 'study'), { recursive: true });
    await writeFile(
      join(modulesDir, 'study', 'module.manifest.json'),
      JSON.stringify({
        formatVersion: 1,
        moduleId: 'study',
        version: '1.0.0',
        apiVersion: PIWIN_FEATURE_MODULE_API_VERSION + 99,
        target: 'host',
        payloadSha256: 'a'.repeat(64),
      }),
      'utf8',
    );

    await mkdir(join(modulesDir, 'health'), { recursive: true });
    await writeFile(
      join(modulesDir, 'health', 'module.manifest.json'),
      JSON.stringify({
        formatVersion: 1,
        moduleId: 'health',
        version: '1.2.3',
        apiVersion: PIWIN_FEATURE_MODULE_API_VERSION,
        target: 'host',
        payloadSha256: 'b'.repeat(64),
      }),
      'utf8',
    );

    const manager = new FeatureModuleManager({
      piwinRoot: root,
      settingsService: new SettingsService({ piwinRoot: root }),
      distributionEdition: 'standard',
    });
    const snap = await manager.initialize();

    expect(manager.isEffective('health')).toBe(true);
    expect(snap.modules.find((m) => m.id === 'health')?.installOrigin).toBe('installed-package');
    expect(snap.modules.find((m) => m.id === 'health')?.version).toBe('1.2.3');

    const knowledge = snap.modules.find((m) => m.id === 'knowledge')!;
    expect(knowledge.installed).toBe(true);
    expect(knowledge.compatible).toBe(false);
    expect(knowledge.effectiveEnabled).toBe(false);
    expect(knowledge.inactiveReasons).toEqual(['corrupted-manifest']);

    const study = snap.modules.find((m) => m.id === 'study')!;
    expect(study.installed).toBe(true);
    expect(study.compatible).toBe(false);
    expect(study.effectiveEnabled).toBe(false);
    expect(study.inactiveReasons).toEqual(['api-version-mismatch']);

    const creative = snap.modules.find((m) => m.id === 'creative')!;
    expect(creative.installed).toBe(false);
    expect(creative.configuredEnabled).toBe(true);
    expect(creative.effectiveEnabled).toBe(false);
    expect(creative.inactiveReasons).toEqual(['not-installed']);
  });

  it('serializes concurrent setEnabled saves and applies toggles strictly across two restarts', async () => {
    const root = await makeTempRoot();
    const pushes: HostPush[] = [];
    const settingsService = new SettingsService({ piwinRoot: root });

    // Boot 1 (full): all 8 effective.
    const boot1 = new FeatureModuleManager({
      piwinRoot: root,
      settingsService,
      distributionEdition: 'full',
      onPush: (push) => pushes.push(push),
    });
    await boot1.initialize();
    expect(boot1.isEffective('health')).toBe(true);
    expect(boot1.isEffective('browser')).toBe(true);

    // Concurrent saves must serialize cleanly without CAS errors.
    const [res1, res2] = await Promise.all([
      boot1.setEnabled('health', false),
      boot1.setEnabled('creative', false),
    ]);
    expect(res1.restartRequired).toBe(true);
    expect(res2.restartRequired).toBe(true);
    // Current process stays frozen until restart (never interrupts active runs).
    expect(boot1.isEffective('health')).toBe(true);
    expect(boot1.isEffective('browser')).toBe(true);
    expect(pushes.filter((p) => p.type === 'modules/updated').length).toBe(2);

    // Boot 2 (restart #1): health and creative are now disabled, restartRequired cleared.
    const boot2 = new FeatureModuleManager({
      piwinRoot: root,
      settingsService: new SettingsService({ piwinRoot: root }),
      distributionEdition: 'full',
    });
    const snap2 = await boot2.initialize();
    expect(snap2.restartRequired).toBe(false);
    expect(boot2.isEffective('health')).toBe(false);
    expect(boot2.isEffective('creative')).toBe(false);
    expect(boot2.isEffective('browser')).toBe(true);
    expect(boot2.checkCommandAccess('health/status').allowed).toBe(false);
    expect(boot2.checkCommandAccess('session/prompt').allowed).toBe(true);

    // Re-enable health -> pending-restart until Boot 3.
    const reEnable = await boot2.setEnabled('health', true);
    expect(reEnable.restartRequired).toBe(true);
    expect(reEnable.module.effectiveEnabled).toBe(false);
    expect(reEnable.module.inactiveReasons).toEqual(['pending-restart']);

    // Boot 3 (restart #2): health active again, creative still off.
    const boot3 = new FeatureModuleManager({
      piwinRoot: root,
      settingsService: new SettingsService({ piwinRoot: root }),
      distributionEdition: 'full',
    });
    const snap3 = await boot3.initialize();
    expect(snap3.restartRequired).toBe(false);
    expect(boot3.isEffective('health')).toBe(true);
    expect(boot3.isEffective('creative')).toBe(false);
    expect(boot3.isEffective('browser')).toBe(true);
  });

  it('restores native Browser for an existing Standard profile and never loads an old offline Browser package', async () => {
    const root = await makeTempRoot();
    const configPath = join(root, 'config.json');
    const legacyStandard = JSON.stringify({
      schemaVersion: 2,
      hostMode: 'sdk',
      providers: [],
      modules: {
        schemaVersion: 1,
        initializedFrom: 'standard',
        entries: { browser: { enabled: false }, knowledge: { enabled: false } },
      },
    });
    const legacyPackage = join(root, 'modules', 'browser', 'module.manifest.json');
    await mkdir(join(root, 'modules', 'browser'), { recursive: true });
    await writeFile(legacyPackage, 'old browser package');
    await writeFile(configPath, legacyStandard);
    const manager = new FeatureModuleManager({
      piwinRoot: root,
      settingsService: new SettingsService({ piwinRoot: root }),
      distributionEdition: 'standard',
    });
    const snapshot = manager.initializeSync();
    expect(snapshot.effectiveModuleIds).toEqual(['browser']);
    expect(snapshot.modules.find((module) => module.id === 'browser')).toMatchObject({
      installOrigin: 'bundled', effectiveEnabled: true, configuredEnabled: true,
    });
    await expect(manager.setEnabled('browser', false)).rejects.toThrow('native browser');
    expect(await readFile(configPath, 'utf8')).toBe(legacyStandard);
    expect(await readFile(legacyPackage, 'utf8')).toBe('old browser package');
  });

  it('enforces hard module dependencies and cross-module command access', async () => {
    const root = await makeTempRoot();
    const manager = new FeatureModuleManager({
      piwinRoot: root,
      settingsService: new SettingsService({ piwinRoot: root }),
      distributionEdition: 'full',
      installedModulesOverride: {
        study: {
          installed: true,
          installOrigin: 'installed-package',
          compatible: true,
          dependencies: ['knowledge'],
        },
        knowledge: {
          installed: false,
          installOrigin: 'missing',
          compatible: false,
        },
      },
    });
    const snap = await manager.initialize();
    expect(manager.isEffective('knowledge')).toBe(false);
    expect(manager.isEffective('study')).toBe(false);
    expect(snap.modules.find((m) => m.id === 'study')?.inactiveReasons).toEqual([
      'missing-dependency',
    ]);
    const cross = manager.checkCommandAccess('doccards/generate');
    expect(cross.allowed).toBe(false);
  });
});
