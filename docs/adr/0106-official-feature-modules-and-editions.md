# ADR 0106: Official Feature Modules and Shared-Kernel Editions

## Status

Accepted (2026-12-01), amended 2026-12-15: Browser is Core and optional modules are restorable in Standard.

## Context

piwin evolved from a focused Pi-based coding agent shell into a broad workbench spanning coding, multi-agent orchestration, mobile/relay remote access, Apple Health summaries, FSRS flashcards and study spaces, local knowledge bases/notes/wiki, image/video generation and media library, embedded Chromium browser workbench, desktop pets and theme packs, scheduled automation, and third-party external agent CLIs.

Shipping every optional capability in one always-on surface creates three concrete problems:

1. **Product focus**: Users installing piwin as a coding agent face navigation, settings, and subpages unrelated to software engineering.
2. **Agent complexity**: Optional tools, toolbox families, bundled skills, bundled extensions, and prompt fragments expand the model-visible tool/instruction surface even when unused.
3. **Maintenance and distribution**: Shipping a clean public release alongside an internal full-featured build must not fork the codebase or scatter `if (isLite)` checks across business logic.

At the same time, **advanced multi-agent orchestration** (Fusion, orchestration schemes, subagent worktrees, review/apply/undo) and **remote access** (mobile pairing, content-blind relay, remote sessions, device transport) are core piwin differentiators and remain permanently in Core.

## Decision

### 1. One shared kernel, two install manifests (no edition branching in domain logic)

- Maintain a single codebase and Host kernel.
- Define two official install manifests:
  - **`standard`** (public default): installs Core, including the native Browser; zero optional modules preinstalled.
  - **`full`**: installs Core plus all 7 official optional modules preinstalled, preserving each feature's existing configuration flags.
- Install manifests only determine which official modules are bundled/installed initially. Domain code MUST check effective module state (`installed && compatible && enabled && dependencies satisfied`), never `edition === 'standard' | 'full'`.

### 2. Core vs. 7 Official Optional Modules

**Core (always present, non-removable):**
- Projects, sessions, history, lineage, search, export, cold storage
- Model providers, protocols, OAuth, usage ledger
- Coding tools: file read/write/edit, shell, `code_search`, git diff, turn-change undo
- Permission rule engine, workspace write gate, approval flows
- Markdown, HTML/SVG Artifact runtime & sandbox, image paste/drop & native multimodal input, historical attachment preview
- Embedded terminal / CLI TUI over Host protocol, local sidecar & Desktop/CLI shared Host
- Skills, MCP, Pi Extensions, general marketplace/extension management
- Web Search & Web Fetch (`@piwin/tools-web`)
- Native right-sidebar Browser: Host Chromium/Playwright session pool, Agent `browser_*` tools, and browser commands. Chromium's first-use setup stays lazy. The historical `browser` ID stays in v1 state for older clients but is no longer installable, disableable, or removable as a module.
- Plan workflow, subagents, **Fusion & advanced multi-agent orchestration**, review loop, worktree isolation
- **Mobile pairing, relay, remote sessions, device transport**
- Basic appearance (light/dark/system, base tokens) and core settings

**Official Optional Modules (7 installable stable IDs):**
1. `health` — Health summaries, digest schedule, `health_read_context`, health commands & settings (device pairing/transport stays in Core)
2. `study` — Flashcards, FSRS study rounds, `generate-flashcards` bundled skill, and study UI & CLI. Study Space remains a separately installed marketplace extension.
3. `knowledge` — Knowledge bases, notes, DocCards, folder RAG, LLM Wiki (`llm-wiki` skill & bundled extension), knowledge workspace & CLI
4. `creative` — `image_gen`, `video_gen`, `imagegen`/`videogen` bundled skills, generation settings, media library workspace (media vault, paste/drop, native image input, and Artifact rendering stay in Core)
5. `personalization` — Desktop pets (`@piwin/pet`, `pet/state` push, pet overlay) and installable theme packs (`@piwin/theme` extra packs; base appearance stays in Core)
6. `automation` — Cron jobs, event hooks, session todo automation & management UI (shared `Job`/`Run` controller and subagent orchestration stay in Core)
7. `agent-backends` — Third-party external Agent CLI discovery, PTY/ACP bindings, and backend configuration (Pi SDK/RPC dual mode and general extension activation stay in Core; retired `agents/set-enabled` remains retired per ADR 0082)

### 3. Unified resolution, lifecycle, and restart-to-apply

- `packages/contracts` defines the module catalog, module IDs, install/compatibility/effective status, pending-restart state, and Host query/mutation commands.
- `packages/host-runtime` is the single authority that resolves the effective module set on startup, gates services/timers/listeners, gates direct `HostCommand` handlers before side effects, gates tool/skill/extension/prompt compilation (both SDK and RPC), and projects availability to `HostStatusData` and `RemoteCapabilitySummary`.
- Toggling, installing, or uninstalling an official module takes effect on the next Host restart (`restartRequired: true`). In-flight runs, active orchestration, and remote sessions are never interrupted or auto-restarted.
- Uninstalling or disabling a module never deletes user data (notes, flashcards, health summaries, media library files, cron schedules, historical transcripts).

### 4. Lossless upgrade for existing installations

- Before migrating a legacy `~/.piwin/config.json` without a `modules` section, Host creates a timestamped backup.
- Fresh installations initialize enabled state from the distribution's preinstall manifest. A previous Standard profile or obsolete Browser package cannot disable or replace Core Browser. Existing optional preferences and user data remain in place.
- Existing installations upgrading from pre-module versions preserve prior feature availability and respect explicit legacy opt-outs (e.g. `flashcards.enabled === false`, `automation.enabled === false`), never silently auto-downloading missing module packages.

### 5. Official module packages (v1 scope)

- v1 supports offline installation/uninstallation of verified official module packages (manifest schema, compatibility check, signature & SHA-256 digest verification, safe extraction, atomic swap with rollback).
- Both editions ship the same first-party, signed Desktop renderer, including deferred UI for optional features. No renderer ever imports executable UI from a module payload or a remote Host. The connected Host's effective modules gate real workspaces, side panels, and settings pages.
- **Settings → Official Modules** is available in both editions; deep links to disabled features take users directly there. A local Desktop can choose an unpacked official module folder using the system picker. The selected row binds the expected module ID; Host verifies the target, signature and payload digest before swap and again before running installed code. A failed load stays inactive and can be repaired by reinstalling the signed package.
- Installing and toggling do not restart or copy the profile. Restart Host after current work completes to apply changes. Official release distribution is separate: a compatible, signed package must be supplied, not simulated by a placeholder download.
- Public third-party plugin stores, third-party UI SDKs, and hot-reloading are explicitly out of scope for v1.

## Consequences

- `HostStatusData.capabilities` reflects real effective module state instead of hardcoded `true` flags for `automation`, `flashcardStudy`, and `knowledgeBases`.
- Bundled skills and bundled extensions owned by optional modules are filtered at resource discovery time (not solely via `disabledIds`), ensuring zero prompt/tool leakage in `standard`.
- Packaging prunes the seven uninstalled Host module implementations and their exclusive assets from Standard. `playwright-core` and `@medv/finder` are Core dependencies in both editions. Desktop no longer replaces optional screens with blank stubs. Uninstalled feature services and tools are not active, and optional screens stay unmounted. See [edition and module guide](../guides/official-modules.md).
