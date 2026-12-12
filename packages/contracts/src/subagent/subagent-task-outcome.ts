import type { SubagentExecutionStatus } from './subagent-lifecycle.js';

/** Task verdict is separate from the child run's terminal state and delivery. */
export type SubagentTaskOutcome = {
  status: 'done' | 'blocked' | 'escalate' | 'unknown';
  reason?: string;
};

export const SUBAGENT_TASK_OUTCOME_REASON_MAX_CHARS = 240;

/** Validate persisted or runner-provided values; unsupported values are absent. */
export function readSubagentTaskOutcome(value: unknown): SubagentTaskOutcome | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { status, reason } = value as Record<string, unknown>;
  if (status !== 'done' && status !== 'blocked' && status !== 'escalate' && status !== 'unknown') {
    return undefined;
  }
  const boundedReason = typeof reason === 'string'
    ? reason.trim().slice(0, SUBAGENT_TASK_OUTCOME_REASON_MAX_CHARS)
    : undefined;
  return { status, ...(boundedReason ? { reason: boundedReason } : {}) };
}

export function isSubagentTaskBlocked(outcome: SubagentTaskOutcome | undefined): boolean {
  return outcome?.status === 'blocked' || outcome?.status === 'escalate';
}

/** Missing outcome says nothing about business success, including on older Hosts. */
export function subagentTaskOutcomeStatus(
  outcome: SubagentTaskOutcome | undefined,
): SubagentTaskOutcome['status'] {
  return outcome?.status ?? 'unknown';
}

/** A zero-diff result is still addressable but has no code-delivery actions. */
export function hasSubagentDeliveryCandidate(input: {
  executionStatus: SubagentExecutionStatus;
  noChanges?: boolean;
}): boolean {
  return input.executionStatus === 'completed' && input.noChanges !== true;
}
