# piwin 子代理架构改造计划

> Status: ready for cloud execution  
> Source SessionPlan: `session-mxjzwyh7-3rqw7sn4`  
> Date: 2026-12-12  
> Scope: Host/git/contracts/session presentation; not a BotRelay product change

## Goal

Make write subagents start from the parent's real workspace at delegation time, deliver only their own delta, and expose execution / delivery / verification state so the lead agent and user can trust results after interruptions.

## Why this plan exists

Evidence from parent session `session-mxjxoypp-dueuw5sa` (BotRelay plan run):

1. Parent cwd had untracked SDK paths (`packages/plugin-sdk/`, `packages/core/registry.ts`, `tests/sdk-contract.test.ts`).
2. Sidekick writer `d9ad4baa-…` used worktree base `573a176` (parent `HEAD`) and returned `blocked` / `noChanges`.
3. Host still recorded `executionStatus=completed`, `summaryStatus=merged`, `integrationStatus=not-requested`.
4. No `piwin_subagent_result_apply` succeeded; freeze tree equaled base tree.
5. Later freehand readonly starts failed with unavailable model `custom-openai/gemini-3.6-flash-high`.
6. User switched to inline execution via questionnaire; plan still ended with `execution.mode=subagent-driven`.

Root cause is architectural: writer baseline is `HEAD`, not the parent's live tree; task outcome is mostly free text; summary "merged" is not code apply.

## Non-goals

- Do not auto-commit, stash, or clean the user's repo to make subagents work.
- Do not remove independent child sessions, worktrees, freeze refs, review binding, or Integration Coordinator.
- Do not redesign orchestration schemes beyond what is required for baseline, result, mode recovery, and model preflight.
- Do not implement against live BotRelay data; use temporary fixtures only.

## Architecture decisions (locked)

| Topic | Decision |
|---|---|
| Isolation | Keep independent child sessions + Git worktrees |
| Baseline S0 | Snapshot of the real target checkout at admission (disk content) |
| Uncommitted files | Include modified/deleted and policy-allowed untracked files |
| Parent Git history | Never require auto-commit/stash for subagent correctness |
| Patch identity | Candidate = diff(S0 → S1) only |
| Apply | Three-way against parent **live workspace content P**, write only P→M through the bounded writer |
| Continuous steps | New writer re-snapshots current parent after prior apply |
| Conflict | Retain candidate; zero writes on prepare failure |
| Task outcome | Host-owned structured verdict separate from run completion |
| Summary merge | UI label "reported"; "applied" only after confirmed workspace write |
| Mode recovery | Persist requested/effective execution mode and step actors |
| Model failure | Fail before child session/slot allocation; no silent remap of explicit bindings |
| Compatibility | Old manifests without new fields keep old semantics; never recompute historical S0 from recovery-time HEAD |

Important implementation note: current `packages/git/src/worktree-integration.ts` copies the parent **index** for three-way prepare. Snapshot capture and apply-base must both move to live workspace content, or dirty unstaged parent files will still conflict incorrectly. Enable the new default only after both test suites pass together.

## Workstreams and dependencies

```text
1 reproduce ─┐
2 snapshot ──┼─► 4 live apply ─► 6 writer lifecycle ─┐
3 baseline id ┘                                       │
5 verdict contract ─► 7 host outcome ─► 10 UI         ├─► 11 joint acceptance
8 plan mode recovery ─────────────────────────────────┤
9 model preflight ────────────────────────────────────┘
```

Independent steps safe for isolated children once P0 contracts/git land: `2`, `3`, `5`, `8`, `9` (still serialize any writer touching the same production files).

## Steps

### 1. Lock delivery boundary and create the minimal regression

**Area:** `docs/adr/0030-safe-parallel-subagent-execution.md`, `docs/architecture.md`, `packages/host-runtime` integration tests

**Do:**
- Document current gap and target semantics in ADR 0030 + architecture.
- In a temporary Git fixture (not live BotRelay), reproduce parent dirty/untracked SDK-like paths + partially staged files where a new writer only sees `HEAD`.
- Keep assertions for HEAD tree, index tree, and disk tree.
- Preserve single-writer, role isolation, existing auto/review apply policies.
- Record the old failure first; turn green only with the corresponding fix. No permanently red or skipped tests.

**Verify:**

```bash
pnpm --filter @piwin/host-runtime exec vitest run subagent-git-integration.integration.test.ts
```

### 2. P0 · Extract a safe parent-workspace snapshot primitive

**Area:** `packages/git/src/turn-changes/git-snapshot.ts` and public exports

**Do:**
- Reuse temp index + private snapshot refs.
- Capture the real target checkout disk content: edits, deletes, final content after partial stage, policy-allowed untracked files.
- Define intersection of staged adds and ignore rules.
- Keep workspace permission, sensitive-path, size, and symlink bounds. Do not `add --all` an unfiltered parent tree.
- If capture mutates underfoot, has unresolved conflicts, or cannot be represented safely: fail explicitly and clean up. Never silent-fallback to HEAD.
- Clean trees may reuse HEAD.

**Verify:**

```bash
pnpm --filter @piwin/git exec vitest run git-snapshot.test.ts freeze-tree.test.ts
```

Acceptance: user branch, real index, and workspace bytes unchanged after capture; cancel/fail paths leave no leaked refs/temp indexes.

### 3. P0 · Split parent tip identity from task baseline identity

**Area:** `packages/contracts` subagent types + serialization tests

**Do:**
- Keep `baseCommit` as the real child start S0.
- Add optional `parentHeadCommit` for parent tip bookkeeping.
- Keep target checkout / workspace identifiers.
- Define lease, slot, freeze, and continuation fields.
- Missing fields on old records keep old semantics. Never recompute historical S0 from recovery-time HEAD.

**Verify:**

```bash
pnpm --filter @piwin/contracts test
pnpm typecheck
```

### 4. P0 · Prepare three-way apply from live parent workspace content

**Depends on:** 2

**Area:** `packages/git/src/worktree-integration.ts`

**Do:**
- Unify live worktree and frozen-tree candidate entry points.
- Candidate = S0→S1 only.
- Build temporary index from current parent disk content P, compute merge result M, write only P→M through the existing bounded writer.
- Keep path allowlists and permission checks; re-check targets before write.
- Prepare-time conflict/drift → zero writes. Mid-write interruption keeps existing recovery; never report success.
- Cover non-overlapping same-file edits, true conflicts, untracked later edits, delete/rename, binary, partial stage, already-identical changes.
- Preserve user HEAD and real index. Unchanged files do not enter receipts.

**Verify:**

```bash
pnpm --filter @piwin/git exec vitest run worktree-integration.test.ts git-snapshot.test.ts
```

### 5. P1 · Define compatible task-outcome contracts

**Area:** `packages/contracts` task result / invocation / wait observation / control row

**Do:**
- Add optional task outcome + bounded reason: `done | blocked | escalate | unknown`.
- Keep separate axes for run terminal, summary reported, code integration, verification, and review.
- Failure/cancel come from run facts.
- No-change and blocked are distinct. Old records without outcome do not imply business success.
- Shared actionable-state helper: zero-diff results do not offer review/apply/discard.

**Verify:**

```bash
pnpm --filter @piwin/contracts test
pnpm typecheck
```

Table-driven cases must cover: blocked+zero change, blocked+partial change, normal zero change, review blocked, applied-unverified, legacy missing fields.

### 6. P0 · Wire writer lifecycle: admit, freeze, continue, recycle

**Depends on:** 1, 3, 4

**Area:** `packages/host-runtime`  
`subagent-workspace-service`, `subagent-writer-slots`, `subagent-result-freeze`, `fusion-sidekick-lane`, integration coordinator

**Do:**
- After project lock + authorization, create S0 from the real target checkout.
- Shared slots and private writers both start from S0; tester reuses the same capture capability.
- Dependency prep fingerprints real lockfile content.
- Freeze/review/apply keep original S0. Continuation restores original S0 + candidate tree. New tasks re-snapshot current parent.
- Separate branch-drift checks from baseline identity.
- Retain candidate refs until safe recycle. Cover cancel, crash, expired lease, slot reuse.
- Flip the new default only after snapshot + apply suites are green together.

**Verify:**

```bash
pnpm --filter @piwin/host-runtime exec vitest run subagent-workspace-service subagent-git-integration subagent-result-freeze fusion-sidekick-lane subagent-integration-coordinator
```

Acceptance: two sequential writers without intermediate commit; second sees first applied result; initial uncommitted parent content is not claimed as candidate delta; retrying the same apply is idempotent.

### 7. P1 · Persist task outcome in Host and gate delivery actions

**Depends on:** 5

**Area:** Host result ingress, orchestrator, wait/run tools, projection, settlement

**Do:**
- Normalize once at result ingress. Prefer verified structured values.
- Only parse first-line protocol for roles that declare it (Fusion sidekick). Ambiguous text → `unknown`.
- Scout/reviewer/free text keep their own contracts.
- Connect orchestrator task, manifest, projection, sync run, start/wait, missed-wait settlement, restart recovery.
- Blocked/escalate with changes: retain candidate for human decision; no auto-apply and no auto plan-step completion.
- Zero-diff: release resources, keep tracking ids, hide invalid actions.
- Never treat summary report as code apply.

**Verify:**

```bash
pnpm --filter @piwin/host-runtime exec vitest run subagent-orchestrator subagent-async-tool subagent-run-tool subagent-parent-settlement subagent-result-projection subagent-result-apply
```

### 8. P1 · Persist explicit mode switches and step actors

**Area:** `packages/contracts/src/run/plan-execution.ts`, Host plan commands / prompt context / coordinator, Desktop execute gate

**Do:**
- Keep originally requested mode; `execution.mode` is the effective mode.
- Record step actor + related run/child ids.
- Bind plan-only selectors to stable mode values, `planId`, and `expectedRevision`.
- Direct UI choice and explicit user text share one persistence path. Do not infer mode from free-form questionnaire prose.
- Before switch: settle in-flight children and unresolved candidates. Stale requests cannot overwrite newer state.
- Recovery emits instructions from the latest effective mode and unfinished steps only.

**Verify:**

```bash
pnpm --filter @piwin/host-runtime exec vitest run plan-execution-flow plan-commands prompt-plan-context plan-execution-intent plan-execution-coordinator
# plus Desktop plan execution gate tests if touched
```

Cases: subagent→inline switch, 429 interrupt, model swap continue, restart, legacy plan, stale card. After switch, no auto re-delegation unless the user changes mode again.

### 9. P2 · Fail model misconfiguration before spawn and collapse useless retries

**Area:** contracts error codes + `host-runtime-subagent-tasks` / start / sync entry

**Do:**
- Stable unavailable error codes and recovery hints.
- Reuse existing resolve paths; distinguish freehand readonly, role-bound, explicit, and parent models.
- Fail before child session creation and writer-slot acquire.
- Within one parent run, coalesce concurrent preflights by model/route/config version.
- Deterministic failure returns non-retry-as-is + optional actions. Config/auth changes invalidate the cache immediately.
- Keep declared role fallback `main|none`. Do not silently remap broken explicit bindings.
- Provider 429 is a separate transient class.

**Verify:**

```bash
pnpm --filter @piwin/host-runtime exec vitest run host-runtime.test.ts subagent-start-tool subagent-profile-resolver
pnpm --filter @piwin/contracts test
```

Acceptance: three concurrent starts + one retry create no orphan child sessions or leaked slots; fixing config allows a later start.

### 10. P1 · Unify Desktop / CLI / remote delivery presentation

**Depends on:** 7

**Area:** `packages/host-client`, `packages/host-server`, Desktop subagent UI, CLI TUI

**Do:**
- Shared projection shows task outcome and real delivery state.
- `summary merged` → user-facing “reported”; “applied” only after confirmed write; verification is separate.
- Keep old event names for compatibility.
- Blocked + zero change shows reason and hides invalid actions.
- Run-complete counters must not be labeled business success counts.

**Verify:**

```bash
pnpm --filter @piwin/host-client test
pnpm --filter @piwin/host-server test
pnpm --filter @piwin/desktop exec vitest run subagent
pnpm --filter @piwin/cli exec vitest run subagent
```

Replay one fixture across Desktop and CLI, reconnect, and legacy records. Cover narrow layout and long reasons.

### 11. Joint acceptance, compatibility, rollback, docs

**Depends on:** 6, 8, 9, 10

**Do:**
- End-to-end temporary-repo scenario covering the original failure class:
  uncommitted SDK-like files → independent writer → review apply → next writer sees prior apply → concurrent user edit conflict → cancel → restart → duplicate apply → mode switch → model unavailable.
- Also run auto-integrate and clean-repo controls.
- Assert parent HEAD, real index, user edits, undo scope, and ref recycle.
- Cover SDK and RPC adapter paths.
- Update `docs/architecture.md`, ADR 0030, 0046, 0025, and operator notes.
- Rollback affects only new tasks; keep old candidates and true historical S0. If a baseline cannot be recognized, stop apply and surface recovery.

**Verify:**

```bash
pnpm typecheck
pnpm --filter @piwin/git test
pnpm --filter @piwin/contracts test
pnpm --filter @piwin/host-runtime test
pnpm --filter @piwin/host-client test
pnpm --filter @piwin/host-server test
pnpm test
git diff --check
```

Also check production source files stay under the 1000-line hard cap.

**Ship blockers:** any user edit overwritten; blocked treated as success; replayed apply double-writes.

## Cloud agent execution brief

1. Branch from latest `origin/main` after this plan lands. Do not mix with unrelated dirty trees.
2. Prefer one feature branch, e.g. `feat/subagent-workspace-baseline`.
3. Implement P0 first (`1–4`, then `6`) before UI polish. Snapshot + apply must land together before flipping defaults.
4. Keep commits small by concern: contracts, git, host-runtime wiring, plan recovery, model preflight, presentation, docs.
5. Never claim done without the verification commands above in that environment.
6. If a step needs a product choice beyond this document, stop and ask; do not invent scope.
7. Do not commit secrets, `node_modules`, media binaries, or live user session data.
8. Final PR description must include: scenario matrix results, remaining risks, and whether the new baseline default is on or still flagged.

## Key code anchors (current tree)

- Writer baseline from HEAD: `packages/host-runtime/src/subagent-workspace-service.ts` (~375–405)
- Tester already snapshots dirty parent: same file `acquireSnapshotWorktree`
- Apply copies parent index: `packages/git/src/worktree-integration.ts` `applyChildPatchToParent`
- Freeze against lease base: `packages/host-runtime/src/subagent-result-freeze.ts`, `packages/git/src/turn-changes/git-snapshot.ts`
- Wait text projection: `packages/host-runtime/src/host-runtime-subagent-start.ts` `formatWaitToolResult`
- Sidekick first-line contract (prompt only): `packages/contracts/src/subagent/orchestration-scheme-fusion.ts`
- Freehand model hard fail: `packages/host-runtime/src/host-runtime-subagent-tasks.ts` (~487–506)
- Plan mode prompt hint: `packages/host-runtime/src/commands/agent-prompt-context.ts`

## Original SessionPlan metadata

- title: piwin 子代理改造计划｜工作区一致性、增量写回与中断恢复
- independentSteps: 2, 3, 5, 8, 9
- source: writing-plans skill
- local plan id session: `session-mxjzwyh7-3rqw7sn4`
