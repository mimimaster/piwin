import type { PiCompactFunction } from './compaction-delegation-hook.js';
import type { PiModelRegistration } from './pi-model-runtime.js';

const DEFAULT_RESERVE_TOKENS = 16_384;
const PROMPT_OVERHEAD_TOKENS = 2_048;
const MIN_CHUNK_BUDGET_TOKENS = 1_024;
const SAFETY_BUDGET_RATIO = 0.85;
const TRUNCATION_MARKER = '\n[...truncated to fit delegated compaction context window...]';

const SPLIT_TURN_CHECKPOINT_FOCUS =
  'Summarize the beginning of this ongoing turn. Preserve the original user request, ' +
  'constraints, decisions, and progress needed by later messages. Do not infer later work.';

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
  if (input.signal?.aborted) return undefined;
  let stream = input.streamFn;
  const callCompact = (
    preparation: unknown,
    instructions = input.customInstructions,
  ): Promise<unknown> =>
    input.compactFn(
      preparation,
      input.requestModel,
      input.apiKey,
      input.headers,
      instructions,
      input.signal,
      'off',
      stream,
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
  const rawAvailable =
    input.requestModel.contextWindow -
    outputReserve -
    PROMPT_OVERHEAD_TOKENS -
    estimateTextTokens(input.customInstructions);
  if (rawAvailable <= MIN_CHUNK_BUDGET_TOKENS) {
    throw new Error(
      `delegated model context window (${input.requestModel.contextWindow}) is too small for compaction`,
    );
  }
  const baseMessageBudget = Math.max(
    MIN_CHUNK_BUDGET_TOKENS,
    Math.floor(rawAvailable * SAFETY_BUDGET_RATIO),
  );

  // Check the actual Pi prompt too when our runtime owns the transport.
  // This catches framing/escaping changes without making a provider request.
  const send = input.streamFn;
  if (send) {
    stream = (model, context, options) => {
      if (estimateMessageTokens(context) + outputReserve > input.requestModel.contextWindow) {
        throw new Error('Serialized prompt exceeds delegated compaction context budget');
      }
      return send(model, context, options);
    };
  }

  const turnPrefixMessages = Array.isArray(prep.turnPrefixMessages) ? prep.turnPrefixMessages : [];
  let runningSummary = typeof prep.previousSummary === 'string' ? prep.previousSummary : undefined;
  const historyTokens =
    estimateMessagesTokens(prep.messagesToSummarize) + estimateTextTokens(runningSummary);
  const prefixTokens = prep.isSplitTurn ? estimateMessagesTokens(turnPrefixMessages) : 0;
  // Pi sends the history and split prefix on independent requests.
  if (historyTokens <= baseMessageBudget && prefixTokens <= baseMessageBudget) {
    const result = await callCompact(prep);
    return input.signal?.aborted ? undefined : result;
  }
  if (estimateTextTokens(runningSummary) > baseMessageBudget) {
    throw new Error('Previous summary exceeds delegated compaction context budget');
  }

  let finalPrefix = turnPrefixMessages;
  let accumulatedUsage: unknown;
  if (prefixTokens > baseMessageBudget) {
    const prefixFocus = [input.customInstructions, SPLIT_TURN_CHECKPOINT_FOCUS]
      .filter(Boolean)
      .join('\n\n');
    const folded = await foldSplitTurnPrefix(
      prep,
      turnPrefixMessages,
      baseMessageBudget - estimateTextTokens(`\n\n${SPLIT_TURN_CHECKPOINT_FOCUS}`),
      (batchPrep) => callCompact(batchPrep, prefixFocus),
      input.signal,
    );
    if (!folded) return undefined;
    finalPrefix = folded.messages;
    accumulatedUsage = folded.usage;
  }

  const callFinal = async (batch: unknown[]): Promise<unknown> => {
    const result = await callCompact({
      ...prep,
      messagesToSummarize: batch,
      turnPrefixMessages: finalPrefix,
      ...(runningSummary !== undefined ? { previousSummary: runningSummary } : {}),
    });
    if (input.signal?.aborted) return undefined;
    const record = readRequiredSummary(result, 'Final delegated compaction');
    return accumulatedUsage === undefined
      ? record
      : { ...record, usage: combineUsage(accumulatedUsage, record.usage) };
  };

  if (prep.messagesToSummarize.length === 0) return callFinal([]);

  let cursor = 0;
  while (cursor < prep.messagesToSummarize.length) {
    if (input.signal?.aborted) return undefined;
    const effectiveBudget = baseMessageBudget - estimateTextTokens(runningSummary);
    if (effectiveBudget <= 0) {
      throw new Error('Previous summary leaves no delegated compaction context budget');
    }
    const { batch, nextCursor } = takeNextBatch(prep.messagesToSummarize, cursor, effectiveBudget);
    cursor = nextCursor;
    if (cursor >= prep.messagesToSummarize.length) return callFinal(batch);
    const result = await callCompact(intermediatePreparation(prep, batch, runningSummary));
    if (input.signal?.aborted) return undefined;
    const checkpoint = readRequiredSummary(result, 'Delegated history batch');
    runningSummary = checkpoint.summary;
    accumulatedUsage = combineUsage(accumulatedUsage, checkpoint.usage);
  }
}

function intermediatePreparation(
  prep: CompactionPreparationLike,
  batch: unknown[],
  previousSummary: string | undefined,
): CompactionPreparationLike {
  const { previousSummary: _originalSummary, ...base } = prep;
  return {
    ...base,
    messagesToSummarize: batch,
    turnPrefixMessages: [],
    isSplitTurn: false,
    ...(previousSummary !== undefined ? { previousSummary } : {}),
    fileOps: { read: new Set<string>(), written: new Set<string>(), edited: new Set<string>() },
  };
}

function readRequiredSummary(
  result: unknown,
  stage: string,
): { summary: string; usage?: unknown; [key: string]: unknown } {
  if (
    result &&
    typeof result === 'object' &&
    'summary' in result &&
    typeof result.summary === 'string' &&
    result.summary.trim()
  ) {
    return result as { summary: string; usage?: unknown; [key: string]: unknown };
  }
  throw new Error(`${stage} did not produce a summary`);
}

/**
 * Fold the prefix oldest-first with its own checkpoint, separate from the
 * prior turns' summary. Pi's final call still summarizes the split turn using
 * the native prompt and commits its original cut. Every row before that cut
 * is represented in the prefix or its checkpoint; an unusable batch fails
 * the operation instead of dropping the beginning of the current turn.
 */
async function foldSplitTurnPrefix(
  prep: CompactionPreparationLike,
  messages: readonly unknown[],
  maxTokens: number,
  compact: (preparation: CompactionPreparationLike) => Promise<unknown>,
  signal: AbortSignal | undefined,
): Promise<{ messages: unknown[]; usage: unknown } | undefined> {
  let earlierSummary: string | undefined;
  let usage: unknown;
  let cursor = 0;
  while (cursor < messages.length) {
    if (signal?.aborted) return undefined;
    // Use Pi's summary role, never a fabricated user request or tool call.
    const checkpoint =
      earlierSummary === undefined
        ? undefined
        : { role: 'compactionSummary', summary: earlierSummary, tokensBefore: 0, timestamp: 0 };
    const remaining = maxTokens - (checkpoint ? estimateMessageTokens(checkpoint) : 0);
    const batch: unknown[] = [];
    let used = 0;
    while (cursor < messages.length) {
      const message = messages[cursor];
      const cost = estimateMessageTokens(message);
      if (used + cost <= remaining) {
        batch.push(message);
        used += cost;
      } else if (batch.length > 0) {
        break;
      } else if (
        cost > maxTokens &&
        message &&
        typeof message === 'object' &&
        'role' in message &&
        (message.role === 'assistant' || message.role === 'toolResult') &&
        remaining > 0
      ) {
        // Retain the existing marked projection for intrinsically huge tool
        // traffic, but never clip a user instruction to make a fold fit.
        batch.push(clampMessageForBudget(message, remaining));
        cursor += 1;
        break;
      } else {
        throw new Error('Turn prefix message cannot fit with its delegated compaction checkpoint');
      }
      cursor += 1;
    }

    if (cursor >= messages.length) {
      return { messages: checkpoint ? [checkpoint, ...batch] : batch, usage };
    }
    const result = await compact(intermediatePreparation(prep, batch, earlierSummary));
    if (signal?.aborted) return undefined;
    const folded = readRequiredSummary(result, 'Delegated turn prefix batch');
    earlierSummary = folded.summary;
    usage = combineUsage(usage, folded.usage);
  }
  return { messages: [], usage };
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
    throw new Error('Cannot serialize a message for delegated compaction');
  }
}

function estimateMessagesTokens(messages: readonly unknown[]): number {
  let total = 0;
  for (const message of messages) {
    total += estimateMessageTokens(message);
  }
  return total;
}

/**
 * Only the summarizer sees this projection. Pi serializes tool arguments in
 * full, even though it clips tool results. Convert oversized calls to labelled
 * text, never to a partially valid tool invocation. Do not copy hidden thinking,
 * binary payloads, or arbitrary metadata into the visible conversation.
 */
function summaryPreview(record: Record<string, unknown>): string {
  if (typeof record.content === 'string') return record.content;
  if (Array.isArray(record.content)) {
    return record.content
      .map((part: unknown) => {
        if (!part || typeof part !== 'object') return '';
        const block = part as Record<string, unknown>;
        if (block.type === 'toolCall') {
          return `[Tool call: ${String(block.name)}] ${JSON.stringify(block.arguments)}`;
        }
        return block.type === 'text' && typeof block.text === 'string' ? block.text : '';
      })
      .filter(Boolean)
      .join('\n');
  }
  if (typeof record.output === 'string') return record.output;
  if (typeof record.summary === 'string') return record.summary;
  return '';
}

function clampMessageForBudget(message: unknown, maxTokens: number): unknown {
  if (estimateMessageTokens(message) <= maxTokens) return message;
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    throw new Error('Cannot fit an unstructured message in delegated compaction context');
  }
  const record = message as Record<string, unknown>;
  // Pi excludes these from convertToLlm; never turn excluded output into text.
  if (record.role === 'bashExecution' && record.excludeFromContext === true) {
    return { role: 'bashExecution', excludeFromContext: true };
  }
  const preview = summaryPreview(record);
  const project = (text: string) => ({
    role: record.role === 'assistant' || record.role === 'toolResult' ? record.role : 'user',
    content: [{ type: 'text', text: text + TRUNCATION_MARKER }],
    timestamp: record.timestamp,
  });
  // Budget the final serialized copy, including JSON escaping, UTF-8, the
  // marker, and framing. The first item of a batch is not exempt from the cap.
  let best = project('');
  if (estimateMessageTokens(best) > maxTokens) {
    throw new Error('Insufficient delegated compaction context for a message');
  }
  let lo = 1;
  let hi = Math.min(preview.length, maxTokens * 3);
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const candidate = project(preview.slice(0, mid).replace(/[\uD800-\uDBFF]$/u, ''));
    if (estimateMessageTokens(candidate) <= maxTokens) {
      best = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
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
    if (usedTokens + tokens > maxTokens) {
      if (batch.length === 0) throw new Error('Delegated compaction message exceeds budget');
      break;
    }
    batch.push(candidate);
    usedTokens += tokens;
    index += 1;
  }
  return { batch, nextCursor: index };
}

function combineUsage(first: unknown, second: unknown): unknown {
  if (!first || typeof first !== 'object') return second;
  if (!second || typeof second !== 'object') return first;
  const a = first as Record<string, unknown>;
  const b = second as Record<string, unknown>;
  const sum = (key: string): number =>
    (typeof a[key] === 'number' ? a[key] : 0) + (typeof b[key] === 'number' ? b[key] : 0);
  const costA =
    a.cost && typeof a.cost === 'object' ? (a.cost as Record<string, unknown>) : undefined;
  const costB =
    b.cost && typeof b.cost === 'object' ? (b.cost as Record<string, unknown>) : undefined;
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
