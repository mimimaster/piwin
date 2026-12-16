/**
 * Host IPC handlers for FSRS flashcards (`flashcards/create|list|batch-create|delete|decks|queue|rate|export|draft-from-scope`).
 * Owned by the `study` official module (ADR 0106) and also delegated from
 * `knowledge-commands.ts` for backwards compatibility with existing callers.
 */
import type { HostCommand, HostResponse } from '@piwin/contracts';
import {
  buildReviewQueue,
  displayCardsFromBatchResult,
  exportCardsToTsv,
  itemPreviewText,
} from '@piwin/flashcards';
import { draftFlashcardsFromScope, FlashcardScopeDraftError } from '../flashcard-scope-draft.js';
import { fail, ok } from '../response-helpers.js';
import type { KnowledgeCommandContext } from './knowledge-commands.js';

export type FlashcardsCommandContext =
  Pick<KnowledgeCommandContext, 'getCardStore' | 'loadConfig' | 'completeJson'> &
  Partial<Pick<KnowledgeCommandContext, 'getFolderRag'>>;

const FLASHCARD_COMMAND_TYPES = new Set<HostCommand['type']>([
  'flashcards/create',
  'flashcards/list',
  'flashcards/draft-from-scope',
  'flashcards/batch-create',
  'flashcards/delete',
  'flashcards/decks',
  'flashcards/queue',
  'flashcards/rate',
  'flashcards/export',
]);

export function isFlashcardsCommand(command: HostCommand): boolean {
  return FLASHCARD_COMMAND_TYPES.has(command.type);
}

export async function handleFlashcardsCommand(
  command: HostCommand,
  requestId: string | undefined,
  context: FlashcardsCommandContext | undefined,
): Promise<HostResponse | null> {
  if (!isFlashcardsCommand(command)) return null;
  if (!context) {
    return fail(requestId, command.type, 'study services are not available in this host mode');
  }

  switch (command.type) {
    case 'flashcards/create': {
      const store = await context.getCardStore();
      const card = await store.create(command.input);
      return ok(requestId, 'flashcards/create', { card });
    }
    case 'flashcards/list': {
      const store = await context.getCardStore();
      const filter: {
        deck?: string;
        sourceNoteId?: string;
        sourceFolder?: string;
        sequenceId?: string;
        tag?: string;
      } = {};
      if (command.deck) filter.deck = command.deck;
      if (command.sourceNoteId) filter.sourceNoteId = command.sourceNoteId;
      if (command.sourceFolder) filter.sourceFolder = command.sourceFolder;
      if (command.sequenceId) filter.sequenceId = command.sequenceId;
      if (command.tag) filter.tag = command.tag;
      const cards = await store.list(filter);
      return ok(requestId, 'flashcards/list', { cards });
    }
    case 'flashcards/draft-from-scope': {
      if (!context.completeJson) {
        return fail(
          requestId,
          command.type,
          'No model is configured for flashcard drafts. Set one in Settings → Models.',
        );
      }
      try {
        const store = await context.getCardStore();
        const existing = await store.list();
        const rag =
          command.scope.kind === 'files' && context.getFolderRag
            ? await context.getFolderRag()
            : undefined;
        const result = await draftFlashcardsFromScope({
          scope: command.scope,
          completeJson: context.completeJson,
          existingFronts: existing.map((card) => itemPreviewText(card)),
          ...(rag
            ? {
                retrievePack: (folderPath, query, options) =>
                  rag.retrievePack(folderPath, query, options),
              }
            : {}),
        });
        return ok(requestId, command.type, result);
      } catch (error) {
        if (error instanceof FlashcardScopeDraftError) {
          return fail(requestId, command.type, error.message);
        }
        throw error;
      }
    }
    case 'flashcards/batch-create': {
      const store = await context.getCardStore();
      const config = await context.loadConfig();
      const maxBatchSize = config.flashcards?.maxBatchSize ?? 40;
      const result = await store.batchCreate(command.input, maxBatchSize);
      const display = { cards: displayCardsFromBatchResult(result) };
      return ok(requestId, 'flashcards/batch-create', { ...result, display });
    }
    case 'flashcards/delete': {
      const store = await context.getCardStore();
      const result = await store.delete(command.cardId);
      return ok(requestId, 'flashcards/delete', result);
    }
    case 'flashcards/decks': {
      const store = await context.getCardStore();
      const decks = await store.listDecks();
      return ok(requestId, 'flashcards/decks', { decks });
    }
    case 'flashcards/queue': {
      const store = await context.getCardStore();
      const config = await context.loadConfig();
      const cards = await store.listReviewCards();
      const states = await store.loadReviewStates();
      const queue = buildReviewQueue({
        cards,
        states,
        ...(command.deck ? { deck: command.deck } : {}),
        ...(typeof config.flashcards?.newPerDay === 'number'
          ? { newPerDay: config.flashcards.newPerDay }
          : {}),
        ...(typeof config.flashcards?.maxReviewsPerDay === 'number'
          ? { maxReviewsPerDay: config.flashcards.maxReviewsPerDay }
          : {}),
      });
      return ok(requestId, 'flashcards/queue', { queue });
    }
    case 'flashcards/rate': {
      const store = await context.getCardStore();
      const state = await store.rate(command.cardId, command.rating);
      return ok(requestId, 'flashcards/rate', { state });
    }
    case 'flashcards/export': {
      const store = await context.getCardStore();
      const cards = await store.listReviewCards(command.deck ? { deck: command.deck } : undefined);
      return ok(requestId, 'flashcards/export', {
        tsv: exportCardsToTsv(cards),
        count: cards.length,
      });
    }
    default:
      return null;
  }
}
