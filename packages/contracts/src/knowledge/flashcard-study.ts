/**
 * 闪卡学习轮次（复习工作台）的数据模型、校验函数与错误类型。
 * 涵盖 Host 持久化的轮次数据、下发给前端的视图快照、防重操作日志与撤销镜像，
 * 以及多端并发冲突（版本过期、控制权被抢占、卡片内容被修改等）对应的错误类。
 *
 * Flashcard study-round contracts (review workbench).
 * Field names follow docs/specs/2026-08-30-flashcard-review-workbench-spec.md §8.
 */
import { PiwinError } from '../host/piwin-error.js';
import type { FlashcardModel, ReviewState } from './flashcards.js';

/** 学习轮次持久化结构版本号，用于读时兼容校验。 */
export const FLASHCARD_STUDY_ROUND_SCHEMA_VERSION = 1 as const;

/** 学习模式：`sequence` 为顺序浏览模式，`scheduled` 为 FSRS 定时复习模式。 */
export type FlashcardStudyMode = 'sequence' | 'scheduled';
/** 当前卡片展示面：`question`（正面/题目）或 `answer`（背面/答案）。 */
export type FlashcardStudyFace = 'question' | 'answer';
/** 学习轮次生命周期状态；`completed` 为自然学完，`ended` 为用户主动提前结束。 */
export type FlashcardStudyRoundStatus = 'active' | 'paused' | 'completed' | 'ended';
/** 轮次内单条学习项状态：`invalidated` 表示底层卡片已被删除或失效。 */
export type FlashcardStudyEntryState = 'pending' | 'processed' | 'invalidated';

/**
 * 学习轮次范围定义：
 * - `item` / `sequence` / `selection` 仅适用于 `sequence` 模式；
 * - `all` / `deck` / `topic` 用于 `scheduled` 模式（当前校验函数允许 `all` / `deck`）。
 */
export type FlashcardStudyScope =
  | { kind: 'item'; itemId: string }
  | { kind: 'sequence'; sequenceId: string }
  | { kind: 'selection'; parentRoundId: string; itemIds: string[] }
  | { kind: 'all' }
  | { kind: 'deck'; deck: string }
  | { kind: 'topic'; topic: string };

/** 学习轮次内的单条学习条目快照，记录卡片版本、状态与定时复习时的 FSRS 绑定信息。 */
export type FlashcardStudyEntry = {
  entryId: string;
  itemId: string;
  /** 定时复习模式下的 ReviewCard 标识；`sequence` 模式下必须缺省。Scheduled ReviewCard identity. Absent in sequence mode. */
  cardId?: string;
  /** 定时复习模式下的填空题序号；`sequence` 模式下必须缺省。Scheduled cloze ordinal. Absent in sequence mode. */
  ordinal?: number;
  /** 捕获或最近刷新条目时观测到的 `ReviewState.revision`，用于评分并发防冲突。ReviewState.revision observed when the entry was captured / last refreshed. */
  reviewStateRevision?: number;
  /** 卡片内容指纹，用于检测学习期间卡片内容是否被编辑。 */
  contentVersion: string;
  capturedPosition?: number;
  state: FlashcardStudyEntryState;
  needsReview: boolean;
};

/** 轮次进度计数，始终满足 `remaining === total - processed - invalidated`。 */
export type FlashcardStudyCounts = {
  total: number;
  processed: number;
  invalidated: number;
  remaining: number;
};

/** 持久化在 Host 端的完整学习轮次数据，用 `revision` 防并发覆盖、用 `controlEpoch` 保证单设备控制。 */
export type FlashcardStudyRound = {
  roundId: string;
  schemaVersion: number;
  mode: FlashcardStudyMode;
  scope: FlashcardStudyScope;
  status: FlashcardStudyRoundStatus;
  /** 轮次版本号，每次状态变更自动加 1，用于并发冲突检查。 */
  revision: number;
  /** 控制权计数；其他设备接管（`claim`）时加 1，旧控制端的后续写操作会被拒绝。 */
  controlEpoch: number;
  /** 当前控制端标识（设备 ID 或 `agent:<sessionId>`）。 */
  controllerIdentity: string;
  createdAt: string;
  updatedAt: string;
  entries: FlashcardStudyEntry[];
  currentEntryId: string | null;
  face: FlashcardStudyFace;
  /** 最近一次推进操作的标识，用于校验 `undo` 目标是否仍为栈顶操作。 */
  lastAdvanceOperationId: string | null;
};

/** 不含 `entries` 数组的轮次摘要，随快照发给前端以减小传输体积。 */
export type FlashcardStudyRoundSummary = {
  roundId: string;
  schemaVersion: number;
  mode: FlashcardStudyMode;
  scope: FlashcardStudyScope;
  status: FlashcardStudyRoundStatus;
  revision: number;
  controlEpoch: number;
  controllerIdentity: string;
  createdAt: string;
  updatedAt: string;
  currentEntryId: string | null;
  face: FlashcardStudyFace;
  lastAdvanceOperationId: string | null;
};

/**
 * 发给当前请求端的当前卡片内容视图。
 * 始终带 `back` 以便前端在本地翻面看答案；下一张卡的 `nextShell` 保持空白以防提前剧透。
 *
 * Current-card projection for the requesting principal.
 * Always includes `back` so flip can reveal locally; next-shell must stay blank.
 */
export type FlashcardStudyContentProjection = {
  entryId: string;
  itemId: string;
  cardId?: string;
  ordinal?: number;
  contentVersion: string;
  model: FlashcardModel;
  deck: string;
  face: FlashcardStudyFace;
  front: string;
  back?: string;
  needsReview: boolean;
  siblingOrdinal?: number;
  siblingCount?: number;
  sourceTitle?: string;
  sourceExcerpt?: string;
  tags?: string[];
  sequenceId?: string;
  /** 该条目观测到的定时复习 `ReviewState.revision`。Scheduled ReviewState.revision observed for this entry. */
  reviewStateRevision?: number;
};

/** 下一张卡片的占位信息（不含题面与答案），供前端预渲染切卡动画而不剧透待评卡片。 */
export type FlashcardStudyNextShell = {
  entryId: string;
  itemId: string;
  cardId?: string;
  ordinal?: number;
  contentVersion: string;
};

/**
 * 仅在顺序浏览（`sequence`）模式下下发的整组卡片清单，供缩略图条与总览网格本地翻面。
 * 定时复习（`scheduled`）模式刻意省略此字段，防止评分前提前看到到期队列。
 *
 * Full-set projection for sequence browse rounds only. Powers the stacked
 * thumbnail strip and the overview grid, both of which flip locally without
 * touching Host state. Scheduled rounds omit the roster so the due queue can
 * never be previewed ahead of rating (anti-cheat, tear contract §5).
 */
export type FlashcardStudyRosterEntry = {
  entryId: string;
  itemId: string;
  state: FlashcardStudyEntryState;
  needsReview: boolean;
  deck: string;
  front: string;
  back?: string;
};

/** 请求主体相对于当前学习轮次的控制权状态。 */
export type FlashcardStudyAccessState = {
  hasControl: boolean;
  controllerIdentity: string;
  controlEpoch: number;
};

/** 下发给客户端的学习工作台完整视图快照。 */
export type FlashcardStudySnapshot = {
  round: FlashcardStudyRoundSummary;
  current?: FlashcardStudyContentProjection;
  nextShell?: FlashcardStudyNextShell;
  /** 仅顺序浏览模式存在；定时复习模式缺省。Sequence browse only; absent in scheduled rounds. */
  roster?: FlashcardStudyRosterEntry[];
  counts: FlashcardStudyCounts;
  canUndo: boolean;
  nextDueAt?: string;
  access: FlashcardStudyAccessState;
};

/** 撤销单步操作所需的前后镜像，包含轮次全量状态及（定时模式下的）FSRS 复习状态。 */
export type FlashcardStudyUndoImage = {
  round: FlashcardStudyRound;
  reviewState?: ReviewState;
};

/** 写操作记录的结果：成功（带最新快照）、被拒绝（带错误码与原因）或未找到。 */
export type FlashcardStudyOperationResult =
  | { status: 'success'; snapshot: FlashcardStudySnapshot }
  | { status: 'rejected'; error: string; code: string }
  | { status: 'not-found' };

/** 持久化的写操作日志，用于按 `idempotencyKey` 重放结果并支持最近一步 `undo` 撤销。 */
export type FlashcardStudyOperation = {
  idempotencyKey: string;
  /** 请求内容摘要；同一 key 搭配不同请求内容时会触发 `StudyOperationConflictError`。 */
  payloadDigest: string;
  hostTimestamp: string;
  beforeRevision: number;
  afterRevision: number;
  result: FlashcardStudyOperationResult;
  undoBefore?: FlashcardStudyUndoImage;
  undoAfter?: FlashcardStudyUndoImage;
  reviewStateRevisionBefore?: number;
  reviewStateRevisionAfter?: number;
};

/** 学习目录页卡片磁贴类型：单卡（`single`）或序列卡组（`set`）。 */
export type FlashcardStudyTileKind = 'single' | 'set';

/** 学习目录页的单个磁贴摘要。 */
export type FlashcardStudyTileSummary = {
  kind: FlashcardStudyTileKind;
  id: string;
  count: number;
  preview: string;
  sequenceId?: string;
  deck?: string;
};

/** 尚未结束（`active` 或 `paused`）的学习轮次摘要，供用户在目录页继续学习。 */
export type FlashcardStudyUnfinishedRoundSummary = {
  roundId: string;
  mode: FlashcardStudyMode;
  scope: FlashcardStudyScope;
  status: 'active' | 'paused';
  revision: number;
  updatedAt: string;
  counts: FlashcardStudyCounts;
};

/** 学习工作台目录分页响应，聚合可学磁贴、到期/新卡计数与未完成轮次。 */
export type FlashcardStudyCatalogPage = {
  tiles: FlashcardStudyTileSummary[];
  dueCount: number;
  newCount: number;
  unfinishedRounds: FlashcardStudyUnfinishedRoundSummary[];
  cursor?: string;
  nextCursor?: string;
};

const SEQUENCE_SCOPE_KINDS: ReadonlySet<FlashcardStudyScope['kind']> = new Set([
  'item',
  'sequence',
  'selection',
]);
const SCHEDULED_SCOPE_KINDS: ReadonlySet<FlashcardStudyScope['kind']> = new Set(['all', 'deck']);

/** 检查学习模式与范围类型是否兼容：`sequence` 仅接受 `item/sequence/selection`，`scheduled` 仅接受 `all/deck`。 */
export function isFlashcardStudyModeScopeCompatible(
  mode: FlashcardStudyMode,
  scope: FlashcardStudyScope,
): boolean {
  if (mode === 'sequence') return SEQUENCE_SCOPE_KINDS.has(scope.kind);
  return SCHEDULED_SCOPE_KINDS.has(scope.kind);
}

/** 根据轮次条目列表实时派生总数、已处理、已失效与剩余计数。 */
export function computeFlashcardStudyCounts(
  entries: readonly FlashcardStudyEntry[],
): FlashcardStudyCounts {
  let processed = 0;
  let invalidated = 0;
  for (const entry of entries) {
    if (entry.state === 'processed') processed += 1;
    else if (entry.state === 'invalidated') invalidated += 1;
  }
  const total = entries.length;
  return { total, processed, invalidated, remaining: total - processed - invalidated };
}

/** 检查 `FlashcardStudyCounts` 各计数字段是否合法且满足 `remaining === total - processed - invalidated`，返回问题列表（空数组表示合法）。 */
export function validateFlashcardStudyCounts(counts: FlashcardStudyCounts): string[] {
  const issues: string[] = [];
  for (const [key, value] of Object.entries(counts) as Array<[keyof FlashcardStudyCounts, number]>) {
    if (!Number.isSafeInteger(value)) {
      issues.push(`${key} must be a safe integer`);
    }
  }
  if (counts.total < 0) issues.push('total must be >= 0');
  if (counts.processed < 0) issues.push('processed must be >= 0');
  if (counts.invalidated < 0) issues.push('invalidated must be >= 0');
  if (counts.remaining < 0) issues.push('remaining must be >= 0');
  if (counts.processed > counts.total) issues.push('processed exceeds total');
  if (counts.invalidated > counts.total) issues.push('invalidated exceeds total');
  if (counts.processed + counts.invalidated > counts.total) {
    issues.push('processed + invalidated exceeds total');
  }
  const expectedRemaining = counts.total - counts.processed - counts.invalidated;
  if (counts.remaining !== expectedRemaining) {
    issues.push(`remaining must equal total - processed - invalidated (${expectedRemaining})`);
  }
  return issues;
}

/** 检查完整 `FlashcardStudyRound` 的结构一致性（版本号、模式与范围搭配、条目 ID 去重、定时模式必填字段等），返回问题列表。 */
export function validateFlashcardStudyRound(round: FlashcardStudyRound): string[] {
  const issues: string[] = [];
  if (round.schemaVersion !== FLASHCARD_STUDY_ROUND_SCHEMA_VERSION) {
    issues.push(`unsupported schemaVersion ${round.schemaVersion}`);
  }
  if (!isFlashcardStudyModeScopeCompatible(round.mode, round.scope)) {
    issues.push('illegal mode-scope combination');
  }
  if (round.revision < 0 || !Number.isSafeInteger(round.revision)) {
    issues.push('revision must be a non-negative integer');
  }
  if (round.controlEpoch < 0 || !Number.isSafeInteger(round.controlEpoch)) {
    issues.push('controlEpoch must be a non-negative integer');
  }
  const ids = new Set<string>();
  for (const entry of round.entries) {
    if (ids.has(entry.entryId)) issues.push(`duplicate entryId ${entry.entryId}`);
    ids.add(entry.entryId);
    if (round.mode === 'sequence' && (entry.cardId !== undefined || entry.ordinal !== undefined)) {
      issues.push(`sequence entry ${entry.entryId} must not carry ReviewCard identity`);
    }
    if (round.mode === 'scheduled' && (entry.cardId === undefined || entry.ordinal === undefined)) {
      issues.push(`scheduled entry ${entry.entryId} requires cardId and ordinal`);
    }
  }
  if (round.currentEntryId !== null && !ids.has(round.currentEntryId)) {
    issues.push('current entry is missing from the round');
  }
  issues.push(...validateFlashcardStudyCounts(computeFlashcardStudyCounts(round.entries)));
  return issues;
}

/** 指定的学习轮次不存在时抛出的错误。 */
export class StudyRoundNotFoundError extends PiwinError {
  readonly roundId: string;

  constructor(roundId: string) {
    super('StudyRoundNotFoundError', `Study round "${roundId}" was not found.`, {
      category: 'not-found',
    });
    this.roundId = roundId;
  }
}

/** 写操作携带的 `expectedRevision` 与服务端当前轮次版本号不一致时抛出的并发冲突错误。 */
export class StudyRevisionConflictError extends PiwinError {
  readonly roundId: string;
  readonly expectedRevision: number;
  readonly actualRevision: number;

  constructor(roundId: string, expectedRevision: number, actualRevision: number) {
    super(
      'StudyRevisionConflictError',
      `Study round "${roundId}" revision ${actualRevision} does not match expected ${expectedRevision}.`,
      { category: 'validation' },
    );
    this.roundId = roundId;
    this.expectedRevision = expectedRevision;
    this.actualRevision = actualRevision;
  }
}

/** 当前设备或 Agent 已失去该学习轮次控制权（`controlEpoch` 过期或被其他主体抢占）时抛出。 */
export class StudyControlLostError extends PiwinError {
  readonly roundId: string;

  constructor(roundId: string) {
    super('StudyControlLostError', `Study round "${roundId}" is controlled by another device.`, {
      category: 'permission',
    });
    this.roundId = roundId;
  }
}

/** 学习过程中目标卡片内容发生变更（`contentVersion` 不匹配），要求退回题面重新作答时抛出。 */
export class StudyContentChangedError extends PiwinError {
  readonly entryId: string;

  constructor(entryId: string) {
    super(
      'StudyContentChangedError',
      `Study entry "${entryId}" content changed; return to the question face.`,
      { category: 'validation' },
    );
    this.entryId = entryId;
  }
}

/** 撤销操作无法执行（如无最近推进记录、目标操作已过期或关联 FSRS 状态已被外部修改）时抛出。 */
export class StudyUndoConflictError extends PiwinError {
  readonly roundId: string;

  constructor(roundId: string, detail?: string) {
    super(
      'StudyUndoConflictError',
      detail
        ? `Study round "${roundId}" cannot undo: ${detail}`
        : `Study round "${roundId}" cannot undo the last advance.`,
      { category: 'validation' },
    );
    this.roundId = roundId;
  }
}

/** 同一 `idempotencyKey` 被用于不同请求内容（`payloadDigest` 不一致）时抛出的冲突错误。 */
export class StudyOperationConflictError extends PiwinError {
  readonly idempotencyKey: string;

  constructor(idempotencyKey: string) {
    super(
      'StudyOperationConflictError',
      `Study operation key "${idempotencyKey}" was already used with a different payload.`,
      { category: 'validation' },
    );
    this.idempotencyKey = idempotencyKey;
  }
}

/** 学习轮次本地存储读写失败时抛出的错误。 */
export class StudyStorageError extends PiwinError {
  constructor(detail: string) {
    super('StudyStorageError', `Study storage failed: ${detail}`, {
      category: 'execution',
    });
  }
}
