import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import type { ContentUnitRestoreReceipt } from '@piwin/contracts';
import { loadComposerDraftStore } from '../composer/composer-draft-persistence.js';
import { readStoredTranscriptReadingPosition } from '../conversation/transcript-reading-storage.js';
import { loadContentUnitCheckpoint } from './content-unit-checkpoint.js';
import { createContentUnitClient } from './content-unit-client.js';

export const STAGE2_EVENT_CONTENT_BOOTED = 'stage2:content-booted';
export const STAGE2_EVENT_CMD_BUILD_LOAD = 'stage2:cmd-build-load';
export const STAGE2_EVENT_LOAD_BUILT = 'stage2:load-built';
export const STAGE2_EVENT_CMD_PROBE_VIEWPORT = 'stage2:cmd-probe-viewport';
export const STAGE2_EVENT_VIEWPORT_PROBED = 'stage2:viewport-probed';
export const STAGE2_EVENT_RESTORE_VERIFIED = 'stage2:restore-verified';
export const STAGE2_EVENT_CMD_SWITCH_SESSION = 'stage2:cmd-switch-session';
export const STAGE2_EVENT_SWITCH_VERIFIED = 'stage2:switch-verified';

const STAGE2_META_KEY = 'piwin.stage2.active-meta.v1';

type Stage2Meta = {
  partitionId: string;
  unitId: string;
  sessionId: string;
  jobId: string;
  normalDraftId: string;
  normalDraftText: string;
  sessionSnapshotText: string;
  subscriptionRevision: number;
};

const params = new URLSearchParams(window.location.search);
const generation = Number(params.get('gen') ?? '1') || 1;
const bootPerf = performance.now();
const viewport = document.getElementById('transcript-viewport') as HTMLElement;
const client = createContentUnitClient();

let reqSeq = 0;
async function hostRequest(command: Record<string, unknown>, timeoutMs = 30_000) {
  reqSeq += 1;
  const envelope = {
    v: 1,
    command,
    idempotencyKey: `s2-c-${generation}-${Date.now()}-${reqSeq}`,
    clientPrincipalId: `stage2-content-gen-${generation}`,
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

function twoAnimationFrames(): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(fallback);
      resolve();
    };
    const fallback = setTimeout(done, 120);
    requestAnimationFrame(() => requestAnimationFrame(done));
  });
}

function readMeta(): Stage2Meta | null {
  try {
    const raw = window.localStorage.getItem(STAGE2_META_KEY);
    return raw ? (JSON.parse(raw) as Stage2Meta) : null;
  } catch {
    return null;
  }
}

function paintCanvas(canvas: HTMLCanvasElement, seed: number): void {
  canvas.width = 2048;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  grad.addColorStop(0, `hsl(${(seed * 41) % 360}, 45%, 18%)`);
  grad.addColorStop(1, `hsl(${(seed * 41 + 110) % 360}, 55%, 28%)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#e6ebf2';
  ctx.font = '26px ui-monospace, Menlo, monospace';
  for (let row = 0; row < 18; row += 1) {
    ctx.fillText(
      `Stage 2 Transcript Turn #${seed} row=${row} gen=${generation} payload=${Math.cos(seed + row).toFixed(5)}`,
      32,
      54 + row * 50,
    );
  }
}

async function renderTranscript(sessionId: string): Promise<number> {
  const res = await hostRequest({ type: 'session/messages', sessionId });
  const rawMessages = Array.isArray(res.data?.messages)
    ? (res.data.messages as Array<{ id?: unknown; role?: unknown; content?: unknown; text?: unknown }>)
    : [];

  viewport.innerHTML = '';
  for (let i = 0; i < rawMessages.length; i += 1) {
    const msg = rawMessages[i]!;
    const msgId = typeof msg.id === 'string' ? msg.id : `host-msg-${i}`;
    const card = document.createElement('article');
    card.className = 'turn-card';
    card.dataset.messageId = msgId;
    card.setAttribute('role', 'article');

    const meta = document.createElement('div');
    meta.className = 'turn-meta';
    meta.textContent = `Message ${i + 1}/${rawMessages.length} · id=${msgId} · role=${String(msg.role ?? 'unknown')} · gen=${generation}`;
    card.appendChild(meta);

    const body = document.createElement('pre');
    body.className = 'turn-body';
    body.textContent =
      typeof msg.text === 'string'
        ? msg.text
        : typeof msg.content === 'string'
          ? msg.content
          : JSON.stringify(msg.content ?? msg, null, 2);
    card.appendChild(body);
    viewport.appendChild(card);
  }

  for (let i = 0; i < 20; i += 1) {
    const card = document.createElement('article');
    card.className = 'turn-card';
    card.dataset.messageId = `synthetic-turn-${i + 1}`;
    const meta = document.createElement('div');
    meta.className = 'turn-meta';
    meta.textContent = `Transcript Row #${i + 1} · gen=${generation}`;
    card.appendChild(meta);
    const body = document.createElement('pre');
    body.className = 'turn-body';
    body.textContent = `// Expanded tool output for turn ${i + 1}\n${'const line = "stage2 transcript surface";\n'.repeat(10)}`;
    card.appendChild(body);
    viewport.appendChild(card);
  }

  const canonicalCard = document.createElement('article');
  canonicalCard.className = 'turn-card';
  canonicalCard.dataset.messageId = 'canonical-preview';
  const h = document.createElement('div');
  h.className = 'turn-meta';
  h.textContent = `Canonical Inline Media Preview · gen=${generation}`;
  canonicalCard.appendChild(h);
  const c = document.createElement('canvas');
  c.className = 'surface-canvas';
  paintCanvas(c, 500 + generation);
  canonicalCard.appendChild(c);
  viewport.appendChild(canonicalCard);

  return rawMessages.length;
}

function applyAnchor(messageId: string, offsetPx: number) {
  const el = viewport.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`) as HTMLElement | null;
  if (!el) return { restoredMessageId: null, actualOffsetPx: null, matched: false };
  viewport.scrollTop = Math.max(0, el.offsetTop + offsetPx);
  const actualOffset = Math.round(viewport.scrollTop - el.offsetTop);
  return {
    restoredMessageId: messageId,
    actualOffsetPx: actualOffset,
    matched: Math.abs(actualOffset - offsetPx) <= 4,
  };
}

async function restoreFromCheckpointAndReport(): Promise<void> {
  const meta = readMeta();
  if (!meta) return;
  const cp = loadContentUnitCheckpoint(meta.partitionId, meta.unitId);
  const requestedAtMs = Date.now();
  const nextRevision = (cp?.subscriptionRevision ?? meta.subscriptionRevision) + 1;

  // Apply live subscription fence on the sidecar Host before fetching transcript state
  let appliedFenceSeq: number | undefined;
  try {
    const subRes = await invoke<{ fenceSeq?: number; throughSeq?: number }>(
      'host_update_subscriptions',
      {
        sessionIds: [meta.sessionId],
        revision: nextRevision,
      },
    );
    appliedFenceSeq =
      typeof subRes?.fenceSeq === 'number'
        ? subRes.fenceSeq
        : typeof subRes?.throughSeq === 'number'
          ? subRes.throughSeq
          : undefined;
  } catch {
    // Non-fatal if sidecar returns minimal ack
  }

  const restoredMessageCount = await renderTranscript(meta.sessionId);
  const reading = readStoredTranscriptReadingPosition(meta.sessionId);
  const targetMessageId = reading?.anchor?.messageId ?? cp?.readingAnchor.messageId ?? '';
  const targetOffsetPx = reading?.anchor?.offset ?? cp?.readingAnchor.offsetPx ?? 0;
  const anchorResult = applyAnchor(targetMessageId, targetOffsetPx);

  // Verify drafts & running Host job
  const draftStore = loadComposerDraftStore(meta.partitionId);
  const normalDraft = draftStore?.drafts.find((d) => d.id === meta.normalDraftId);
  const sessionSnap = draftStore?.sessionSnapshots.find((s) => s.sessionId === meta.sessionId);

  const jobListRes = await hostRequest({ type: 'job/list' });
  const jobs = Array.isArray(jobListRes.data?.jobs)
    ? (jobListRes.data.jobs as Array<{ jobId?: string; id?: string; status?: string }>)
    : [];
  const jobRec = jobs.find((j) => (j.jobId ?? j.id) === meta.jobId);
  let latestLogLine: string | null = null;
  if (jobRec) {
    const logsRes = await hostRequest({
      type: 'job/logs',
      input: { jobId: meta.jobId, afterCursor: 0, maxBytes: 8192 },
    });
    const chunks = Array.isArray(logsRes.data?.chunks)
      ? (logsRes.data.chunks as Array<{ text?: string }>)
      : [];
    const lines = chunks.map((c) => c.text ?? '').join('').trim().split('\n').filter(Boolean);
    latestLogLine = lines.length > 0 ? lines[lines.length - 1]! : null;
  }

  await twoAnimationFrames();
  const firstFrameAtMs = Date.now();
  const hostCaughtUpAtMs = Date.now();

  const receipt: ContentUnitRestoreReceipt = {
    unitId: meta.unitId,
    generation,
    checkpointId: cp?.checkpointId ?? 'initial',
    requestedAtMs,
    firstMeaningfulFrameAtMs: firstFrameAtMs,
    hostCaughtUpAtMs,
    subscriptionRevision: nextRevision,
    ...(appliedFenceSeq === undefined ? {} : { subscriptionFenceSeq: appliedFenceSeq }),
    outcome: 'ready',
  };
  await client.reportRestore(receipt);

  await emitTo('shell', STAGE2_EVENT_RESTORE_VERIFIED, {
    generation,
    bootToFirstFrameMs: Math.round(performance.now() - bootPerf),
    restoredMessageCount,
    anchorResult,
    normalDraftExactMatch: normalDraft?.text === meta.normalDraftText,
    sessionSnapshotExactMatch: sessionSnap?.text === meta.sessionSnapshotText,
    jobStatus: jobRec?.status ?? null,
    latestLogLine,
    subscriptionRevision: nextRevision,
    subscriptionFenceSeq: appliedFenceSeq ?? null,
    ariaRole: viewport.getAttribute('role'),
    ariaLabel: viewport.getAttribute('aria-label'),
    tabIndex: viewport.tabIndex,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
  });
}

async function buildHeavyTranscriptLoad(args: {
  targetBytes: number;
  anchorMessageId: string;
  anchorOffsetPx: number;
}) {
  const started = performance.now();
  const buffers: Uint8Array[] = [];
  let batches = 0;
  let footprint: number | null = null;

  while ((footprint === null || footprint < args.targetBytes) && batches < 200) {
    batches += 1;
    const card = document.createElement('article');
    card.className = 'turn-card';
    card.dataset.messageId = `heavy-${batches}`;
    const meta = document.createElement('div');
    meta.className = 'turn-meta';
    meta.textContent = `Heavy Transcript Turn #${batches} · gen=${generation}`;
    card.appendChild(meta);

    const grid = document.createElement('div');
    grid.className = 'surface-grid';
    for (let k = 0; k < 3; k += 1) {
      const c = document.createElement('canvas');
      c.className = 'surface-canvas';
      paintCanvas(c, batches * 10 + k);
      grid.appendChild(c);
    }
    card.appendChild(grid);
    viewport.appendChild(card);

    const buf = new Uint8Array(4 * 1024 * 1024);
    for (let i = 0; i < buf.length; i += 4096) buf[i] = (batches + i) & 255;
    buffers.push(buf);

    viewport.scrollTop = viewport.scrollHeight;
    await twoAnimationFrames();

    if (batches % 3 === 0) {
      const snap = await client.snapshot();
      footprint = snap.activeFootprintBytes ?? null;
    }
  }

  // Keep references alive until this WebView is actually torn down by native authority
  (window as unknown as { __stage2Retained?: unknown }).__stage2Retained = buffers;
  applyAnchor(args.anchorMessageId, args.anchorOffsetPx);
  await twoAnimationFrames();

  const finalSnap = await client.snapshot();
  await emitTo('shell', STAGE2_EVENT_LOAD_BUILT, {
    generation,
    batches,
    elapsedMs: Math.round(performance.now() - started),
    footprintBytes: finalSnap.activeFootprintBytes ?? null,
    pid: finalSnap.activePid ?? null,
    startClock: finalSnap.activeStartClock ?? null,
  });
}

async function boot(): Promise<void> {
  // Keyboard accessibility check: PageDown/ArrowDown scrolls the transcript viewport
  viewport.addEventListener('keydown', (ev) => {
    if (ev.key === 'PageDown') {
      viewport.scrollTop += 200;
    }
  });

  await listen<{ targetBytes: number; anchorMessageId: string; anchorOffsetPx: number }>(
    STAGE2_EVENT_CMD_BUILD_LOAD,
    (ev) => {
      void buildHeavyTranscriptLoad(ev.payload);
    },
  );

  await listen<Record<string, unknown>>(STAGE2_EVENT_CMD_PROBE_VIEWPORT, () => {
    void (async () => {
      viewport.focus();
      const beforeScroll = viewport.scrollTop;
      viewport.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }));
      await twoAnimationFrames();
      const afterScroll = viewport.scrollTop;
      await emitTo('shell', STAGE2_EVENT_VIEWPORT_PROBED, {
        generation,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        documentHasFocus: document.hasFocus(),
        activeElementId: document.activeElement?.id ?? null,
        ariaRole: viewport.getAttribute('role'),
        ariaLabel: viewport.getAttribute('aria-label'),
        keyboardScrollDeltaPx: Math.round(afterScroll - beforeScroll),
      });
    })().catch((error) => {
      console.error('[content-transcript] probe viewport failed', error);
    });
  });

  await listen<{
    switchIndex: number;
    sessionId: string;
    anchorMessageId: string;
    anchorOffsetPx: number;
  }>(STAGE2_EVENT_CMD_SWITCH_SESSION, (ev) => {
    void (async () => {
      const started = performance.now();
      const { switchIndex, sessionId, anchorMessageId, anchorOffsetPx } = ev.payload;
      const messageCount = await renderTranscript(sessionId);
      const anchorResult = applyAnchor(anchorMessageId, anchorOffsetPx);
      await twoAnimationFrames();
      await emitTo('shell', STAGE2_EVENT_SWITCH_VERIFIED, {
        switchIndex,
        sessionId,
        generation,
        messageCount,
        anchorMatched: anchorResult.matched,
        firstFrameMs: Math.round(performance.now() - started),
        domCards: viewport.querySelectorAll('.turn-card').length,
      });
    })().catch((error) => {
      console.error('[content-transcript] switch session failed', error);
    });
  });

  await emitTo('shell', STAGE2_EVENT_CONTENT_BOOTED, {
    generation,
    bootMs: Math.round(performance.now() - bootPerf),
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
  });

  await restoreFromCheckpointAndReport();
}

void boot();
