/**
 * `piwin modules` subcommand: list, enable, disable, install, and uninstall
 * official optional feature modules against the shared Host (ADR 0106).
 */
import {
  isFeatureModuleId,
  OFFICIAL_FEATURE_MODULE_IDS,
  type FeatureModuleInstallData,
  type FeatureModuleSetEnabledData,
  type FeatureModuleSnapshot,
  type FeatureModuleUninstallData,
  type HostResponse,
} from '@piwin/contracts';
import { hasFlag, readOption } from './cli-args.js';
import { openCliHost } from './cli-host.js';

export function formatModuleUnavailableHint(response: HostResponse): string | undefined {
  if (response.success) return undefined;
  const code = response.problem?.code;
  const data = response.problem?.data as Record<string, unknown> | undefined;
  const moduleId = typeof data?.['moduleId'] === 'string' ? data['moduleId'] : undefined;
  if (code === 'module-not-installed' && moduleId) {
    return `${response.error}\nInstall it with: piwin modules install <path-to-${moduleId}-package>`;
  }
  if (code === 'module-unavailable' && moduleId) {
    return `${response.error}\nEnable it with: piwin modules enable ${moduleId} (then restart Host)`;
  }
  return undefined;
}

function printUsage(): void {
  console.log(`Usage:
  piwin modules list [--json] [--mock]
  piwin modules enable <module-id> [--mock]
  piwin modules disable <module-id> [--mock]
  piwin modules install <package-path> [--sha256 <hex>] [--mock]
  piwin modules uninstall <module-id> [--mock]

Official module IDs: ${OFFICIAL_FEATURE_MODULE_IDS.join(', ')}`);
}

export async function commandModules(argv: string[]): Promise<void> {
  const sub = argv[1] ?? 'list';
  if (sub === 'help' || sub === '--help' || sub === '-h') {
    printUsage();
    return;
  }

  const mock = hasFlag(argv, '--mock') || process.env.PIWIN_MOCK === '1';
  const jsonOutput = hasFlag(argv, '--json');
  const runtime = await openCliHost({ mode: 'sdk', mock: mock === true });

  try {
    if (sub === 'list') {
      const response = await runtime.handleCommand({ type: 'modules/list' });
      if (!response.success) {
        console.error(response.error);
        process.exitCode = 1;
        return;
      }
      const snapshot = (response.data as { snapshot: FeatureModuleSnapshot }).snapshot;
      if (jsonOutput) {
        console.log(JSON.stringify(snapshot, null, 2));
        return;
      }
      console.log(
        `Edition: ${snapshot.distributionEdition} | API v${snapshot.apiVersion} | Restart required: ${snapshot.restartRequired ? 'yes' : 'no'}`,
      );
      for (const mod of snapshot.modules) {
        const status = mod.effectiveEnabled
          ? 'active'
          : mod.restartRequired
            ? 'pending-restart'
            : !mod.installed
              ? 'not-installed'
              : !mod.compatible
                ? 'incompatible'
                : 'disabled';
        console.log(
          `${mod.id.padEnd(16)} ${status.padEnd(16)} origin=${mod.installOrigin.padEnd(18)} configured=${mod.configuredEnabled ? 'on' : 'off'}`,
        );
      }
      return;
    }

    if (sub === 'enable' || sub === 'disable') {
      const moduleId = argv[2];
      if (!moduleId || !isFeatureModuleId(moduleId)) {
        console.error(
          `Unknown or Core module "${moduleId ?? ''}". Valid IDs: ${OFFICIAL_FEATURE_MODULE_IDS.join(', ')}`,
        );
        process.exitCode = 1;
        return;
      }
      const response = await runtime.handleCommand({
        type: 'modules/set-enabled',
        moduleId,
        enabled: sub === 'enable',
      });
      if (!response.success) {
        console.error(response.error);
        process.exitCode = 1;
        return;
      }
      const data = response.data as FeatureModuleSetEnabledData;
      if (jsonOutput) {
        console.log(JSON.stringify(data, null, 2));
        return;
      }
      console.log(
        `${moduleId}: configured=${data.module.configuredEnabled ? 'enabled' : 'disabled'}` +
          (data.restartRequired ? ' (restart Host to apply)' : ''),
      );
      return;
    }

    if (sub === 'install') {
      const packagePath = argv[2];
      if (!packagePath || packagePath.startsWith('--')) {
        console.error('Usage: piwin modules install <package-path> [--sha256 <hex>] [--mock]');
        process.exitCode = 1;
        return;
      }
      const expectedSha256 = readOption(argv, '--sha256');
      const response = await runtime.handleCommand({
        type: 'modules/install',
        packagePath,
        ...(expectedSha256 !== undefined ? { expectedSha256 } : {}),
      });
      if (!response.success) {
        console.error(response.error);
        process.exitCode = 1;
        return;
      }
      const data = response.data as FeatureModuleInstallData;
      console.log(
        `Installed ${data.module.id}@${data.module.version ?? 'unknown'}` +
          (data.previousVersion ? ` (upgraded from ${data.previousVersion})` : '') +
          ' — restart Host to activate.',
      );
      return;
    }

    if (sub === 'uninstall') {
      const moduleId = argv[2];
      if (!moduleId || !isFeatureModuleId(moduleId)) {
        console.error(
          `Cannot uninstall Core or unknown module "${moduleId ?? ''}". Valid IDs: ${OFFICIAL_FEATURE_MODULE_IDS.join(', ')}`,
        );
        process.exitCode = 1;
        return;
      }
      const response = await runtime.handleCommand({
        type: 'modules/uninstall',
        moduleId,
      });
      if (!response.success) {
        console.error(response.error);
        process.exitCode = 1;
        return;
      }
      const data = response.data as FeatureModuleUninstallData;
      console.log(
        `Uninstalled ${data.moduleId} (user data preserved on disk) — restart Host to apply.`,
      );
      return;
    }

    printUsage();
    process.exitCode = 1;
  } finally {
    await runtime.dispose();
  }
}
