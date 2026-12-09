import type { PiCompactFunction } from './compaction-delegation-hook.js';
import type { PiModelRegistration } from './pi-model-runtime.js';

const DEFAULT_RESERVE_TOKENS = 16_384;
const PROMPT_OVERHEAD_TOKENS = 2_048;
const MIN_CHUNK_BUDGET_TOKENS = 1_024;
const SAFETY_BUDGET_RATIO = 0.85;
const TRUNCATION_MARKER = '\n[...truncated to fit delegated compaction context window...]';

type CompactionPreparationLike = {
  firstKeptEntryId?: string;
  messagesToSummarize: unknown[];
  turnPrefixMessages?: unknown[];
  isSplitTurn?: boolean;
  tokensBefore?: number;
  previousSummary?: string;
  fileOps?: {
    read?: Set<string>;
    written?: Set<string>;
    edited?: Set<string>;
  };
  settings?: {
    enabled?: boolean;
    reserveTokens?: number;
    keepRecentTokens?: number;
  };
};

export type BudgetedDelegatedCompactionInput = {
  preparation: unknown;
  compactFn: PiCompactFunction;
  requestModel: PiModelRegistration;
  apiKey: string | undefined;
  headers: Record<string, string> | undefined;
  customInstructions: string | undefined;
  signal: AbortSignal | undefined;
  streamFn: ((model: unknown, context: unknown, options?: unknown) => unknown) | undefined;
  env: Record<string, string> | undefined;
  retrySettings: unknown;
};

/**
 * Execute delegated compaction with thinking disabled (`'off'`) and chunked
 * folding when the main session's history exceeds the delegated model's window.
 */
export async function runBudgetedDelegatedCompaction(
  input: BudgetedDelegatedCompactionInput,
): Promise<unknown> {
  const callCompact = (preparation: unknown): Promise<unknown> =>
    input.compactFn(
      preparation,
      input.requestModel,
      input.apiKey,
      input.headers,
      input.customInstructions,
      input.signal,
      'off',
      input.streamFn,
      input.env,
      input.retrySettings,
    );

  if (
    !isStructuredPreparation(input.preparation) ||
    typeof input.requestModel.contextWindow !== 'number' ||
    input.requestModel.contextWindow <= 0
  ) {
    return callCompact(input.preparation);
  }

  const prep = input.preparation;
  const reserveTokens =
    typeof prep.settings?.reserveTokens === 'number' && prep.settings.reserveTokens > 0
      ? prep.settings.reserveTokens
      : DEFAULT_RESERVE_TOKENS;
  const outputReserve = Math.min(
    Math.floor(0.8 * reserveTokens),
    input.requestModel.maxTokens > 0 ? input.requestModel.maxTokens : reserveTokens,
  );
  const rawAvailable = input.requestModel.contextWindow - outputReserve - PROMPT_OVERHEAD_TOKENS;
  if (rawAvailable <= MIN_CHUNK_BUDGET_TOKENS) {
    throw new Error(
      `delegated model context window (${input.requestModel.contextWindow}) is too small for compaction`,
    );
  }
  const baseMessageBudget = Math.max(
    MIN_CHUNK_BUDGET_TOKENS,
    Math.floor(rawAvailable * SAFETY_BUDGET_RATIO),
  );

  const turnPrefixMessages = Array.isArray(prep.turnPrefixMessages) ? prep.turnPrefixMessages : [];
  const totalEstimatedTokens =
    estimateMessagesTokens(prep.messagesToSummarize) +
    estimateMessagesTokens(turnPrefixMessages) +
    estimateTextTokens(prep.previousSummary);

  if (totalEstimatedTokens <= baseMessageBudget) {
    return callCompact(prep);
  }

  const clampedTurnPrefix =
    prep.isSplitTurn && turnPrefixMessages.length > 0
      ? clampTurnPrefixMessages(turnPrefixMessages, baseMessageBudget)
      : turnPrefixMessages;

  let runningSummary = typeof prep.previousSummary === 'string' ? prep.previousSummary : undefined;
  let accumulatedUsage: unknown;

  if (prep.messagesToSummarize.length === 0) {
    return callCompact({
      ...prep,
      turnPrefixMessages: clampedTurnPrefix,
      ...(runningSummary !== undefined ? { previousSummary: runningSummary } : {}),
    });
  }

  let cursor = 0;
  let finalResult: unknown;
  while (cursor < prep.messagesToSummarize.length) {
    if (input.signal?.aborted) {
      return undefined;
    }
    const effectiveBudget = Math.max(
      MIN_CHUNK_BUDGET_TOKENS,
      baseMessageBudget - estimateTextTokens(runningSummary),
    );
    const { batch, nextCursor } = takeNextBatch(prep.messagesToSummarize, cursor, effectiveBudget);
    cursor = nextCursor;
    const isFinalBatch = cursor >= prep.messagesToSummarize.length;

    if (!isFinalBatch) {
      const stepPrep: CompactionPreparationLike = {
        ...prep,
        messagesToSummarize: batch,
        turnPrefixMessages: [],
        isSplitTurn: false,
        ...(runningSummary !== undefined ? { previousSummary: runningSummary } : {}),
        fileOps: { read: new Set<string>(), written: new Set<string>(), edited: new Set<string>() },
      };
      const stepResult = await callCompact(stepPrep);
      if (input.signal?.aborted) {
        return undefined;
      }
      if (stepResult && typeof stepResult === 'object') {
        const record = stepResult as Record<string, unknown>;
        if (typeof record.summary === 'string') {
          runningSummary = record.summary;
        }
        accumulatedUsage = combineUsage(accumulatedUsage, record.usage);
      }
      continue;
    }

    const finalPrep: CompactionPreparationLike = {
      ...prep,
      messagesToSummarize: batch,
      turnPrefixMessages: clampedTurnPrefix,
      ...(runningSummary !== undefined ? { previousSummary: runningSummary } : {}),
    };
    finalResult = await callCompact(finalPrep);
    if (accumulatedUsage !== undefined && finalResult && typeof finalResult === 'object') {
      const record = finalResult as Record<string, unknown>;
      finalResult = {
        ...record,
        usage: combineUsage(accumulatedUsage, record.usage),
      };
    }
  }

  return finalResult;
}

function isStructuredPreparation(value: unknown): value is CompactionPreparationLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as { messagesToSummarize?: unknown }).messagesToSummarize)
  );
}

function estimateTextTokens(text: string | undefined): number {
  if (!text) return 0;
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 3);
}

function estimateMessageTokens(message: unknown): number {
  try {
    return Math.ceil(Buffer.byteLength(JSON.stringify(message), 'utf8') / 3);
  } catch {
    return 256;
  }
}

function estimateMessagesTokens(messages: readonly unknown[]): number {
  let total = 0;
  for (const message of messages) {
    total += estimateMessageTokens(message);
  }
  return total;
}

function truncateUtf8ToTokens(text: string, maxTokens: number): string {
  const maxBytes = Math.max(256, maxTokens * 3);
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) {
    return text;
  }
  const sliced = Buffer.from(text, 'utf8')
    .subarray(0, maxBytes)
    .toString('utf8')
    .replace(/\uFFFD+$/u, '');
  return `${sliced}${TRUNCATION_MARKER}`;
}

function clampMessageForBudget(message: unknown, maxTokens: number): unknown {
  if (estimateMessageTokens(message) <= maxTokens) {
    return message;
  }
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    return message;
  }
  const record = { ...(message as Record<string, unknown>) };
  const textBudget = Math.max(256, maxTokens - 128);
  if (typeof record.content === 'string') {
    record.content = truncateUtf8ToTokens(record.content, textBudget);
  } else if (Array.isArray(record.content)) {
    let remainingBudget = textBudget;
    record.content = record.content.map((part) => {
      if (!part || typeof part !== 'object' || Array.isArray(part)) {
        return part;
      }
      const block = { ...(part as Record<string, unknown>) };
      if (typeof block.text === 'string') {
        const clamped = truncateUtf8ToTokens(block.text, Math.max(64, remainingBudget));
        remainingBudget = Math.max(64, remainingBudget - estimateTextTokens(clamped));
        block.text = clamped;
      } else if (typeof block.thinking === 'string') {
        const clamped = truncateUtf8ToTokens(block.thinking, Math.max(64, remainingBudget));
        remainingBudget = Math.max(64, remainingBudget - estimateTextTokens(clamped));
        block.thinking = clamped;
      }
      return block;
    });
  }
  if (typeof record.output === 'string') {
    record.output = truncateUtf8ToTokens(record.output, textBudget);
  }
  return record;
}

function takeNextBatch(
  messages: readonly unknown[],
  startIndex: number,
  maxTokens: number,
): { batch: unknown[]; nextCursor: number } {
  const batch: unknown[] = [];
  let usedTokens = 0;
  let index = startIndex;
  while (index < messages.length) {
    const candidate = clampMessageForBudget(messages[index], maxTokens);
    const tokens = estimateMessageTokens(candidate);
    if (batch.length > 0 && usedTokens + tokens > maxTokens) {
      break;
    }
    batch.push(candidate);
    usedTokens += tokens;
    index += 1;
  }
  return { batch, nextCursor: index };
}

function clampTurnPrefixMessages(messages: readonly unknown[], maxTokens: number): unknown[] {
  if (estimateMessagesTokens(messages) <= maxTokens) {
    return [...messages];
  }
  const kept: unknown[] = [];
  let usedTokens = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const candidate = clampMessageForBudget(messages[index], maxTokens);
    const tokens = estimateMessageTokens(candidate);
    if (kept.length > 0 && usedTokens + tokens > maxTokens) {
      break;
    }
    kept.unshift(candidate);
    usedTokens += tokens;
  }
  return kept;
}

function combineUsage(first: unknown, second: unknown): unknown {
  if (!first || typeof first !== 'object') return second;
  if (!second || typeof second !== 'object') return first;
  const a = first as Record<string, unknown>;
  const b = second as Record<string, unknown>;
  const sum = (key: string): number =>
    (typeof a[key] === 'number' ? a[key] : 0) + (typeof b[key] === 'number' ? b[key] : 0);
  const costA = a.cost && typeof a.cost === 'object' ? (a.cost as Record<string, unknown>) : undefined;
  const costB = b.cost && typeof b.cost === 'object' ? (b.cost as Record<string, unknown>) : undefined;
  const sumCost = (key: string): number =>
    (typeof costA?.[key] === 'number' ? costA[key] : 0) +
    (typeof costB?.[key] === 'number' ? costB[key] : 0);
  return {
    input: sum('input'),
    output: sum('output'),
    cacheRead: sum('cacheRead'),
    cacheWrite: sum('cacheWrite'),
    ...(a.cacheWrite1h !== undefined || b.cacheWrite1h !== undefined
      ? { cacheWrite1h: sum('cacheWrite1h') }
      : {}),
    ...(a.reasoning !== undefined || b.reasoning !== undefined
      ? { reasoning: sum('reasoning') }
      : {}),
    totalTokens: sum('totalTokens'),
    ...(costA || costB
      ? {
          cost: {
            input: sumCost('input'),
            output: sumCost('output'),
            cacheRead: sumCost('cacheRead'),
            cacheWrite: sumCost('cacheWrite'),
            total: sumCost('total'),
          },
        }
      : {}),
  };
}
