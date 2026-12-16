/**
 * Catalog commands owned by the `personalization` official module (`pet/*`, `theme/install-local`).
 */
import type { HostCommand, HostResponse } from '@piwin/contracts';
import { installThemeFromLocalPath } from '@piwin/theme';
import { getPiwinRoot } from '../paths.js';
import { ok } from '../response-helpers.js';
import { handlePetCatalogCommand } from './catalog-pet-commands.js';
import type { HostCommandContext } from './host-command-context.js';

export async function handlePersonalizationCatalogCommand(
  command: HostCommand,
  requestId: string | undefined,
  context: HostCommandContext,
): Promise<HostResponse | null> {
  const petCatalog = await handlePetCatalogCommand(command, requestId, context);
  if (petCatalog) {
    return petCatalog;
  }
  if (command.type === 'theme/install-local') {
    const rootDir = getPiwinRoot(context.piwinRoot);
    const installed = await installThemeFromLocalPath(rootDir, command.sourcePath);
    return ok(requestId, 'theme/install-local', installed);
  }
  return null;
}
