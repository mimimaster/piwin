import type { SelectItem } from '@earendil-works/pi-tui';
import { describeTaskOutcome } from './subagent-run-view.js';
import type { SessionSummary, SubagentResultSummary } from '@piwin/contracts';

/**
 * Child sessions and their frozen results, as the TUI lists them. Pure — the
 * Host decides what may be done with a result (`availability`).
 */

export type SubagentChild = Pick<
  SessionSummary,
  'name' | 'subagentStatus' | 'subagentTaskId'
> & {
  sessionId: string;
};

const CHILD_STATUS: Record<NonNullable<SessionSummary['subagentStatus']>, string> = {
  running: '运行中',
  done: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

const INTEGRATION: Record<SubagentResultSummary['integrationStatus'], string | undefined> = {
  'not-requested': undefined,
  pending: '待处理',
  applied: '已应用',
  conflict: '有冲突',
  failed: '应用失败',
  retained: '已保留',
  discarded: '已丢弃',
};

/** The remote projection names the id `sessionId`; the local shape names it `id`. */
export function toSubagentChild(summary: SessionSummary & { sessionId?: string }): SubagentChild {
  return {
    sessionId: summary.sessionId ?? summary.id,
    ...(summary.name === undefined ? {} : { name: summary.name }),
    ...(summary.subagentStatus === undefined ? {} : { subagentStatus: summary.subagentStatus }),
    ...(summary.subagentTaskId === undefined ? {} : { subagentTaskId: summary.subagentTaskId }),
  };
}

export function childLabel(child: SubagentChild | undefined, fallback: string): string {
  return child?.name ?? child?.subagentTaskId ?? fallback;
}

/** Status-line part: only what still needs attention. */
export function describeSubagents(
  children: readonly SubagentChild[],
  results: readonly SubagentResultSummary[],
): string | undefined {
  const running = children.filter((child) => child.subagentStatus === 'running').length;
  const pending = results.filter(needsDecision).length;
  const parts = [running > 0 ? `子代理 ${running} 运行中` : undefined, pending > 0 ? `${pending} 个结果待处理` : undefined];
  const text = parts.filter((part): part is string => part !== undefined).join(' · ');
  return text.length === 0 ? undefined : text;
}

/** A result whose changes are neither in the workspace nor explicitly set aside. */
export function needsDecision(result: SubagentResultSummary): boolean {
  return (
    result.noChanges !== true &&
    result.childChanges !== null &&
    (result.integrationStatus === 'pending' ||
      result.integrationStatus === 'conflict' ||
      result.integrationStatus === 'failed')
  );
}

/** One row per child, with its result state when it has one. */
export function subagentItems(
  children: readonly SubagentChild[],
  results: readonly SubagentResultSummary[],
): SelectItem[] {
  return children.map((child) => {
    const result = latestResultFor(child.sessionId, results);
    const state = [
      describeTaskOutcome(result?.taskOutcome) ?? (child.subagentStatus === undefined ? undefined : CHILD_STATUS[child.subagentStatus]),
      result?.summaryStatus === 'merged' ? '已报告' : undefined,
      result?.noChanges === true ? '无代码改动' : undefined,
      result === undefined ? undefined : INTEGRATION[result.integrationStatus],
      result?.reviewStatus === 'changes-requested' ? '评审要求修改' : undefined,
      result?.reviewStatus === 'approved' ? '评审通过' : undefined,
      result?.integrationStatus === 'applied' && !result.latestVerification ? '未提交验证' : undefined,
    ].filter((part): part is string => part !== undefined);
    return {
      value: child.sessionId,
      label: childLabel(child, child.sessionId),
      ...(state.length === 0 ? {} : { description: state.join(' · ') }),
    };
  });
}

export function latestResultFor(
  childSessionId: string,
  results: readonly SubagentResultSummary[],
): SubagentResultSummary | undefined {
  return results
    .filter((result) => result.childSessionId === childSessionId)
    .sort((left, right) => (right.candidateGeneration ?? 0) - (left.candidateGeneration ?? 0) || right.revision - left.revision)[0];
}

/** A line for the transcript when a child ends; repeated updates of a finished child stay quiet. */
export function describeChildChange(previous: SubagentChild | undefined, next: SubagentChild): string | undefined {
  const before = previous?.subagentStatus;
  const after = next.subagentStatus;
  if (after === undefined || after === 'running') return undefined;
  if (after === before) return undefined;
  return `子代理「${childLabel(next, next.sessionId)}」${CHILD_STATUS[after]} · /subagents 查看`;
}
