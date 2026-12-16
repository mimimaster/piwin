/**
 * Offline Official Feature Module Installer & Uninstaller (ADR 0106 §5).
 *
 * Supports installing verified local official module packages (`module.manifest.json`
 * + `payload/` directory) into `<piwinRoot>/modules/<moduleId>/` with:
 * - Strict manifest schema, target (`host`), and API version validation
 * - Path traversal and symlink rejection
 * - Deterministic SHA-256 payload digest verification
 * - Optional Ed25519 signature verification against trusted official public keys
 * - Staging directory validation + atomic swap with rollback on failure
 * - Safe uninstallation that removes only module program/manifest and preserves all user data
 */
import { createHash, randomUUID, verify, type KeyObject } from 'node:crypto';
import {
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  isOptionalFeatureModuleId,
  PIWIN_FEATURE_MODULE_API_VERSION,
  type FeatureModuleId,
  type FeatureModuleInstallData,
  type FeatureModuleUninstallData,
  type OfficialModulePackageManifest,
} from '@piwin/contracts';
import { getPiwinModulesDir, getPiwinRoot } from '../paths.js';
import {
  parseInstalledModuleManifest,
  type FeatureModuleManager,
} from './feature-module-manager.js';

export class ModulePackageError extends Error {
  constructor(
    readonly code:
      | 'invalid-package-path'
      | 'invalid-manifest'
      | 'api-version-mismatch'
      | 'digest-mismatch'
      | 'signature-invalid'
      | 'unsafe-package-path'
      | 'core-module-protected'
      | 'install-failed',
    message: string,
  ) {
    super(message);
    this.name = 'ModulePackageError';
  }
}

/**
 * Compute deterministic SHA-256 hex digest across all regular files inside `payloadDir`.
 * Rejects symlinks to prevent archive/directory escape attacks.
 */
export async function computePayloadDirectorySha256(payloadDir: string): Promise<string> {
  const root = resolve(payloadDir);
  const files: string[] = [];

  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      const stat = await lstat(fullPath);
      if (stat.isSymbolicLink()) {
        throw new ModulePackageError(
          'unsafe-package-path',
          `Module package payload must not contain symbolic links: ${relative(root, fullPath)}`,
        );
      }
      if (stat.isDirectory()) {
        await walk(fullPath);
      } else if (stat.isFile()) {
        files.push(fullPath);
      }
    }
  }

  if (existsSync(root)) {
    const rootStat = await lstat(root);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      throw new ModulePackageError(
        'unsafe-package-path',
        'Module package payload must be a regular directory.',
      );
    }
    await walk(root);
  }

  const normalized = files
    .map((absPath) => ({
      absPath,
      relPosix: relative(root, absPath).split('\\').join('/'),
    }))
    .sort((a, b) => (a.relPosix < b.relPosix ? -1 : a.relPosix > b.relPosix ? 1 : 0));

  const hash = createHash('sha256');
  for (const item of normalized) {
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

/** Canonical byte representation signed by Ed25519 for an official module manifest. */
export function canonicalizeManifestForSignature(
  manifest: OfficialModulePackageManifest,
): Buffer {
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

export type InstallOfficialModulePackageInput = {
  piwinRoot?: string | undefined;
  packagePath: string;
  expectedModuleId?: FeatureModuleId;
  expectedSha256?: string;
  featureModules: FeatureModuleManager;
  /** Optional map of keyId → Ed25519 public key for signature verification. */
  trustedPublicKeys?: Readonly<Record<string, KeyObject | string>>;
  /** When true, require a valid signature verified against `trustedPublicKeys`. */
  requireSignature?: boolean;
  /** Test seam: simulate a failure during atomic swap to verify rollback. */
  simulateSwapFailure?: boolean;
};

/** Both installation and boot validate the signed payload before using its code or assets. */
type ModuleVerificationOptions = Pick<InstallOfficialModulePackageInput, 'trustedPublicKeys' | 'requireSignature' | 'expectedSha256'>;

async function verifyModulePayload(
  sourceDir: string,
  manifest: OfficialModulePackageManifest,
  input: ModuleVerificationOptions,
): Promise<string> {
  if (input.requireSignature || manifest.signature !== undefined) {
    const keyId = manifest.keyId;
    const publicKey = keyId ? input.trustedPublicKeys?.[keyId] : undefined;
    if (!manifest.signature || !publicKey) {
      throw new ModulePackageError(
        'signature-invalid',
        `Module "${manifest.moduleId}" signature could not be verified (unknown or missing signing key).`,
      );
    }
    const payloadBytes = canonicalizeManifestForSignature(manifest);
    const sigBytes = Buffer.from(manifest.signature, 'base64url');
    const verified = verify(null, payloadBytes, publicKey, sigBytes);
    if (!verified) {
      throw new ModulePackageError(
        'signature-invalid',
        `Module "${manifest.moduleId}" failed Ed25519 signature verification.`,
      );
    }
  }

  // Verify payload digest before staging.
  const payloadDir = join(sourceDir, 'payload');
  const actualSha = await computePayloadDirectorySha256(payloadDir);
  if (actualSha !== manifest.payloadSha256) {
    throw new ModulePackageError(
      'digest-mismatch',
      `Module "${manifest.moduleId}" payload digest mismatch (expected ${manifest.payloadSha256}, got ${actualSha}).`,
    );
  }
  if (
    input.expectedSha256 !== undefined &&
    actualSha !== input.expectedSha256.trim().toLowerCase()
  ) {
    throw new ModulePackageError(
      'digest-mismatch',
      `Module "${manifest.moduleId}" payload digest does not match expectedSha256.`,
    );
  }

  // Verify declared entryPoint and assets exist inside payload/.
  const entryPoint = manifest.entryPoint ?? 'host-entry.mjs';
  const entryFull = resolve(payloadDir, entryPoint);
  if (!existsSync(entryFull) || !(await lstat(entryFull)).isFile()) {
    throw new ModulePackageError('invalid-manifest', `Module entry "${entryPoint}" is missing from payload/.`);
  }
  for (const assetRel of manifest.assets ?? []) {
    const assetFull = resolve(payloadDir, assetRel);
    if (!existsSync(assetFull)) {
      throw new ModulePackageError(
        'invalid-manifest',
        `Declared asset "${assetRel}" is missing from payload/.`,
      );
    }
  }

  return entryFull;
}

export async function verifyInstalledOfficialModulePackage(
  packageDir: string,
  moduleId: FeatureModuleId,
  trustedPublicKeys: Readonly<Record<string, string>>,
): Promise<string> {
  const packageStat = await lstat(packageDir);
  const manifestPath = join(packageDir, 'module.manifest.json');
  if (!packageStat.isDirectory() || !(await lstat(manifestPath)).isFile()) {
    throw new ModulePackageError('unsafe-package-path', 'Installed module must be a regular directory with a manifest file.');
  }
  const parsed = parseInstalledModuleManifest(moduleId, await readFile(manifestPath, 'utf8'));
  if (!parsed.ok) {
    throw new ModulePackageError('invalid-manifest', `Installed module "${moduleId}" has an invalid manifest.`);
  }
  return verifyModulePayload(packageDir, parsed.manifest, { trustedPublicKeys, requireSignature: true });
}

export async function installOfficialModulePackage(
  input: InstallOfficialModulePackageInput,
): Promise<FeatureModuleInstallData> {
  const sourceDir = resolve(input.packagePath);
  if (!existsSync(sourceDir)) {
    throw new ModulePackageError(
      'invalid-package-path',
      `Module package directory not found: ${sourceDir}`,
    );
  }
  const sourceStat = await lstat(sourceDir);
  if (sourceStat.isSymbolicLink() || !sourceStat.isDirectory()) {
    throw new ModulePackageError(
      'invalid-package-path',
      'Module package source must be a local directory containing module.manifest.json.',
    );
  }

  const manifestPath = join(sourceDir, 'module.manifest.json');
  if (!existsSync(manifestPath)) {
    throw new ModulePackageError(
      'invalid-manifest',
      'Module package is missing module.manifest.json.',
    );
  }

  const rawManifest = await readFile(manifestPath, 'utf8');
  let rawObj: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(rawManifest);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('not object');
    }
    rawObj = parsed as Record<string, unknown>;
  } catch {
    throw new ModulePackageError('invalid-manifest', 'module.manifest.json is not valid JSON.');
  }

  const rawModuleId = rawObj['moduleId'];
  if (!isOptionalFeatureModuleId(rawModuleId)) {
    throw new ModulePackageError(
      'core-module-protected',
      `Invalid or protected moduleId "${String(rawModuleId)}". Only official optional modules can be installed.`,
    );
  }

  if (input.expectedModuleId !== undefined && rawModuleId !== input.expectedModuleId) {
    throw new ModulePackageError(
      'invalid-manifest',
      `This package is for "${rawModuleId}", not "${input.expectedModuleId}". Select the matching module package.`,
    );
  }

  const parsedManifest = parseInstalledModuleManifest(rawModuleId, rawManifest);
  if (!parsedManifest.ok) {
    if (parsedManifest.reason === 'api-mismatch') {
      throw new ModulePackageError(
        'api-version-mismatch',
        `Module "${rawModuleId}" requires API version ${String(rawObj['apiVersion'])}, but Host expects ${PIWIN_FEATURE_MODULE_API_VERSION}.`,
      );
    }
    throw new ModulePackageError(
      'invalid-manifest',
      `Module "${rawModuleId}" has an invalid or malformed manifest.`,
    );
  }
  const manifest = parsedManifest.manifest;

  await verifyModulePayload(sourceDir, manifest, input);

  // Stage into temporary directory under <piwinRoot>/modules/, re-verify, then atomically swap.
  const payloadDir = join(sourceDir, 'payload');
  const rootDir = getPiwinRoot(input.piwinRoot);
  const modulesDir = getPiwinModulesDir(rootDir);
  await mkdir(modulesDir, { recursive: true });

  const targetDir = join(modulesDir, manifest.moduleId);
  const stagingDir = join(modulesDir, `.staging-${manifest.moduleId}-${randomUUID()}`);
  const backupDir = join(modulesDir, `.backup-${manifest.moduleId}-${randomUUID()}`);

  const previousState = input.featureModules
    .getSnapshot()
    .modules.find((m) => m.id === manifest.moduleId);
  const previousVersion =
    previousState?.installOrigin === 'installed-package' ? previousState.version : undefined;

  let movedPreviousToBackup = false;
  try {
    await mkdir(stagingDir, { recursive: true });
    await writeFile(join(stagingDir, 'module.manifest.json'), rawManifest, { encoding: 'utf8', mode: 0o600 });
    if (existsSync(payloadDir)) {
      await cp(payloadDir, join(stagingDir, 'payload'), { recursive: true, verbatimSymlinks: true });
    }

    // Re-verify inside staging dir before atomic swap.
    const stagedSha = await computePayloadDirectorySha256(join(stagingDir, 'payload'));
    if (stagedSha !== manifest.payloadSha256) {
      throw new ModulePackageError(
        'digest-mismatch',
        `Staged verification failed for module "${manifest.moduleId}".`,
      );
    }

    if (existsSync(targetDir)) {
      await rename(targetDir, backupDir);
      movedPreviousToBackup = true;
    }

    if (input.simulateSwapFailure) {
      throw new Error('Simulated atomic swap interruption');
    }

    await rename(stagingDir, targetDir);

    if (movedPreviousToBackup) {
      await rm(backupDir, { recursive: true, force: true });
    }
  } catch (error) {
    // Rollback: restore previous installation if we moved it, and clean up staging.
    await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
    if (movedPreviousToBackup && existsSync(backupDir) && !existsSync(targetDir)) {
      await rename(backupDir, targetDir).catch(() => undefined);
    }
    if (error instanceof ModulePackageError) {
      throw error;
    }
    throw new ModulePackageError(
      'install-failed',
      `Failed to install module "${manifest.moduleId}": ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  // Persist user intent to enable newly installed module on next restart & refresh snapshot.
  await input.featureModules.refreshInstalledModules();
  const toggleResult = await input.featureModules.setEnabled(manifest.moduleId, true);
  return {
    module: toggleResult.module,
    snapshot: toggleResult.snapshot,
    restartRequired: toggleResult.restartRequired,
    ...(previousVersion !== undefined ? { previousVersion } : {}),
  };
}

export type UninstallOfficialModulePackageInput = {
  piwinRoot?: string | undefined;
  moduleId: FeatureModuleId;
  featureModules: FeatureModuleManager;
};

/**
 * Uninstall an offline-installed official module package.
 * Deletes ONLY `<piwinRoot>/modules/<moduleId>/` and disables the module preference;
 * user data (notes, flashcards, health summaries, media library, cron jobs, sessions)
 * is never touched.
 */
export async function uninstallOfficialModulePackage(
  input: UninstallOfficialModulePackageInput,
): Promise<FeatureModuleUninstallData> {
  if (!isOptionalFeatureModuleId(input.moduleId)) {
    throw new ModulePackageError(
      'core-module-protected',
      `Cannot uninstall Core or unknown module "${String(input.moduleId)}".`,
    );
  }

  const rootDir = getPiwinRoot(input.piwinRoot);
  const targetDir = join(getPiwinModulesDir(rootDir), input.moduleId);
  if (existsSync(targetDir)) {
    await rm(targetDir, { recursive: true, force: true });
  }

  await input.featureModules.refreshInstalledModules();
  const toggleResult = await input.featureModules.setEnabled(input.moduleId, false);
  return {
    moduleId: input.moduleId,
    snapshot: toggleResult.snapshot,
    restartRequired: toggleResult.restartRequired,
    userDataPreserved: true,
  };
}
