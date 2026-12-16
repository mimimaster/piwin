/**
 * Persistent-lane spawn policy (Fusion sidekick semantics): brief envelope,
 * no nested delegate, candidate worktree awaiting the Lead's apply, optional
 * continuation of one child lane. Any scheme member whose builtin behavior is
 * `lane: 'persistent'` gets it (Fusion, Auto).
 */
import {
  FUSION_SIDEKICK_ROLE,
  SUBAGENT_CAPABILITIES,
  formatFusionBriefEnvelope,
  type ModelRef,
  type OrchestrationLeadReviewLimit,
  type ResolvedOrchestrationMember,
  type ResolvedOrchestrationScheme,
  type SessionIndexRecord,
  type SubagentApplyPolicy,
  type SubagentCapability,
  type SubagentDeliveryIntent,
  type SubagentReviewAuthority,
  type SubagentWorkspaceLease,
} from '@piwin/contracts';
import { listChildSessions } from '@piwin/session';
import { realpath } from 'node:fs/promises';
import { getPiwinRoot, getPiwinSessionIndexPath } from './paths.js';
import {
  prepareRetainedSubagentContinuation,
  type PreparedSubagentContinuation,
  type SubagentContinuationPrepDeps,
} from './subagent-continuation-prep.js';

export const FUSION_SIDEKICK_CAPABILITIES: readonly SubagentCapability[] =
  SUBAGENT_CAPABILITIES.filter((capability) => capability !== 'delegate');

function findSchemeMember(
  scheme: Pick<ResolvedOrchestrationScheme, 'members'> | undefined,
  role: string | undefined,
): ResolvedOrchestrationMember | undefined {
  if (!scheme || !role) return undefined;
  return scheme.members.find((member) => member.role === role);
}

/** True when the active scheme's member for `role` is a persistent writer lane. */
export function isFusionSidekickRole(
  scheme: Pick<ResolvedOrchestrationScheme, 'members'> | undefined,
  role: string | undefined,
): boolean {
  return findSchemeMember(scheme, role)?.behavior?.lane === 'persistent';
}

export type FusionStartTaskPatch = {
  task: string;
  deliveryIntent: Extract<SubagentDeliveryIntent, 'candidate'>;
  applyPolicy: Extract<SubagentApplyPolicy, 'explicit'>;
  /** Fusion has no reviewer member: the Lead records the approving review. */
  reviewAuthority: Extract<SubagentReviewAuthority, 'lead'>;
  /** Auto: candidates above this size need an independent reviewer instead. */
  leadReviewLimit?: OrchestrationLeadReviewLimit;
  capabilities: SubagentCapability[];
  continuationSessionId?: string;
  /** Model that owns the retained transcript, for comparison with the prepared task. */
  continuationModel?: ModelRef;
  continuationWorkspaceLease?: SubagentWorkspaceLease;
  /** The lane's frozen state; a shared writer slot must restore it first. */
  continuationRestore?: { baseCommit: string; tree: string };
};

export function buildFusionSidekickSpawnFields(
  task: string,
  leadReviewLimit?: OrchestrationLeadReviewLimit,
): FusionStartTaskPatch {
  return {
    task: formatFusionBriefEnvelope(task),
    deliveryIntent: 'candidate',
    applyPolicy: 'explicit',
    reviewAuthority: 'lead',
    capabilities: [...FUSION_SIDEKICK_CAPABILITIES],
    ...(leadReviewLimit ? { leadReviewLimit: { ...leadReviewLimit } } : {}),
  };
}

export function selectFusionSidekickLane(
  children: readonly SessionIndexRecord[],
): SessionIndexRecord | undefined {
  return children.find((child) => {
    if (child.kind !== 'subagent') return false;
    if (child.subagentRole !== FUSION_SIDEKICK_ROLE) return false;
    if (child.subagentStatus === 'running' || child.subagentStatus === 'cancelled') return false;
    const execution = child.subagentLifecycle?.executionStatus;
    if (execution === 'queued' || execution === 'running') return false;
    if (!isFusionLaneWorktreeRetained(child)) return false;
    return true;
  });
}

/**
 * A lane continues only while its last candidate is still unapplied — the same
 * states `resolveRetainedSubagentWorktreeLease` accepts. After an apply the
 * worktree's base predates the parent, so the next brief needs a fresh lane.
 */
export function isFusionLaneWorktreeRetained(
  child: Pick<SessionIndexRecord, 'subagentLifecycle' | 'subagentMode' | 'worktreePath'>,
): boolean {
  const integration = child.subagentLifecycle?.integrationStatus;
  if (integration !== 'retained' && integration !== 'conflict' && integration !== 'failed') {
    return false;
  }
  if ((child.subagentMode ?? 'worktree') === 'worktree' && !child.worktreePath) return false;
  return true;
}

/**
 * Why a retained lane can no longer continue on the lead's current base, or
 * `undefined` when it still can. A lane keeps its own frozen tree on the base
 * it was started from; once the lead's checkout has moved on, continuing it
 * hands the child a tree the lead has already left and the brief that follows
 * (written against the new base) fails to find its own files.
 */
export function describeLaneBaseDrift(
  lane: Pick<PreparedSubagentContinuation, 'continuationRestore' | 'continuationWorkspaceLease'>,
  currentBaseCommit: string,
): string | undefined {
  const lease = lane.continuationWorkspaceLease;
  const laneBase =
    (lease.mode === 'worktree' ? lease.parentHeadCommit : undefined) ??
    lane.continuationRestore?.baseCommit ??
    (lease.mode === 'worktree' ? lease.baseCommit : undefined);
  if (laneBase === undefined || laneBase === currentBaseCommit) return undefined;
  return `lane base ${laneBase.slice(0, 8)} differs from the lead checkout ${currentBaseCommit.slice(0, 8)}`;
}

export async function resolveFusionSidekickLane(
  deps: SubagentContinuationPrepDeps,
  parentSessionId: string,
  onLaneUnavailable: (laneId: string, error: unknown) => void,
  /** The checkout and tip a fresh child would use. */
  currentBaseTarget?: () => Promise<{ targetPath: string; baseCommit: string }>,
): Promise<PreparedSubagentContinuation | undefined> {
  const indexPath = getPiwinSessionIndexPath(getPiwinRoot(deps.options.piwinRoot));
  const children = await listChildSessions(indexPath, parentSessionId);
  const lane = selectFusionSidekickLane(children);
  if (!lane) return undefined;
  try {
    const prepared = await prepareRetainedSubagentContinuation(deps, lane.id);
    const target = currentBaseTarget ? await currentBaseTarget() : undefined;
    const lease = prepared.continuationWorkspaceLease;
    if (
      target &&
      lease.mode === 'worktree' &&
      (await realpath(lease.targetPath ?? lease.parentRepoPath)) !== target.targetPath
    ) {
      onLaneUnavailable(lane.id, new Error('retained lane belongs to a different lead checkout'));
      return undefined;
    }
    const drift = target ? describeLaneBaseDrift(prepared, target.baseCommit) : undefined;
    if (drift !== undefined) {
      onLaneUnavailable(lane.id, new Error(drift));
      return undefined;
    }
    return prepared;
  } catch (error) {
    // A lane that cannot continue (worktree gone, lease missing) falls back to
    // a fresh sidekick, but the fallback must be visible, not silent.
    onLaneUnavailable(lane.id, error);
    return undefined;
  }
}

export async function resolveFusionStartTaskPatch(input: {
  scheme: ResolvedOrchestrationScheme | undefined;
  role: string | undefined;
  task: string;
  parentSessionId: string;
  baseBranch?: string | undefined;
  resolveLane?: (
    parentSessionId: string,
    request: { baseBranch?: string | undefined },
  ) => Promise<PreparedSubagentContinuation | undefined>;
}): Promise<FusionStartTaskPatch | undefined> {
  const member = findSchemeMember(input.scheme, input.role);
  if (member?.behavior?.lane !== 'persistent') return undefined;
  const fields = buildFusionSidekickSpawnFields(input.task, member.behavior.leadReviewLimit);
  if (!input.resolveLane) return fields;
  const lane = await input.resolveLane(input.parentSessionId, { baseBranch: input.baseBranch });
  if (!lane) return fields;
  const pin = input.scheme?.sessionExecutorModel;
  if (pin && (lane.runtime.model?.providerId !== pin.providerId ||
      lane.runtime.model.modelId !== pin.modelId)) {
    throw new Error('Fusion executor changed. Apply or discard the previous executor candidate before starting a new one.');
  }
  return {
    ...fields,
    continuationSessionId: lane.child.id,
    ...(lane.runtime.model ? { continuationModel: lane.runtime.model } : {}),
    continuationWorkspaceLease: lane.continuationWorkspaceLease,
    ...(lane.continuationRestore ? { continuationRestore: lane.continuationRestore } : {}),
  };
}
