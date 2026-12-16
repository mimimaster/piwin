/**
 * Host IPC command handlers for Official Feature Modules (`modules/*`, ADR 0106).
 *
 * These commands belong to Core and are always available regardless of which
 * optional modules are installed or enabled.
 */
import {
  isOptionalFeatureModuleId,
  type HostCommand,
  type HostResponse,
} from '@piwin/contracts';
import type { HostRuntimeKernel } from '../host-runtime-kernel.js';
import { fail, ok } from '../response-helpers.js';

export async function handleModuleCommand(
  deps: HostRuntimeKernel,
  command: HostCommand,
  requestId: string | undefined,
): Promise<HostResponse | null> {
  switch (command.type) {
    case 'modules/list': {
      return ok(requestId, 'modules/list', {
        snapshot: deps.featureModules.getSnapshot(),
      });
    }
    case 'modules/set-enabled': {
      if (!isOptionalFeatureModuleId(command.moduleId)) {
        return fail(
          requestId,
          'modules/set-enabled',
          `Cannot toggle unknown or Core module "${String(command.moduleId)}".`,
          { code: 'invalid-module-id' },
        );
      }
      if (typeof command.enabled !== 'boolean') {
        return fail(
          requestId,
          'modules/set-enabled',
          'Field "enabled" must be a boolean.',
        );
      }
      const data = await deps.featureModules.setEnabled(command.moduleId, command.enabled);
      return ok(requestId, 'modules/set-enabled', data);
    }
    case 'modules/install': {
      const { installOfficialModulePackage, ModulePackageError } = await import(
        '../modules/feature-module-installer.js'
      );
      const { getTrustedModulePublicKeys } = await import(
        '../modules/official-module-keys.js'
      );
      try {
        const data = await installOfficialModulePackage({
          piwinRoot: deps.options.piwinRoot,
          packagePath: command.packagePath,
          ...(command.expectedModuleId !== undefined
            ? { expectedModuleId: command.expectedModuleId }
            : {}),
          ...(command.expectedSha256 !== undefined
            ? { expectedSha256: command.expectedSha256 }
            : {}),
          featureModules: deps.featureModules,
          trustedPublicKeys: getTrustedModulePublicKeys(),
          requireSignature: true,
        });
        return ok(requestId, 'modules/install', data);
      } catch (error) {
        if (error instanceof ModulePackageError) {
          return fail(requestId, 'modules/install', error.message, { code: error.code });
        }
        throw error;
      }
    }
    case 'modules/uninstall': {
      if (!isOptionalFeatureModuleId(command.moduleId)) {
        return fail(
          requestId,
          'modules/uninstall',
          `Core or unknown module "${String(command.moduleId)}" cannot be uninstalled.`,
          { code: 'core-module-protected' },
        );
      }
      const { uninstallOfficialModulePackage, ModulePackageError } = await import(
        '../modules/feature-module-installer.js'
      );
      try {
        const data = await uninstallOfficialModulePackage({
          piwinRoot: deps.options.piwinRoot,
          moduleId: command.moduleId,
          featureModules: deps.featureModules,
        });
        return ok(requestId, 'modules/uninstall', data);
      } catch (error) {
        if (error instanceof ModulePackageError) {
          return fail(requestId, 'modules/uninstall', error.message, { code: error.code });
        }
        throw error;
      }
    }
    default:
      return null;
  }
}
