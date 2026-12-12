# ADR 0030: Safe Parallel Subagent Execution

**Status:** Accepted
**Date:** 2026-08-03 (renumbered 2026-08-04)
**Supersedes:** None
**Related:** ADR 0012 (RPC worker isolation), ADR 0024 (run modes and sandbox)
**Implementation:** [`runtime-refactor.md`](../specs/runtime-refactor.md), Phases 2 and 3

**Implementation status (2026-08-05):** Implemented. Plan, model-tool, Desktop,
and CLI batch entry points share the production `SubagentOrchestrator`; Run
identity, dirty-base consent, worktree integration, and worker isolation are
enforced by Host-owned services.

**Delivery / integrate update (2026-08-30, `feat/subagent-delivery-review`):**
Ordinary admitted write subtasks default to `deliveryIntent=integrate` with
`applyPolicy=auto` when `ACTIVATE_NEW_INTEGRATE_DEFAULT` is true. Readonly
tasks stay `report`. `retainWorktree` only keeps the execution copy after
integrate; it does **not** skip integrate. Child result freeze (S0→S1) is
against the worktree lease `baseCommit`, not parent `HEAD`. Parent apply uses
the bounded turn-change file writer (`applyTreeDiffToWorkspace`); Git
three-way calculation may still use a temporary index / `git apply --cached`,
but that is not the parent working-tree write path. Host advertises
`subagentDeliveryV1`, `subagentResultReviewV1`, and `turnChangeUndoV1` as
true. See also
[`2026-08-30-subagent-delivery-review-adjustment.md`](../specs/2026-08-30-subagent-delivery-review-adjustment.md).

**Async delegation update (2026-09-13, `feat/async-subagents`):** Model-facing
in-turn concurrency now exposes `piwin_subagent_start` (one task, returns after
durable manifest + queued invocation acceptance), `piwin_subagent_wait`, and
`piwin_subagent_cancel` (1–8 `runIds`, order-preserving dedupe). `piwin_subagent_run`
remains the synchronous spawn+merge convenience path. Wait and cancel are
**control tools**, not invocation topology nodes. Scheme admission stays held
for the full child lifetime, including after start returns. `waitPolicy` stays
`'await-all'`; there is no `any` / `minCompleted` / Settings fire-and-continue.
When the parent turn ends without an explicit wait, Host runs at most one
settlement continuation: child admission stays closed, no fake user row, parent
phase `waiting-subagents` with `joining-descendants` then
`synthesizing-reports` (token events do not overwrite that phase; permission
still can). Fail/cancel/pause/replace of the parent cancels descendants and
skips continuation. See
[`2026-09-12-model-facing-async-subagents.md`](../plans/2026-09-12-model-facing-async-subagents.md)
and ADR 0046 async presentation update.

**Reviewed delivery slice (2026-09-13, `codex/subagent-review-loop`):** Model-facing
async control is complete. This slice adds reviewed, model-driven candidate
delivery on that surface: exact `resultRef` handoff, scoped reviewer tools,
structured review records, review-bound continuation/apply, and post-apply
verification. Generic manual candidate adopt and result-review commands stay
intact. See
[`2026-09-13-model-facing-subagent-review-loop.md`](../plans/2026-09-13-model-facing-subagent-review-loop.md).

**Worktree GC (2026-09-17):** Leftover worktrees are a Host concern, not a
skill. `executing-plans` never sees failed/cancelled/paused/crashed copies.
Host inventories leases plus `~/.piwin/worktrees`, and only deletes through
`git worktree remove` when the child has ended, is not pending/conflicted,
was not user-retained, has no unfrozen snapshot, is not referenced by an
active pause checkpoint, and is inside product storage. Startup auto-GC also
requires 7 days of age; the Tasks panel cleanup button keeps the other
guards and only skips the 7-day wait (plus a 2-minute in-flight grace).
Orphans (disk copy, no lease) may be deleted under those path/age/lock
guards. Commands: `subagent/worktree-gc-preview`, `subagent/worktree-gc`.

**Writer slot and Git-object results (2026-09-24,
`plan/2026-09-23-subagent-writer-slot-pool`):** Writes are already serialized
per project, so each write task no longer gets its own checkout. One shared
slot per project (`~/.piwin/worktrees/<repoKey>/slot-0`, branch
`piwin/subagent/slot-0`) is reset in place between tasks with
`reset --hard` → `clean -ffdx` (dependency directories preserved) →
`checkout -B`; an unusable or `dirty` slot is rebuilt, and a rebuild failure
fails the task rather than opening a second copy. Dependencies are re-installed
only when their fingerprint changes (package manager + lockfile +
workspace manifest + registry config + `patches/` + `packageManager`), and a
child that symlinks its `node_modules` outside the workspace is reported in the
result `verification` instead of being treated as verified. The Host resolves
its own PATH once from the user's login shell, because a packaged Host does not
inherit one and `spawn pnpm` was failing for every child.

A settled child is now also frozen as Git objects: a tree written from an
alternate index, committed on top of the lease `baseCommit`, reachable from
`refs/piwin/results/<resultId>`. That tree — not the live copy — is what
integration reads (`git diff <base> <tree>` then the recorded-format
`apply --3way` + `applyTreeDiffToWorkspace` write path, unchanged), so the
integrated version is the reviewed one and can be released or reset before the
decision. The CAS snapshot stays for the Desktop per-file diff only. Both
readers are compared by tree OID, not patch bytes. `SubagentCopyState` gains
`released` (copy returned to the slot, frozen data still available — not
`removed`/`missing`), and a continuation re-checks the child's frozen tree out
of the slot against the *predecessor's* base commit via
`SubagentTaskSpec.continuationRestore`. GC never reclaims `slot-*`, and
discarding a result deletes its result ref.

The Desktop no longer offers to open a slot as a project (the branch chip's
occupied-worktree navigation skips it): a slot is reset in place between tasks
and may be in use. Slot identity is shared with the Desktop through
`@piwin/contracts`. Deliberately not done: releasing the project write lock
before integration.
Write serialization is this ADR's subject and releasing early would let a new
task capture a base that predates the in-flight integration. Known gap left
open: the parent write path still writes `0644` regular files, so an executable
bit or symlink created by a child is not preserved on apply (see the plan's
"发现、未修的问题").

**Worktree lifecycle fixes (2026-09-23):** `integrationStatus='retained'` now
counts as *pending a decision* only for a **completed** candidate; a
failed/cancelled copy retained for inspection is an ordinary leftover and is
reclaimed under the guards above. "User-retained" means `retainWorktree=true`
only. The integration coordinator's `dispose` no longer deletes worktrees: a
copy still queued or mid-integrate at shutdown may hold the only copy of
unfrozen work, so it is left to startup reconciliation and this GC.
Continuations no longer force `retainWorktree`. The Reviewed Delivery worker's
`deliveryIntent='candidate'` / `applyPolicy='explicit'` are Host-forced
(`resolveSchemeDeliveryLock`), not left to the model — an omitted field
defaults to integrate + auto and would apply before review.

**Reviewed delivery shipped (2026-09-13):** The builtin scheme `reviewed-delivery`
is the first-party loop. Parent tools are `piwin_subagent_start` (worker
`deliveryIntent='candidate'`, `applyPolicy='explicit'`, worktree, retain
worktree; reviewer `reviewOf` one frozen result), `piwin_subagent_wait` (exact
`resultRef` / `childChanges` / structured `reviewRef`),
`piwin_subagent_review_submit`, `piwin_subagent_continue` (same child, at most
two repairs), `piwin_subagent_result_apply` (exact version + exact durable
`approved` only; v1 cannot apply after v2), and
`piwin_subagent_verification_submit`. Reviewer prose never authorizes apply.
Verification is not review: `Delivered` requires a durable `passed` verification
record on the applied chain. `piwin_subagent_run` wait/merge is unchanged.
One writer: apply still goes through the existing integration coordinator and
workspace write gate (ADR 0069).

**Fusion scheme (2026-09-18):** Builtin `fusion` is an orchestration scheme, not
a second Orchestrator and not an in-process dual Pi loop. Parent/composer is
Lead; the only child role is `sidekick` on a persistent CLI-subagent lane
(independent child transcript + retained worktree). Host never copies the
parent transcript into the child; seed/continuation is a brief envelope
(`you cannot see the parent conversation`). Wait returns Result
(`summaryPreview` / reportContract). Pairing is sticky; compact-time sidekick
upgrade is out of scope. Host forces `deliveryIntent='candidate'`,
`applyPolicy='explicit'`, `maxConcurrency: 1`, and strips `delegate`
(`retainWorktree=true` was dropped 2026-09-23: it made every sidekick copy
immune to GC). Lane reuse uses `continuationSessionId` without the
reviewed-delivery continue/review binding, and only while the lane's last
candidate is unapplied (retained / conflict / failed); after an apply the
worktree's base predates the parent, so the next brief starts a fresh lane. Metric is price-per-task; no cost
dashboard in this change. Spec: [`orchestration-scheme.md`](../specs/orchestration-scheme.md) §9.2.

**Fusion Lead review and resume (2026-09-24):** Reviewer prose still never
authorizes apply, but a durable review no longer has to come from a reviewer
child. `SubagentTaskSpec.reviewAuthority` (Host-only) names who may write the
approving review; Fusion sets `lead`, everything else keeps the independent
reviewer. The parent's `piwin_subagent_review_submit` writes an
`authority: 'lead'` record on the candidate task, and apply keeps every exact
version / stale review / superseded check. Wait now prints the exact
`result={…}` / `reviewRef={…}` in its text (the model never sees `details`).
Pause checkpoints carry the paused run's `turnPolicy` (scheme id, disabled
delegation), so a resumed turn keeps its scheme instead of running freehand.
Spec: [`orchestration-scheme-fusion.zh.md`](../specs/orchestration-scheme-fusion.zh.md) §4.1–4.2.

**Auto defaults revised (2026-10-13, product-owner direction):** Builtin
`auto` includes only `scout` and `sidekick`. The Lead reviews and verifies
changes itself. Reviewer and tester are not default members or automatic steps;
the user decides whether to add them. Auto sidekick no longer carries
`leadReviewLimit`, so candidate size never forces an independent reviewer.
Exact-result approval and explicit apply remain mandatory. Optional member
recipes preserve reviewer inheritance and detached tester semantics only for
user-added members; existing saved member lists remain user-owned. L0, L1 and
L2 no longer direct automatic review/test delegation. Other schemes and the
generic Host review-limit enforcement are unchanged.

**Historical Auto implementation (2026-09-30; defaults superseded above):**
Initially `auto` composed `scout`, `sidekick` and `reviewer`, resolving their
model / profile / contract from Ultra Code, Fusion and Reviewed Delivery via
`inheritFrom` (one level, after the target's Settings overlay). Host-enforced
delivery is no longer keyed by scheme id: builtin members carry
`OrchestrationMemberBehavior` (`lane: 'persistent'`, `deliveryLock`,
`leadReviewLimit`, `detached`), read only from builtin recipes at resolve —
Settings and config files cannot set it. A sidekick candidate over
`leadReviewLimit` (default 5 files / 300 changed lines) is refused for Lead
review and needs an independent reviewer. The `tester` is *detached*: started
without a parent run link (so parent settlement, cancel and run replacement do
not reach it), on a worktree cut from a snapshot of the parent workspace
(uncommitted and untracked files included, user index untouched) that takes no
write lock or writer slot; its copy is discarded once its report is captured.
The report is delivered by the next prompt preparation or, if the session is
idle, a Host continuation turn. At most one detached tester per session;
`piwin_subagent_wait` on it is refused. Scheme preambles are sent in full once
per session (reset by compaction or runtime dispose) and as a one-line reminder
afterwards; per-role loops load through `piwin_scheme_playbook`. Spec:
[`orchestration-scheme-auto.zh.md`](../specs/orchestration-scheme-auto.zh.md).

**Write exclusivity (2026-09-18):** Concurrent worktree **writes** are forbidden.
The scheduler admits at most one running `isolationOverride=worktree` task.
`SubagentWorkspaceService` holds a per-parent-project worktree lease until
`release`. Readonly explore/review may still run in parallel under
`maxConcurrency`. Plan-driven write slices default to
`deliveryIntent=candidate` and `applyPolicy=explicit` (`retainWorktree=true`
dropped 2026-09-23 so applied slices stay reclaimable).
`independentSteps` means isolatable child sessions, not parallel writers.
Writes stay single-threaded; additional agents contribute intelligence
rather than concurrent write actions.

### Workspace baseline and live-disk application (2026-12-12)

A writer based only on parent HEAD cannot see an unstaged SDK or a new
untracked module. Copying the parent's index before applying also ignores the
current disk version of a partially staged file. These are two sides of the
same boundary: use a private S0 snapshot of the authorized checkout at writer
admission and a fresh scoped disk snapshot P before applying.

The lease's `baseCommit` is the actual S0 throughout freeze, review, recovery
and continuation. `parentHeadCommit` records parent branch-tip identity
separately and identifies the new format. Existing records keep their original
semantics; never freshen an old S0 from recovery-time HEAD. At apply, compare
S0→S1 only, resolve against live P using a temporary index and send only P→M
to the bounded writer. Validate all writes before the first mutation. A failed
prepare retains the candidate; an interrupted write does not imply success.
No changes to the user branch or staging area are required. A genuinely new
writer snapshots again after the preceding apply.

## Context

piwin supports subagent-driven plan execution where independent steps run in
isolated child sessions. The initial implementation was sequential: one child
at a time, merged before the next step. Users with long plans (4+ independent
steps) want parallel execution to reduce wall-clock time.

Parallel subagent execution introduces safety risks:

1. **File conflicts**: multiple children writing to the same file.
2. **Process isolation**: stock Pi RPC cannot register piwin custom tools.
3. **Dirty base**: parallel writes on a dirty parent branch lose changes.
4. **Failure cascades**: a failed child's dependents must not run with
   missing input.
5. **Integration ordering**: concurrent `git checkout` or `git apply` can
   corrupt the parent branch.

## Decision

### One Host-owned orchestrator

All batch invocation surfaces (model tool, plan execution, Desktop controls)
call one `SubagentOrchestrator`. The orchestrator owns batch scheduling and
failure policy only; it does not own Pi process code, session transitions, or
Git operations.

### Separation of concerns

| Service | Owns |
|---------|------|
| `SubagentOrchestrator` | Multi-task scheduling, bounded concurrency, failure/cancel policy |
| `SubagentLifecycleService` | One-child spawn/seed/cancel/complete/summary transitions |
| `SubagentCapabilityResolver` | Profile → tool/skill resolution |
| `SubagentTaskRunner` | Pi session/process execution (worker backend) |
| `SubagentWorkspaceService` | Readonly/worktree lease allocation |
| `SubagentIntegrationPort` | Serialized three-way code integration |
| `@piwin/git` | Git primitives (worktree create/remove/diff/apply) |

`RunRegistry` is the only Run lifecycle and terminal authority. Scheduler
state, durable manifests, and UI snapshots are projections rather than
competing state machines.

### Bounded concurrency

Default max concurrency: **4** = subagent parallel ceiling (`subagents.maxConcurrency`).
The worker process pool is `N + 1` (one foreground reserve), clamped to
`ABSOLUTE_MAX_RESIDENT_RUNTIMES` (8). CPU core count no longer participates in
the cap. Hard task cap per batch remains **8**. Configurable in Settings →
Sub-agent profiles (`PiwinConfig.subagents`). `processIsolation` is unchanged:
parallelism above one still requires a real isolated worker backend.

**Admission clarification (2026-10-11, product owner):** limits bound active
subtasks, never the cumulative number started during a parent turn. Under an
active orchestration scheme, model-facing start/run/continue calls wait at
`min(maxConcurrency, maxTasksPerRun)` active reservations. Each reservation is
released on completion, failure, cancellation, or failed preparation/acceptance.
A completed or failed child does not consume a slot while its retained session,
result, or worktree remains available. Historical `startedCount` is diagnostic
only. `maxTasksPerRun` still bounds the size of one multi-task batch request;
it is not a lifetime quota across sequential dispatches in the same turn.

Regression coverage includes more than eight sequential children alongside a
still-running child, every terminal execution status, failed durable acceptance,
and a ninth concurrent acquire waiting until one of eight slots is released.

### Process isolation

Parallel runs require the **piwin-owned SDK worker** (ADR 0012), not stock Pi
RPC. The worker runs as a child process with JSONL IPC, maps Pi-native events
to normalized `AgentEvent` before emission, and preserves piwin permission,
MCP, model, session, and event boundaries.

The structured scheduler lands before the isolated runner. Until the backend
reports `processIsolation=true`, the production orchestrator clamps effective
concurrency to one and reports that degradation honestly. It does not run an
unisolated batch in parallel merely because `maxConcurrency > 1` was requested.

Isolation is a backend capability, not a caller preference. Batch requests do
not carry a `processPolicy` switch.

`PIWIN_RPC_STOCK=1` is not an acceptable product backend for isolated
subagents because stock Pi RPC cannot register piwin custom tools.

### Worktree-only parallel writes

Parallel write tasks use one worktree per child. Integration uses three-way
prepare on a temporary parent index, then a bounded working-tree write (not
`git checkout <branch> -- <paths>`, and not `git apply` as the parent write).

Subagent worktree checkouts live under the product config root
`<piwinRoot>/worktrees/<repository-key>/`, rather than inside the parent
checkout. Change capture and three-way calculation use temporary Git indexes;
integration must preserve both the child index and the user's parent index.
Applied changes appear as ordinary unstaged parent working-tree changes.

### Delivery intent and default integrate (2026-08-30)

Host resolves `SubagentDeliveryIntent` once per admission
(`report` | `integrate` | `candidate`) via `resolveSubagentDeliveryPolicy`.
Unspecified intent: readonly isolation → `report`; admitted worktree write →
`integrate`. With the integrate default activated, new non-legacy integrate
tasks receive `applyPolicy=auto`. Explicit legacy `none`/`explicit` stay
manual (`legacyManual`). Orchestrator integrate gate is
`applyPolicy === 'auto'` and intent is neither `candidate` nor `report`;
`retainWorktree` is not part of that gate.

The original hard-reject rule for dirty parent working trees is superseded by
[ADR 0031](./0031-dirty-base-parallel-write-consent.md). The current rule is
to ask the user before acquiring a worktree lease for a write-capable parallel
task. The safe persisted default is `ask`; an explicit one-run continue choice
is recorded in the Run diagnostic trail, while the Host never commits or
stashes automatically. Worktree isolation, serialized integration, and
conflict retention remain mandatory regardless of the dirty-base decision.

### Conflict retention

A failed or conflicted child worktree is **retained** for inspection. Cleanup
is never allowed to discard unintegrated changes. The batch status becomes
`needs-integration` when integration conflicts are detected.

The owning batch Run terminates as `failed` with stable terminal code
`integration-required`; `needs-integration` is the product projection, not a
second Run terminal state.

Settled worktree children freeze S0/S1 against `lease.baseCommit` into Host
turn-change storage when `turnChangeRuntime` is present. Automatic integrate
still serializes per repository and waits on the workspace write gate
(exclusive, queued) when that runtime exists. See [ADR 0069](./0069-workspace-write-gate.md).

### No automatic retry

Failed write children are never automatically resumed. Retry creates a new
task/child id from the same base.

### Three orthogonal state axes

Execution completion, parent-summary merge, and code integration are separate
state axes. `done` must never imply that a code change was integrated.

| Axis | States |
|------|--------|
| Execution | queued, running, completed, failed, cancelled |
| Summary | not-requested, pending, merged, failed |
| Integration | not-requested, pending, applied, conflict, failed, retained |

### Event correlation

Every batch event carries a stable `runId` and `taskId`. Child stream events
retain `parentSessionId` and `childSessionId`.

### Skills are guidance, not security boundaries

The `subagent-driven-development` skill teaches the model how to use profiles
and parallel groups. The host enforces capability gating, isolation, and
integration — not the skill.

### Settings-backed configuration

`PiwinConfig.subagents` is the only user configuration source. Profile model
fields reference existing provider/model entries; the parallel runner never
defines or copies provider/model catalogs.

**Freehand read-only model (2026-09-24):** `subagents.freehandReadonlyModel?`
references an already configured chat model; absent preserves parent-model
inheritance. Only model-initiated `piwin_subagent_run/start` without an active
scheme may use it. Selection follows explicit call model > profile pin > freehand
read-only default > parent. Effective isolation must be readonly, with writer
profile intent or known coder/implementer role excluded; a role never grants
write access. An unavailable selected model fails before child allocation,
not silently to the parent model. Scheme spawns, plan/programmatic batches,
continuations and independent `code_search` keep their prior routing. Settings
updates affect only future children.

## Design references

- Pi official extension (design reference, not runtime dependency)
- Pi native-subagent PR (design reference)
- Claude worktrees (design reference)
- Codex subagents (design reference)

## Consequences

- Parallel subagent execution is safe by default: readonly tasks share the
  parent cwd; write tasks get isolated worktrees with serialized integration.
- The piwin-owned SDK worker is the only product isolation path.
- Failed/conflicted worktrees are retained for inspection; Host GC later reclaims copies that are ended, unreferenced, and (for auto) older than 7 days.
- The orchestrator is the single scheduling authority; plan code and the model
  tool never call `Promise.all` directly for subagent dispatch.
- Ordinary new write delegations integrate automatically into the parent
  workspace before the parent model continues; users review the parent turn,
  not each child apply bar.
- Parent undo/redo of recorded turn changes is Host-owned
  (`turn-changes/undo|redo` when `turnChangeRuntime` exists; CLI
  `piwin turn undo|redo <changeSetId> --expected-version <n>`).
- Result-review command surfaces such as `subagent/request-resolution`,
  candidate mutex adopt UI, and full result pagination/diff Host APIs are
  **not** claimed complete by this ADR update; they remain follow-ups under
  the delivery-review spec.

## Addendum 2026-10-01: lifecycle gaps found in a long delegation session

Detail and rationale: `docs/specs/2026-10-01-subagent-worktree-lifecycle.md`.

- A write child's base and apply target follow the lead's checkout, selected by
  a `baseBranch` name (never a path) or the parent session's working directory.
  `parentRepoPath` stays the repository identity; the lease gains `targetPath`.
- A result whose frozen tree equals its base settles immediately (`noChanges`).
- A result left undecided for 7 days is discarded at Host startup, aged by its
  snapshot commit time, before the worktree GC runs.
- The GC preview lists, read-only, worktrees outside its storage root.
- Startup reconciliation no longer rewrites records that already agree, so age
  clocks survive restarts.
- Orphaned `piwin/subagent/slot-*` branches are pruned on slot acquire.
- The lead has `piwin_subagent_result_discard` for a candidate it will not
  apply: owner-only, exact revision, refused for running/applied/applying
  results, a no-op when nothing is pending.

## Addendum 2026-10-24: bounded durable Job history

`{PIWIN_ROOT}/jobs/records.json` exists for host-start reconciliation, but it
kept every terminal JobRecord forever and was re-serialized in full on each
Job change. Retention now lives in `@piwin/process` (`job-record-retention.ts`):

- Non-terminal records (`starting`/`running`/`ready`/`stopping`) are never
  pruned, so a restart can still mark them `interrupted`.
- Terminal records keep the newest 500; beyond the newest 64 (the registry's
  resident terminal cap), those ended more than 7 days ago are dropped.
- Pruning runs when the store loads and whenever a terminal record is saved;
  a load that prunes rewrites the file right away.
- The file is written as compact JSON (machine-only).

Visible history is unaffected: `job/list`, `job/get` and log reads serve the
registry's in-memory entries, which never exceed what the store retains.
