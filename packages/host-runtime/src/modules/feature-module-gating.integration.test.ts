import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  APPLE_HEALTH_READ_CONTEXT_CAPABILITY_ID,
  OFFICIAL_FEATURE_MODULE_IDS,
  PIWIN_FEATURE_MODULE_API_VERSION,
  type ClientToolExecutionPort,
  type FeatureModuleId,
  type HostStatusData,
  type OfficialModulePackageManifest,
  type ResourceCatalog,
} from '@piwin/contracts';
import { HostRuntime } from '../host-runtime.js';
import { buildSessionHostTools } from '../tools/build-session-host-tools.js';
import { compileBlueprintForWorker } from '../blueprint-compiler.js';
import { createDefaultPiwinConfig } from '../config-store.js';
import { HealthToolRunBudget } from '../health-tool-run-budget.js';
import { SettingsService } from '../settings/settings-service.js';
import { FeatureModuleManager } from './feature-module-manager.js';
import {
  canonicalizeManifestForSignature,
  computePayloadDirectorySha256,
  installOfficialModulePackage,
  ModulePackageError,
  uninstallOfficialModulePackage,
} from './feature-module-installer.js';

const tempDirs: string[] = [];
const runtimes: HostRuntime[] = [];

async function makeTempDir(prefix = 'piwin-mod-int-'): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function trackRuntime(runtime: HostRuntime): HostRuntime {
  runtimes.push(runtime);
  return runtime;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const rt of runtimes.splice(0)) {
    await rt.dispose().catch(() => undefined);
  }
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function createMockHealthDevicePort(): ClientToolExecutionPort {
  return {
    hasCapableDevice: (capId: string) => capId === APPLE_HEALTH_READ_CONTEXT_CAPABILITY_ID,
    execute: vi.fn(async () => ({
      ok: true as const,
      deviceId: 'iphone-1',
      completedAt: new Date().toISOString(),
      result: { steps: 9000 },
    })),
  };
}

async function createOfficialPackageDir(input: {
  moduleId: FeatureModuleId;
  version: string;
  apiVersion?: number;
  files?: Record<string, string>;
  signWith?: { keyId: string; privateKey: import('node:crypto').KeyObject };
}): Promise<{ dir: string; sha256: string }> {
  const dir = await makeTempDir(`piwin-pkg-${input.moduleId}-`);
  const payloadDir = join(dir, 'payload');
  await mkdir(payloadDir, { recursive: true });
  const files = input.files ?? { 'index.mjs': `export const version = ${JSON.stringify(input.version)};\n` };
  for (const [rel, content] of Object.entries(files)) {
    const full = join(payloadDir, rel);
    await mkdir(join(full, '..'), { recursive: true });
    await writeFile(full, content, 'utf8');
  }
  const sha256 = await computePayloadDirectorySha256(payloadDir);
  const firstEntry = Object.keys(files)[0];
  const manifest: OfficialModulePackageManifest = {
    formatVersion: 1,
    moduleId: input.moduleId,
    version: input.version,
    apiVersion: input.apiVersion ?? PIWIN_FEATURE_MODULE_API_VERSION,
    target: 'host',
    payloadSha256: sha256,
    ...(firstEntry !== undefined ? { entryPoint: firstEntry } : {}),
    ...(input.signWith ? { keyId: input.signWith.keyId } : {}),
  };
  if (input.signWith) {
    const canonical = canonicalizeManifestForSignature(manifest);
    manifest.signature = sign(null, canonical, input.signWith.privateKey).toString('base64url');
  }
  await writeFile(join(dir, 'module.manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  return { dir, sha256 };
}

describe('Official Feature Modules Host & Agent Gating (ADR 0106)', () => {
  it('validates Health pilot end-to-end: disabled has zero service/tools/side effects, toggle + restart restores data', async () => {
    const root = await makeTempDir();
    // Seed existing user health data that must survive disable/restart.
    await mkdir(join(root, 'health'), { recursive: true });
    await writeFile(join(root, 'health', 'summary.json'), JSON.stringify({ days: 7 }), 'utf8');
    // Pre-configure health disabled on a full build.
    await writeFile(
      join(root, 'config.json'),
      JSON.stringify({
        schemaVersion: 2,
        hostMode: 'sdk',
        providers: [],
        modules: {
          schemaVersion: 1,
          initializedFrom: 'full',
          entries: {
            health: { enabled: false },
            study: { enabled: true },
            knowledge: { enabled: true },
            creative: { enabled: true },
            browser: { enabled: true },
            personalization: { enabled: true },
            automation: { enabled: true },
            'agent-backends': { enabled: true },
          },
        },
      }),
      'utf8',
    );

    const devicePort = createMockHealthDevicePort();
    const rt1 = trackRuntime(
      new HostRuntime({
        mode: 'sdk',
        mock: true,
        piwinRoot: root,
        distributionEdition: 'full',
        clientToolExecution: devicePort,
      }),
    );

    // Zero HealthSummaryService constructed when disabled.
    expect(rt1.healthSummarySync()).toBeUndefined();
    expect(rt1.isFeatureModuleEffective('health')).toBe(false);

    const status1 = await rt1.handleCommand({ type: 'host/status' });
    expect(status1.success).toBe(true);
    const statusData1 = (status1 as { success: true; data: HostStatusData }).data;
    expect(statusData1.capabilities.health).toBe(false);
    expect(statusData1.modules?.effectiveModuleIds).not.toContain('health');

    // Direct health command fails before side effects.
    const healthCmd = await rt1.handleCommand({ type: 'health/status' });
    expect(healthCmd.success).toBe(false);
    expect((healthCmd as { success: false; problem?: { code: string } }).problem?.code).toBe(
      'module-unavailable',
    );

    // Core commands remain fully operational.
    const ping = await rt1.handleCommand({ type: 'host/ping' });
    expect(ping.success).toBe(true);

    // Enable health -> restartRequired: true, still disabled in rt1.
    const toggle = await rt1.handleCommand({
      type: 'modules/set-enabled',
      moduleId: 'health',
      enabled: true,
    });
    expect(toggle.success).toBe(true);
    expect((toggle as { success: true; data: { restartRequired: boolean } }).data.restartRequired).toBe(
      true,
    );
    expect(rt1.isFeatureModuleEffective('health')).toBe(false);

    await rt1.dispose();

    // Restart Host -> HealthSummaryService starts & original user data intact.
    const rt2 = trackRuntime(
      new HostRuntime({
        mode: 'sdk',
        mock: true,
        piwinRoot: root,
        distributionEdition: 'full',
        clientToolExecution: devicePort,
      }),
    );
    expect(rt2.isFeatureModuleEffective('health')).toBe(true);
    expect(rt2.healthSummarySync()).toBeDefined();
    const healthStatus2 = await rt2.handleCommand({ type: 'health/status' });
    expect(healthStatus2.success).toBe(true);
    expect(JSON.parse(await readFile(join(root, 'health', 'summary.json'), 'utf8'))).toEqual({
      days: 7,
    });
  });

  it('enforces gates for all seven optional modules in Standard while keeping native Browser and Core', async () => {
    const root = await makeTempDir();
    const rtStandard = trackRuntime(
      new HostRuntime({
        mode: 'sdk',
        mock: true,
        piwinRoot: root,
        distributionEdition: 'standard',
      }),
    );

    const status = await rtStandard.handleCommand({ type: 'host/status' });
    expect(status.success).toBe(true);
    const data = (status as { success: true; data: HostStatusData }).data;
    expect(data.capabilities.health).toBe(false);
    expect(data.capabilities.flashcardStudy).toBe(false);
    expect(data.capabilities.knowledgeBases).toBe(false);
    expect(data.capabilities.knowledgeWorkspace).toBe(false);
    expect(data.capabilities.knowledgeDocuments).toBe(false);
    expect(data.capabilities.creative).toBe(false);
    expect(data.capabilities.browser).toBe(true);
    expect(data.capabilities.personalization).toBe(false);
    expect(data.capabilities.automation).toBe(false);
    expect(data.capabilities.agentBackends).toBe(false);
    expect(data.modules?.effectiveModuleIds).toEqual(['browser']);

    // Optional module commands return stable `module-not-installed`.
    for (const command of [
      { type: 'health/status' as const },
      { type: 'flashcards/decks' as const },
      { type: 'knowledge/bases/list' as const },
      { type: 'media/list' as const, input: {} },
      { type: 'pet/list' as const },
      { type: 'cron/list' as const },
      { type: 'agents/status' as const },
    ]) {
      const res = await rtStandard.handleCommand(command);
      expect(res.success).toBe(false);
      expect((res as { success: false; problem?: { code: string } }).problem?.code).toBe(
        'module-not-installed',
      );
    }

    // Core commands remain available. A legacy Browser package cannot replace them.
    expect(await rtStandard.handleCommand({ type: 'modules/set-enabled', moduleId: 'browser', enabled: false })).toMatchObject({
      success: false, problem: { code: 'invalid-module-id' },
    });
    expect(await rtStandard.handleCommand({ type: 'modules/uninstall', moduleId: 'browser' })).toMatchObject({
      success: false, problem: { code: 'core-module-protected' },
    });
    expect((await rtStandard.handleCommand({ type: 'theme/list' })).success).toBe(true);
    expect((await rtStandard.handleCommand({ type: 'job/list' })).success).toBe(true);
    expect((await rtStandard.handleCommand({ type: 'modules/list' })).success).toBe(true);
    expect((await rtStandard.handleCommand({ type: 'extensions/list' })).success).toBe(true);

    // Cross-module doccards/generate requires BOTH knowledge and study.
    const studyOnlyRoot = await makeTempDir();
    await writeFile(
      join(studyOnlyRoot, 'config.json'),
      JSON.stringify({
        schemaVersion: 2,
        hostMode: 'sdk',
        providers: [],
        modules: {
          schemaVersion: 1,
          entries: { study: { enabled: true }, knowledge: { enabled: false } },
        },
      }),
      'utf8',
    );
    const rtStudyOnly = trackRuntime(
      new HostRuntime({
        mode: 'sdk',
        mock: true,
        piwinRoot: studyOnlyRoot,
        distributionEdition: 'full',
      }),
    );
    const doccardsRes = await rtStudyOnly.handleCommand({
      type: 'doccards/generate',
      folderPath: '/tmp/docs',
    });
    expect(doccardsRes.success).toBe(false);
    expect((doccardsRes as { success: false; problem?: { code: string; data?: { moduleId: string } } }).problem).toMatchObject({
      code: 'module-unavailable',
      data: { moduleId: 'knowledge' },
    });
  });

  it('prunes Agent tools, toolbox, bundled skills/extensions, and mounted KB prompts when modules are disabled (Step 05)', async () => {
    const root = await makeTempDir();
    const config = {
      ...createDefaultPiwinConfig(),
      providers: [
        {
          id: 'openai',
          name: 'OpenAI',
          protocol: 'openai-compatible' as const,
          baseUrl: 'https://api.openai.com/v1',
          apiKeyEnv: 'OPENAI_API_KEY',
          models: [
            { id: 'gpt-4o', name: 'GPT-4o', capabilities: ['chat' as const] },
            { id: 'gpt-image-1', name: 'GPT Image', capabilities: ['image-generation' as const] },
          ],
        },
      ],
      defaultProviderId: 'openai',
      defaultModelId: 'gpt-4o',
      imageGeneration: { defaultModel: { providerId: 'openai', modelId: 'gpt-image-1' } },
      flashcards: { enabled: true, newPerDay: 20, maxReviewsPerDay: 100, maxBatchSize: 50 },
      notes: { enabled: true },
    };

    const getBrowserSession = vi.fn(() => ({} as never));
    const getCardStore = vi.fn(async () => ({} as never));
    const getNotesServices = vi.fn(async () => ({ store: {} } as never));
    const getFolderRag = vi.fn(async () => ({} as never));
    const devicePort = createMockHealthDevicePort();

    // Standard: native Browser tools register, but other feature factories never run.
    const standardTools = await buildSessionHostTools({
      sessionId: 'sess-1',
      piwinRoot: root,
      config,
      effectiveModules: new Set(['browser']),
      secretResolver: {
        resolveProviderSecret: async () => 'sk-test',
        readSecretByRef: async () => 'sk-test',
      } as never,
      getBrowserSession,
      getCardStore,
      getNotesServices,
      getFolderRag,
      deviceTools: {
        execution: devicePort,
        healthBudget: new HealthToolRunBudget(),
      },
    });
    expect(getBrowserSession).toHaveBeenCalledOnce();
    expect(getCardStore).not.toHaveBeenCalled();
    expect(getNotesServices).not.toHaveBeenCalled();
    expect(getFolderRag).not.toHaveBeenCalled();
    const standardNames = standardTools.map((t) => t.descriptor.name);
    expect(standardNames).not.toContain('health_read_context');
    expect(standardNames).not.toContain('image_gen');
    expect(standardNames).not.toContain('video_gen');
    expect(standardNames).not.toContain('flashcard_create');
    expect(standardNames).not.toContain('knowledge_search');
    expect(standardNames).not.toContain('note_write');
    expect(standardNames).toContain('browser_navigate');

    // Blueprint resource & prompt filtering: bundled optional skills/extensions stripped, user skills preserved!
    const catalog: ResourceCatalog = {
      version: 1,
      diagnostics: [],
      entries: [
        {
          resourceId: 'writing-plans',
          kind: 'skill',
          name: 'writing-plans',
          path: '/bundled/skills/writing-plans/SKILL.md',
          source: 'bundled',
          configuredEnabled: true,
        },
        {
          resourceId: 'imagegen',
          kind: 'skill',
          name: 'imagegen',
          path: '/bundled/skills/imagegen/SKILL.md',
          source: 'bundled',
          configuredEnabled: true,
        },
        {
          resourceId: 'generate-flashcards',
          kind: 'skill',
          name: 'generate-flashcards',
          path: '/bundled/skills/generate-flashcards/SKILL.md',
          source: 'bundled',
          configuredEnabled: true,
        },
        {
          resourceId: 'llm-wiki',
          kind: 'skill',
          name: 'llm-wiki',
          path: '/bundled/skills/llm-wiki/SKILL.md',
          source: 'bundled',
          configuredEnabled: true,
        },
        {
          resourceId: 'my-user-skill',
          kind: 'skill',
          name: 'my-user-skill',
          path: '/home/user/.piwin/skills/my-user-skill/SKILL.md',
          source: 'user',
          configuredEnabled: true,
        },
        {
          resourceId: 'goal',
          kind: 'extension',
          name: 'goal',
          path: '/bundled/agent-host/bundled-extensions/goal.ts',
          source: 'bundled',
          configuredEnabled: true,
        },
        {
          resourceId: 'llm-wiki',
          kind: 'extension',
          name: 'llm-wiki',
          path: '/bundled/agent-host/bundled-extensions/llm-wiki.ts',
          source: 'bundled',
          configuredEnabled: true,
        },
        {
          resourceId: 'study-space',
          kind: 'extension',
          name: 'study-space',
          path: '/bundled/agent-host/standalone-extensions/study-space/index.ts',
          source: 'bundled',
          configuredEnabled: true,
        },
      ],
    };

    const discoverResources = async () => ({
      skillPaths: [],
      extensionPaths: [],
      promptPaths: [],
      catalog,
    });

    const compiledStandard = await compileBlueprintForWorker(
      { projectPath: root, model: { providerId: 'openai', modelId: 'gpt-4o' } },
      {
        piwinRoot: root,
        config,
        effectiveModules: new Set(['browser']),
        discoverResources,
        mountedKnowledgeBaseNames: ['Secret Research KB'],
        hostToolDescriptors: [],
      },
    );
    const stdSkills = compiledStandard.sessionBlueprint.resourceManifest.skills.map(
      (s) => s.resourceId,
    );
    const stdExts = compiledStandard.sessionBlueprint.resourceManifest.extensions.map(
      (e) => e.resourceId,
    );
    expect(stdSkills).toContain('writing-plans');
    expect(stdSkills).toContain('my-user-skill');
    expect(stdSkills).not.toContain('imagegen');
    expect(stdSkills).not.toContain('generate-flashcards');
    expect(stdSkills).not.toContain('llm-wiki');
    expect(stdExts).toContain('goal');
    expect(stdExts).not.toContain('llm-wiki');
    expect(stdExts).not.toContain('study-space');
    expect(compiledStandard.backendBlueprint.appendSystemPrompt ?? '').not.toContain(
      'Secret Research KB',
    );

    // Full modules enabled: optional skills, extensions, and mounted KB appear exactly once.
    const compiledFull = await compileBlueprintForWorker(
      { projectPath: root, model: { providerId: 'openai', modelId: 'gpt-4o' } },
      {
        piwinRoot: root,
        config,
        effectiveModules: new Set(OFFICIAL_FEATURE_MODULE_IDS),
        discoverResources,
        mountedKnowledgeBaseNames: ['Secret Research KB'],
        hostToolDescriptors: [],
      },
    );
    const fullSkills = compiledFull.sessionBlueprint.resourceManifest.skills.map(
      (s) => s.resourceId,
    );
    const fullExts = compiledFull.sessionBlueprint.resourceManifest.extensions.map(
      (e) => e.resourceId,
    );
    expect(fullSkills.filter((id) => id === 'imagegen')).toHaveLength(1);
    expect(fullSkills.filter((id) => id === 'generate-flashcards')).toHaveLength(1);
    expect(fullSkills.filter((id) => id === 'llm-wiki')).toHaveLength(1);
    expect(fullExts.filter((id) => id === 'llm-wiki')).toHaveLength(1);
    expect(fullExts.filter((id) => id === 'study-space')).toHaveLength(1);
    expect(compiledFull.backendBlueprint.appendSystemPrompt ?? '').toContain('Secret Research KB');
  });

  it('installs, upgrades, rolls back on failure, rejects tampered packages, and uninstalls offline packages while preserving user data (Step 14)', async () => {
    const root = await makeTempDir();
    await mkdir(join(root, 'health'), { recursive: true });
    await writeFile(join(root, 'health', 'user-data.json'), JSON.stringify({ keep: true }), 'utf8');

    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const trustedPublicKeys = { 'official-v1': publicKey };

    const manager = new FeatureModuleManager({
      piwinRoot: root,
      settingsService: new SettingsService({ piwinRoot: root }),
      distributionEdition: 'standard',
    });
    await manager.initialize();
    expect(manager.isEffective('health')).toBe(false);

    // 1. Install v1.0.0 with valid Ed25519 signature + SHA-256.
    const pkgV1 = await createOfficialPackageDir({
      moduleId: 'health',
      version: '1.0.0',
      signWith: { keyId: 'official-v1', privateKey },
    });
    const installV1 = await installOfficialModulePackage({
      piwinRoot: root,
      packagePath: pkgV1.dir,
      expectedSha256: pkgV1.sha256,
      featureModules: manager,
      trustedPublicKeys,
      requireSignature: true,
    });
    expect(installV1.module.installed).toBe(true);
    expect(installV1.module.version).toBe('1.0.0');
    expect(installV1.restartRequired).toBe(true);
    expect(installV1.previousVersion).toBeUndefined();

    // 2. Upgrade to v2.0.0.
    const pkgV2 = await createOfficialPackageDir({
      moduleId: 'health',
      version: '2.0.0',
      signWith: { keyId: 'official-v1', privateKey },
    });
    const upgradeV2 = await installOfficialModulePackage({
      piwinRoot: root,
      packagePath: pkgV2.dir,
      featureModules: manager,
      trustedPublicKeys,
      requireSignature: true,
    });
    expect(upgradeV2.previousVersion).toBe('1.0.0');
    expect(upgradeV2.module.version).toBe('2.0.0');

    // 3. Simulated swap failure rolls back cleanly to v2.0.0.
    const pkgV3 = await createOfficialPackageDir({
      moduleId: 'health',
      version: '3.0.0',
      signWith: { keyId: 'official-v1', privateKey },
    });
    await expect(
      installOfficialModulePackage({
        piwinRoot: root,
        packagePath: pkgV3.dir,
        featureModules: manager,
        trustedPublicKeys,
        requireSignature: true,
        simulateSwapFailure: true,
      }),
    ).rejects.toThrow(ModulePackageError);
    const installedManifestAfterRollback = JSON.parse(
      await readFile(join(root, 'modules', 'health', 'module.manifest.json'), 'utf8'),
    );
    expect(installedManifestAfterRollback.version).toBe('2.0.0');

    // 4. Reject untrusted signature, tampered payload, wrong API version, symlink escape, and core uninstall.
    await expect(
      installOfficialModulePackage({
        piwinRoot: root,
        packagePath: pkgV3.dir,
        featureModules: manager,
      }),
    ).rejects.toMatchObject({ code: 'signature-invalid' });

    await writeFile(join(pkgV3.dir, 'payload', 'index.mjs'), 'tampered!', 'utf8');
    await expect(
      installOfficialModulePackage({
        piwinRoot: root,
        packagePath: pkgV3.dir,
        featureModules: manager,
        trustedPublicKeys,
      }),
    ).rejects.toMatchObject({ code: 'digest-mismatch' });

    const badApiPkg = await createOfficialPackageDir({
      moduleId: 'health',
      version: '9.0.0',
      apiVersion: PIWIN_FEATURE_MODULE_API_VERSION + 5,
    });
    await expect(
      installOfficialModulePackage({
        piwinRoot: root,
        packagePath: badApiPkg.dir,
        featureModules: manager,
      }),
    ).rejects.toMatchObject({ code: 'api-version-mismatch' });

    const symlinkPkg = await createOfficialPackageDir({ moduleId: 'health', version: '1.1.0' });
    await symlink('/etc/hosts', join(symlinkPkg.dir, 'payload', 'evil-link'));
    await expect(
      installOfficialModulePackage({
        piwinRoot: root,
        packagePath: symlinkPkg.dir,
        featureModules: manager,
      }),
    ).rejects.toMatchObject({ code: 'unsafe-package-path' });

    await expect(
      uninstallOfficialModulePackage({
        piwinRoot: root,
        moduleId: 'core' as unknown as FeatureModuleId,
        featureModules: manager,
      }),
    ).rejects.toMatchObject({ code: 'core-module-protected' });

    // 5. Uninstall removes ONLY <piwinRoot>/modules/health and preserves user data!
    const uninstall = await uninstallOfficialModulePackage({
      piwinRoot: root,
      moduleId: 'health',
      featureModules: manager,
    });
    expect(uninstall.userDataPreserved).toBe(true);
    expect(existsSync(join(root, 'modules', 'health'))).toBe(false);
    expect(JSON.parse(await readFile(join(root, 'health', 'user-data.json'), 'utf8'))).toEqual({
      keep: true,
    });
  });

  it('enforces Ed25519 signature verification in modules/install command and loads installed host-entry.mjs on restart', async () => {
    // Vite resolves the real dynamic import of host-entry.mjs within its
    // workspace boundary. Keep only this executable fixture inside the package.
    const root = await mkdtemp(fileURLToPath(new URL('../../.piwin-mod-cmd-sig-', import.meta.url)));
    tempDirs.push(root);
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

    const unsignedPkg = await createOfficialPackageDir({
      moduleId: 'health',
      version: '1.0.0',
    });

    const signedDir = await makeTempDir('piwin-mod-cmd-signed-');
    const signedPayload = join(signedDir, 'payload');
    await mkdir(signedPayload, { recursive: true });
    await writeFile(
      join(signedPayload, 'host-entry.mjs'),
      [
        'export default {',
        "  id: 'health',",
        '  initSync(deps) { deps.__testModuleLoaded = true; },',
        '};',
        '',
      ].join('\n'),
      'utf8',
    );
    const sha256 = await computePayloadDirectorySha256(signedPayload);
    const unsignedManifest = {
      formatVersion: 1 as const,
      moduleId: 'health' as const,
      version: '1.2.0',
      apiVersion: PIWIN_FEATURE_MODULE_API_VERSION,
      target: 'host' as const,
      payloadSha256: sha256,
      entryPoint: 'host-entry.mjs',
      keyId: 'test-ci-v1',
    };
    const sig = sign(
      null,
      canonicalizeManifestForSignature(unsignedManifest),
      privateKey,
    ).toString('base64url');
    await writeFile(
      join(signedDir, 'module.manifest.json'),
      JSON.stringify({ ...unsignedManifest, signature: sig }, null, 2),
      'utf8',
    );

    vi.stubEnv(
      'PIWIN_MODULE_TRUSTED_PUBLIC_KEYS_JSON',
      JSON.stringify({ 'test-ci-v1': publicPem }),
    );

    const runtime1 = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: root,
      distributionEdition: 'standard',
    });
    try {
      const rejected = await runtime1.handleCommand({
        type: 'modules/install',
        packagePath: unsignedPkg.dir,
      });
      expect(rejected).toMatchObject({
        success: false,
        problem: { code: 'signature-invalid' },
      });

      const installed = await runtime1.handleCommand({
        type: 'modules/install',
        packagePath: signedDir,
      });
      expect(installed.success).toBe(true);
    } finally {
      await runtime1.dispose();
    }

    const runtime2 = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: root,
      distributionEdition: 'standard',
    });
    try {
      await runtime2.moduleLoader.ensureLoaded();
      expect(runtime2.isFeatureModuleEffective('health')).toBe(true);
      expect(
        (runtime2 as unknown as { __testModuleLoaded?: boolean }).__testModuleLoaded,
      ).toBe(true);
    } finally {
      await runtime2.dispose();
    }

    // A damaged installed payload must not be advertised or executed on next boot.
    await writeFile(join(root, 'modules', 'health', 'payload', 'host-entry.mjs'), '// damaged fixture');
    const runtime3 = trackRuntime(new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: root,
      distributionEdition: 'standard',
    }));
    const status3 = await runtime3.handleCommand({ type: 'host/status' });
    expect(status3).toMatchObject({
      success: true,
      data: { capabilities: { browser: true, health: false } },
    });
    expect(runtime3.featureModules.getSnapshot().modules.find((module) => module.id === 'health')).toMatchObject({
      installed: true,
      installOrigin: 'installed-package',
      compatible: false,
      effectiveEnabled: false,
      restartRequired: false,
      inactiveReasons: ['runtime-load-failed'],
    });
    expect(await runtime3.handleCommand({ type: 'health/status' })).toMatchObject({
      success: false,
      problem: { code: 'module-unavailable' },
    });
  });
});
