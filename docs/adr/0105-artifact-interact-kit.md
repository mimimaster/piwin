# ADR 0105: Artifact interactive kit — concept labs, micro-quizzes, and X-Ray arcs

- **Status**: Accepted
- **Date**: 2026-12-02
- **Scope**: `@piwin/contracts`, `@piwin/artifact`, `crates/artifact-webview`, `apps/desktop`
- **Consults**: ADR 0088 (kit v1), ADR 0093 (viz kit)
- **Prototypes**: `docs/plans/artifact-rich-prototypes.html` (owner selected #2, #3, #4)

## Context

`kit.js` (charts + icons) and `viz.js` (CS 408 step-through figures) cover data
charts and algorithm walkthroughs, and both already sit near their 32 KB raw
budgets (~31.3 KB and ~31.7 KB). General Q&A and learning prompts still relied
on hand-written inline JS for three recurring interactive patterns:

1. Parameter sandboxes ("concept labs") where dragging sliders updates derived
   KPIs and a live dot-grid, bar, or curve visualization.
2. Inline active-recall micro-quizzes with per-option misconception feedback
   and a progressive blurred hint ladder.
3. Weighted token/segment arc inspectors ("X-Ray") for attention, coreference,
   regex/SQL/packet/code dependency visualization.

## Decision

1. **Markup.** Three declarative figure attributes holding
   `<script type="application/json">` plus `<figcaption>`:
   - `<figure data-piwin-lab>` (`presets`, `sliders`, `compute`, `kpis`,
     `view` of `dots | bars | curve`, optional `ask`).
   - `<figure data-piwin-quiz>` (`question`, optional `options` with per-option
     `feedback` and `correct`, optional progressive `hints`, optional `ask`).
   - `<figure data-piwin-xray>` (`tokens`, `links`, optional `views` pill
     switcher, `selected`, `note`, optional `ask`).
2. **Safe expression evaluator (zero `eval`).** `data-piwin-lab` evaluates
   `compute`, KPI, and view expressions with a bounded recursive-descent
   arithmetic parser (`+ - * / ^ ( )`, constants `pi e`, math functions
   `min max abs round floor ceil clamp sqrt log exp sin cos tan`). No `eval`,
   no `new Function`, no `fetch`, no `parent`/`top` access.
3. **Separate on-demand script.** `interact.js` (`/lib/v1/interact-1.0.0.js`,
   compiled into `crates/artifact-webview` like `kit.js` and `viz.js`) is
   injected only when the source uses `data-piwin-lab|quiz|xray` (and for v14
   stream previews). Its zero-specificity CSS uses only `--piwin-artifact-*`
   tokens and rides the kit stylesheet only when `interact` is loaded.
4. **Follow-up bridge.** Optional `ask` chips reuse the existing allowlisted
   `composer/propose-text` action (draft only, never auto-send) with safe
   `{var}` interpolation.
5. **Prompt & capability.** `formatArtifactProtocol()` adds one short pointer
   in the existing Built-in Kits line; full field syntax lives in
   `artifact_instructions`. `ARTIFACT_KIT_VERSION` stays 1; older shells fall
   back cleanly to `<figcaption>`.

## Consequences

- Budget: `interact.js` ≤ 32 KB raw (verified by test).
- `kit.js` and `viz.js` remain untouched and within their 32 KB budgets.
- Every `data-piwin-lab|quiz|xray` fence routes to the sandbox renderer via
  `usesArtifactKit`.
