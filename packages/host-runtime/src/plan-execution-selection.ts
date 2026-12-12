import type { PlanExecutionSelection, PlanStepActor, SessionPlan } from '@piwin/contracts';
import { isRunTerminal } from '@piwin/contracts';
import { PlanMutationError, updateSessionPlan } from '@piwin/session';
import type { HostRuntimeKernel } from './host-runtime-kernel.js';

export type PlanModeSwitchBlocker = (
  sessionId: string,
  currentRunId?: string,
) => string | undefined;

/** Use live Run authority and the hydrated delivery projection, not summary prose. */
export function getPlanModeSwitchBlocker(
  deps: Pick<HostRuntimeKernel, 'runRegistry' | 'subagentResultService' | 'detachedSubagents'>,
  sessionId: string,
  currentRunId?: string,
): string | undefined {
  const active = deps.runRegistry.list({ sessionId }).some((run) =>
    (run.runId !== currentRunId && !isRunTerminal(run.status)) ||
    deps.runRegistry.hasActiveDescendants(run.runId),
  );
  if (active || deps.detachedSubagents?.running(sessionId)) {
    return 'Wait for or stop the running plan and its subagents before switching modes.';
  }
  let cursor: string | undefined;
  do {
    const page = deps.subagentResultService?.list({
      parentSessionId: sessionId,
      pendingOnly: true,
      ...(cursor === undefined ? {} : { cursor }),
    });
    if (page?.items.some((result) =>
      result.deliveryIntent !== 'report' &&
      result.reviewStatus !== 'stale' &&
      result.noChanges !== true &&
      result.integrationStatus !== 'applied' && result.integrationStatus !== 'discarded' &&
      (result.childChanges !== null || result.availability.apply.allowed || result.availability.resolve.allowed),
    )) {
      return 'Apply or discard pending subagent changes before switching plan modes.';
    }
    cursor = page?.nextCursor;
  } while (cursor !== undefined);
  return undefined;
}

/** Single lock-held mutation shared by explicit chat and the Desktop card. */
export async function selectPlanExecutionMode(input: {
  planPath: string;
  selection: PlanExecutionSelection;
  blocker?: () => string | undefined;
}): Promise<SessionPlan> {
  const { selection } = input;
  if ((selection.mode !== 'inline' && selection.mode !== 'subagent-driven') ||
      !Number.isSafeInteger(selection.expectedRevision) || selection.expectedRevision < 0) {
    throw new PlanMutationError('A valid execution mode and plan revision are required.');
  }
  const updated = await updateSessionPlan(input.planPath, (plan) => {
    if (!plan || plan.sessionId !== selection.sessionId) {
      throw new PlanMutationError('No matching plan for session.');
    }
    if (plan.status !== 'draft' && plan.status !== 'approved' && plan.status !== 'executing') {
      throw new PlanMutationError(`Cannot select execution mode for a ${plan.status} plan.`);
    }
    const blocked = input.blocker?.();
    if (blocked) throw new PlanMutationError(blocked);
    const previous = plan.execution;
    if (
      plan.status !== 'draft' &&
      previous?.mode === selection.mode &&
      previous.status === 'idle'
    ) return null;
    return {
      ...plan,
      status: 'approved',
      execution: {
        planId: plan.id,
        sessionId: plan.sessionId,
        requestedMode: previous?.requestedMode ?? previous?.mode ?? selection.mode,
        mode: selection.mode,
        status: 'idle',
        childSessionIds: previous?.childSessionIds ?? [],
        ...(previous?.stepActors ? { stepActors: previous.stepActors } : {}),
      },
    };
  }, { planId: selection.planId, revision: selection.expectedRevision });
  if (!updated) throw new PlanMutationError('No matching plan for session.');
  return updated;
}

export function recordPlanStepActor(plan: SessionPlan, entry: PlanStepActor): SessionPlan {
  if (!plan.execution || !plan.steps.some((step) => step.id === entry.stepId)) return plan;
  return {
    ...plan,
    execution: {
      ...plan.execution,
      stepActors: [
        ...(plan.execution.stepActors ?? []).filter((actor) => actor.stepId !== entry.stepId),
        entry,
      ],
    },
  };
}
