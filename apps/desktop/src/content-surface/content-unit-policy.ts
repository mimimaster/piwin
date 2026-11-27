/**
 * Feature-flagged observation mode and background discard policy for recyclable
 * Desktop content units (Phase 3).
 *
 * Defaults to `'observe'`: evaluates the exact protection, hidden-duration,
 * footprint, and cooldown gates that `'active'` background discard enforces,
 * and records structured telemetry (applicability rate & skip reasons) without
 * destroying any live WebView.
 *
 * Rolling back from `'active'` to `'observe'` or `'off'` switches only the
 * policy mode; versioned checkpoints remain intact and readable.
 */
import type {
  ContentUnitCheckpoint,
  ContentUnitProtectionReason,
  ContentUnitTeardownOutcome,
  ContentUnitTeardownReceipt,
} from '@piwin/contracts';
import {
  getLastMemoryPressureBytes,
  MEMORY_PRESSURE_CRITICAL_BYTES,
} from '../notes/memory-pressure.js';
import {
  buildContentUnitCheckpoint,
  evaluateContentUnitProtection,
  type ContentUnitProtectionInput,
} from './content-unit-checkpoint.js';
import { readStoredTranscriptReadingPosition } from '../conversation/transcript-reading-storage.js';

export const CONTENT_SURFACE_POLICY_STORAGE_KEY = 'piwin.desktop.content-surface.policy.v1';
export const DEFAULT_POLICY_HIDDEN_DELAY_MS = 60_000;
export const DEFAULT_POLICY_COOLDOWN_MS = 10 * 60_000;
export const DEFAULT_POLICY_EVAL_INTERVAL_MS = 30_000;
export const DEFAULT_POLICY_MAX_FAILURES = 3;
const RECENT_DECISIONS_CAP = 20;

export type ContentSurfacePolicyMode = 'off' | 'observe' | 'active';

export type ContentUnitPolicySkipReason =
  | ContentUnitProtectionReason
  | 'mode-off'
  | 'mode-observe'
  | 'below-threshold'
  | 'hidden-too-short'
  | 'cooldown'
  | 'no-session'
  | 'no-partition'
  | 'checkpoint-failed'
  | 'release-failed'
  | 'circuit-open';

export type ContentUnitPolicyDecisionOutcome =
  | 'skip'
  | 'would-discard'
  | 'discarded'
  | 'denied';

export type ContentUnitPolicyDecision = {
  timestampMs: number;
  mode: ContentSurfacePolicyMode;
  sessionId: string | null;
  footprintBytes: number | null;
  hiddenMs: number;
  outcome: ContentUnitPolicyDecisionOutcome;
  reasons: readonly ContentUnitPolicySkipReason[];
  teardownOutcome?: ContentUnitTeardownOutcome;
};

export type ContentUnitPolicyTelemetry = {
  mode: ContentSurfacePolicyMode;
  effectiveMode: ContentSurfacePolicyMode;
  circuitOpen: boolean;
  consecutiveFailures: number;
  evaluations: number;
  wouldDiscardCount: number;
  executedDiscardCount: number;
  deniedCount: number;
  skippedByReason: Readonly<Record<string, number>>;
  lastDecision: ContentUnitPolicyDecision | null;
  recentDecisions: readonly ContentUnitPolicyDecision[];
};

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export function readContentSurfacePolicyMode(storage?: StorageLike): ContentSurfacePolicyMode {
  const resolved = storage ?? (typeof window === 'undefined' ? undefined : window.localStorage);
  if (!resolved) return 'observe';
  try {
    const raw = resolved.getItem(CONTENT_SURFACE_POLICY_STORAGE_KEY)?.trim().toLowerCase();
    if (raw === 'off' || raw === 'observe' || raw === 'active') {
      return raw;
    }
  } catch {
    // Default safely to observation mode if storage is unavailable.
  }
  return 'observe';
}

export function writeContentSurfacePolicyMode(
  mode: ContentSurfacePolicyMode,
  storage?: StorageLike,
): boolean {
  const resolved = storage ?? (typeof window === 'undefined' ? undefined : window.localStorage);
  if (!resolved) return false;
  try {
    resolved.setItem(CONTENT_SURFACE_POLICY_STORAGE_KEY, mode);
    return true;
  } catch {
    return false;
  }
}

export type ContentUnitPolicyExecuteDeps = {
  unitId: string;
  getGeneration: () => number;
  commitCheckpoint: (checkpoint: ContentUnitCheckpoint) => Promise<unknown>;
  release: (args: {
    generation: number;
    checkpointId: string;
    manual: false;
  }) => Promise<ContentUnitTeardownReceipt>;
};

export type ContentUnitPolicyDeps = {
  getMode?: () => ContentSurfacePolicyMode;
  getFootprintBytes?: () => number | null;
  getProtectionInput: () => ContentUnitProtectionInput;
  getSessionContext: () => {
    sessionId: string | null;
    partitionId: string | null;
    hostInstanceId: string | null;
  };
  isWindowHidden?: () => boolean;
  execute?: ContentUnitPolicyExecuteDeps;
  thresholdBytes?: number;
  hiddenDelayMs?: number;
  cooldownMs?: number;
  maxConsecutiveFailures?: number;
  now?: () => number;
};

export type ContentUnitPolicyController = {
  evaluate: () => Promise<ContentUnitPolicyDecision>;
  getTelemetry: () => ContentUnitPolicyTelemetry;
  resetCircuit: () => void;
  setHiddenState: (hidden: boolean, atMs?: number) => void;
};

export function createContentUnitPolicyController(
  deps: ContentUnitPolicyDeps,
): ContentUnitPolicyController {
  const getMode = deps.getMode ?? (() => readContentSurfacePolicyMode());
  const getFootprintBytes = deps.getFootprintBytes ?? getLastMemoryPressureBytes;
  const isWindowHidden =
    deps.isWindowHidden ??
    (() => typeof document !== 'undefined' && document.visibilityState === 'hidden');
  const thresholdBytes = deps.thresholdBytes ?? MEMORY_PRESSURE_CRITICAL_BYTES;
  const hiddenDelayMs = deps.hiddenDelayMs ?? DEFAULT_POLICY_HIDDEN_DELAY_MS;
  const cooldownMs = deps.cooldownMs ?? DEFAULT_POLICY_COOLDOWN_MS;
  const maxFailures = deps.maxConsecutiveFailures ?? DEFAULT_POLICY_MAX_FAILURES;
  const now = deps.now ?? (() => Date.now());

  let hiddenSinceMs: number | null = isWindowHidden() ? now() : null;
  let lastDiscardAtMs = Number.NEGATIVE_INFINITY;
  let consecutiveFailures = 0;
  let circuitOpen = false;
  let evaluations = 0;
  let wouldDiscardCount = 0;
  let executedDiscardCount = 0;
  let deniedCount = 0;
  const skippedByReason: Record<string, number> = {};
  const recentDecisions: ContentUnitPolicyDecision[] = [];
  let checkpointSeq = 0;
  let evalInFlight: Promise<ContentUnitPolicyDecision> | null = null;

  const bumpReasons = (reasons: readonly ContentUnitPolicySkipReason[]): void => {
    for (const reason of reasons) {
      skippedByReason[reason] = (skippedByReason[reason] ?? 0) + 1;
    }
  };

  const record = (decision: ContentUnitPolicyDecision): ContentUnitPolicyDecision => {
    evaluations += 1;
    recentDecisions.push(decision);
    if (recentDecisions.length > RECENT_DECISIONS_CAP) {
      recentDecisions.shift();
    }
    return decision;
  };

  const setHiddenState = (hidden: boolean, atMs?: number): void => {
    const ts = atMs ?? now();
    if (hidden) {
      if (hiddenSinceMs === null) hiddenSinceMs = ts;
    } else {
      hiddenSinceMs = null;
    }
  };

  const evaluate = (): Promise<ContentUnitPolicyDecision> => {
    if (evalInFlight !== null) {
      return evalInFlight;
    }
    const run = evaluateOnce().finally(() => {
      if (evalInFlight === run) {
        evalInFlight = null;
      }
    });
    evalInFlight = run;
    return run;
  };

  const evaluateOnce = async (): Promise<ContentUnitPolicyDecision> => {
    const timestampMs = now();
    const configuredMode = getMode();
    const hidden = isWindowHidden();
    setHiddenState(hidden, timestampMs);
    const hiddenMs = hiddenSinceMs === null ? 0 : Math.max(0, timestampMs - hiddenSinceMs);
    const footprintBytes = getFootprintBytes();
    const ctx = deps.getSessionContext();

    if (configuredMode === 'off') {
      const reasons: ContentUnitPolicySkipReason[] = ['mode-off'];
      bumpReasons(reasons);
      return record({
        timestampMs,
        mode: configuredMode,
        sessionId: ctx.sessionId,
        footprintBytes,
        hiddenMs,
        outcome: 'skip',
        reasons,
      });
    }

    const protectionReasons = evaluateContentUnitProtection(deps.getProtectionInput());
    const blockers: ContentUnitPolicySkipReason[] = [...protectionReasons];

    if (ctx.sessionId === null) blockers.push('no-session');
    if (ctx.partitionId === null) blockers.push('no-partition');
    if (footprintBytes === null || footprintBytes < thresholdBytes) {
      blockers.push('below-threshold');
    }
    if (!hidden || hiddenMs < hiddenDelayMs) {
      blockers.push('hidden-too-short');
    }
    if (timestampMs - lastDiscardAtMs < cooldownMs) {
      blockers.push('cooldown');
    }

    if (blockers.length > 0) {
      bumpReasons(blockers);
      return record({
        timestampMs,
        mode: configuredMode,
        sessionId: ctx.sessionId,
        footprintBytes,
        hiddenMs,
        outcome: 'skip',
        reasons: blockers,
      });
    }

    if (configuredMode === 'observe' || circuitOpen || deps.execute === undefined) {
      const reasons: ContentUnitPolicySkipReason[] = [
        circuitOpen ? 'circuit-open' : 'mode-observe',
      ];
      wouldDiscardCount += 1;
      bumpReasons(reasons);
      return record({
        timestampMs,
        mode: configuredMode,
        sessionId: ctx.sessionId,
        footprintBytes,
        hiddenMs,
        outcome: 'would-discard',
        reasons,
      });
    }

    // Active mode: commit verified checkpoint then request native authorization.
    const exec = deps.execute;
    const sessionId = ctx.sessionId!;
    const partitionId = ctx.partitionId!;
    const hostInstanceId = ctx.hostInstanceId ?? partitionId;
    const storedPos = readStoredTranscriptReadingPosition(sessionId);
    checkpointSeq += 1;
    const checkpointId = `cp-auto-${timestampMs}-${checkpointSeq}`;
    const checkpoint = buildContentUnitCheckpoint({
      checkpointId,
      unitId: exec.unitId,
      kind: 'transcript',
      hostInstanceId,
      partitionId,
      sessionId,
      readingAnchor:
        storedPos && !storedPos.followTail && storedPos.anchor
          ? {
              followTail: false,
              messageId: storedPos.anchor.messageId,
              offsetPx: storedPos.anchor.offset,
            }
          : { followTail: true, messageId: null, offsetPx: 0 },
      draftsDurable: true,
      committedAtMs: timestampMs,
    });

    try {
      await exec.commitCheckpoint(checkpoint);
    } catch {
      consecutiveFailures += 1;
      if (consecutiveFailures >= maxFailures) circuitOpen = true;
      bumpReasons(['checkpoint-failed']);
      return record({
        timestampMs,
        mode: configuredMode,
        sessionId,
        footprintBytes,
        hiddenMs,
        outcome: 'denied',
        reasons: ['checkpoint-failed'],
      });
    }

    let receipt: ContentUnitTeardownReceipt;
    try {
      receipt = await exec.release({
        generation: exec.getGeneration(),
        checkpointId,
        manual: false,
      });
    } catch {
      deniedCount += 1;
      consecutiveFailures += 1;
      if (consecutiveFailures >= maxFailures) circuitOpen = true;
      bumpReasons(['release-failed']);
      return record({
        timestampMs,
        mode: configuredMode,
        sessionId,
        footprintBytes,
        hiddenMs,
        outcome: 'denied',
        reasons: ['release-failed'],
      });
    }

    if (receipt.outcome === 'retired') {
      consecutiveFailures = 0;
      lastDiscardAtMs = timestampMs;
      executedDiscardCount += 1;
      return record({
        timestampMs,
        mode: configuredMode,
        sessionId,
        footprintBytes,
        hiddenMs,
        outcome: 'discarded',
        reasons: [],
        teardownOutcome: receipt.outcome,
      });
    }

    deniedCount += 1;
    if (receipt.outcome === 'exit-timeout' || receipt.outcome === 'error') {
      consecutiveFailures += 1;
      if (consecutiveFailures >= maxFailures) circuitOpen = true;
    }
    const deniedReasons: ContentUnitPolicySkipReason[] =
      receipt.protectionReasons.length > 0 ? [...receipt.protectionReasons] : [];
    bumpReasons(deniedReasons);
    return record({
      timestampMs,
      mode: configuredMode,
      sessionId,
      footprintBytes,
      hiddenMs,
      outcome: 'denied',
      reasons: deniedReasons,
      teardownOutcome: receipt.outcome,
    });
  };

  const getTelemetry = (): ContentUnitPolicyTelemetry => {
    const mode = getMode();
    const effectiveMode: ContentSurfacePolicyMode =
      mode === 'active' && (circuitOpen || deps.execute === undefined) ? 'observe' : mode;
    return {
      mode,
      effectiveMode,
      circuitOpen,
      consecutiveFailures,
      evaluations,
      wouldDiscardCount,
      executedDiscardCount,
      deniedCount,
      skippedByReason: { ...skippedByReason },
      lastDecision: recentDecisions.at(-1) ?? null,
      recentDecisions: [...recentDecisions],
    };
  };

  return {
    evaluate,
    getTelemetry,
    resetCircuit: () => {
      consecutiveFailures = 0;
      circuitOpen = false;
    },
    setHiddenState,
  };
}

let activeTelemetryReader: (() => ContentUnitPolicyTelemetry) | null = null;

/** Read telemetry from the currently mounted workbench policy observer, if any. */
export function getContentUnitPolicyTelemetry(): ContentUnitPolicyTelemetry | null {
  return activeTelemetryReader?.() ?? null;
}

/**
 * Install the periodic + visibility-driven policy observer in the workbench.
 * Defaults to `'observe'` mode so production shells collect eligibility and
 * protection telemetry without destroying views unless explicitly opted into
 * `'active'` mode.
 */
export function installContentUnitPolicyObserver(
  deps: ContentUnitPolicyDeps & { evalIntervalMs?: number },
): () => void {
  const controller = createContentUnitPolicyController(deps);
  activeTelemetryReader = controller.getTelemetry;

  if (typeof document === 'undefined') {
    return () => {
      if (activeTelemetryReader === controller.getTelemetry) {
        activeTelemetryReader = null;
      }
    };
  }

  const evalIntervalMs = deps.evalIntervalMs ?? DEFAULT_POLICY_EVAL_INTERVAL_MS;
  const onVisibilityChange = (): void => {
    controller.setHiddenState(document.visibilityState === 'hidden');
    void controller.evaluate();
  };

  document.addEventListener('visibilitychange', onVisibilityChange);
  const timer = setInterval(() => {
    void controller.evaluate();
  }, evalIntervalMs);
  void controller.evaluate();

  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    if (activeTelemetryReader === controller.getTelemetry) {
      activeTelemetryReader = null;
    }
  };
}
