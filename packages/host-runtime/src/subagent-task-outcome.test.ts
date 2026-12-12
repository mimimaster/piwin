import { describe, expect, it } from 'vitest';
import { FUSION_SIDEKICK_REPORT_CONTRACT } from '@piwin/contracts';
import { normalizeSubagentTaskOutcome } from './subagent-task-outcome.js';

const sidekick = { role: 'sidekick', reportContract: FUSION_SIDEKICK_REPORT_CONTRACT };

describe('normalizeSubagentTaskOutcome', () => {
  it('interprets only the exact first-line protocol for a declared role', () => {
    expect(normalizeSubagentTaskOutcome(sidekick, {
      executionStatus: 'completed',
      summaryPreview: 'blocked\r\nNeed another project.',
    })).toEqual({ status: 'blocked', reason: 'Need another project.' });
    for (const task of [{ role: 'scout' }, { role: 'sidekick' }]) {
      expect(normalizeSubagentTaskOutcome(task, {
        executionStatus: 'completed', summaryPreview: 'blocked\nNeed another project.',
      })).toEqual({ status: 'unknown' });
    }
    expect(normalizeSubagentTaskOutcome(sidekick, {
      executionStatus: 'completed', summaryPreview: 'I am blocked.\nblocked',
    })).toEqual({ status: 'unknown' });
  });

  it('prefers a structured outcome, redacts and bounds its reason, and respects abort facts', () => {
    const run = {
      executionStatus: 'completed',
      summaryPreview: 'done',
      taskOutcome: { status: 'escalate', reason: `token=ABCD0123456789 ${'x'.repeat(300)}` },
    } as const;
    const outcome = normalizeSubagentTaskOutcome(sidekick, run);
    expect(outcome?.status).toBe('escalate');
    expect(outcome?.reason).not.toContain('ABCD0123456789');
    expect(outcome?.reason?.length).toBe(240);
    expect(normalizeSubagentTaskOutcome(sidekick, { ...run, executionStatus: 'cancelled' })).toBeUndefined();
    expect(normalizeSubagentTaskOutcome(sidekick, { ...run, executionStatus: 'failed' })).toBeUndefined();
  });
});
