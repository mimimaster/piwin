/**
 * Unified catalog command barrel (preserved for unit tests & direct callers).
 * Production dispatch (`domain-command-dispatch.ts`) invokes `handleCoreCatalogCommand`
 * directly and delegates `creative` / `personalization` commands through effective
 * Official Feature Module entries so `standard` builds omit optional module code.
 */
import type { HostCommand, HostResponse } from '@piwin/contracts';
import type { HostCommandContext } from './host-command-context.js';
import {
  enrichConfiguredChatModelsWithCatalog,
  handleCoreCatalogCommand,
  isCoreCatalogCommand,
} from './catalog-core-commands.js';
import { handleCreativeCatalogCommand } from './catalog-creative-commands.js';
import { handlePersonalizationCatalogCommand } from './catalog-personalization-commands.js';

export { enrichConfiguredChatModelsWithCatalog };

export function isCatalogCommand(command: HostCommand): boolean {
  return (
    isCoreCatalogCommand(command) ||
    command.type === 'models/image-test' ||
    command.type === 'theme/install-local' ||
    command.type.startsWith('pet/')
  );
}

export async function handleCatalogCommand(
  command: HostCommand,
  requestId: string | undefined,
  context: HostCommandContext,
): Promise<HostResponse | null> {
  const core = await handleCoreCatalogCommand(command, requestId, context);
  if (core) return core;

  const personalization = await handlePersonalizationCatalogCommand(command, requestId, context);
  if (personalization) return personalization;

  if (command.type === 'models/image-test') {
    return handleCreativeCatalogCommand(command, requestId, context);
  }
  return null;
}
