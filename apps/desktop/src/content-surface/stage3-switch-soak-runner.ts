/**
 * Stage 3 isolated packaged acceptance runner:
 *   - 20 real Host sessions x 100 switches (warm switches + periodic cold
 *     content-unit release -> OS retirement -> recreate cycles)
 *   - Measures warm switch p50/p95/max (target <= 150 ms) and cold switch
 *     p50/p95/max (target <= 500 ms)
 *   - Compares warmup vs final steady-state WebContent footprint median
 *     (target delta <= +256 MiB)
 *   - Verifies zero blank transcript regressions and 100% OS-confirmed retirements
 */
import { invoke } from '@tauri-apps/api/core';
import { emitTo } from '@tauri-apps/api/event';
import {
  buildComposerDraftStore,
  saveComposerDraftStore,
} from '../composer/composer-draft-persistence.js';
import { buildContentUnitCheckpoint } from './content-unit-checkpoint.js';
import type { ContentUnitClient } from './content-unit-client.js';
import {
  STAGE2_EVENT_CMD_SWITCH_SESSION,
  STAGE2_EVENT_RESTORE_VERIFIED,
  STAGE2_EVENT_SWITCH_VERIFIED,
} from './content-transcript-main.js';

const STAGE2_META_KEY = 'piwin.stage2.active-meta.v1';
const UNIT_ID = 'transcript-main';
const MIB = 1024 * 1024;

export type Stage3SwitchSoakConfig = {
  mode: 'switch-soak';
  reportPath: string;
  piwinRoot: string;
  sessionsCount?: number;
  totalSwitches?: number;
  coldEvery?: number;
};

type HostRequestFn = (
  command: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<{ success?: boolean; data?: Record<string, unknown>; error?: unknown }>;

type WaitForEventFn = <T>(
  eventName: string,
  timeoutMs: number,
  predicate?: (payload: T) => boolean,
) => Promise<T>;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx] ?? null;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function totalWebContentBytes(inventory: Record<string, unknown>): number {
  const webviews = Array.isArray(inventory.webviews)
    ? (inventory.webviews as Array<{ footprintBytes?: unknown }>)
    : [];
  let sum = 0;
  for (const wv of webviews) {
    if (typeof wv.footprintBytes === 'number' && Number.isFinite(wv.footprintBytes)) {
      sum += wv.footprintBytes;
    }
  }
  return sum;
}

export async function runStage3SwitchSoak(deps: {
  config: Stage3SwitchSoakConfig;
  client: ContentUnitClient;
  hostRequest: HostRequestFn;
  waitForEvent: WaitForEventFn;
  setText: (id: string, text: string) => void;
  log: (msg: string) => void;
}): Promise<void> {
  const { config, client, hostRequest, waitForEvent, setText, log } = deps;
  const sessionsCount = Math.max(2, config.sessionsCount ?? 20);
  const totalSwitches = Math.max(10, config.totalSwitches ?? 100);
  const coldEvery = Math.max(5, config.coldEvery ?? 20);
  const partitionId = 'local';

  const report: Record<string, unknown> = {
    mode: 'switch-soak',
    startedAt: new Date().toISOString(),
    config: { sessionsCount, totalSwitches, coldEvery, piwinRoot: config.piwinRoot },
    ok: false,
    errors: [] as string[],
  };

  try {
    setText('s2-phase', 'phase=stage3-host-boot');
    log('Stage 3 switch-soak: starting isolated piwin-host sidecar...');
    await invoke('host_start', { mock: true });
    for (let i = 0; i < 40; i += 1) {
      try {
        const statusRes = await hostRequest({ type: 'host/status' }, 10_000);
        if (statusRes.data?.ready === true) break;
      } catch {
        // Retry until ready
      }
      await sleep(250);
    }
    setText('s2-host', 'host=ready');

    // Create 20 real Host sessions, each with real turns + stable reading anchor
    setText('s2-phase', `phase=seeding-${sessionsCount}-sessions`);
    log(`Creating ${sessionsCount} real Host sessions...`);
    const sessions: Array<{ sessionId: string; anchorMessageId: string; anchorOffsetPx: number }> = [];
    for (let s = 0; s < sessionsCount; s += 1) {
      const createRes = await hostRequest({
        type: 'session/create',
        input: { scope: { kind: 'general' }, sessionName: `Stage 3 Session ${s + 1}` },
      });
      const sessionId = String(createRes.data?.sessionId ?? '');
      for (let t = 1; t <= 2; t += 1) {
        await hostRequest({
          type: 'session/prompt',
          sessionId,
          input: { text: `Stage 3 session ${s + 1} turn ${t}: 20 会话 100 次切换稳态验收。` },
        });
      }
      const msgsRes = await hostRequest({ type: 'session/messages', sessionId });
      const rawMsgs = Array.isArray(msgsRes.data?.messages)
        ? (msgsRes.data.messages as Array<{ id?: unknown }>)
        : [];
      const anchorMessageId =
        typeof rawMsgs[0]?.id === 'string' ? String(rawMsgs[0]!.id) : 'synthetic-turn-2';
      sessions.push({ sessionId, anchorMessageId, anchorOffsetPx: 40 + (s % 5) * 20 });
    }

    const nowIso = new Date().toISOString();
    const draftStore = buildComposerDraftStore({
      hostInstanceId: partitionId,
      drafts: [
        {
          id: 'stage3-draft',
          name: 'Stage 3 Draft',
          text: 'Stage 3 switch-soak durable draft payload',
          createdAt: nowIso,
          updatedAt: nowIso,
          scope: { kind: 'general' },
          isDraft: true,
        },
      ],
      draftSnapshots: new Map([
        ['stage3-draft', { text: 'Stage 3 switch-soak durable draft payload', contextRefs: [], attachments: [] }],
      ]),
      sessionSnapshots: new Map(),
    });
    saveComposerDraftStore(draftStore);

    const first = sessions[0]!;
    const writeMeta = (sessionId: string, revision: number) => {
      window.localStorage.setItem(
        STAGE2_META_KEY,
        JSON.stringify({
          partitionId,
          unitId: UNIT_ID,
          sessionId,
          jobId: '',
          normalDraftId: 'stage3-draft',
          normalDraftText: 'Stage 3 switch-soak durable draft payload',
          sessionSnapshotText: '',
          subscriptionRevision: revision,
        }),
      );
    };

    let subRev = 1;
    writeMeta(first.sessionId, subRev);
    const cp0 = buildContentUnitCheckpoint({
      checkpointId: 'cp-s3-init',
      unitId: UNIT_ID,
      kind: 'transcript',
      hostInstanceId: partitionId,
      partitionId,
      sessionId: first.sessionId,
      readingAnchor: {
        followTail: false,
        messageId: first.anchorMessageId,
        offsetPx: first.anchorOffsetPx,
      },
      subscriptionRevision: subRev,
      draftsDurable: true,
    });
    await client.commitCheckpoint(cp0);

    const initRestoreP = waitForEvent<Record<string, unknown>>(
      STAGE2_EVENT_RESTORE_VERIFIED,
      30_000,
      (p) => p.generation === 1,
    );
    let currentMount = await client.mount('content-transcript.html', {
      x: 0,
      y: 200,
      width: 1280,
      height: 640,
    });
    await initRestoreP;

    const warmLatenciesMs: number[] = [];
    const coldLatenciesMs: number[] = [];
    const coldRetireLatenciesMs: number[] = [];
    const warmupSamplesBytes: number[] = [];
    const finalSamplesBytes: number[] = [];
    let blankTranscriptCount = 0;
    let anchorMismatchCount = 0;
    let coldRetirementsTotal = 0;
    let coldRetirementsConfirmed = 0;

    setText('s2-phase', `phase=switching-0/${totalSwitches}`);
    for (let idx = 1; idx <= totalSwitches; idx += 1) {
      const target = sessions[idx % sessions.length]!;
      const isCold = idx % coldEvery === 0;

      if (isCold) {
        coldRetirementsTotal += 1;
        subRev += 1;
        writeMeta(target.sessionId, subRev);
        const cp = buildContentUnitCheckpoint({
          checkpointId: `cp-s3-cold-${idx}`,
          unitId: UNIT_ID,
          kind: 'transcript',
          hostInstanceId: partitionId,
          partitionId,
          sessionId: target.sessionId,
          readingAnchor: {
            followTail: false,
            messageId: target.anchorMessageId,
            offsetPx: target.anchorOffsetPx,
          },
          subscriptionRevision: subRev,
          draftsDurable: true,
        });
        await client.commitCheckpoint(cp);
        const receipt = await client.release({
          generation: currentMount.generation,
          checkpointId: cp.checkpointId,
          manual: true,
        });
        if (receipt.outcome === 'retired' && receipt.oldProcessExited) {
          coldRetirementsConfirmed += 1;
          if (typeof receipt.oldProcessExitedAtMs === 'number') {
            coldRetireLatenciesMs.push(Math.max(0, receipt.oldProcessExitedAtMs - receipt.requestedAtMs));
          }
        }
        const nextGen = currentMount.generation + 1;
        const restoreP = waitForEvent<Record<string, unknown>>(
          STAGE2_EVENT_RESTORE_VERIFIED,
          30_000,
          (p) => p.generation === nextGen,
        );
        const t0 = performance.now();
        currentMount = await client.recreate('content-transcript.html');
        const restored = await restoreP;
        coldLatenciesMs.push(Math.round(performance.now() - t0));
        if (Number(restored.restoredMessageCount ?? 0) <= 0) blankTranscriptCount += 1;
        const anchorObj = restored.anchorResult as { matched?: boolean } | undefined;
        if (anchorObj?.matched !== true) anchorMismatchCount += 1;
      } else {
        const switchP = waitForEvent<Record<string, unknown>>(
          STAGE2_EVENT_SWITCH_VERIFIED,
          15_000,
          (p) => p.switchIndex === idx,
        );
        const t0 = performance.now();
        await emitTo(currentMount.label, STAGE2_EVENT_CMD_SWITCH_SESSION, {
          switchIndex: idx,
          sessionId: target.sessionId,
          anchorMessageId: target.anchorMessageId,
          anchorOffsetPx: target.anchorOffsetPx,
        });
        const verified = await switchP;
        warmLatenciesMs.push(Math.round(performance.now() - t0));
        if (Number(verified.messageCount ?? 0) <= 0 || Number(verified.domCards ?? 0) <= 0) {
          blankTranscriptCount += 1;
        }
        if (verified.anchorMatched !== true) anchorMismatchCount += 1;
      }

      if (idx % 10 === 0) {
        setText('s2-phase', `phase=switching-${idx}/${totalSwitches}`);
        setText('s2-gen', `gen=${currentMount.generation}`);
        const inv = await invoke<Record<string, unknown>>('stage2_process_inventory');
        const totalBytes = totalWebContentBytes(inv);
        if (idx <= 30) warmupSamplesBytes.push(totalBytes);
        if (idx >= totalSwitches - 20) finalSamplesBytes.push(totalBytes);
      }
    }

    // Final settle samples
    for (let s = 0; s < 3; s += 1) {
      await sleep(500);
      const inv = await invoke<Record<string, unknown>>('stage2_process_inventory');
      finalSamplesBytes.push(totalWebContentBytes(inv));
    }

    const warmupMedianMib = (median(warmupSamplesBytes) ?? 0) / MIB;
    const finalMedianMib = (median(finalSamplesBytes) ?? 0) / MIB;
    const steadyDeltaMib = finalMedianMib - warmupMedianMib;
    const warmP95 = percentile(warmLatenciesMs, 95);
    const coldP95 = percentile(coldLatenciesMs, 95);

    report.metrics = {
      sessionsCount,
      totalSwitches,
      warmCount: warmLatenciesMs.length,
      coldCount: coldLatenciesMs.length,
      warmSwitchP50Ms: percentile(warmLatenciesMs, 50),
      warmSwitchP95Ms: warmP95,
      warmSwitchMaxMs: warmLatenciesMs.length > 0 ? Math.max(...warmLatenciesMs) : null,
      coldSwitchP50Ms: percentile(coldLatenciesMs, 50),
      coldSwitchP95Ms: coldP95,
      coldSwitchMaxMs: coldLatenciesMs.length > 0 ? Math.max(...coldLatenciesMs) : null,
      coldRetireMedianMs: median(coldRetireLatenciesMs),
      coldRetirementsConfirmed,
      coldRetirementsTotal,
      warmupMedianWebContentMib: Number(warmupMedianMib.toFixed(2)),
      finalMedianWebContentMib: Number(finalMedianMib.toFixed(2)),
      steadyDeltaMib: Number(steadyDeltaMib.toFixed(2)),
      blankTranscriptCount,
      anchorMismatchCount,
      finalGeneration: currentMount.generation,
      gates: {
        warmP95Under150ms: warmP95 !== null && warmP95 <= 150,
        coldP95Under500ms: coldP95 !== null && coldP95 <= 500,
        steadyDeltaUnder256Mib: steadyDeltaMib <= 256,
        zeroBlankTranscripts: blankTranscriptCount === 0,
        allColdRetirementsConfirmed: coldRetirementsConfirmed === coldRetirementsTotal,
      },
    };
    report.finalNativeSnapshot = await client.snapshot();
    const g = (report.metrics as { gates: Record<string, boolean> }).gates;
    report.ok =
      g.warmP95Under150ms &&
      g.coldP95Under500ms &&
      g.steadyDeltaUnder256Mib &&
      g.zeroBlankTranscripts &&
      g.allColdRetirementsConfirmed;
    report.finishedAt = new Date().toISOString();
    await invoke('stage2_write_report', { path: config.reportPath, report });
    await sleep(300);
    await invoke('stage2_trigger_graceful_close');
  } catch (error) {
    const msg = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
    (report.errors as string[]).push(msg);
    report.ok = false;
    report.finishedAt = new Date().toISOString();
    try {
      await invoke('stage2_write_report', { path: config.reportPath, report });
    } catch {
      // Ignore
    }
    await sleep(300);
    try {
      await invoke('stage2_trigger_graceful_close');
    } catch {
      // Ignore
    }
  }
}
