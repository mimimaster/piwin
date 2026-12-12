/**
 * CLI result query. Same HostCommand as Desktop/remote.
 */
import { stripVTControlCharacters } from 'node:util';
import type { HostCommand, HostResponse, SubagentResultSummary } from '@piwin/contracts';

export type SubagentResultHostClient = {
  handleCommand: (command: HostCommand) => Promise<HostResponse>;
};

function formatResult(result: SubagentResultSummary): string {
  const reason = stripVTControlCharacters(result.taskOutcome?.reason ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f]+/gu, ' ').trim();
  return [
    result.resultId, `rev ${result.revision}`, result.deliveryIntent,
    `integration=${result.integrationStatus}`,
    `task=${result.taskOutcome?.status ?? 'unknown'}`,
    result.summaryStatus === 'merged' ? 'reported' : undefined,
    result.noChanges === true ? 'no code changes' : undefined,
    result.latestVerification ? 'verification recorded' : 'no verification recorded',
    reason || undefined,
  ].filter(Boolean).join('\t');
}

export async function runSubagentResults(
  client: SubagentResultHostClient,
  parentSessionId: string,
  write: (line: string) => void,
): Promise<void> {
  const response = await client.handleCommand({
    type: 'subagent/results',
    parentSessionId,
  });
  if (!response.success) {
    throw new Error(response.error);
  }
  const data = response.data as { items?: SubagentResultSummary[]; results?: SubagentResultSummary[] };
  const results = data.items ?? data.results ?? [];
  if (results.length === 0) {
    write(`session ${parentSessionId}: no subagent results`);
    return;
  }
  for (const result of results) {
    write(formatResult(result));
  }
}

export async function runSubagentResult(
  client: SubagentResultHostClient,
  resultId: string,
  write: (line: string) => void,
): Promise<void> {
  const response = await client.handleCommand({
    type: 'subagent/result',
    resultId,
  });
  if (!response.success) {
    throw new Error(response.error);
  }
  const result = response.data as SubagentResultSummary;
  write(formatResult(result));
}
