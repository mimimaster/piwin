/**
 * Runtime entry for the `personalization` official feature module (ADR 0106).
 */
import type { PetRuntimeSnapshot } from '@piwin/contracts';
import { getActivePet } from '@piwin/pet';
import { handlePersonalizationCatalogCommand } from '../../commands/catalog-personalization-commands.js';
import { getPiwinRoot } from '../../paths.js';
import { fallbackPetSnapshot } from '../../pet-snapshot-fallback.js';
import { createPetStateStore } from '../../pet-state-store.js';
import type { OfficialHostModuleEntry } from '../module-entry-types.js';

export const personalizationModuleEntry: OfficialHostModuleEntry = {
  id: 'personalization',

  handleCatalogCommand(command, requestId, context) {
    return handlePersonalizationCatalogCommand(command, requestId, context);
  },

  ensurePetStateStore(deps) {
    if (deps.petStateStoreInit) {
      return deps.petStateStoreInit;
    }
    deps.petStateStoreInit = (async () => {
      const root = getPiwinRoot(deps.options.piwinRoot);
      let base: PetRuntimeSnapshot;
      try {
        base = await getActivePet(root, 'idle');
      } catch {
        base = fallbackPetSnapshot();
      }
      const store = createPetStateStore({ basePet: base });
      store.subscribe((snapshot) => {
        deps.push({ type: 'pet/state', pet: snapshot.pet });
      });
      deps.petStateStore = store;
      return store;
    })();
    return deps.petStateStoreInit;
  },

  onRoutedAgentEvent(deps, _sessionId, event) {
    void deps.ensurePetStateStore().then((store) => store.reduce(event));
  },
};

export default personalizationModuleEntry;
