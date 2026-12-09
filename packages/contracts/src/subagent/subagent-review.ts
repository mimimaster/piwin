/**
 * 子代理结果评审（Review）与主代理交付验证（Delivery Verification）数据结构及校验函数。
 * 定义评审问题条目（Findings）、审批角色（独立 reviewer 子代理或 Fusion Lead）、
 * 候选修复链引用，以及条目数量、字符长度与状态一致性校验。
 */
/** Structured review and delivery-verification records for subagent results. */

import type { ChangeVersionRef, SubagentResultRef } from './subagent-delivery.js';

/** 单次评审最多允许提交的问题条数（50 条）。 */
export const SUBAGENT_REVIEW_FINDING_LIMIT = 50;
export const SUBAGENT_REVIEW_TITLE_MAX_CHARS = 160;
export const SUBAGENT_REVIEW_DETAIL_MAX_CHARS = 2000;
export const SUBAGENT_REVIEW_EVIDENCE_MAX_CHARS = 2000;
export const SUBAGENT_REVIEW_VERIFICATION_LIMIT = 20;
export const SUBAGENT_DELIVERY_VERIFICATION_CHECK_LIMIT = 20;
export const SUBAGENT_DELIVERY_VERIFICATION_EVIDENCE_MAX_CHARS = 2000;

/** 评审结论：通过（`approved`）、需修改（`changes-requested`）或阻塞（`blocked`）。 */
export type SubagentReviewDecision = 'approved' | 'changes-requested' | 'blocked';

/** 评审问题的严重程度分级（从高到低：`critical` > `high` > `medium` > `low`）。 */
export type SubagentReviewSeverity = 'critical' | 'high' | 'medium' | 'low';

/** 单条代码或结果评审问题（含严重程度、标题、详情，以及可选的相对路径与行号，如 `src/foo.ts` 第 42 行）。 */
export type SubagentReviewFinding = {
  id: string;
  severity: SubagentReviewSeverity;
  title: string;
  detail: string;
  relativePath?: string;
  line?: number;
  evidence?: string;
};

/**
 * Who may record the review that authorizes applying a candidate.
 *
 * `reviewer` (the default) demands an independent reviewer child bound with
 * `reviewOf`. `lead` lets the parent session itself decide — Fusion's Lead
 * owns final review and has no reviewer in its roster. Host sets this when it
 * admits the candidate task; the model can never supply it.
 */
export type SubagentReviewAuthority = 'reviewer' | 'lead';

export type SubagentReviewRef = {
  reviewId: string;
  revision: number;
};

/** 一次完整的子代理结果评审记录（绑定目标结果、变更版本、结论、问题列表及验证项）。 */
export type SubagentReviewRecord = {
  reviewId: string;
  revision: number;
  parentSessionId: string;
  /** For a `lead` review this is the parent session itself. */
  reviewerSessionId: string;
  reviewerRunId: string;
  /** Absent means an independent reviewer child wrote it. */
  authority?: SubagentReviewAuthority;
  targetResult: SubagentResultRef;
  targetChanges: ChangeVersionRef;
  decision: SubagentReviewDecision;
  findings: SubagentReviewFinding[];
  verification: Array<{
    label: string;
    status: 'passed' | 'failed' | 'not-run';
    evidence?: string;
  }>;
  createdAt: string;
};

export type SubagentVerificationRef = {
  verificationId: string;
  revision: number;
};

/** 主代理将已批准的子代理改动应用到工作区后，执行的交付验证记录（如跑单测、typecheck 的结果与证据）。 */
export type SubagentDeliveryVerification = {
  verificationId: string;
  revision: number;
  parentSessionId: string;
  parentRunId: string;
  result: SubagentResultRef;
  approvedBy: SubagentReviewRef;
  applyOperationId: string;
  appliedChanges: ChangeVersionRef;
  status: 'passed' | 'failed';
  checks: Array<{
    label: string;
    status: 'passed' | 'failed';
    evidence: string;
  }>;
  createdAt: string;
};

export type SubagentReviewTarget = {
  result: SubagentResultRef;
  changes: ChangeVersionRef;
};

export type SubagentLineageRefs = {
  reviewTarget?: SubagentReviewTarget;
  reviewRef?: SubagentReviewRef;
  candidateLineageId?: string;
  candidateGeneration?: number;
  predecessorResult?: SubagentResultRef;
};

export type SubagentReviewBoundsIssue = {
  code: string;
  message: string;
  field?: string;
};

export type SubagentReviewBoundsResult =
  | { ok: true }
  | { ok: false; issues: SubagentReviewBoundsIssue[] };

function isSafeRelativePath(relativePath: string): boolean {
  return (
    relativePath.length > 0 &&
    !relativePath.startsWith('/') &&
    !relativePath.includes('\\') &&
    !relativePath.split('/').includes('..')
  );
}

function addIssue(
  issues: SubagentReviewBoundsIssue[],
  code: string,
  message: string,
  field?: string,
): void {
  issues.push(field === undefined ? { code, message } : { code, message, field });
}

function validateFinding(
  finding: SubagentReviewFinding,
  index: number,
  frozenRelativePaths: readonly string[] | undefined,
  issues: SubagentReviewBoundsIssue[],
): void {
  const prefix = `findings[${String(index)}]`;
  if (finding.title.length > SUBAGENT_REVIEW_TITLE_MAX_CHARS) {
    addIssue(issues, 'title-too-long', `title exceeds ${String(SUBAGENT_REVIEW_TITLE_MAX_CHARS)} characters`, `${prefix}.title`);
  }
  if (finding.detail.length > SUBAGENT_REVIEW_DETAIL_MAX_CHARS) {
    addIssue(issues, 'detail-too-long', `detail exceeds ${String(SUBAGENT_REVIEW_DETAIL_MAX_CHARS)} characters`, `${prefix}.detail`);
  }
  if (
    finding.evidence !== undefined &&
    finding.evidence.length > SUBAGENT_REVIEW_EVIDENCE_MAX_CHARS
  ) {
    addIssue(
      issues,
      'evidence-too-long',
      `evidence exceeds ${String(SUBAGENT_REVIEW_EVIDENCE_MAX_CHARS)} characters`,
      `${prefix}.evidence`,
    );
  }
  if (finding.relativePath !== undefined) {
    if (!isSafeRelativePath(finding.relativePath)) {
      addIssue(issues, 'unsafe-path', 'relativePath must be a safe relative path', `${prefix}.relativePath`);
    } else if (
      frozenRelativePaths !== undefined &&
      !frozenRelativePaths.includes(finding.relativePath)
    ) {
      addIssue(
        issues,
        'unknown-path',
        'relativePath must match the frozen result file list',
        `${prefix}.relativePath`,
      );
    }
  }
  if (finding.line !== undefined && (!Number.isInteger(finding.line) || finding.line < 1)) {
    addIssue(issues, 'invalid-line', 'line must be a positive integer', `${prefix}.line`);
  }
}

/** 浅拷贝子代理评审与修复链引用，避免调用方修改原对象时互相污染。 */
export function pickSubagentLineageRefs(source: SubagentLineageRefs): SubagentLineageRefs {
  return {
    ...(source.reviewTarget
      ? {
          reviewTarget: {
            result: { ...source.reviewTarget.result },
            changes: { ...source.reviewTarget.changes },
          },
        }
      : {}),
    ...(source.reviewRef ? { reviewRef: { ...source.reviewRef } } : {}),
    ...(source.candidateLineageId ? { candidateLineageId: source.candidateLineageId } : {}),
    ...(source.candidateGeneration !== undefined
      ? { candidateGeneration: source.candidateGeneration }
      : {}),
    ...(source.predecessorResult ? { predecessorResult: { ...source.predecessorResult } } : {}),
  };
}

/**
 * 校验评审问题与验证条目的数量上限、字段长度以及文件路径安全性。
 * 若传入 `frozenRelativePaths`，则每条问题的 `relativePath` 必须落在该冻结文件列表内（禁止越界或 `..` 路径）。
 */
export function validateSubagentReviewBounds(input: {
  findings: SubagentReviewFinding[];
  verification: SubagentReviewRecord['verification'];
  frozenRelativePaths?: readonly string[];
}): SubagentReviewBoundsResult {
  const issues: SubagentReviewBoundsIssue[] = [];
  if (input.findings.length > SUBAGENT_REVIEW_FINDING_LIMIT) {
    addIssue(
      issues,
      'findings-limit',
      `findings exceed the maximum of ${String(SUBAGENT_REVIEW_FINDING_LIMIT)}`,
    );
  }
  if (input.verification.length > SUBAGENT_REVIEW_VERIFICATION_LIMIT) {
    addIssue(
      issues,
      'verification-limit',
      `verification entries exceed the maximum of ${String(SUBAGENT_REVIEW_VERIFICATION_LIMIT)}`,
    );
  }
  for (const [index, finding] of input.findings.entries()) {
    validateFinding(finding, index, input.frozenRelativePaths, issues);
  }
  for (const [index, entry] of input.verification.entries()) {
    if (
      entry.evidence !== undefined &&
      entry.evidence.length > SUBAGENT_REVIEW_EVIDENCE_MAX_CHARS
    ) {
      addIssue(
        issues,
        'evidence-too-long',
        `evidence exceeds ${String(SUBAGENT_REVIEW_EVIDENCE_MAX_CHARS)} characters`,
        `verification[${String(index)}].evidence`,
      );
    }
  }
  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}

/**
 * 校验评审结论与问题列表是否一致：
 * `approved` 不允许存在 `critical`/`high` 问题；`changes-requested` 和 `blocked` 至少要有一条问题说明原因。
 */
export function validateSubagentReviewDecision(input: {
  decision: SubagentReviewDecision;
  findings: SubagentReviewFinding[];
}): SubagentReviewBoundsResult {
  const issues: SubagentReviewBoundsIssue[] = [];
  if (input.decision === 'approved') {
    if (input.findings.some((finding) => finding.severity === 'critical' || finding.severity === 'high')) {
      addIssue(
        issues,
        'approved-with-blocking-finding',
        'approved rejects critical or high findings',
      );
    }
  } else if (input.decision === 'changes-requested' && input.findings.length === 0) {
    addIssue(
      issues,
      'changes-requested-without-finding',
      'changes-requested requires at least one finding',
    );
  } else if (input.decision === 'blocked' && input.findings.length === 0) {
    addIssue(issues, 'blocked-without-reason', 'blocked requires a reason finding');
  }
  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}

/** 校验交付验证的检查项数量（最多 20 条）及每条证据文本的长度上限（2000 字符）。 */
export function validateSubagentDeliveryVerificationBounds(input: {
  checks: SubagentDeliveryVerification['checks'];
}): SubagentReviewBoundsResult {
  const issues: SubagentReviewBoundsIssue[] = [];
  if (input.checks.length > SUBAGENT_DELIVERY_VERIFICATION_CHECK_LIMIT) {
    addIssue(
      issues,
      'checks-limit',
      `checks exceed the maximum of ${String(SUBAGENT_DELIVERY_VERIFICATION_CHECK_LIMIT)}`,
    );
  }
  for (const [index, check] of input.checks.entries()) {
    if (check.evidence.length > SUBAGENT_DELIVERY_VERIFICATION_EVIDENCE_MAX_CHARS) {
      addIssue(
        issues,
        'evidence-too-long',
        `evidence exceeds ${String(SUBAGENT_DELIVERY_VERIFICATION_EVIDENCE_MAX_CHARS)} characters`,
        `checks[${String(index)}].evidence`,
      );
    }
  }
  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}

/**
 * 校验交付验证总状态（`passed`/`failed`）与各项检查结果是否一致：
 * `passed` 要求至少有一项检查且全部通过；`failed` 要求至少有一项检查失败。
 */
export function validateSubagentDeliveryVerificationStatus(input: {
  status: string;
  checks: SubagentDeliveryVerification['checks'];
}): SubagentReviewBoundsResult {
  const issues: SubagentReviewBoundsIssue[] = [];
  if (input.status !== 'passed' && input.status !== 'failed') {
    addIssue(
      issues,
      'invalid-status',
      'delivery verification status must be passed or failed',
      'status',
    );
    return { ok: false, issues };
  }
  if (input.status === 'passed') {
    if (input.checks.length === 0) {
      addIssue(issues, 'passed-without-check', 'passed requires at least one check');
    }
    if (input.checks.some((check) => check.status === 'failed')) {
      addIssue(issues, 'passed-with-failed-check', 'passed rejects any failed check');
    }
  } else if (!input.checks.some((check) => check.status === 'failed')) {
    addIssue(issues, 'failed-without-failed-check', 'failed requires at least one failed check');
  }
  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}
