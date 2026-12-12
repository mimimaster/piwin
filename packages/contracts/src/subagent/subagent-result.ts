/**
 * 子代理冻结结果摘要与评审状态推导。
 * 汇总单次子代理产出的执行、摘要、集成、评审与验证状态，
 * 并通过比较候选版本号（如第 1 版已被第 2 版修复替代）判断结果是否已过时（`stale`）。
 */
/** Frozen subagent result summary. Storage is owned by later Host tasks. */

import type {
  SubagentCopyState,
  SubagentDeliveryIntent,
  SubagentResultAvailability,
  SubagentResultRef,
  ChangeVersionRef,
} from './subagent-delivery.js';
import type {
  SubagentExecutionStatus,
  SubagentIntegrationStatus,
  SubagentSummaryStatus,
} from './subagent-lifecycle.js';
import type { SubagentTaskOutcome } from './subagent-task-outcome.js';
import type { SubagentReviewRef, SubagentVerificationRef } from './subagent-review.js';

/** 子代理产出的评审状态：未发起（`not-requested`）、待审（`pending`）、通过（`approved`）、需修改（`changes-requested`）、阻塞（`blocked`）或已过时（`stale`）。 */
export type SubagentResultReviewStatus =
  | 'not-requested'
  | 'pending'
  | 'approved'
  | 'changes-requested'
  | 'blocked'
  | 'stale';

/** 子代理单次执行结果的完整冻结摘要（含变更版本、副本状态、评审记录及可执行操作）。 */
export type SubagentResultSummary = {
  resultId: string;
  revision: number;
  parentSessionId: string;
  childSessionId: string;
  taskId: string;
  batchRunId: string;
  sourceAttemptId: string | null;
  targetWorkspaceId: string;
  deliveryIntent: SubagentDeliveryIntent;
  legacyManual: boolean;
  candidateGroupId: string | null;
  candidateLineageId: string | null;
  candidateGeneration: number | null;
  predecessorResult: SubagentResultRef | null;
  latestReview: SubagentReviewRef | null;
  reviewStatus: SubagentResultReviewStatus;
  latestVerification: SubagentVerificationRef | null;
  executionStatus: SubagentExecutionStatus;
  taskOutcome?: SubagentTaskOutcome;
  noChanges?: boolean;
  summaryStatus: SubagentSummaryStatus;
  integrationStatus: SubagentIntegrationStatus;
  childChanges: ChangeVersionRef | null;
  appliedChanges: ChangeVersionRef | null;
  copyState: SubagentCopyState;
  latestOperationId: string | null;
  availability: SubagentResultAvailability;
};

/** 返回尚未发起评审与验证时的默认空字段（`reviewStatus: 'not-requested'`，其余引用为 `null`）。 */
export function emptySubagentResultReviewFields(): Pick<
  SubagentResultSummary,
  | 'candidateLineageId'
  | 'candidateGeneration'
  | 'predecessorResult'
  | 'latestReview'
  | 'reviewStatus'
  | 'latestVerification'
> {
  return {
    candidateLineageId: null,
    candidateGeneration: null,
    predecessorResult: null,
    latestReview: null,
    reviewStatus: 'not-requested',
    latestVerification: null,
  };
}

/**
 * 结合当前候选版本号与同一修复链的最新版本号，推导有效评审状态。
 * 例如第 1 版结果在出现第 2 版后自动视为 `stale`；若本身已是最新但存盘为 `stale`，则还原为 `not-requested`。
 */
export function deriveSubagentResultReviewStatus(input: {
  candidateGeneration: number | null;
  lineageHeadGeneration: number | null;
  storedStatus: SubagentResultReviewStatus;
}): SubagentResultReviewStatus {
  if (
    input.candidateGeneration !== null &&
    input.lineageHeadGeneration !== null &&
    input.candidateGeneration < input.lineageHeadGeneration
  ) {
    return 'stale';
  }
  return input.storedStatus === 'stale' ? 'not-requested' : input.storedStatus;
}
