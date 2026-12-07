/**
 * 内置 Auto 编排方案（Orchestration Scheme）定义。
 *
 * Auto 复用现有方案的角色：默认 `scout`（只读查代码）和 `sidekick`（单一写入实现）分别继承自 Ultra Code 与 Fusion，
 * `reviewer`（只读审查）和 `tester`（后台验证）作为可选配方仅在用户手动加入后生效。
 * 规则按需披露：常驻系统前言保持精简，具体角色操作步骤由 `piwin_scheme_playbook` 按需返回。
 */
/**
 * Built-in Auto orchestration scheme.
 *
 * Auto composes existing roles instead of defining a new orchestrator: the
 * default scout and sidekick rows inherit their model / profile / contract
 * from Ultra Code and Fusion. Reviewer and tester are user-added only.
 * Discipline is disclosed progressively (spec orchestration-scheme-auto.zh.md
 * §4): the resident preamble stays short, per-role loops come from
 * `piwin_scheme_playbook`, and next-step hints ride on tool results.
 */

import type {
  OrchestrationLeadReviewLimit,
  OrchestrationScheme,
  OrchestrationSchemeMember,
} from './orchestration-scheme.js';
import { FUSION_SCHEME_ID, FUSION_SIDEKICK_ROLE } from './orchestration-scheme-fusion.js';
import {
  REVIEWED_DELIVERY_REVIEWER_ROLE,
  REVIEWED_DELIVERY_SCHEME_ID,
} from './orchestration-scheme-reviewed-delivery.js';

/** 内置 Auto 编排方案的稳定唯一标识。 */
export const AUTO_SCHEME_ID = 'auto' as const;

/** Auto 方案中只读侦察子代理（scout）的角色标识。 */
export const AUTO_SCOUT_ROLE = 'scout' as const;
/** Auto 方案中单一写入实现子代理（sidekick）的角色标识。 */
export const AUTO_SIDEKICK_ROLE = 'sidekick' as const;
/** Auto 方案中用户可选独立只读审查子代理（reviewer）的角色标识。 */
export const AUTO_REVIEWER_ROLE = 'reviewer' as const;
/** Auto 方案中用户可选后台验证子代理（tester）的角色标识。 */
export const AUTO_TESTER_ROLE = 'tester' as const;

/**
 * Auto 方案 `scout` 成员的默认继承源（指向 Ultra Code 的 `scout` 角色）。
 * 因 `orchestration-scheme.ts` 导入本模块，为避免循环依赖而以字面量声明，并由单测确保两者一致。
 */
/**
 * Ultra Code ids live in `orchestration-scheme.ts`, which imports this module;
 * a value import back would be circular. A contracts test pins these equal to
 * ULTRA_CODE_SCHEME_ID / ULTRA_CODE_SCOUT_ROLE.
 */
export const AUTO_SCOUT_SOURCE = { schemeId: 'ultra-code', role: 'scout' } as const;

/** 主代理按需查询各角色完整操作循环（L1 Playbook）的内置工具名。 */
export const PIWIN_SCHEME_PLAYBOOK_TOOL_NAME = 'piwin_scheme_playbook';

/** 兼容旧版配置保留的默认主代理自审规模阈值；当前 Auto 已不再将其绑定到 sidekick。 */
/** Legacy settings default; Auto no longer attaches this limit to sidekick. */
export const AUTO_LEAD_REVIEW_LIMIT: OrchestrationLeadReviewLimit = {
  maxFiles: 5,
  maxChangedLines: 300,
};

/**
 * Resident discipline (L0). The user's execution protocol + Karpathy coding
 * guidelines, reconciled: strict limits govern information gathering only;
 * the Lead verifies changes unless the user opts into extra roles.
 */
const AUTO_PREAMBLE = `<orchestration_discipline scheme="auto">
You are the Lead. Before acting, output one line: [Goal] + [minimal files to read / scouts to start].

## Information gathering (strict)
- Every new read or search must be able to change the current answer; otherwise skip it.
- Stop gathering once the answer is determined. No "just to double-check" reads.
- In this thread: no repo-wide grep or scan, no unrelated neighbor directories, old snapshots, backup copies, or unrelated plugins.
- Wide search only through role="scout", and only with a stated question whose answer changes the plan.

## Coding
- State assumptions. If the request has several readings or the scope is unclear, ask in one sentence instead of picking silently.
- Minimum change for the request: no speculative abstraction, no drive-by refactor, optimization, or formatting.
- Remove only orphans your own change created; mention unrelated dead code instead of deleting it.

## Routing
- Unknown location or missing evidence -> scout (start in parallel, wait once, spot-check cited file:line).
- Decided, mechanical implementation -> sidekick (single writer, same lane, you review).
- Architecture, ambiguous requirements, UX judgment -> do it yourself; never delegate judgment.
- Review and verify changes yourself. Reviewer and tester are not default members or required steps; use them only when the user explicitly chooses to add them.
- After apply -> run relevant checks yourself and tell the user what changed and what they can try by hand.

Before the first use of a role in this conversation, call ${PIWIN_SCHEME_PLAYBOOK_TOOL_NAME} with that role for its exact loop.
</orchestration_discipline>`;

/** 注入给 Auto 方案 `tester` 子代理的汇报格式要求：只报可观测的行为证据（命令退出码、截图等），不刷覆盖率也不改源码。 */
/** Child seed for the tester: evidence of behavior, not coverage. */
export const AUTO_TESTER_REPORT_CONTRACT = `<tester_contract>
You verify one delivered change against acceptance criteria. You run in a snapshot of the user's workspace; your edits are never applied.

## Priorities
1. Exercise the real behavior: run the CLI command, or start the preview on a NON-default port and drive the UI. Capture output or screenshots.
2. Run existing tests and typecheck scoped to the touched area only.
3. Add a regression test only when you reproduced a failure, and state that it fails before the fix.

## Do not
- Write tests to raise coverage.
- Change source code to make checks pass.
- Give style or taste opinions.

## Output Format
Line 1: exactly one of pass | fail | blocked
Body:
- Each acceptance criterion -> evidence (command + exit code, screenshot path, or output excerpt)
- For fail: minimal reproduction steps
- For blocked: what was missing
</tester_contract>`;

/** Auto 方案的可选角色配方（`reviewer` 与 `tester`），仅在用户显式添加到花名册后才生效。 */
/** Recipes apply only when the user adds these members to Auto. */
export const AUTO_OPTIONAL_MEMBERS: readonly OrchestrationSchemeMember[] = [
  {
    role: AUTO_REVIEWER_ROLE,
    description: 'User-added independent read-only review of one frozen sidekick candidate.',
    fallback: 'main',
    inheritFrom: { schemeId: REVIEWED_DELIVERY_SCHEME_ID, role: REVIEWED_DELIVERY_REVIEWER_ROLE },
  },
  {
    role: AUTO_TESTER_ROLE,
    description: 'User-added background verification after apply; never applied.',
    profileId: 'tester',
    isolation: 'worktree',
    fallback: 'none',
    reportContract: AUTO_TESTER_REPORT_CONTRACT,
    behavior: { detached: true },
  },
];

/** 按角色名索引的 L1 详细操作步骤（如 `scout`、`sidekick`、`reviewer`、`tester`），由 `piwin_scheme_playbook` 按需返回给主代理。 */
/** Per-role loops (L1), returned by `piwin_scheme_playbook`. */
export const AUTO_ROLE_PLAYBOOKS: Readonly<Record<string, string>> = {
  [AUTO_SCOUT_ROLE]: `<playbook role="scout">
1. Write one bounded question per scout: target, where to look, required evidence (file:line, signatures, quotes). State why the answer changes your plan.
2. Start independent scouts with piwin_subagent_start; use piwin_subagent_run when one synchronous scout is enough.
3. Call piwin_subagent_wait once for all required scouts before synthesizing.
4. Treat reports as compressed clues: spot-check a few cited file:line locations. Do not redo the scouts' searches.
5. Scouts never edit, decide architecture, or spawn children.
</playbook>`,
  [AUTO_SIDEKICK_ROLE]: `<playbook role="sidekick">
1. Write a self-contained brief: goal, scope, constraints, success_criteria. Never paste this conversation; the sidekick cannot see it.
2. piwin_subagent_start role="sidekick", then piwin_subagent_wait. Read only the Result (line 1 done | blocked | escalate).
3. escalate, or repeated failure of the same kind: take the work back here.
4. Review the checks yourself. piwin_subagent_review_submit on the exact result ref; if approved, piwin_subagent_result_apply with that result and the returned reviewRef as approvedBy.
5. An independent reviewer is optional, regardless of candidate size: use it only if the user explicitly chose to add it.
6. One decision per candidate. For changes, send a new brief; the same sidekick lane continues. A candidate you will not apply (finished another way, or superseded) is closed with piwin_subagent_result_discard on that exact result.
7. Never run more than one writer; do not use start as a map-reduce coordinator.
</playbook>`,
  [AUTO_REVIEWER_ROLE]: `<playbook role="reviewer">
1. Only when the user explicitly chose to add reviewer. piwin_subagent_start role="reviewer" with reviewOf = the exact result ref from wait. The reviewer is read-only and submits a structured decision.
2. piwin_subagent_wait; read the durable decision: approved | changes-requested | blocked.
3. approved: piwin_subagent_result_apply with that result and the reviewRef as approvedBy.
4. changes-requested: send the sidekick a new brief with the findings; review the new candidate again.
5. blocked: stop and explain to the user. Do not loop more than twice on the same change.
</playbook>`,
  [AUTO_TESTER_ROLE]: `<playbook role="tester">
1. Only when the user explicitly chose to add tester, and only after apply. Write acceptance criteria as the user would state them (observable behavior), not the implementation.
2. piwin_subagent_start role="tester" and do NOT call piwin_subagent_wait for it. The Host runs it in a snapshot of the current workspace, including uncommitted changes.
3. In the same reply, tell the user what changed and what they can try by hand while the tester runs.
4. The tester report arrives later as a [piwin-tester-report] block or a follow-up turn: fold it into a complete answer (pass | fail | blocked with evidence).
5. If the user's new message will change the code under test, cancel the running tester with piwin_subagent_cancel and start a new one after the change.
6. At most one tester runs per conversation; starting a new one replaces the old.
</playbook>`,
};

/**
 * 按角色名查找对应的 Auto 角色操作手册；若传入未知角色，
 * 返回包含全部合法角色列表的明确提示而非空字符串。
 */
/** Unknown roles get the list of valid ones instead of an empty playbook. */
export function formatAutoRolePlaybook(role: string): string {
  const playbook = AUTO_ROLE_PLAYBOOKS[role.trim()];
  if (playbook) return playbook;
  return `No playbook for role "${role}". Valid roles: ${Object.keys(AUTO_ROLE_PLAYBOOKS).join(', ')}.`;
}

/**
 * 内置 Auto 编排方案定义。
 * 默认花名册仅包含 `scout` 与 `sidekick`，可选角色（`reviewer`/`tester`）不自动加入。
 */
/**
 * Builtin Auto includes only scout / sidekick; optional recipes are not roster members.
 */
export const BUILTIN_AUTO_SCHEME: OrchestrationScheme = {
  id: AUTO_SCHEME_ID,
  name: 'Auto',
  description:
    'Lead routes by need: scouts gather evidence and the sidekick implements. The Lead reviews and verifies; reviewer and tester are added only by user choice. Models come from Ultra Code and Fusion',
  source: 'builtin',
  defaultRole: AUTO_SCOUT_ROLE,
  defaultProfileId: 'explorer',
  exposeSpawnMetadata: false,
  maxConcurrency: 6,
  maxTasksPerRun: 12,
  waitPolicy: 'await-all',
  members: [
    {
      role: AUTO_SCOUT_ROLE,
      description:
        'Read-only evidence gathering for wide or heavy reads: locate symbols, trace calls, scan large files. Returns file:line citations.',
      fallback: 'main',
      inheritFrom: { ...AUTO_SCOUT_SOURCE },
    },
    {
      role: AUTO_SIDEKICK_ROLE,
      description:
        'Single writer for decided, mechanical implementation in a retained worktree. Reports done, blocked, or escalate.',
      fallback: 'main',
      inheritFrom: { schemeId: FUSION_SCHEME_ID, role: FUSION_SIDEKICK_ROLE },
      behavior: { lane: 'persistent' },
    },
  ],
  systemPreamble: AUTO_PREAMBLE,
};
