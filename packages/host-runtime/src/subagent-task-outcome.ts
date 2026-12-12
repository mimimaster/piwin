import {
  FUSION_SIDEKICK_REPORT_CONTRACT,
  FUSION_SIDEKICK_ROLE,
  readSubagentTaskOutcome,
  type SubagentTaskOutcome,
  type SubagentTaskRunOutput,
  type SubagentTaskSpec,
} from '@piwin/contracts';
import { redactPersistedMessage } from './persisted-error-redaction.js';

/** Interpret a task verdict once, where runner output enters Host state. */
export function normalizeSubagentTaskOutcome(
  task: Pick<SubagentTaskSpec, 'role' | 'reportContract'>,
  run: Pick<SubagentTaskRunOutput, 'executionStatus' | 'taskOutcome' | 'summaryPreview'>,
): SubagentTaskOutcome | undefined {
  // Cancellation or failure is an execution fact, not a child-written verdict.
  if (run.executionStatus !== 'completed') return undefined;

  const structured = readSubagentTaskOutcome(run.taskOutcome);
  if (structured) {
    return readSubagentTaskOutcome({
      status: structured.status,
      reason: typeof run.taskOutcome?.reason === 'string'
        ? redactPersistedMessage(run.taskOutcome.reason)
        : undefined,
    });
  }
  if (
    task.role !== FUSION_SIDEKICK_ROLE ||
    task.reportContract !== FUSION_SIDEKICK_REPORT_CONTRACT
  ) return { status: 'unknown' };

  const [first, ...body] = (run.summaryPreview ?? '').split(/\r?\n/u);
  const status = first?.trim();
  if (status !== 'done' && status !== 'blocked' && status !== 'escalate') {
    return { status: 'unknown' };
  }
  const reason = status === 'done'
    ? undefined
    : body.find((line) => line.trim())?.trim();
  return readSubagentTaskOutcome({
    status,
    reason: reason ? redactPersistedMessage(reason) : undefined,
  });
}
