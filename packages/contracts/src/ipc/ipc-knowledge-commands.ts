/**
 * @module ipc-knowledge-commands
 * 知识模块（笔记、闪卡、目录文档闪卡 Doc Cards、闪卡学习轮次及统一知识库）的 Host IPC 命令定义。
 * 由 `ipc-host-commands.ts` 合并进全局 `HostCommand`。
 *
 * Notes / flashcards / doccards HostCommand variants, including study commands.
 */

import type {
  FlashcardBatchCreateInput,
  FlashcardCreateInput,
  FlashcardDraftScope,
  ReviewRating,
} from '../knowledge/flashcards.js';
import type { FlashcardStudyHostCommand } from '../knowledge/flashcard-study-commands.js';
import type { IndexFolderOptions, RetrieveOptions } from '../knowledge/doc-rag.js';
import type { KnowledgeBaseHostCommand } from '../knowledge/knowledge-base.js';
import type {
  NoteSearchQuery,
  NoteUpdateInput,
  NoteWriteInput,
} from '../knowledge/notes.js';

/**
 * 知识与学习相关的 Host IPC 命令合集（如 `notes/search`、`flashcards/rate`、`doccards/generate`）。
 * 覆盖笔记读写与检索（ADR 0018）、FSRS 闪卡复习、文件夹文档闪卡（Doc Cards）索引与生成、
 * 闪卡学习流程以及知识库管理与会话挂载。
 *
 * Knowledge-plane commands (notes, flashcards, folder-sourced cards).
 */
export type KnowledgeHostCommand =
  /** Notes library (ADR 0018): CRUD + hybrid search + recall eval. */
  | { id?: string; type: 'notes/list'; collection?: string; tags?: string[] }
  | { id?: string; type: 'notes/read'; noteId: string }
  | { id?: string; type: 'notes/search'; query: NoteSearchQuery }
  | { id?: string; type: 'notes/write'; input: NoteWriteInput }
  | { id?: string; type: 'notes/update'; input: NoteUpdateInput }
  | { id?: string; type: 'notes/delete'; noteId: string; expectedContentHash?: string }
  | { id?: string; type: 'notes/reindex' }
  | { id?: string; type: 'notes/eval-run'; k?: number }
  | { id?: string; type: 'notes/eval-history' }
  /** Flashcards (ADR 0018): CRUD + FSRS review, incl. artifact rate actions. */
  | { id?: string; type: 'flashcards/create'; input: FlashcardCreateInput }
  | {
      id?: string;
      type: 'flashcards/list';
      deck?: string;
      sourceNoteId?: string;
      sourceFolder?: string;
      sequenceId?: string;
      tag?: string;
    }
  | { id?: string; type: 'flashcards/draft-from-scope'; scope: FlashcardDraftScope }
  | { id?: string; type: 'flashcards/delete'; cardId: string }
  | { id?: string; type: 'flashcards/decks' }
  | { id?: string; type: 'flashcards/queue'; deck?: string }
  | { id?: string; type: 'flashcards/rate'; cardId: string; rating: ReviewRating }
  | { id?: string; type: 'flashcards/export'; deck?: string }
  | { id?: string; type: 'flashcards/batch-create'; input: FlashcardBatchCreateInput }
  /** Doc Cards (folder-sourced flashcards): scan / index / retrieve / bind. See docs/specs/doc-flashcards.md. */
  | { id?: string; type: 'doccards/scan-folder'; folderPath: string }
  | ({
      id?: string;
      type: 'doccards/index-folder';
      folderPath: string;
    } & Omit<IndexFolderOptions, 'signal'>)
  | ({
      id?: string;
      type: 'doccards/retrieve';
      folderPath: string;
      query: string;
    } & Omit<RetrieveOptions, 'signal' | 'embeddingProvider'>)
  | { id?: string; type: 'doccards/list-by-folder'; folderPath: string }
  | { id?: string; type: 'doccards/rebind-folder'; oldPath: string; newPath: string }
  | { id?: string; type: 'doccards/forget-folder'; folderPath: string }
  | { id?: string; type: 'doccards/open-source'; cardId: string; openFile?: boolean }
  | { id?: string; type: 'doccards/index-status'; folderPath: string }
  | { id?: string; type: 'doccards/cancel-index'; folderPath: string }
  | {
      id?: string;
      type: 'doccards/generate';
      folderPath: string;
      includeFiles?: string[];
      topic?: string;
      difficulty?: 'easy' | 'medium' | 'hard';
      density?: 'concise' | 'standard' | 'detailed';
      deck?: string;
    }
  | { id?: string; type: 'doccards/generation-status'; folderPath: string }
  | { id?: string; type: 'doccards/cancel-generation'; folderPath: string }
  | FlashcardStudyHostCommand
  /** Unified knowledge base registry, search, and session mounts. */
  | KnowledgeBaseHostCommand;
