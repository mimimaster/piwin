/**
 * Catalog commands owned by the `creative` official module (`models/image-test`,
 * `media/list`, `media/delete`). (`models/image-catalog/search` is gated by
 * `creative` in `checkCommandAccess` and reads the Core reference catalog.)
 */
import type { HostCommand, HostResponse } from '@piwin/contracts';
import { formatError } from '@piwin/contracts';
import { loadPiwinConfig } from '../config-store.js';
import { testImageGenerationModel } from '../image-generation-test.js';
import { getPiwinRoot } from '../paths.js';
import { mergeProviderSecretSource } from '../provider-discovery-auth.js';
import { fail, ok } from '../response-helpers.js';
import { createSecretResolver } from '../secret-resolver.js';
import type { HostCommandContext } from './host-command-context.js';
import { handleMediaListCommand } from './media-list-commands.js';

export async function handleCreativeCatalogCommand(
  command: HostCommand,
  requestId: string | undefined,
  context: HostCommandContext,
): Promise<HostResponse | null> {
  const mediaList = await handleMediaListCommand(command, requestId, context);
  if (mediaList) {
    return mediaList;
  }
  if (command.type === 'models/image-test') {
    try {
      const secretResolver = createSecretResolver({ piwinRoot: getPiwinRoot(context.piwinRoot) });
      const oneShotApiKey = command.apiKey?.trim();
      const config = await loadPiwinConfig(getPiwinRoot(context.piwinRoot));
      const persisted = config.providers.find((entry) => entry.id === command.provider.id);
      const provider = mergeProviderSecretSource(command.provider, persisted);
      const result = await testImageGenerationModel(
        provider,
        command.modelId,
        command.prompt,
        {
          secretResolver,
          piwinRoot: getPiwinRoot(context.piwinRoot),
          ...(oneShotApiKey ? { apiKey: oneShotApiKey } : {}),
        },
      );
      return ok(requestId, 'models/image-test', result);
    } catch (error) {
      return fail(requestId, 'models/image-test', formatError(error));
    }
  }
  return null;
}
