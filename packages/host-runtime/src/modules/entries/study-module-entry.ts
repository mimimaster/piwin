/**
 * Runtime entry for the `study` official feature module (ADR 0106).
 */
import { createCardStore, createStudyService, getFlashcardsRoot, getOrCreateStudyCoordinator } from '@piwin/flashcards';
import { formatError } from '@piwin/contracts';
import { handleFlashcardStudyCommand, toStudyChangedPush } from '../../commands/flashcard-study-commands.js';
import { handleFlashcardsCommand } from '../../commands/flashcards-commands.js';
import { loadPiwinConfig } from '../../config-store.js';
import { createTwoStageCompleteJson } from '../../doccards-draft-cards.js';
import { buildFlashcardStudyTools } from '../../flashcard-study-tools.js';
import { buildFlashcardTools } from '../../flashcard-tools.js';
import { getPiwinRoot } from '../../paths.js';
import type { OfficialHostModuleEntry } from '../module-entry-types.js';

export const studyModuleEntry: OfficialHostModuleEntry = {
  id: 'study',

  async getCardStore(deps) {
    if (!deps.cardStore) {
      const rootDir = getPiwinRoot(deps.options.piwinRoot);
      const config = await loadPiwinConfig(rootDir);
      if (config.flashcards?.enabled === false) {
        throw new Error('Flashcards are disabled (config.flashcards.enabled=false).');
      }
      deps.cardStore = createCardStore({ piwinRoot: rootDir });
    }
    return deps.cardStore;
  },

  async getStudyService(deps) {
    if (!deps.studyService) {
      const rootDir = getPiwinRoot(deps.options.piwinRoot);
      const config = await loadPiwinConfig(rootDir);
      if (config.flashcards?.enabled === false) {
        throw new Error('Flashcards are disabled (config.flashcards.enabled=false).');
      }
      const cardStore = await deps.getCardStore();
      const coordinator = getOrCreateStudyCoordinator(getFlashcardsRoot(rootDir), {
        onApplied: (event) => {
          deps.push(toStudyChangedPush(event));
        },
      });
      deps.studyService = createStudyService({ coordinator, cards: cardStore });
    }
    return deps.studyService;
  },

  buildFlashcardsContext(deps, knowledgeAvailable) {
    const loadConfig = () => loadPiwinConfig(deps.options.piwinRoot);
    return {
      loadConfig,
      getCardStore: () => deps.getCardStore(),
      completeJson: createTwoStageCompleteJson(loadConfig),
      ...(knowledgeAvailable ? { getFolderRag: () => deps.getFolderRag() } : {}),
    };
  },

  buildFlashcardStudyContext(deps) {
    const idempotencyKey = deps.commandRequestStore.getStore()?.idempotencyKey;
    return {
      getStudyService: () => deps.getStudyService(),
      controllerIdentity: deps.devicePrincipalStore.getStore() ?? 'local',
      ...(idempotencyKey ? { idempotencyKey } : {}),
    };
  },

  async handleDomainCommand(command, requestId, context) {
    const studyRes = await handleFlashcardStudyCommand(command, requestId, context.flashcardStudy);
    if (studyRes) return studyRes;
    return handleFlashcardsCommand(command, requestId, context.flashcards ?? context.knowledge);
  },

  async buildSessionTools(ctx) {
    if (!ctx.getCardStore || ctx.config?.flashcards?.enabled === false) {
      return [];
    }
    try {
      const cardStore = await ctx.getCardStore();
      const tools = [...buildFlashcardTools({ store: cardStore, enabled: true })];
      if (ctx.getStudyService) {
        tools.push(...buildFlashcardStudyTools({ getStudyService: ctx.getStudyService }));
      }
      return tools;
    } catch (error) {
      const message = formatError(error);
      ctx.onDiagnostic?.({
        capability: 'flashcards',
        message: `flashcards composition failed; capability omitted or degraded: ${message}`,
      });
      return [];
    }
  },
};

export default studyModuleEntry;
