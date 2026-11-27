import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import type { ContentUnitTerminationNotice } from '@piwin/contracts';
import {
  buildComposerDraftStore,
  MAX_PERSISTED_COMPOSER_TEXT_CHARS,
  saveComposerDraftStore,
} from '../composer/composer-draft-persistence.js';
import {
  buildContentUnitCheckpoint,
  evaluateContentUnitProtection,
} from './content-unit-checkpoint.js';
import { createContentUnitClient } from './content-unit-client.js';
import {
  STAGE2_EVENT_CMD_BUILD_LOAD,
  STAGE2_EVENT_CMD_PROBE_VIEWPORT,
  STAGE2_EVENT_LOAD_BUILT,
  STAGE2_EVENT_RESTORE_VERIFIED,
  STAGE2_EVENT_VIEWPORT_PROBED,
} from './content-transcript-main.js';
import {
  runStage3SwitchSoak,
  type Stage3SwitchSoakConfig,
} from './stage3-switch-soak-runner.js';

const STAGE2_META_KEY = 'piwin.stage2.active-meta.v1';
const UNIT_ID = 'transcript-main';

type Stage2Config = {
  mode?: 'stage2' | 'switch-soak';
  targetGib?: number;
  reportPath: string;
  piwinRoot: string;
  settleSeconds?: number;
  sessionsCount?: number;
  totalSwitches?: number;
  coldEvery?: number;
};

const client = createContentUnitClient();
const composer = document.getElementById('composer-textarea') as HTMLTextAreaElement;

let reqSeq = 0;
async function hostRequest(command: Record<string, unknown>, timeoutMs = 30_000) {
  reqSeq += 1;
  const envelope = {
    v: 1,
    command,
    idempotencyKey: `s2-shell-${Date.now()}-${reqSeq}`,
    clientPrincipalId: 'stage2-shell',
  };
  const res = await invoke<{ success?: boolean; data?: Record<string, unknown>; error?: unknown }>(
    'host_request',
    { command: envelope, timeoutMs },
  );
  if (res && res.success === false) {
    throw new Error(`host_request ${String(command.type)} failed: ${JSON.stringify(res.error)}`);
  }
  return res;
}

function setText(id: string, text: string): void {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function log(msg: string): void {
  setText('stage2-log', `[${new Date().toISOString()}] ${msg}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitForEvent<T>(eventName: string, timeoutMs: number, predicate?: (p: T) => boolean): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let unlistenFn: (() => void) | null = null;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      unlistenFn?.();
      reject(new Error(`timeout waiting for ${eventName} after ${timeoutMs}ms`));
    }, timeoutMs);
    void listen<T>(eventName, (ev) => {
      if (settled) return;
      if (predicate && !predicate(ev.payload)) return;
      settled = true;
      clearTimeout(timer);
      unlistenFn?.();
      resolve(ev.payload);
    }).then((unlisten) => {
      if (settled) unlisten();
      else unlistenFn = unlisten;
    });
  });
}

function makeLongText(prefix: string, chars: number): string {
  const unit = `${prefix} — 第二阶段子 WebView 草稿与状态恢复校验 0123456789\n`;
  let out = '';
  while (out.length < chars) out += unit;
  return out.slice(0, chars);
}

async function runStage2Verification(): Promise<void> {
  const report: Record<string, unknown> = {
    startedAt: new Date().toISOString(),
    gates: {} as Record<string, unknown>,
    errors: [] as string[],
  };
  let config: Stage2Config | null = null;

  try {
    config = await invoke<Stage2Config>('stage2_get_config');
    if (config.mode === 'switch-soak') {
      await runStage3SwitchSoak({
        config: config as Stage3SwitchSoakConfig,
        client,
        hostRequest,
        waitForEvent,
        setText,
        log,
      });
      return;
    }
    report.config = config;
    const targetBytes = Math.round((config.targetGib ?? 2.05) * 1024 * 1024 * 1024);

    // 1. Start isolated bundled piwin-host sidecar + real session + running background job
    setText('s2-phase', 'phase=host-boot');
    log('starting isolated piwin-host sidecar...');
    await invoke('host_start', { mock: true });
    let trustedCwd = `${config.piwinRoot}/workspace`;
    for (let i = 0; i < 40; i += 1) {
      try {
        const statusRes = await hostRequest({ type: 'host/status' }, 10_000);
        if (typeof statusRes.data?.generalWorkspacePath === 'string') {
          trustedCwd = statusRes.data.generalWorkspacePath;
        }
        if (statusRes.data?.ready === true) break;
      } catch {
        // Retry until ready
      }
      await sleep(250);
    }
    const partitionId = 'local';
    setText('s2-host', 'host=ready');

    const createRes = await hostRequest({
      type: 'session/create',
      input: { scope: { kind: 'general' }, sessionName: 'Stage 2 Content Surface Session' },
    });
    const sessionId = String(createRes.data?.sessionId ?? '');
    for (let t = 1; t <= 5; t += 1) {
      await hostRequest({
        type: 'session/prompt',
        sessionId,
        input: { text: `Stage 2 verification turn #${t}: 单正文子 WebView 焦点/IME/崩溃恢复与内存退役。` },
      });
    }
    await sleep(500);
    const msgsRes = await hostRequest({ type: 'session/messages', sessionId });
    const rawMsgs = Array.isArray(msgsRes.data?.messages)
      ? (msgsRes.data.messages as Array<{ id?: unknown }>)
      : [];
    const anchorMessageId =
      typeof rawMsgs[Math.floor(rawMsgs.length / 2)]?.id === 'string'
        ? String(rawMsgs[Math.floor(rawMsgs.length / 2)]!.id)
        : 'synthetic-turn-6';
    const anchorOffsetPx = 148;

    const jobRes = await hostRequest({
      type: 'job/start',
      input: {
        kind: 'service',
        lifetime: 'session',
        command: '/bin/sh',
        argv: ['-c', 'i=0; while [ $i -lt 180 ]; do i=$((i+1)); echo "stage2-job-tick-$i"; sleep 1; done'],
        cwd: trustedCwd,
        ownerSessionId: sessionId,
        label: 'stage2-background-job',
      },
    });
    const jobObj = (jobRes.data?.job ?? jobRes.data) as { jobId?: string; id?: string };
    const jobId = String(jobObj.jobId ?? jobObj.id ?? '');
    setText('s2-job', `job=${jobId.slice(0, 8)}`);

    // Persist durable drafts (12k normal draft + 6.4k session composer snapshot)
    const normalDraftId = 'stage2-draft-normal';
    const normalDraftText = makeLongText('STAGE2-DRAFT', 12_000);
    const sessionSnapshotText = makeLongText('STAGE2-SESSION-SNAP', 6_400);
    const nowIso = new Date().toISOString();
    const durableDraftInput = {
      drafts: [
        {
          id: normalDraftId,
          name: 'Stage 2 Durable Draft',
          text: normalDraftText,
          createdAt: nowIso,
          updatedAt: nowIso,
          scope: { kind: 'general' as const },
          isDraft: true as const,
        },
      ],
      draftSnapshots: new Map([
        [normalDraftId, { text: normalDraftText, contextRefs: [], attachments: [] }],
      ]),
      sessionSnapshots: new Map([
        [sessionId, { text: sessionSnapshotText, contextRefs: [], attachments: [] }],
      ]),
    };
    saveComposerDraftStore(buildComposerDraftStore({ hostInstanceId: partitionId, ...durableDraftInput }));
    composer.value = sessionSnapshotText.slice(0, 120);

    // Track real IME composition events on the shell's composer textarea
    let imeComposing = false;
    composer.addEventListener('compositionstart', () => {
      imeComposing = true;
      setText('s2-ime', 'ime=composing');
    });
    composer.addEventListener('compositionend', () => {
      imeComposing = false;
      setText('s2-ime', 'ime=idle');
    });

    // Save meta & initial checkpoint before mounting gen-1
    window.localStorage.setItem(
      STAGE2_META_KEY,
      JSON.stringify({
        partitionId,
        unitId: UNIT_ID,
        sessionId,
        jobId,
        normalDraftId,
        normalDraftText,
        sessionSnapshotText,
        subscriptionRevision: 1,
      }),
    );

    const cp1 = buildContentUnitCheckpoint({
      checkpointId: 'cp-stage2-gen1',
      unitId: UNIT_ID,
      kind: 'transcript',
      hostInstanceId: partitionId,
      partitionId,
      sessionId,
      readingAnchor: { followTail: false, messageId: anchorMessageId, offsetPx: anchorOffsetPx },
      subscriptionRevision: 1,
      draftsDurable: true,
    });
    await client.commitCheckpoint(cp1);

    // ===== GATE 1: Mount + Bounds Resize + Visibility Toggle =====
    setText('s2-phase', 'phase=gate1-mount-bounds');
    log('Gate 1: mounting content-transcript child WebView and testing bounds/visibility...');
    const gen1RestoredP = waitForEvent<Record<string, unknown>>(
      STAGE2_EVENT_RESTORE_VERIFIED,
      30_000,
      (p) => p.generation === 1,
    );
    const mount1 = await client.mount('content-transcript.html', {
      x: 0,
      y: 200,
      width: 1280,
      height: 640,
    });
    setText('s2-gen', `gen=${mount1.generation}`);
    const gen1Restore = await gen1RestoredP;

    await client.setBounds({ x: 0, y: 200, width: 1120, height: 580 });
    await sleep(150);
    const probeResizedP = waitForEvent<Record<string, unknown>>(STAGE2_EVENT_VIEWPORT_PROBED, 10_000);
    await emitTo(mount1.label, STAGE2_EVENT_CMD_PROBE_VIEWPORT, {});
    const probeResized = await probeResizedP;

    await client.setVisibility(false);
    await sleep(120);
    await client.setVisibility(true);
    await client.setBounds({ x: 0, y: 200, width: 1280, height: 640 });
    await sleep(150);
    const probeRestoredBoundsP = waitForEvent<Record<string, unknown>>(
      STAGE2_EVENT_VIEWPORT_PROBED,
      10_000,
    );
    await emitTo(mount1.label, STAGE2_EVENT_CMD_PROBE_VIEWPORT, {});
    const probeRestoredBounds = await probeRestoredBoundsP;

    const initialInventory = await invoke<Record<string, unknown>>('stage2_process_inventory');
    (report.gates as Record<string, unknown>).gate1MountAndBounds = {
      mount1,
      gen1Restore,
      resizedViewport: probeResized,
      restoredBoundsViewport: probeRestoredBounds,
      boundsResizeApplied:
        probeResized.innerWidth === 1120 && probeRestoredBounds.innerWidth === 1280,
      initialInventory,
    };
    await invoke('stage2_write_report', { path: config.reportPath, report });

    // ===== GATE 2: Focus Handoff, IME Composition & Durability Protection =====
    setText('s2-phase', 'phase=gate2-focus-ime-protection');
    log('Gate 2: verifying native focus handoff, IME protection & unpersistable-draft gate...');
    const focusContentRes = await client.focus('content');
    await sleep(100);
    const probeFocusContentP = waitForEvent<Record<string, unknown>>(
      STAGE2_EVENT_VIEWPORT_PROBED,
      10_000,
    );
    await emitTo(mount1.label, STAGE2_EVENT_CMD_PROBE_VIEWPORT, {});
    const probeFocusContent = await probeFocusContentP;

    const focusShellRes = await client.focus('shell');
    await sleep(100);
    composer.focus();
    const shellHasFocus = document.hasFocus();
    const shellActiveElementId = document.activeElement?.id ?? null;

    // Dispatch real IME compositionstart -> must block even manual release!
    composer.dispatchEvent(new CompositionEvent('compositionstart', { data: '中' }));
    const imeReasons = evaluateContentUnitProtection({
      visible: true,
      focused: true,
      activeInput: true,
      imeComposing,
      draftWriting: false,
      draftState: durableDraftInput,
      activeRunConfirmation: false,
      recording: false,
      activePty: false,
      restoring: false,
    });
    await client.updateProtection(imeReasons);
    const deniedByIme = await client.release({
      generation: 1,
      checkpointId: cp1.checkpointId,
      manual: true,
    });

    // End IME, test unpersistable >16k draft + pending attachment protection
    composer.dispatchEvent(new CompositionEvent('compositionend', { data: '中文' }));
    const unpersistableReasons = evaluateContentUnitProtection({
      visible: true,
      focused: false,
      activeInput: false,
      imeComposing,
      draftWriting: false,
      draftState: {
        drafts: [],
        draftSnapshots: new Map(),
        sessionSnapshots: new Map([
          [
            sessionId,
            {
              text: 'x'.repeat(MAX_PERSISTED_COMPOSER_TEXT_CHARS + 100),
              contextRefs: [],
              attachments: [
                {
                  id: 'att-pending',
                  attachment: {
                    kind: 'media',
                    mediaId: 'm-pending',
                    name: 'unsaved.png',
                    mimeType: 'image/png',
                    byteSize: 4096,
                  },
                } as never,
              ],
            },
          ],
        ]),
      },
      activeRunConfirmation: false,
      recording: false,
      activePty: false,
      restoring: false,
    });
    await client.updateProtection(unpersistableReasons);
    const deniedByDraft = await client.release({
      generation: 1,
      checkpointId: cp1.checkpointId,
      manual: true,
    });

    // Also test automatic release blocked when unit is merely visible (no IME/draft issue)
    const visibleOnlyReasons = evaluateContentUnitProtection({
      visible: true,
      focused: false,
      activeInput: false,
      imeComposing: false,
      draftWriting: false,
      draftState: durableDraftInput,
      activeRunConfirmation: false,
      recording: false,
      activePty: false,
      restoring: false,
    });
    await client.updateProtection(visibleOnlyReasons);
    const deniedAutoWhileVisible = await client.release({
      generation: 1,
      checkpointId: cp1.checkpointId,
      manual: false,
    });

    (report.gates as Record<string, unknown>).gate2FocusImeProtection = {
      focusContentRes,
      probeFocusContent,
      focusShellRes,
      shellHasFocus,
      shellActiveElementId,
      imeReasons,
      deniedByIme,
      unpersistableReasons,
      deniedByDraft,
      deniedAutoWhileVisible,
      allProtectionGatesHeld:
        deniedByIme.outcome === 'protected' &&
        deniedByIme.protectionReasons.includes('ime-composing') &&
        deniedByDraft.outcome === 'protected' &&
        deniedByDraft.protectionReasons.includes('draft-unpersistable') &&
        deniedByDraft.protectionReasons.includes('attachment-unrecoverable') &&
        deniedAutoWhileVisible.outcome === 'protected' &&
        deniedAutoWhileVisible.protectionReasons.includes('visible'),
    };

    // ===== GATE 3: Heavy Load >= 2.05 GiB -> Authorized Release -> Retirement Receipt -> Recreate =====
    setText('s2-phase', 'phase=gate3-heavy-reclaim');
    log('Gate 3: building >=2.05 GiB load in gen-1, releasing via native authority & recreating gen-2...');
    const loadBuiltP = waitForEvent<Record<string, unknown>>(STAGE2_EVENT_LOAD_BUILT, 150_000);
    await emitTo(mount1.label, STAGE2_EVENT_CMD_BUILD_LOAD, {
      targetBytes,
      anchorMessageId,
      anchorOffsetPx,
    });
    const loadBuilt = await loadBuiltP;
    await sleep(1500);
    const preReleaseInventory = await invoke<Record<string, unknown>>('stage2_process_inventory');

    // Commit fresh checkpoint before authorized manual rebuild
    const cp2 = buildContentUnitCheckpoint({
      checkpointId: 'cp-stage2-before-release',
      unitId: UNIT_ID,
      kind: 'transcript',
      hostInstanceId: partitionId,
      partitionId,
      sessionId,
      readingAnchor: { followTail: false, messageId: anchorMessageId, offsetPx: anchorOffsetPx },
      subscriptionRevision: 2,
      draftsDurable: true,
    });
    await client.commitCheckpoint(cp2);

    const teardownReceipt = await client.release({
      generation: 1,
      checkpointId: cp2.checkpointId,
      manual: true,
    });

    const gen2RestoredP = waitForEvent<Record<string, unknown>>(
      STAGE2_EVENT_RESTORE_VERIFIED,
      30_000,
      (p) => p.generation === 2,
    );
    const createStartMs = Date.now();
    const mount2 = await client.recreate('content-transcript.html');
    setText('s2-gen', `gen=${mount2.generation}`);
    const gen2Restore = await gen2RestoredP;
    const gen2CreateToFirstFrameMs = Date.now() - createStartMs;

    // Wait settle window (default 10s) and capture post-reclaim inventory
    await sleep((config.settleSeconds ?? 10) * 1000);
    const postReclaimInventory = await invoke<Record<string, unknown>>('stage2_process_inventory');

    // Verify stale-generation restore receipt is rejected by native fence
    let staleRestoreRejected = false;
    try {
      await client.reportRestore({
        unitId: UNIT_ID,
        generation: 1,
        checkpointId: cp2.checkpointId,
        requestedAtMs: Date.now(),
        outcome: 'ready',
      });
    } catch {
      staleRestoreRejected = true;
    }

    (report.gates as Record<string, unknown>).gate3HeavyReclaim = {
      loadBuilt,
      preReleaseInventory,
      teardownReceipt,
      mount2,
      gen2Restore,
      gen2CreateToFirstFrameMs,
      postReclaimInventory,
      staleRestoreRejected,
    };

    // ===== GATE 4: Fault Injection — Unexpected WebContent Crash Auto-Recovery =====
    setText('s2-phase', 'phase=gate4-crash-recovery');
    log('Gate 4: injecting WebContent termination on gen-2 and verifying automatic checkpoint recovery...');
    let resolveTerm: ((notice: ContentUnitTerminationNotice) => void) | null = null;
    let rejectTerm: ((err: Error) => void) | null = null;
    const terminationP = new Promise<ContentUnitTerminationNotice>((resolve, reject) => {
      resolveTerm = resolve;
      rejectTerm = reject;
    });
    const termTimer = setTimeout(() => {
      rejectTerm?.(new Error('timeout waiting for termination notice'));
    }, 15_000);
    const unlistenTerm = await client.onTerminated((notice) => {
      if (notice.generation === 2) {
        clearTimeout(termTimer);
        resolveTerm?.(notice);
      }
    });

    const injectRes = await invoke<Record<string, unknown>>('content_unit_inject_termination');
    (report.gates as Record<string, unknown>).gate4CrashRecovery = { injectRes };
    if (injectRes.killed !== true) {
      clearTimeout(termTimer);
      unlistenTerm();
      throw new Error(`fault injection did not kill WebContent: ${JSON.stringify(injectRes)}`);
    }
    const terminationNotice = await terminationP;
    unlistenTerm();

    const gen3RestoredP = waitForEvent<Record<string, unknown>>(
      STAGE2_EVENT_RESTORE_VERIFIED,
      30_000,
      (p) => p.generation === 3,
    );
    const crashRecoveryStartMs = Date.now();
    const mount3 = await client.recreate('content-transcript.html');
    setText('s2-gen', `gen=${mount3.generation}`);
    const gen3Restore = await gen3RestoredP;
    const crashRecoveryMs = Date.now() - crashRecoveryStartMs;
    await sleep(1500);
    const postCrashInventory = await invoke<Record<string, unknown>>('stage2_process_inventory');

    // Stop background job cleanly before graceful window close
    try {
      await hostRequest({ type: 'job/stop', jobId, reason: 'stopped' });
    } catch {
      // Best-effort cleanup
    }

    (report.gates as Record<string, unknown>).gate4CrashRecovery = {
      injectRes,
      terminationNotice,
      mount3,
      gen3Restore,
      crashRecoveryMs,
      postCrashInventory,
    };

    // Final native snapshot (includes diagnostic ring)
    report.finalNativeSnapshot = await client.snapshot();
    report.ok = true;
    report.finishedAt = new Date().toISOString();
    await invoke('stage2_write_report', { path: config.reportPath, report });

    // ===== GATE 5: Real Graceful Window Close & Shutdown Path =====
    setText('s2-phase', 'phase=gate5-graceful-close');
    log('Gate 5: triggering production graceful window close...');
    await sleep(300);
    await invoke('stage2_trigger_graceful_close');
  } catch (error) {
    const msg = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
    (report.errors as string[]).push(msg);
    report.ok = false;
    report.finishedAt = new Date().toISOString();
    setText('s2-phase', 'phase=error');
    log(`ERROR: ${msg}`);
    if (config?.reportPath) {
      try {
        await invoke('stage2_write_report', { path: config.reportPath, report });
      } catch {
        // Ignore
      }
    }
    await sleep(300);
    try {
      await invoke('stage2_trigger_graceful_close');
    } catch {
      // Ignore
    }
  }
}

void runStage2Verification();
