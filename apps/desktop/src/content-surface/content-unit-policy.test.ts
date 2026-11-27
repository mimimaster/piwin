import { describe, expect, it, vi } from 'vitest';
import type { ContentUnitTeardownReceipt } from '@piwin/contracts';
import type { ComposerReclaimInput } from '../composer/composer-draft-reclaim.js';
import {
  CONTENT_SURFACE_POLICY_STORAGE_KEY,
  createContentUnitPolicyController,
  readContentSurfacePolicyMode,
  writeContentSurfacePolicyMode,
} from './content-unit-policy.js';
import {
  buildContentUnitCheckpoint,
  loadContentUnitCheckpoint,
  saveContentUnitCheckpoint,
} from './content-unit-checkpoint.js';

function makeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

const DURABLE_DRAFT: ComposerReclaimInput = {
  drafts: [],
  draftSnapshots: new Map(),
  sessionSnapshots: new Map([
    [
      's1',
      {
        text: 'hello',
        contextRefs: [],
        attachments: [],
        updatedAt: '2026-11-26T00:00:00.000Z',
      },
    ],
  ]),
};

function makeReceipt(
  overrides: Partial<ContentUnitTeardownReceipt> = {},
): ContentUnitTeardownReceipt {
  return {
    unitId: 'transcript-main',
    generation: 1,
    checkpointId: 'cp-1',
    requestedAtMs: 1_000,
    wkCloseInvoked: true,
    processCacheCleared: true,
    oldProcessExited: true,
    outcome: 'retired',
    protectionReasons: [],
    ...overrides,
  };
}

describe('content-unit-policy (Phase 3 observation & feature-flag rollout)', () => {
  it('defaults to observe mode and preserves checkpoints across mode rollback', () => {
    const storage = makeStorage();
    expect(readContentSurfacePolicyMode(storage)).toBe('observe');

    const cp = buildContentUnitCheckpoint({
      checkpointId: 'cp-rollback-1',
      unitId: 'transcript-main',
      kind: 'transcript',
      hostInstanceId: 'host-1',
      partitionId: 'host-1',
      sessionId: 's1',
      readingAnchor: { followTail: false, messageId: 'm4', offsetPx: 88 },
      draftsDurable: true,
    });
    expect(saveContentUnitCheckpoint(cp, storage)).toBe(true);

    expect(writeContentSurfacePolicyMode('active', storage)).toBe(true);
    expect(readContentSurfacePolicyMode(storage)).toBe('active');
    expect(storage.getItem(CONTENT_SURFACE_POLICY_STORAGE_KEY)).toBe('active');

    // Rolling back to observe/off never disturbs stored checkpoints.
    expect(writeContentSurfacePolicyMode('observe', storage)).toBe(true);
    expect(readContentSurfacePolicyMode(storage)).toBe('observe');
    expect(loadContentUnitCheckpoint('host-1', 'transcript-main', storage)?.checkpointId).toBe(
      'cp-rollback-1',
    );
  });

  it('records would-discard telemetry in observe mode without executing release', async () => {
    let clock = 10_000;
    const release = vi.fn(async () => makeReceipt());
    const commitCheckpoint = vi.fn(async () => ({}));

    const controller = createContentUnitPolicyController({
      getMode: () => 'observe',
      getFootprintBytes: () => 2.2 * 1024 * 1024 * 1024,
      isWindowHidden: () => true,
      getSessionContext: () => ({
        sessionId: 's1',
        partitionId: 'host-1',
        hostInstanceId: 'host-1',
      }),
      getProtectionInput: () => ({
        visible: false,
        focused: false,
        activeInput: false,
        imeComposing: false,
        draftWriting: false,
        draftState: DURABLE_DRAFT,
        activeRunConfirmation: false,
        recording: false,
        activePty: false,
        restoring: false,
      }),
      execute: {
        unitId: 'transcript-main',
        getGeneration: () => 1,
        commitCheckpoint,
        release,
      },
      hiddenDelayMs: 60_000,
      now: () => clock,
    });

    // Too soon after hiding -> skipped with hidden-too-short
    const first = await controller.evaluate();
    expect(first.outcome).toBe('skip');
    expect(first.reasons).toContain('hidden-too-short');

    // After hidden delay -> would-discard, never executes release in observe mode
    clock += 65_000;
    const second = await controller.evaluate();
    expect(second.outcome).toBe('would-discard');
    expect(second.reasons).toEqual(['mode-observe']);
    expect(release).not.toHaveBeenCalled();
    expect(commitCheckpoint).not.toHaveBeenCalled();

    const telemetry = controller.getTelemetry();
    expect(telemetry.wouldDiscardCount).toBe(1);
    expect(telemetry.executedDiscardCount).toBe(0);
    expect(telemetry.skippedByReason['hidden-too-short']).toBe(1);
  });

  it('blocks discard when protected (visible, IME, >16k draft, active PTY)', async () => {
    let clock = 100_000;
    const controller = createContentUnitPolicyController({
      getMode: () => 'active',
      getFootprintBytes: () => 2.5 * 1024 * 1024 * 1024,
      isWindowHidden: () => true,
      getSessionContext: () => ({
        sessionId: 's1',
        partitionId: 'host-1',
        hostInstanceId: 'host-1',
      }),
      getProtectionInput: () => ({
        visible: false,
        focused: false,
        activeInput: true,
        imeComposing: true,
        draftWriting: false,
        draftState: {
          ...DURABLE_DRAFT,
          sessionSnapshots: new Map([
            [
              's1',
              {
                text: 'x'.repeat(16_500),
                contextRefs: [],
                attachments: [],
                updatedAt: '2026-11-26T00:00:00.000Z',
              },
            ],
          ]),
        },
        activeRunConfirmation: false,
        recording: false,
        activePty: true,
        restoring: false,
      }),
      hiddenDelayMs: 0,
      now: () => clock,
    });

    clock += 1_000;
    const res = await controller.evaluate();
    expect(res.outcome).toBe('skip');
    expect(res.reasons).toContain('ime-composing');
    expect(res.reasons).toContain('draft-unpersistable');
    expect(res.reasons).toContain('active-pty');
  });

  it('executes checkpoint+release in active mode and opens circuit breaker on repeated failures', async () => {
    let clock = 1_000;
    let outcome: ContentUnitTeardownReceipt['outcome'] = 'retired';
    const release = vi.fn(async () => makeReceipt({ outcome }));
    const commitCheckpoint = vi.fn(async () => ({}));

    const controller = createContentUnitPolicyController({
      getMode: () => 'active',
      getFootprintBytes: () => 2.5 * 1024 * 1024 * 1024,
      isWindowHidden: () => true,
      getSessionContext: () => ({
        sessionId: 's1',
        partitionId: 'host-1',
        hostInstanceId: 'host-1',
      }),
      getProtectionInput: () => ({
        visible: false,
        focused: false,
        activeInput: false,
        imeComposing: false,
        draftWriting: false,
        draftState: DURABLE_DRAFT,
        activeRunConfirmation: false,
        recording: false,
        activePty: false,
        restoring: false,
      }),
      execute: {
        unitId: 'transcript-main',
        getGeneration: () => 1,
        commitCheckpoint,
        release,
      },
      hiddenDelayMs: 1_000,
      cooldownMs: 5_000,
      maxConsecutiveFailures: 2,
      now: () => clock,
    });

    clock += 2_000;
    const retired = await controller.evaluate();
    expect(retired.outcome).toBe('discarded');
    expect(commitCheckpoint).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);

    // Cooldown prevents immediate re-discard
    clock += 1_000;
    const cooling = await controller.evaluate();
    expect(cooling.outcome).toBe('skip');
    expect(cooling.reasons).toContain('cooldown');

    // Two consecutive exit-timeouts trip the circuit breaker back to observe
    outcome = 'exit-timeout';
    clock += 10_000;
    expect((await controller.evaluate()).outcome).toBe('denied');
    clock += 10_000;
    expect((await controller.evaluate()).outcome).toBe('denied');
    expect(controller.getTelemetry().circuitOpen).toBe(true);
    expect(controller.getTelemetry().effectiveMode).toBe('observe');

    clock += 10_000;
    const circuitFallback = await controller.evaluate();
    expect(circuitFallback.outcome).toBe('would-discard');
    expect(circuitFallback.reasons).toEqual(['circuit-open']);
  });
});
