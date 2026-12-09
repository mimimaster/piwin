/**
 * 面向模型的闪卡学习工具定义（scheduled MVP）。
 * 包含 `flashcard_study_read` / `flashcard_study_write` 的工具名、权限动作名、允许动作列表、
 * 禁止模型传入的内部身份字段，以及工具入参到原生 Host 学习命令的解析与转换函数。
 * 安全约束：控制者身份（`controller principal`）始终由 Host 按当前会话绑定，绝不信任模型入参。
 *
 * Model-facing flashcard study tool contracts (scheduled MVP).
 *
 * Host tools `flashcard_study_read` / `flashcard_study_write` admit study
 * actions through the normal tool gate. Control identity is Host-bound from
 * the product session — never accepted from model arguments.
 *
 * Parsers: `flashcard-study-tool-input.ts`. Schemas: `flashcard-study-tool-schemas.ts`.
 */
import {
  type FlashcardStudyCatalogCommand,
  type FlashcardStudyClaimCommand,
  type FlashcardStudyCheckpointCommand,
  type FlashcardStudyEndCommand,
  type FlashcardStudyGetCommand,
  type FlashcardStudyOperationCommand,
  type FlashcardStudyParseResult,
  type FlashcardStudyPauseCommand,
  type FlashcardStudyRateCommand,
  type FlashcardStudyResumeCommand,
  type FlashcardStudyStartCommand,
  type FlashcardStudyUndoCommand,
  isPathLikeFlashcardStudyId,
} from './flashcard-study-commands.js';
import {
  parseFlashcardStudyReadToolInputImpl,
  parseFlashcardStudyWriteToolInputImpl,
} from './flashcard-study-tool-input.js';

/** 闪卡学习只读工具名（在 Host 工具层注册）。 */
export const FLASHCARD_STUDY_READ_TOOL_NAME = 'flashcard_study_read' as const;
/** 闪卡学习写入工具名（在 Host 工具层注册）。 */
export const FLASHCARD_STUDY_WRITE_TOOL_NAME = 'flashcard_study_write' as const;

/** 闪卡学习只读权限动作名，供权限规则引擎匹配。 */
export const FLASHCARD_STUDY_READ_PERMISSION_ACTION = 'flashcards:study-read' as const;
/** 闪卡学习写入权限动作名，供权限规则引擎匹配。 */
export const FLASHCARD_STUDY_WRITE_PERMISSION_ACTION = 'flashcards:study-write' as const;

/**
 * 复用现有会话工具分组（不新增分组名）。
 * Existing session tool families — no new enum values.
 */
export const FLASHCARD_STUDY_READ_TOOL_FAMILY = 'flashcards-read' as const;
/** 闪卡学习写入工具所属会话工具分组。 */
export const FLASHCARD_STUDY_WRITE_TOOL_FAMILY = 'flashcards-write' as const;

/** `flashcard_study_read` 允许的只读动作列表（需与 JSON Schema 同步）。 */
export const FLASHCARD_STUDY_READ_ACTIONS = ['catalog', 'get', 'operation'] as const;
/** `flashcard_study_read` 只读动作类型（`catalog` / `get` / `operation`）。 */
export type FlashcardStudyReadAction = (typeof FLASHCARD_STUDY_READ_ACTIONS)[number];

/** `flashcard_study_write` 允许的写入动作列表（scheduled MVP，暂不含 `goto` / `next`）。 */
export const FLASHCARD_STUDY_WRITE_ACTIONS = [
  'start',
  'claim',
  'checkpoint',
  'rate',
  'undo',
  'pause',
  'resume',
  'end',
] as const;
/** `flashcard_study_write` 写入动作类型（如 `start`、`rate`、`undo`）。 */
export type FlashcardStudyWriteAction = (typeof FLASHCARD_STUDY_WRITE_ACTIONS)[number];

/**
 * 禁止模型在工具参数中传入的内部身份字段（如 `sessionId`、`controllerIdentity`）；由 Host 自动填充，防止越权伪造。
 * Keys the model must never supply; Host binds these from admitted context.
 */
export const FLASHCARD_STUDY_TOOL_FORBIDDEN_AUTHORITY_KEYS = [
  'type',
  'controllerIdentity',
  'principal',
  'sessionId',
  'runId',
  'runtimeGenerationId',
  'toolCallId',
  'toolName',
] as const;

/** 定时复习模式（`scheduled`）开启轮次时支持的范围（全部、指定卡组或指定主题）。 */
export type FlashcardStudyScheduledStartScope =
  | { kind: 'all' }
  | { kind: 'deck'; deck: string }
  | { kind: 'topic'; topic: string };

/** 校验后的 `flashcard_study_read` 工具入参（`catalog` / `get` / `operation` 三选一）。 */
export type FlashcardStudyReadToolInput =
  | ({ action: 'catalog' } & Omit<FlashcardStudyCatalogCommand, 'type' | 'id'>)
  | ({ action: 'get' } & Omit<FlashcardStudyGetCommand, 'type' | 'id'>)
  | ({ action: 'operation' } & Omit<FlashcardStudyOperationCommand, 'type' | 'id'>);

type WriteBase = { idempotencyKey: string };

/** 校验后的 `flashcard_study_write` 工具入参，所有写动作均须带防重键 `idempotencyKey`。 */
export type FlashcardStudyWriteToolInput =
  | (WriteBase & {
      action: 'start';
      mode: 'scheduled';
      scope: FlashcardStudyScheduledStartScope;
      resumeExisting: boolean;
    })
  | (WriteBase & { action: 'claim' } & Omit<FlashcardStudyClaimCommand, 'type' | 'id'>)
  | (WriteBase & { action: 'checkpoint' } & Omit<FlashcardStudyCheckpointCommand, 'type' | 'id'>)
  | (WriteBase & { action: 'rate' } & Omit<FlashcardStudyRateCommand, 'type' | 'id'>)
  | (WriteBase & { action: 'undo' } & Omit<FlashcardStudyUndoCommand, 'type' | 'id'>)
  | (WriteBase & { action: 'pause' } & Omit<FlashcardStudyPauseCommand, 'type' | 'id'>)
  | (WriteBase & { action: 'resume' } & Omit<FlashcardStudyResumeCommand, 'type' | 'id'>)
  | (WriteBase & { action: 'end' } & Omit<FlashcardStudyEndCommand, 'type' | 'id'>);

// Re-export schemas so callers can import tools + schemas from one module.
export {
  FLASHCARD_STUDY_READ_TOOL_PARAMETERS,
  FLASHCARD_STUDY_WRITE_TOOL_PARAMETERS,
} from './flashcard-study-tool-schemas.js';

/**
 * 为 Agent 驱动的学习轮次生成控制者身份标识（格式 `agent:<sessionId>`，如 `agent:sess-123`）。
 * 校验 `sessionId` 非空、非路径样式且不含冒号；仅由 Host 按当前会话生成，绝不取自模型入参。
 *
 * Stable controller principal for agent-driven study rounds.
 * Host derives this from the admitted product sessionId — never from model args.
 */
export function flashcardStudyAgentControllerPrincipal(
  sessionId: string,
): FlashcardStudyParseResult<string> {
  if (typeof sessionId !== 'string' || sessionId.trim().length === 0) {
    return { ok: false, error: 'sessionId must be a non-empty string' };
  }
  if (isPathLikeFlashcardStudyId(sessionId) || sessionId.includes(':')) {
    return { ok: false, error: 'sessionId is not a valid study controller base' };
  }
  return { ok: true, value: `agent:${sessionId}` };
}

/** 解析并校验 `flashcard_study_read` 的原始入参，拦截未知字段或伪造身份字段。 */
export function parseFlashcardStudyReadToolInput(
  value: unknown,
): FlashcardStudyParseResult<FlashcardStudyReadToolInput> {
  return parseFlashcardStudyReadToolInputImpl(value);
}

/** 解析并校验 `flashcard_study_write` 的原始入参，校验动作名、防重键与版本号字段。 */
export function parseFlashcardStudyWriteToolInput(
  value: unknown,
): FlashcardStudyParseResult<FlashcardStudyWriteToolInput> {
  return parseFlashcardStudyWriteToolInputImpl(value);
}

/**
 * 将已校验的写工具入参转为原生 Host 学习命令（将 `idempotencyKey` 写入命令 `id`）。
 * Map a parsed write tool input onto the native Host study command shape.
 */
export function flashcardStudyWriteInputToCommand(
  input: FlashcardStudyWriteToolInput,
):
  | FlashcardStudyStartCommand
  | FlashcardStudyClaimCommand
  | FlashcardStudyCheckpointCommand
  | FlashcardStudyRateCommand
  | FlashcardStudyUndoCommand
  | FlashcardStudyPauseCommand
  | FlashcardStudyResumeCommand
  | FlashcardStudyEndCommand {
  const id = input.idempotencyKey;
  switch (input.action) {
    case 'start':
      return {
        id,
        type: 'flashcards/study/start',
        mode: input.mode,
        scope: input.scope,
        resumeExisting: input.resumeExisting,
      };
    case 'claim':
      return {
        id,
        type: 'flashcards/study/claim',
        roundId: input.roundId,
        expectedRevision: input.expectedRevision,
        expectedControlEpoch: input.expectedControlEpoch,
      };
    case 'checkpoint':
      return {
        id,
        type: 'flashcards/study/checkpoint',
        roundId: input.roundId,
        expectedRevision: input.expectedRevision,
        controlEpoch: input.controlEpoch,
        entryId: input.entryId,
        contentVersion: input.contentVersion,
        face: input.face,
        ...(input.needsReview !== undefined ? { needsReview: input.needsReview } : {}),
      };
    case 'rate':
      return {
        id,
        type: 'flashcards/study/rate',
        roundId: input.roundId,
        expectedRevision: input.expectedRevision,
        controlEpoch: input.controlEpoch,
        entryId: input.entryId,
        contentVersion: input.contentVersion,
        rating: input.rating,
        expectedReviewStateRevision: input.expectedReviewStateRevision,
      };
    case 'undo':
      return {
        id,
        type: 'flashcards/study/undo',
        roundId: input.roundId,
        expectedRevision: input.expectedRevision,
        controlEpoch: input.controlEpoch,
        targetOperationId: input.targetOperationId,
      };
    case 'pause':
      return {
        id,
        type: 'flashcards/study/pause',
        roundId: input.roundId,
        expectedRevision: input.expectedRevision,
        controlEpoch: input.controlEpoch,
      };
    case 'resume':
      return {
        id,
        type: 'flashcards/study/resume',
        roundId: input.roundId,
        expectedRevision: input.expectedRevision,
        controlEpoch: input.controlEpoch,
      };
    case 'end':
      return {
        id,
        type: 'flashcards/study/end',
        roundId: input.roundId,
        expectedRevision: input.expectedRevision,
        controlEpoch: input.controlEpoch,
      };
  }
}

/**
 * 将已校验的读工具入参转为原生 Host 学习查询命令。
 * Map a parsed read tool input onto the native Host study command shape.
 */
export function flashcardStudyReadInputToCommand(
  input: FlashcardStudyReadToolInput,
): FlashcardStudyCatalogCommand | FlashcardStudyGetCommand | FlashcardStudyOperationCommand {
  switch (input.action) {
    case 'catalog':
      return {
        type: 'flashcards/study/catalog',
        limit: input.limit,
        ...(input.scopeFilter ? { scopeFilter: input.scopeFilter } : {}),
        ...(input.query !== undefined ? { query: input.query } : {}),
        ...(input.cursor ? { cursor: input.cursor } : {}),
      };
    case 'get':
      return { type: 'flashcards/study/get', roundId: input.roundId };
    case 'operation':
      return { type: 'flashcards/study/operation', idempotencyKey: input.idempotencyKey };
  }
}
