import { describe, expect, it } from 'vitest';
import {
  hasSubagentDeliveryCandidate,
  isSubagentTaskBlocked,
  readSubagentTaskOutcome,
  subagentTaskOutcomeStatus,
  type SubagentTaskOutcome,
} from './subagent-task-outcome.js';

describe('subagent outcome facts', () => {
  it.each([
    { scenario: 'blocked with zero diff', status: 'blocked', noChanges: true, blocked: true, candidate: false },
    { scenario: 'blocked with partial changes', status: 'blocked', noChanges: false, blocked: true, candidate: true },
    { scenario: 'normal zero diff', status: 'done', noChanges: true, blocked: false, candidate: false },
    { scenario: 'old record without verdict', status: undefined, noChanges: false, blocked: false, candidate: true },
  ] as const)('$scenario', ({ status, noChanges, blocked, candidate }) => {
    const outcome: SubagentTaskOutcome | undefined = status ? { status } : undefined;
    expect(isSubagentTaskBlocked(outcome)).toBe(blocked);
    expect(hasSubagentDeliveryCandidate({ executionStatus: 'completed', noChanges })).toBe(candidate);
    expect(subagentTaskOutcomeStatus(outcome)).toBe(status ?? 'unknown');
  });

  it('validates and bounds the reason', () => {
    expect(readSubagentTaskOutcome({ status: 'success' })).toBeUndefined();
    expect(readSubagentTaskOutcome({ status: 'done', reason: 12 })).toEqual({ status: 'done' });
    expect(readSubagentTaskOutcome({ status: 'blocked', reason: 'x'.repeat(1000) })?.reason).toHaveLength(240);
  });
});
