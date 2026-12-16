/** Translate Pi's compaction result into the product contract. */

import { createHash } from 'node:crypto';
import { asRecord } from './pi-event-read.js';
import type { CompactionFileOps, SessionCompactResult } from '@piwin/contracts';

export type PiCompactionResult = {
  summary: string;
  tokensBefore: number;
  firstKeptEntryId?: string;
  estimatedTokensAfter?: number;
  details?: unknown;
};

type Projection = { readonly messages?: readonly unknown[] };

/**
 * Pi refreshes its projection before compaction_end. Capture its retained row
 * identities now: native entry ids are not Piwin transcript ids and change on
 * replay. Never forward raw user prompts, system messages or tool output.
 */
function retainedProjection(session: Projection | undefined, summary: unknown) {
  if (!session || typeof summary !== 'string' || !summary.trim()) return {};
  try {
    const messages = session.messages;
    if (!Array.isArray(messages)) return {};
    let index = messages.length - 1;
    for (; index >= 0; index -= 1) {
      const message = asRecord(messages[index]);
      if (message?.role !== 'compactionSummary') continue;
      if (message.summary !== summary) return {};
      break;
    }
    if (index < 0) return {};
    const retainedRowKeys: string[] = [];
    for (let i = index + 1; i < messages.length; i += 1) {
      const message = asRecord(messages[i]);
      if (message?.role === 'user') retainedRowKeys.push('u');
      if (message?.role === 'assistant') {
        retainedRowKeys.push(createHash('sha256').update(JSON.stringify(message)).digest('hex'));
      }
    }
    // Bound metadata even for pathological custom projections. The replay
    // budget is applied separately; a tool group always occupies one row.
    return { retainedRowKeys: retainedRowKeys.slice(-1_024) };
  } catch {
    // Compatibility with third-party adapters lacking a usable projection.
    return {};
  }
}

export function withPiCompactionReplay(raw: unknown, session: Projection): unknown {
  const event = asRecord(raw);
  if (event?.type !== 'compaction_end' || event.aborted || !event.result) return raw;
  const result = asRecord(event.result);
  return { ...event, ...retainedProjection(session, result?.summary) };
}

export function mapPiCompactionResult(
  result: PiCompactionResult,
  session?: Projection,
): SessionCompactResult {
  const fileOps = readPiCompactionFileOps(result);
  return {
    ok: true,
    ...retainedProjection(session, result.summary),
    summary: result.summary,
    tokensBefore: result.tokensBefore,
    ...(result.firstKeptEntryId ? { firstKeptEntryId: result.firstKeptEntryId } : {}),
    ...(typeof result.estimatedTokensAfter === 'number'
      ? { tokensAfter: result.estimatedTokensAfter }
      : {}),
    ...(fileOps ? { fileOps } : {}),
  };
}

/** Read the Pi FileOperations shape from a result or compaction event. */
export function readPiCompactionFileOps(value: unknown): CompactionFileOps | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const candidates = [record.fileOps, record.details, record];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
      continue;
    }
    const candidateRecord = candidate as Record<string, unknown>;
    const readFiles = readStringArray(candidateRecord.readFiles);
    const modifiedFiles = readStringArray(candidateRecord.modifiedFiles);
    if (readFiles && modifiedFiles) {
      return { readFiles, modifiedFiles };
    }
  }
  return undefined;
}

function readStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || !value.every((item): item is string => typeof item === 'string')) {
    return undefined;
  }
  return [...value];
}
