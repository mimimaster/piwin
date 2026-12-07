/**
 * 闪卡与 FSRS 间隔重复的核心数据类型与解析工具。
 * 涵盖磁盘保存的闪卡条目（`FlashcardItem`）、读时生成的复习卡片（`FlashcardReviewCard`）、
 * 来源信息（`FlashcardAttribution`）、草稿与批量创建、对话内卡片展示解析，以及 FSRS 复习状态与配置。
 * 数据约定：`~/.piwin/flashcards/` 下的卡片 Markdown 与复习状态 JSON 均属用户数据（不是可丢弃缓存）；
 * 卡片会保存来源片段快照，原笔记修改或删除不会破坏已有卡片。
 *
 * Flashcards contracts (FSRS spaced repetition over agent-generated cards).
 * See docs/adr/0018-notes-flashcards-local-rag.md and
 * docs/superpowers/specs/2026-08-18-flashcard-models-basic-cloze-design.md.
 *
 * Invariants: item markdown and review-state JSON under `~/.piwin/flashcards/`
 * are user data (never sqlite-only). Items snapshot their source; note edits
 * never cascade. Review cards are derived from items at read time.
 */

/** 闪卡题型模型：`basic`（问答正反面）或 `cloze`（Anki 风格挖空填空）。 */
export type FlashcardModel = 'basic' | 'cloze';

/**
 * 闪卡的来源与生成记录字段（如来源笔记、文件夹路径、行号、标签与 RAG 批次 ID），复用于落盘条目、创建入参与复习卡片。
 * Shared source / RAG lineage fields (item, create input, review projection).
 */
export type FlashcardAttribution = {
  sourceNoteId?: string;
  /** Note contentHash at generation time; divergence = "source updated" badge. */
  sourceHash?: string;
  /** Snapshot excerpt; card survives note edits/deletion. */
  sourceExcerpt?: string;
  /**
   * Folder mode: absolute, canonicalized path of the folder the card was
   * generated from. See docs/specs/doc-flashcards.md §7.2.
   */
  sourceFolder?: string;
  /** Folder mode: relative path of the source file under `sourceFolder`. */
  sourceFile?: string;
  /** Folder mode: 1-based line in `sourceFile` the excerpt starts on. */
  sourceLine?: number;
  tags?: string[];
  /** RAG generation sequence; display order only, not FSRS. */
  sequenceId?: string;
  /** 1-based position within `sequenceId`. */
  position?: number;
  /** Knowledge tag (`fact` / `definition`); not the study model. */
  cardType?: string;
  relationFromPrevious?: string;
  knowledgePointIds?: string[];
  sourceChunkIds?: string[];
  generationId?: string;
  sourceDocumentIds?: string[];
  /** Wiki concept this card was saved from; not a copy of the page. */
  wikiSlug?: string;
};

/**
 * 不落盘生成闪卡草稿的输入范围；`selection` / `page` 直接基于原始文本，不依赖文件夹索引。
 * Generate card drafts without writing. Selection/page use raw text (no folder index).
 */
export type FlashcardDraftScope =
  | {
      kind: 'selection';
      text: string;
      sourceFolder?: string;
      sourceFile?: string;
      sourceLine?: number;
      wikiSlug?: string;
      tags?: string[];
      topic?: string;
      deck?: string;
    }
  | {
      kind: 'page';
      text: string;
      sourceFolder?: string;
      sourceFile?: string;
      sourceLine?: number;
      wikiSlug?: string;
      tags?: string[];
      topic?: string;
      deck?: string;
    }
  | {
      kind: 'files';
      folderPath: string;
      relativePaths: string[];
      tags?: string[];
      topic?: string;
      deck?: string;
    };

/** 闪卡草稿生成结果，包含待确认的创建输入列表及按题型统计的数量。 */
export type FlashcardDraftResult = {
  drafts: FlashcardCreateInput[];
  counts: { basic: number; cloze: number };
};

/**
 * 落盘持久化的闪卡原始条目（`cards/<id>.md`）。
 * 一条 `cloze` 项可按挖空序号派生出多张 `FlashcardReviewCard`。
 * Durable flashcard content on disk (`cards/<id>.md`).
 */
export type FlashcardItem = FlashcardAttribution & {
  id: string;
  model: FlashcardModel;
  deck: string;
  /** 仅 `basic` 题型使用。basic only. */
  front?: string;
  /** 仅 `basic` 题型使用。basic only. */
  back?: string;
  /** 仅 `cloze` 题型使用，包含 Anki 风格的 `{{cN::answer}}` 标记。cloze only; Anki-style `{{cN::answer}}` markers. */
  text?: string;
  createdAt: string;
};

/**
 * 读时从 `FlashcardItem` 派生的复习单元，FSRS 调度状态以 `cardId` 为主键。
 * Derived study unit. FSRS keys off `cardId`.
 */
export type FlashcardReviewCard = FlashcardAttribution & {
  cardId: string;
  itemId: string;
  model: FlashcardModel;
  ordinal: number;
  deck: string;
  front: string;
  back: string;
  createdAt: string;
};

/**
 * 兼容旧调用方的类型别名，迁移完成后应统一改用 `FlashcardItem` 或 `FlashcardReviewCard`。
 * @deprecated Use `FlashcardItem` (disk) or `FlashcardReviewCard` (study).
 * Alias kept so call sites can migrate mechanically.
 */
export type FlashcardRecord = FlashcardItem;

/** 创建单张闪卡的入参；省略 `model` 时默认按 `basic`（正反面问答卡）处理。 */
export type FlashcardCreateInput = FlashcardAttribution & {
  model?: FlashcardModel;
  front?: string;
  back?: string;
  text?: string;
  deck?: string;
};

/**
 * 批量创建闪卡的输入结构，对应 `flashcard_batch_create` 工具入参。
 * Batch creation input — the schema `flashcard_batch_create` fills in.
 */
export type FlashcardBatchCreateInput = {
  cards: FlashcardCreateInput[];
};

/**
 * 批量创建时被跳过的单条记录（重复或校验失败）。
 * A card that was rejected during batch creation.
 */
export type FlashcardBatchSkip = {
  /** 预览文案：`basic` 正面或去除标记后的 `cloze` 文本。Preview string: basic front, or cloze text with markers stripped. */
  front: string;
  reason: 'duplicate' | 'validation';
  detail?: string;
  /** 当 `reason` 为 `duplicate` 时附带已存在的卡片条目，便于对话视图仍能展示该卡。Existing item when `reason` is `duplicate` — conversation still shows this card. */
  existing?: FlashcardItem;
};

/**
 * 对话记录中渲染闪卡创建/批量创建结果的数据结构，直接复用 `FlashcardReviewCard`。
 * Structured transcript display for flashcard create / batch-create results.
 * Reuses `FlashcardReviewCard` — no parallel card type.
 */
export type FlashcardDisplayPayload = {
  cards: FlashcardReviewCard[];
};

/** 单张闪卡创建结果，标明是否命中重复卡并附带对话展示数据。 */
export type FlashcardCreateResult = {
  card: FlashcardItem;
  duplicate: boolean;
  display: FlashcardDisplayPayload;
};

/**
 * `flashcard_batch_create` 的部分成功结果，分别列出新建项、跳过项与用于对话展示的卡片集合。
 * Partial-success result of `flashcard_batch_create`.
 */
export type FlashcardBatchCreateResult = {
  created: FlashcardItem[];
  skipped: FlashcardBatchSkip[];
  /**
   * 对话中渲染的翻面卡片集合：合并新建项与已存在的重复项，确保即便无新卡写入也能展示实体卡。
   * Flip cards for chat. Built from created items plus existing duplicates
   * so a physical card still shows when nothing new landed.
   */
  display: FlashcardDisplayPayload;
};

/** 判断工具名称是否属于闪卡创建类工具（`flashcard_create` 或 `flashcard_batch_create`）。 */
export function isFlashcardCreateToolName(name: string | undefined): boolean {
  if (!name) return false;
  const normalized = name.toLowerCase();
  return normalized.includes('flashcard_create') || normalized.includes('flashcard_batch_create');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function readStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value.filter((entry): entry is string => typeof entry === 'string');
  return items.length > 0 ? items : undefined;
}

function asReviewCard(value: unknown): FlashcardReviewCard | null {
  if (!isRecord(value)) return null;
  if (typeof value.cardId !== 'string' || !value.cardId.trim()) return null;
  if (typeof value.itemId !== 'string' || !value.itemId.trim()) return null;
  if (value.model !== 'basic' && value.model !== 'cloze') return null;
  if (typeof value.ordinal !== 'number' || !Number.isInteger(value.ordinal) || value.ordinal < 0) {
    return null;
  }
  if (typeof value.deck !== 'string' || !value.deck) return null;
  if (typeof value.front !== 'string' || !value.front.trim()) return null;
  if (typeof value.back !== 'string' || !value.back.trim()) return null;
  if (typeof value.createdAt !== 'string' || !value.createdAt) return null;
  const card: FlashcardReviewCard = {
    cardId: value.cardId,
    itemId: value.itemId,
    model: value.model,
    ordinal: value.ordinal,
    deck: value.deck,
    front: value.front,
    back: value.back,
    createdAt: value.createdAt,
  };
  const sourceNoteId = readOptionalString(value.sourceNoteId);
  if (sourceNoteId) card.sourceNoteId = sourceNoteId;
  const sourceHash = readOptionalString(value.sourceHash);
  if (sourceHash) card.sourceHash = sourceHash;
  const sourceExcerpt = readOptionalString(value.sourceExcerpt);
  if (sourceExcerpt) card.sourceExcerpt = sourceExcerpt;
  const sourceFolder = readOptionalString(value.sourceFolder);
  if (sourceFolder) card.sourceFolder = sourceFolder;
  const sourceFile = readOptionalString(value.sourceFile);
  if (sourceFile) card.sourceFile = sourceFile;
  if (typeof value.sourceLine === 'number' && Number.isFinite(value.sourceLine)) {
    card.sourceLine = value.sourceLine;
  }
  const tags = readStringArray(value.tags);
  if (tags) card.tags = tags;
  const sequenceId = readOptionalString(value.sequenceId);
  if (sequenceId) card.sequenceId = sequenceId;
  if (typeof value.position === 'number' && Number.isFinite(value.position)) {
    card.position = value.position;
  }
  const cardType = readOptionalString(value.cardType);
  if (cardType) card.cardType = cardType;
  const relationFromPrevious = readOptionalString(value.relationFromPrevious);
  if (relationFromPrevious) card.relationFromPrevious = relationFromPrevious;
  const knowledgePointIds = readStringArray(value.knowledgePointIds);
  if (knowledgePointIds) card.knowledgePointIds = knowledgePointIds;
  const sourceChunkIds = readStringArray(value.sourceChunkIds);
  if (sourceChunkIds) card.sourceChunkIds = sourceChunkIds;
  const generationId = readOptionalString(value.generationId);
  if (generationId) card.generationId = generationId;
  const sourceDocumentIds = readStringArray(value.sourceDocumentIds);
  if (sourceDocumentIds) card.sourceDocumentIds = sourceDocumentIds;
  const wikiSlug = readOptionalString(value.wikiSlug);
  if (wikiSlug) card.wikiSlug = wikiSlug;
  return card;
}

function reviewCardsFromUnknown(value: unknown): FlashcardReviewCard[] {
  if (!Array.isArray(value)) return [];
  const cards: FlashcardReviewCard[] = [];
  for (const entry of value) {
    const card = asReviewCard(entry);
    if (card) cards.push(card);
  }
  return cards;
}

/**
 * 从工具返回值（JSON 字符串或对象，支持嵌套 `display` 字段）中安全解析出 `FlashcardDisplayPayload`。
 * 普通 HTML（即便带有 `data-card-id`）不会被误判为闪卡展示数据；结构不合法时返回 `null`。
 *
 * Parse a flashcard tool result (JSON string or object) into display cards.
 * Ordinary HTML, including `data-card-id`, is not a display payload.
 */
export function parseFlashcardDisplayPayload(value: unknown): FlashcardDisplayPayload | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
    try {
      return parseFlashcardDisplayPayload(JSON.parse(trimmed) as unknown);
    } catch {
      return null;
    }
  }
  if (!isRecord(value)) return null;
  if (value.display !== undefined) {
    const nested = parseFlashcardDisplayPayload(value.display);
    if (nested) return nested;
  }
  const cards = reviewCardsFromUnknown(value.cards);
  return cards.length > 0 ? { cards } : null;
}

/**
 * 将 `FlashcardDisplayPayload` 格式化为适用于 CLI / 移动端的纯文本问答列表（不用于 Desktop 富卡片渲染）。
 * CLI / Mobile structured-text projection. Not a Desktop renderer.
 */
export function formatFlashcardDisplayText(payload: FlashcardDisplayPayload): string {
  return payload.cards
    .map((card, index) => {
      const prefix = payload.cards.length > 1 ? `${index + 1}. ` : '';
      return `${prefix}Q: ${card.front}\nA: ${card.back}`;
    })
    .join('\n\n');
}

/** FSRS 复习回忆评分等级（`again` 忘了、`hard` 困难、`good` 记住、`easy` 简单）。 */
export type ReviewRating = 'again' | 'hard' | 'good' | 'easy';

/**
 * 单张复习卡的 FSRS 调度状态，按卡以 JSON 持久化（属于用户数据而非可重建缓存）。
 * FSRS scheduling state; persisted as JSON per review card (user data, not cache).
 */
export type ReviewState = {
  cardId: string;
  /** 下次到期复习的 ISO 时间戳。ISO datetime the card becomes due. */
  due: string;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  lastReviewedAt?: string;
  /**
   * 并发写入版本号（旧文件缺失时视为 0）；每次写入 `ReviewState` 自动加 1，不参与 FSRS 算法。
   * Concurrent-write revision. Missing in old files defaults to 0.
   * Incremented by every ReviewState write; not an FSRS field.
   */
  revision?: number;
};

/** 读取 `ReviewState` 的并发版本号，旧数据缺省时返回 `0`。 */
export function reviewStateRevision(state: Pick<ReviewState, 'revision'>): number {
  return state.revision ?? 0;
}

/** 复习队列中的待学项，将派生的复习卡片与其当前 FSRS 状态配对。 */
export type ReviewQueueItem = {
  card: FlashcardReviewCard;
  state: ReviewState;
  /** 该卡片从未被复习过时为 `true`。True when the card has never been reviewed. */
  isNew: boolean;
};

/** 闪卡子系统用户配置项。 */
export type FlashcardsConfig = {
  /** 是否启用闪卡功能，默认 `true`。Default true. */
  enabled?: boolean;
  /** 每日引入的新卡上限，默认 `20`。New cards introduced per day; default 20. */
  newPerDay?: number;
  /** 每日最大复习卡数上限，默认 `200`。Review cap per day; default 200. */
  maxReviewsPerDay?: number;
  /** 单次 `flashcard_batch_create` 允许的最大条目数，默认 `40`。Max items per `flashcard_batch_create`. Default 40. */
  maxBatchSize?: number;
};


