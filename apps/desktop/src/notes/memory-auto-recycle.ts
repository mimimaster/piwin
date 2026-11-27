/**
 * Idle over-budget auto-recycle for long-lived Desktop WebContent processes.
 *
 * Paused by default (`enabled: false`) while Phase 1 validates WebView
 * reclamation and joint native/renderer receipts. The legacy visible-but-blurred
 * (`unfocused`) trigger has been removed so an on-screen window is never
 * recycled unexpectedly; manual recovery remains available via
 * `requestRendererRecovery()`.
 */
import {
  getLastMemoryPressureBytes,
  MEMORY_PRESSURE_CRITICAL_BYTES,
} from './memory-pressure.js';
import {
  requestRendererRecovery,
  type RendererRecoveryResult,
} from '../platform/renderer-recovery.js';

export const AUTO_RECYCLE_HIDDEN_MS = 60_000;
export const AUTO_RECYCLE_COOLDOWN_MS = 10 * 60_000;
export const AUTO_RECYCLE_RETRY_MS = 30_000;

export type MemoryAutoRecycleDeps = {
  /** Explicit opt-in gate. Defaults to false (paused) until Phase 3 rollout. */
  enabled?: boolean;
  isRunActive?: () => boolean;
  getFootprintBytes?: () => number | null;
  isUiBlockingModalOpen?: () => boolean;
  /** Live renderer-owned surfaces that reload would discard (PTYs, Settings, subpages). */
  isProtectedSurfaceActive?: () => boolean;
  recover?: () => RendererRecoveryResult;
  now?: () => number;
  hiddenDelayMs?: number;
  cooldownMs?: number;
  retryDelayMs?: number;
};

function defaultUiBlockingModalOpen(): boolean {
  if (typeof document === 'undefined') return false;
  return document.querySelector('[role="dialog"], [data-testid="screen-capture-editor"]') !== null;
}

export function installMemoryAutoRecycle(deps: MemoryAutoRecycleDeps = {}): () => void {
  if (deps.enabled !== true || typeof document === 'undefined') {
    return () => {};
  }
  const hiddenDelayMs = deps.hiddenDelayMs ?? AUTO_RECYCLE_HIDDEN_MS;
  const cooldownMs = deps.cooldownMs ?? AUTO_RECYCLE_COOLDOWN_MS;
  const retryDelayMs = deps.retryDelayMs ?? AUTO_RECYCLE_RETRY_MS;
  const now = deps.now ?? (() => Date.now());
  const getFootprintBytes = deps.getFootprintBytes ?? getLastMemoryPressureBytes;
  const isRunActive = deps.isRunActive ?? (() => false);
  const isUiBlockingModalOpen = deps.isUiBlockingModalOpen ?? defaultUiBlockingModalOpen;
  const isProtectedSurfaceActive = deps.isProtectedSurfaceActive ?? (() => false);
  const recover = deps.recover ?? (() => requestRendererRecovery());

  let lastRecycleAtMs = Number.NEGATIVE_INFINITY;
  let hiddenTimer: ReturnType<typeof setTimeout> | null = null;

  const clearHiddenTimer = (): void => {
    if (hiddenTimer !== null) {
      clearTimeout(hiddenTimer);
      hiddenTimer = null;
    }
  };

  const scheduleHidden = (delayMs: number): void => {
    clearHiddenTimer();
    hiddenTimer = setTimeout(() => tryRecycle(), delayMs);
  };

  const reschedule = (): void => {
    if (document.visibilityState === 'hidden') {
      scheduleHidden(retryDelayMs);
    }
  };

  const tryRecycle = (): void => {
    hiddenTimer = null;
    if (document.visibilityState !== 'hidden') return;

    if (isRunActive() || isProtectedSurfaceActive() || isUiBlockingModalOpen()) {
      reschedule();
      return;
    }
    const bytes = getFootprintBytes();
    if (bytes === null || bytes < MEMORY_PRESSURE_CRITICAL_BYTES) {
      reschedule();
      return;
    }
    const currentMs = now();
    if (currentMs - lastRecycleAtMs < cooldownMs) {
      reschedule();
      return;
    }
    const result = recover();
    if (!result.allowed) {
      reschedule();
      return;
    }
    lastRecycleAtMs = currentMs;
  };

  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') {
      scheduleHidden(hiddenDelayMs);
      return;
    }
    clearHiddenTimer();
  };

  document.addEventListener('visibilitychange', onVisibilityChange);
  onVisibilityChange();

  return () => {
    clearHiddenTimer();
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}
