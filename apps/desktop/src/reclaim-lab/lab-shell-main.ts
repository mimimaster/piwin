import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  buildComposerDraftStore,
  MAX_PERSISTED_COMPOSER_TEXT_CHARS,
  saveComposerDraftStore,
} from '../composer/composer-draft-persistence.js';
import { writeStoredTranscriptReadingPosition } from '../conversation/transcript-reading-storage.js';
import {
  buildDeterministicLongText,
  formatMib,
  hostRequest,
  LAB_EVENT_CMD_BUILD_LOAD,
  LAB_EVENT_CMD_RESTORE,
  LAB_EVENT_CMD_UNMOUNT,
  LAB_EVENT_CONTENT_READY,
  LAB_EVENT_LOAD_BUILT,
  LAB_EVENT_RESTORE_DONE,
  LAB_EVENT_UNMOUNT_DONE,
  sleep,
  writePersistedLabContext,
  type ContentReadyEvent,
  type LabConfig,
  type LabNativeSnapshot,
  type LoadBuiltEvent,
  type PersistedLabContext,
  type RestoreDoneEvent,
  type UnmountDoneEvent,
} from './lab-protocol.js';

function setText(id: string, text: string): void {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function logStatus(message: string): void {
  setText('status-log', `[${new Date().toISOString()}] ${message}`);
}

function findContentWebview(snap: LabNativeSnapshot) {
  return snap.webviews.find((w) => w.label.startsWith('content-gen-')) ?? null;
}

function findShellWebview(snap: LabNativeSnapshot) {
  return snap.webviews.find((w) => w.label === 'shell') ?? null;
}

function waitForEvent<T>(eventName: string, timeoutMs: number, predicate?: (payload: T) => boolean): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let unlistenFn: (() => void) | null = null;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      unlistenFn?.();
      reject(new Error(`timeout waiting for ${eventName} after ${timeoutMs}ms`));
    }, timeoutMs);

    void listen<T>(eventName, (event) => {
      if (settled) return;
      if (predicate && !predicate(event.payload)) return;
      settled = true;
      clearTimeout(timer);
      unlistenFn?.();
      resolve(event.payload);
    }).then((unlisten) => {
      if (settled) {
        unlisten();
      } else {
        unlistenFn = unlisten;
      }
    });
  });
}

async function seedHostSessionAndJob(piwinRoot: string): Promise<{
  hostInstanceId: string;
  sessionId: string;
  jobId: string;
  anchorMessageId: string;
}> {
  let batchHostInstanceId: string | null = null;
  const unlistenBatch = await listen<{ hostInstanceId?: unknown }>('host-message-batch', (ev) => {
    if (typeof ev.payload?.hostInstanceId === 'string' && ev.payload.hostInstanceId.trim()) {
      batchHostInstanceId = ev.payload.hostInstanceId.trim();
    }
  });
  await invoke('host_start', { mock: true });

  // Wait for host/status ready
  let hostInstanceId = 'local';
  let trustedCwd = `${piwinRoot}/workspace`;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const statusRes = await hostRequest({ type: 'host/status' }, 10_000);
      const data = statusRes.data ?? {};
      if (typeof data.hostInstanceId === 'string' && data.hostInstanceId.trim()) {
        hostInstanceId = data.hostInstanceId.trim();
      } else if (batchHostInstanceId) {
        hostInstanceId = batchHostInstanceId;
      }
      if (typeof data.generalWorkspacePath === 'string' && data.generalWorkspacePath.trim()) {
        trustedCwd = data.generalWorkspacePath.trim();
      }
      if (data.ready === true) break;
    } catch {
      // Retry until sidecar finishes bootstrap
    }
    await sleep(250);
  }
  unlistenBatch();
  if (hostInstanceId === 'local' && batchHostInstanceId) {
    hostInstanceId = batchHostInstanceId;
  }

  // Create a real persisted session on the isolated Host
  const createRes = await hostRequest({
    type: 'session/create',
    input: {
      scope: { kind: 'general' },
      sessionName: 'Reclaim Lab Phase 1 Session',
    },
  });
  const createData = createRes.data ?? {};
  const sessionId =
    typeof createData.sessionId === 'string'
      ? createData.sessionId
      : typeof (createData.session as { id?: unknown } | undefined)?.id === 'string'
        ? String((createData.session as { id: string }).id)
        : '';
  if (!sessionId) {
    throw new Error(`session/create returned no sessionId: ${JSON.stringify(createRes)}`);
  }

  // Seed real conversation turns through Host so session/messages & session/resume return authentic history
  for (let turn = 1; turn <= 6; turn += 1) {
    await hostRequest(
      {
        type: 'session/prompt',
        sessionId,
        input: {
          text: `Phase 1 bench turn #${turn}: 核验 WebView 回收前后普通会话正文、工具输出与阅读位置恢复。`,
        },
      },
      20_000,
    );
  }

  // Wait briefly for mock responses to settle and read real message IDs
  await sleep(600);
  const messagesRes = await hostRequest({ type: 'session/messages', sessionId });
  const rawMessages = Array.isArray(messagesRes.data?.messages)
    ? (messagesRes.data.messages as Array<{ id?: unknown }>)
    : [];
  const messageIds = rawMessages
    .map((m) => (typeof m.id === 'string' ? m.id : null))
    .filter((id): id is string => id !== null);
  const anchorMessageId =
    messageIds[Math.floor(messageIds.length / 2)] ?? messageIds[0] ?? 'synthetic-turn-12';

  // Start a real background Host OS Job (runs ~180s emitting 1 line/sec) that MUST survive WebView lifecycle
  const jobRes = await hostRequest({
    type: 'job/start',
    input: {
      kind: 'service',
      lifetime: 'session',
      command: '/bin/sh',
      argv: [
        '-c',
        'i=0; while [ $i -lt 180 ]; do i=$((i+1)); echo "reclaim-lab-heartbeat-$i"; sleep 1; done',
      ],
      cwd: trustedCwd,
      ownerSessionId: sessionId,
      label: 'phase1-background-job',
    },
  });
  const jobObj = (jobRes.data?.job ?? jobRes.data) as { jobId?: unknown; id?: unknown } | undefined;
  const jobId =
    typeof jobObj?.jobId === 'string'
      ? jobObj.jobId
      : typeof jobObj?.id === 'string'
        ? jobObj.id
        : '';
  if (!jobId) {
    throw new Error(`job/start returned no jobId: ${JSON.stringify(jobRes)}`);
  }

  return { hostInstanceId, sessionId, jobId, anchorMessageId };
}

function seedDraftsAndReadingAnchor(input: {
  hostInstanceId: string;
  sessionId: string;
  anchorMessageId: string;
  anchorOffsetPx: number;
}): {
  normalDraftId: string;
  normalDraftText: string;
  overLimitDraftId: string;
  overLimitDraftExpectedLength: number;
  sessionSnapshotText: string;
} {
  const normalDraftId = 'lab-draft-normal';
  const normalDraftText = buildDeterministicLongText('NORMAL-DRAFT', 12_000);
  const overLimitDraftId = 'lab-draft-overlimit';
  const overLimitRawText = buildDeterministicLongText('OVERLIMIT-DRAFT', 20_000);
  const sessionSnapshotText = buildDeterministicLongText('UNSENT-SESSION-COMPOSER', 6_400);

  const nowIso = new Date().toISOString();
  const store = buildComposerDraftStore({
    hostInstanceId: input.hostInstanceId,
    drafts: [
      {
        id: normalDraftId,
        name: 'Phase1 Normal Long Draft',
        text: normalDraftText,
        createdAt: nowIso,
        updatedAt: nowIso,
        scope: { kind: 'general' },
        isDraft: true,
      },
      {
        id: overLimitDraftId,
        name: 'Phase1 Overlimit Draft',
        text: overLimitRawText,
        createdAt: nowIso,
        updatedAt: nowIso,
        scope: { kind: 'general' },
        isDraft: true,
      },
    ],
    draftSnapshots: new Map([
      [
        normalDraftId,
        {
          text: normalDraftText,
          contextRefs: [
            {
              kind: 'file',
              projectPath: '/tmp/reclaim-lab-workspace',
              relativePath: 'docs/plans/2026-11-26-desktop-renderer-reclamation-architecture.md',
              label: 'reclamation-architecture.md',
            },
          ],
          attachments: [
            {
              id: 'att-1',
              attachment: {
                kind: 'media',
                mediaId: 'media-lab-1',
                name: 'reclaim-diagram.png',
                mimeType: 'image/png',
                byteSize: 245_760,
              },
            } as never,
          ],
        },
      ],
      [
        overLimitDraftId,
        {
          text: overLimitRawText,
          contextRefs: [],
          attachments: [],
        },
      ],
    ]),
    sessionSnapshots: new Map([
      [
        input.sessionId,
        {
          text: sessionSnapshotText,
          contextRefs: [
            {
              kind: 'file',
              projectPath: '/tmp/reclaim-lab-workspace',
              relativePath: 'apps/desktop/src/notes/memory-auto-recycle.ts',
              label: 'memory-auto-recycle.ts',
            },
          ],
          attachments: [],
        },
      ],
    ]),
  });

  const saved = saveComposerDraftStore(store);
  if (!saved) {
    throw new Error('saveComposerDraftStore returned false');
  }

  writeStoredTranscriptReadingPosition(input.sessionId, {
    followTail: false,
    anchor: {
      messageId: input.anchorMessageId,
      offset: input.anchorOffsetPx,
    },
    lastSeenMessageId: input.anchorMessageId,
    lastUserMessageId: null,
  });

  const draftInput = document.getElementById('draft-input') as HTMLInputElement | null;
  if (draftInput) {
    draftInput.value = `Drafts persisted: normal=${normalDraftText.length}c, overLimit=${overLimitRawText.length}c->${MAX_PERSISTED_COMPOSER_TEXT_CHARS}c, snapshot=${sessionSnapshotText.length}c`;
  }

  return {
    normalDraftId,
    normalDraftText,
    overLimitDraftId,
    overLimitDraftExpectedLength: MAX_PERSISTED_COMPOSER_TEXT_CHARS,
    sessionSnapshotText,
  };
}

async function runExperiment(): Promise<void> {
  const report: Record<string, unknown> = {
    startedAt: new Date().toISOString(),
    timeline: [] as unknown[],
    errors: [] as string[],
  };
  let config: LabConfig | null = null;

  try {
    config = await invoke<LabConfig>('lab_get_config');
    report.config = config;
    setText('badge-group', `group=${config.group}`);
    setText('badge-workload', `workload=${config.workload}`);

    // Listen for content-gen-1 readiness BEFORE or concurrently
    let gen1Ready = false;
    const unlistenEarly = await listen<ContentReadyEvent>(LAB_EVENT_CONTENT_READY, (ev) => {
      if (ev.payload.generation === 1) gen1Ready = true;
    });

    logStatus('starting isolated packaged piwin-host sidecar...');
    setText('badge-phase', 'phase=host-boot');
    const hostSeed = await seedHostSessionAndJob(config.piwinRoot);
    setText('badge-host', `host=${hostSeed.hostInstanceId.slice(0, 8)}`);
    setText('badge-job', `job=${hostSeed.jobId.slice(0, 8)}`);
    report.hostSeed = hostSeed;

    const anchorOffsetPx = 148;
    const draftSeed = seedDraftsAndReadingAnchor({
      hostInstanceId: hostSeed.hostInstanceId,
      sessionId: hostSeed.sessionId,
      anchorMessageId: hostSeed.anchorMessageId,
      anchorOffsetPx,
    });

    const labContext: PersistedLabContext = {
      trialId: config.trialId,
      group: config.group,
      workload: config.workload,
      hostInstanceId: hostSeed.hostInstanceId,
      sessionId: hostSeed.sessionId,
      jobId: hostSeed.jobId,
      anchorMessageId: hostSeed.anchorMessageId,
      anchorOffsetPx,
      ...draftSeed,
      actionStartedAtMs: 0,
    };
    writePersistedLabContext(labContext);

    // Wait for content-gen-1 if not ready yet
    for (let i = 0; i < 60 && !gen1Ready; i += 1) {
      await sleep(100);
    }
    unlistenEarly();

    const baselineSnap = await invoke<LabNativeSnapshot>('lab_sample_snapshot');
    report.coldBaseline = baselineSnap;
    const initialHostPid = baselineSnap.host?.pid ?? null;
    const initialHostStartClock = baselineSnap.host?.startClock ?? null;
    const initialShellPid = findShellWebview(baselineSnap)?.pid ?? null;
    const initialContentWv = findContentWebview(baselineSnap);
    setText('badge-mem', `cold content=${formatMib(initialContentWv?.footprintBytes)}`);

    // Step 1: Build heavy load to >= targetGib (e.g. 2.05 GiB)
    setText('badge-phase', 'phase=build-load');
    logStatus(`building ${config.workload} workload to >= ${config.targetGib} GiB...`);
    const loadDonePromise = waitForEvent<LoadBuiltEvent>(
      LAB_EVENT_LOAD_BUILT,
      (config.maxLoadBuildSeconds ?? 180) * 1000,
    );
    await invoke('lab_emit_to_content', {
      event: LAB_EVENT_CMD_BUILD_LOAD,
      payload: {
        workload: config.workload,
        targetBytes: Math.round(config.targetGib * 1024 * 1024 * 1024),
        sessionId: hostSeed.sessionId,
        anchorMessageId: hostSeed.anchorMessageId,
        anchorOffsetPx,
        maxBuildMs: (config.maxLoadBuildSeconds ?? 150) * 1000,
      },
    });
    const loadResult = await loadDonePromise;
    report.loadBuild = loadResult;

    // Settle 2 seconds before recording pre-action steady-state snapshot
    await sleep(2000);
    const preActionSnap = await invoke<LabNativeSnapshot>('lab_sample_snapshot');
    report.preAction = preActionSnap;
    const preContent = findContentWebview(preActionSnap);
    setText(
      'badge-mem',
      `pre content=${formatMib(preContent?.footprintBytes)} pid=${preContent?.pid ?? '?'}`,
    );
    logStatus(
      `pre-action ready: content=${formatMib(preContent?.footprintBytes)} pid=${preContent?.pid} hostPid=${preActionSnap.host?.pid}`,
    );

    // Write intermediate marker so external Python sampler knows exact pre-action timestamp
    const actionStartMs = Date.now();
    labContext.actionStartedAtMs = actionStartMs;
    writePersistedLabContext(labContext);
    report.actionStartedAtMs = actionStartMs;
    await invoke('lab_write_report', { path: config.reportPath, report });

    // Step 2: Execute Group A, B, or C
    setText('badge-phase', `phase=action-${config.group}`);
    let actionMeta: Record<string, unknown> = {};
    let restoreResult: RestoreDoneEvent;

    if (config.group === 'A') {
      // Group A: Unmount heavy content + purge_webview_memory + unload window + remount
      const unmountPromise = waitForEvent<UnmountDoneEvent>(LAB_EVENT_UNMOUNT_DONE, 30_000);
      await invoke('lab_emit_to_content', { event: LAB_EVENT_CMD_UNMOUNT, payload: {} });
      const unmountRes = await unmountPromise;
      const purgeRes = await invoke<Record<string, unknown>>('lab_purge_content_webview');
      const unloadedSnap = await invoke<LabNativeSnapshot>('lab_sample_snapshot');
      await sleep(config.unloadWindowMs);
      const afterWindowSnap = await invoke<LabNativeSnapshot>('lab_sample_snapshot');

      const restoreStartMs = Date.now();
      const restorePromise = waitForEvent<RestoreDoneEvent>(LAB_EVENT_RESTORE_DONE, 60_000);
      await invoke('lab_emit_to_content', {
        event: LAB_EVENT_CMD_RESTORE,
        payload: { triggerMs: restoreStartMs },
      });
      restoreResult = await restorePromise;
      actionMeta = {
        unmountRes,
        purgeRes,
        unloadedSnap,
        afterWindowSnap,
        restoreTriggeredAtMs: restoreStartMs,
      };
    } else if (config.group === 'B') {
      // Group B: Same WebView in-place reload()
      const reloadStartMs = Date.now();
      const restorePromise = waitForEvent<RestoreDoneEvent>(LAB_EVENT_RESTORE_DONE, 60_000);
      const reloadRes = await invoke<Record<string, unknown>>('lab_reload_content_webview');
      restoreResult = await restorePromise;
      actionMeta = {
        reloadRes,
        reloadTriggeredAtMs: reloadStartMs,
        totalReloadToFirstFrameMs: restoreResult.timestampMs - reloadStartMs,
      };
    } else {
      // Group C: Keep native window + shell + Host; close old child WebView, wait protection window, create new child WebView
      const closeStartMs = Date.now();
      const closeRes = await invoke<Record<string, unknown>>('lab_close_content_webview', {
        clearProcessCache: config.clearProcessCacheInC,
        wkCloseBeforeDrop: config.wkCloseBeforeDropInC === true,
      });
      const afterCloseSnap = await invoke<LabNativeSnapshot>('lab_sample_snapshot');
      await sleep(config.unloadWindowMs);
      const beforeCreateSnap = await invoke<LabNativeSnapshot>('lab_sample_snapshot');

      const createStartMs = Date.now();
      const restorePromise = waitForEvent<RestoreDoneEvent>(LAB_EVENT_RESTORE_DONE, 60_000);
      const createRes = await invoke<Record<string, unknown>>('lab_create_content_webview');
      const afterCreateSnap = await invoke<LabNativeSnapshot>('lab_sample_snapshot');
      restoreResult = await restorePromise;
      actionMeta = {
        closeRes,
        closeStartedAtMs: closeStartMs,
        afterCloseSnap,
        beforeCreateSnap,
        createRes,
        createStartedAtMs: createStartMs,
        afterCreateSnap,
        protectionWindowMs: createStartMs - closeStartMs,
        createToFirstFrameMs: restoreResult.timestampMs - createStartMs,
      };
    }

    report.actionMeta = actionMeta;
    report.restore = restoreResult;
    report.restoreCompletedAtMs = Date.now();
    await invoke('lab_write_report', { path: config.reportPath, report });

    // Step 3: Sample post-restore checkpoints at 2s, 10s, 30s, 60s
    setText('badge-phase', 'phase=post-sampling');
    const restoreZeroMs = Date.now();
    const checkpoints: Array<{ targetSec: number; actualSec: number; snapshot: LabNativeSnapshot }> = [];
    for (const sec of config.sampleSeconds) {
      const dueMs = restoreZeroMs + sec * 1000;
      const waitMs = dueMs - Date.now();
      if (waitMs > 0) await sleep(waitMs);
      const snap = await invoke<LabNativeSnapshot>('lab_sample_snapshot');
      const contentWv = findContentWebview(snap);
      setText(
        'badge-mem',
        `T+${sec}s content=${formatMib(contentWv?.footprintBytes)} pid=${contentWv?.pid ?? '?'}`,
      );
      logStatus(
        `T+${sec}s content=${formatMib(contentWv?.footprintBytes)} retiredAlive=${snap.retired.map((r) => r.stillAlive).join(',')}`,
      );
      checkpoints.push({
        targetSec: sec,
        actualSec: Number(((Date.now() - restoreZeroMs) / 1000).toFixed(2)),
        snapshot: snap,
      });
      report.checkpoints = checkpoints;
      await invoke('lab_write_report', { path: config.reportPath, report });
    }

    // Final invariant verification (Host continuity, shell continuity, old process exit, job still running)
    const finalSnap = checkpoints[checkpoints.length - 1]?.snapshot ?? (await invoke<LabNativeSnapshot>('lab_sample_snapshot'));
    const finalContent = findContentWebview(finalSnap);
    const finalShell = findShellWebview(finalSnap);
    const finalJobList = await hostRequest({ type: 'job/list' });
    const jobs = Array.isArray(finalJobList.data?.jobs)
      ? (finalJobList.data.jobs as Array<{ jobId?: string; id?: string; status?: string }>)
      : [];
    const finalJob = jobs.find((j) => (j.jobId ?? j.id) === hostSeed.jobId);

    report.invariants = {
      hostPidUnchanged: initialHostPid !== null && finalSnap.host?.pid === initialHostPid,
      hostStartClockUnchanged:
        initialHostStartClock !== null && finalSnap.host?.startClock === initialHostStartClock,
      shellPidUnchanged: initialShellPid !== null && finalShell?.pid === initialShellPid,
      oldContentPid: preContent?.pid ?? null,
      oldContentStartClock: preContent?.startClock ?? null,
      newContentPid: finalContent?.pid ?? null,
      newContentStartClock: finalContent?.startClock ?? null,
      contentProcessReplaced:
        preContent?.pid != null &&
        finalContent?.pid != null &&
        (preContent.pid !== finalContent.pid ||
          preContent.startClock !== finalContent.startClock),
      retiredProcessesAt60s: finalSnap.retired,
      hostJobStatusAt60s: finalJob?.status ?? null,
    };

    // Stop the background job cleanly before exiting
    try {
      await hostRequest({ type: 'job/stop', jobId: hostSeed.jobId, reason: 'stopped' });
    } catch {
      // Best-effort cleanup
    }

    report.finishedAt = new Date().toISOString();
    report.ok = true;
    await invoke('lab_write_report', { path: config.reportPath, report });
    setText('badge-phase', 'phase=done');
    logStatus('trial complete, exiting cleanly...');
    await sleep(300);
    await invoke('lab_exit_app');
  } catch (error) {
    const message = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
    (report.errors as string[]).push(message);
    report.ok = false;
    report.finishedAt = new Date().toISOString();
    setText('badge-phase', 'phase=error');
    logStatus(`ERROR: ${message}`);
    if (config?.reportPath) {
      try {
        await invoke('lab_write_report', { path: config.reportPath, report });
      } catch {
        // Ignore report write failure on fatal exit
      }
    }
    await sleep(500);
    await invoke('lab_exit_app');
  }
}

void runExperiment();
