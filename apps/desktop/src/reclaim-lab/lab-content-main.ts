import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  loadComposerDraftStore,
  MAX_PERSISTED_COMPOSER_TEXT_CHARS,
} from '../composer/composer-draft-persistence.js';
import { readStoredTranscriptReadingPosition } from '../conversation/transcript-reading-storage.js';
import {
  buildArtifactDocumentUrl,
  createArtifactDocumentId,
} from '../artifact/artifact-document.js';
import {
  hostRequest,
  LAB_EVENT_CMD_BUILD_LOAD,
  LAB_EVENT_CMD_RESTORE,
  LAB_EVENT_CMD_UNMOUNT,
  LAB_EVENT_CONTENT_READY,
  LAB_EVENT_LOAD_BUILT,
  LAB_EVENT_RESTORE_DONE,
  LAB_EVENT_UNMOUNT_DONE,
  readPersistedLabContext,
  sleep,
  type LabNativeSnapshot,
  type LabWorkload,
  type PersistedLabContext,
  type RestoreDoneEvent,
} from './lab-protocol.js';

const params = new URLSearchParams(window.location.search);
const generation = Number(params.get('gen') ?? '1') || 1;
const bootStartPerf = performance.now();

const scrollContainer = document.getElementById('content-scroll') as HTMLDivElement;

const trackedCanvases: HTMLCanvasElement[] = [];
const trackedObjectUrls: string[] = [];
const trackedBitmaps: ImageBitmap[] = [];
const retainedArrays: Uint8Array[] = [];

function twoAnimationFrames(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });
}

function paintRichCanvas(canvas: HTMLCanvasElement, seed: number): void {
  // 2048x1024 RGBA = 8 MiB backing store (higher at 2x Retina backing layers)
  canvas.width = 2048;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  grad.addColorStop(0, `hsl(${(seed * 37) % 360}, 45%, 18%)`);
  grad.addColorStop(1, `hsl(${(seed * 37 + 120) % 360}, 55%, 28%)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#e6ebf2';
  ctx.font = '28px ui-monospace, Menlo, monospace';
  for (let row = 0; row < 20; row += 1) {
    ctx.fillText(
      `[Turn #${seed} Line ${row}] piwin desktop ordinary chat / compositor surface payload ${Math.sin(seed + row).toFixed(6)}`,
      36,
      54 + row * 48,
    );
  }
}

async function createDecodedImageElement(seed: number): Promise<HTMLImageElement> {
  const off = document.createElement('canvas');
  off.width = 1600;
  off.height = 900;
  const ctx = off.getContext('2d');
  if (ctx) {
    ctx.fillStyle = `hsl(${(seed * 53) % 360}, 35%, 22%)`;
    ctx.fillRect(0, 0, off.width, off.height);
    for (let i = 0; i < 40; i += 1) {
      ctx.fillStyle = `hsla(${(seed * 19 + i * 11) % 360}, 70%, 60%, 0.4)`;
      ctx.fillRect((i * 73) % 1400, (i * 41) % 760, 220, 140);
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = '32px sans-serif';
    ctx.fillText(`Decoded Chat Media Preview #${seed}`, 48, 84);
  }
  const blob = await new Promise<Blob | null>((resolve) => off.toBlob(resolve, 'image/png'));
  off.width = 0;
  off.height = 0;
  const img = document.createElement('img');
  img.className = 'heavy-img';
  if (blob) {
    const url = URL.createObjectURL(blob);
    trackedObjectUrls.push(url);
    img.src = url;
    try {
      await img.decode();
    } catch {
      // Ignore decode interruption
    }
  }
  return img;
}

async function mountRealArtifactFrame(seed: number): Promise<HTMLIFrameElement> {
  const docId = createArtifactDocumentId();
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; background: #101520; color: #dbe7ff; font-family: ui-monospace, Menlo, monospace; padding: 10px; }
  canvas { width: 100%; height: 150px; display: block; border-radius: 6px; }
</style>
</head>
<body>
  <div>piwin-artifact sandbox #${seed}</div>
  <canvas id="c" width="2048" height="1024"></canvas>
  <script>
    const c = document.getElementById('c');
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#1b263b';
    ctx.fillRect(0, 0, c.width, c.height);
    for (let i = 0; i < 120; i++) {
      ctx.fillStyle = 'hsl(' + ((i * 29 + ${seed} * 17) % 360) + ',65%,55%)';
      ctx.fillRect((i * 67) % 1900, (i * 43) % 900, 180, 110);
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = '30px Menlo';
    ctx.fillText('Artifact Sandbox Surface #' + ${seed}, 40, 80);
    // Hold modest decoded buffer inside iframe to simulate real interactive chart/canvas artifact
    window.__labBuf = new Uint8Array(8 * 1024 * 1024);
    for (let i = 0; i < window.__labBuf.length; i += 4096) window.__labBuf[i] = (${seed} + i) & 255;
  </script>
</body>
</html>`;
  await invoke('artifact_document_put', { id: docId, html });
  const iframe = document.createElement('iframe');
  iframe.className = 'artifact-frame';
  iframe.sandbox.add('allow-scripts');
  iframe.src = buildArtifactDocumentUrl(docId, html);
  return iframe;
}

async function renderHostTranscriptBase(
  sessionId: string,
  workload: LabWorkload,
): Promise<{ messageCount: number; messageIds: string[]; artifactRestored: boolean }> {
  const res = await hostRequest({ type: 'session/messages', sessionId });
  const rawMessages = Array.isArray(res.data?.messages)
    ? (res.data.messages as Array<{ id?: unknown; role?: unknown; content?: unknown; text?: unknown }>)
    : [];

  scrollContainer.innerHTML = '';
  const ids: string[] = [];

  for (let i = 0; i < rawMessages.length; i += 1) {
    const msg = rawMessages[i]!;
    const msgId = typeof msg.id === 'string' ? msg.id : `host-msg-${i}`;
    ids.push(msgId);
    const card = document.createElement('article');
    card.className = 'turn-card';
    card.dataset.messageId = msgId;

    const header = document.createElement('div');
    header.className = 'turn-header';
    header.textContent = `Message ${i + 1}/${rawMessages.length} · id=${msgId} · role=${String(msg.role ?? 'unknown')} · gen=${generation}`;
    card.appendChild(header);

    const body = document.createElement('pre');
    body.className = 'turn-code';
    const textContent =
      typeof msg.text === 'string'
        ? msg.text
        : typeof msg.content === 'string'
          ? msg.content
          : JSON.stringify(msg.content ?? msg, null, 2);
    body.textContent = textContent;
    card.appendChild(body);
    scrollContainer.appendChild(card);
  }

  // Add fixed baseline visible transcript turns so scroll height always supports exact anchor restoration
  for (let i = 0; i < 24; i += 1) {
    const syntheticId = `synthetic-turn-${i + 1}`;
    const card = document.createElement('article');
    card.className = 'turn-card';
    card.dataset.messageId = syntheticId;
    const header = document.createElement('div');
    header.className = 'turn-header';
    header.textContent = `Transcript Turn #${i + 1} · id=${syntheticId} · gen=${generation}`;
    card.appendChild(header);

    const code = document.createElement('pre');
    code.className = 'turn-code';
    code.textContent = `// Expanded tool output & code block for ${syntheticId}\n${'const sampleLine = "piwin desktop transcript payload";\n'.repeat(12)}`;
    card.appendChild(code);
    scrollContainer.appendChild(card);
  }

  // Render one canonical visible preview card (identical across A, B, C after restore)
  let artifactRestored = false;
  if (workload === 'browser-artifact') {
    const previewCard = document.createElement('article');
    previewCard.className = 'turn-card';
    previewCard.dataset.messageId = 'canonical-artifact-preview';
    const h = document.createElement('div');
    h.className = 'turn-header';
    h.textContent = `Restored Artifact + Browser Mirror Surface · gen=${generation}`;
    previewCard.appendChild(h);
    const frame = await mountRealArtifactFrame(1000 + generation);
    previewCard.appendChild(frame);
    const mirrorCanvas = document.createElement('canvas');
    mirrorCanvas.className = 'heavy-canvas';
    paintRichCanvas(mirrorCanvas, 1000 + generation);
    trackedCanvases.push(mirrorCanvas);
    previewCard.appendChild(mirrorCanvas);
    scrollContainer.appendChild(previewCard);
    artifactRestored = true;
  } else {
    const previewCard = document.createElement('article');
    previewCard.className = 'turn-card';
    previewCard.dataset.messageId = 'canonical-chat-preview';
    const h = document.createElement('div');
    h.className = 'turn-header';
    h.textContent = `Restored Chat Inline Media Preview · gen=${generation}`;
    previewCard.appendChild(h);
    const canvas = document.createElement('canvas');
    canvas.className = 'heavy-canvas';
    paintRichCanvas(canvas, 100 + generation);
    trackedCanvases.push(canvas);
    previewCard.appendChild(canvas);
    scrollContainer.appendChild(previewCard);
  }

  return { messageCount: rawMessages.length, messageIds: ids, artifactRestored };
}

function applyReadingAnchor(messageId: string, offsetPx: number): {
  restoredMessageId: string | null;
  actualOffsetPx: number | null;
  matched: boolean;
} {
  const target = scrollContainer.querySelector(
    `[data-message-id="${CSS.escape(messageId)}"]`,
  ) as HTMLElement | null;
  if (!target) {
    return { restoredMessageId: null, actualOffsetPx: null, matched: false };
  }
  const desiredTop = Math.max(0, target.offsetTop + offsetPx);
  scrollContainer.scrollTop = desiredTop;
  const actualOffset = Math.round(scrollContainer.scrollTop - target.offsetTop);
  return {
    restoredMessageId: messageId,
    actualOffsetPx: actualOffset,
    matched: Math.abs(actualOffset - offsetPx) <= 4,
  };
}

function releaseAllTrackedResources(): { clearedCanvases: number; revokedUrls: number } {
  const clearedCanvases = trackedCanvases.length;
  for (const canvas of trackedCanvases) {
    canvas.width = 0;
    canvas.height = 0;
  }
  trackedCanvases.length = 0;

  for (const bmp of trackedBitmaps) {
    try {
      bmp.close();
    } catch {
      // Ignore already-closed bitmap
    }
  }
  trackedBitmaps.length = 0;

  const revokedUrls = trackedObjectUrls.length;
  for (const url of trackedObjectUrls) {
    URL.revokeObjectURL(url);
  }
  trackedObjectUrls.length = 0;
  retainedArrays.length = 0;

  scrollContainer.innerHTML =
    '<div class="unmounted-placeholder">Content unmounted & caches cleared (Group A unload window)</div>';
  return { clearedCanvases, revokedUrls };
}

async function querySelfFootprintBytes(): Promise<number | null> {
  const snap = await invoke<LabNativeSnapshot>('lab_sample_snapshot');
  const selfWv = snap.webviews.find((w) => w.label === `content-gen-${generation}`);
  return selfWv?.footprintBytes ?? null;
}

async function buildHeavyWorkload(cmd: {
  workload: LabWorkload;
  targetBytes: number;
  sessionId: string;
  anchorMessageId: string;
  anchorOffsetPx: number;
  maxBuildMs: number;
}): Promise<void> {
  const started = performance.now();
  await renderHostTranscriptBase(cmd.sessionId, cmd.workload);

  let batchesBuilt = 0;
  let canvasCount = trackedCanvases.length;
  let imageCount = 0;
  let artifactFrameCount = cmd.workload === 'browser-artifact' ? 1 : 0;
  let measuredFootprint: number | null = await querySelfFootprintBytes();

  // Grow realistic WebContent memory (compositor tiles, IOSurface backing stores,
  // decoded images, WebKit malloc) until native proc_pid_rusage crosses targetBytes (>= 2.05 GiB).
  while (
    (measuredFootprint === null || measuredFootprint < cmd.targetBytes) &&
    performance.now() - started < cmd.maxBuildMs &&
    batchesBuilt < 400
  ) {
    batchesBuilt += 1;
    const card = document.createElement('article');
    card.className = 'turn-card';
    card.dataset.messageId = `heavy-batch-${batchesBuilt}`;

    const header = document.createElement('div');
    header.className = 'turn-header';
    header.textContent = `Heavy ${cmd.workload} Turn #${batchesBuilt} · footprint=${
      measuredFootprint ? `${(measuredFootprint / (1024 * 1024)).toFixed(0)} MiB` : '?'
    }`;
    card.appendChild(header);

    const toolOut = document.createElement('pre');
    toolOut.className = 'turn-code';
    toolOut.textContent = `// Long tool output batch ${batchesBuilt}\n${'0123456789abcdef '.repeat(120)}\n`.repeat(12);
    card.appendChild(toolOut);

    const grid = document.createElement('div');
    grid.className = 'heavy-surface-grid';

    if (cmd.workload === 'browser-artifact') {
      // Independent control: real piwin-artifact sandbox iframes + Browser Mirror canvas frames
      if (batchesBuilt % 3 === 1 && artifactFrameCount < 16) {
        const frame = await mountRealArtifactFrame(batchesBuilt);
        card.appendChild(frame);
        artifactFrameCount += 1;
      }
      for (let k = 0; k < 4; k += 1) {
        const c = document.createElement('canvas');
        c.className = 'heavy-canvas';
        paintRichCanvas(c, batchesBuilt * 10 + k);
        trackedCanvases.push(c);
        canvasCount += 1;
        grid.appendChild(c);
      }
    } else {
      // Ordinary chat heavy workload: compositor canvas layers + decoded media bitmaps + DOM/malloc
      for (let k = 0; k < 3; k += 1) {
        const c = document.createElement('canvas');
        c.className = 'heavy-canvas';
        paintRichCanvas(c, batchesBuilt * 10 + k);
        trackedCanvases.push(c);
        canvasCount += 1;
        grid.appendChild(c);
      }
      if (batchesBuilt % 2 === 0) {
        const img = await createDecodedImageElement(batchesBuilt);
        imageCount += 1;
        grid.appendChild(img);
      }
      // Touch a 4 MiB buffer representing long parsed markdown/syntax/tool-output payload
      const buf = new Uint8Array(4 * 1024 * 1024);
      for (let offset = 0; offset < buf.length; offset += 4096) {
        buf[offset] = (batchesBuilt + offset) & 255;
      }
      retainedArrays.push(buf);
    }

    card.appendChild(grid);
    scrollContainer.appendChild(card);

    // Scroll to force WebCore tile rasterization & compositor layer backing allocation
    scrollContainer.scrollTop = scrollContainer.scrollHeight;
    await twoAnimationFrames();

    if (batchesBuilt % 3 === 0) {
      measuredFootprint = await querySelfFootprintBytes();
    }
  }

  measuredFootprint = await querySelfFootprintBytes();
  // Return to the target reading anchor before triggering A / B / C
  applyReadingAnchor(cmd.anchorMessageId, cmd.anchorOffsetPx);
  await twoAnimationFrames();

  await invoke('lab_emit_to_shell', {
    event: LAB_EVENT_LOAD_BUILT,
    payload: {
      generation,
      workload: cmd.workload,
      batchesBuilt,
      canvasCount,
      imageCount,
      artifactFrameCount,
      turnCount: scrollContainer.children.length,
      anchorMessageId: cmd.anchorMessageId,
      anchorOffsetPx: cmd.anchorOffsetPx,
      elapsedMs: Math.round(performance.now() - started),
      reachedTarget: measuredFootprint !== null && measuredFootprint >= cmd.targetBytes,
      measuredFootprintBytes: measuredFootprint,
    },
  });
}

async function performRestoreAndVerify(ctx: PersistedLabContext, triggerStartPerf: number): Promise<void> {
  const fetchStart = performance.now();
  const rendered = await renderHostTranscriptBase(ctx.sessionId, ctx.workload);
  const hostFetchMs = Math.round(performance.now() - fetchStart);

  // Restore reading position from real localStorage store
  const storedReading = readStoredTranscriptReadingPosition(ctx.sessionId);
  const targetMessageId = storedReading?.anchor?.messageId ?? ctx.anchorMessageId;
  const targetOffsetPx = storedReading?.anchor?.offset ?? ctx.anchorOffsetPx;
  const anchorOutcome = applyReadingAnchor(targetMessageId, targetOffsetPx);

  // Verify real composer draft persistence
  const draftStore = loadComposerDraftStore(ctx.hostInstanceId);
  const normalDraft = draftStore?.drafts.find((d) => d.id === ctx.normalDraftId);
  const overLimitDraft = draftStore?.drafts.find((d) => d.id === ctx.overLimitDraftId);
  const sessionSnap = draftStore?.sessionSnapshots.find((s) => s.sessionId === ctx.sessionId);

  // Verify real Host background Job continuity & log streaming
  const jobListRes = await hostRequest({ type: 'job/list' });
  const jobs = Array.isArray(jobListRes.data?.jobs)
    ? (jobListRes.data.jobs as Array<{ jobId?: string; id?: string; status?: string }>)
    : [];
  const jobRecord = jobs.find((j) => (j.jobId ?? j.id) === ctx.jobId);
  let logChunkCount = 0;
  let latestLogLine: string | null = null;
  if (jobRecord) {
    const logsRes = await hostRequest({
      type: 'job/logs',
      input: { jobId: ctx.jobId, afterCursor: 0, maxBytes: 16_384 },
    });
    const chunks = Array.isArray(logsRes.data?.chunks)
      ? (logsRes.data.chunks as Array<{ text?: string }>)
      : [];
    logChunkCount = chunks.length;
    const joined = chunks.map((c) => c.text ?? '').join('');
    const lines = joined.trim().split('\n').filter(Boolean);
    latestLogLine = lines.length > 0 ? lines[lines.length - 1]! : null;
  }

  await twoAnimationFrames();
  const firstMeaningfulFrameMs = Math.round(performance.now() - triggerStartPerf);

  const payload: RestoreDoneEvent = {
    generation,
    firstMeaningfulFrameMs,
    hostFetchMs,
    sessionId: ctx.sessionId,
    restoredMessageCount: rendered.messageCount,
    anchorExpectedMessageId: ctx.anchorMessageId,
    anchorRestoredMessageId: anchorOutcome.restoredMessageId,
    anchorExpectedOffsetPx: ctx.anchorOffsetPx,
    anchorActualOffsetPx: anchorOutcome.actualOffsetPx,
    anchorMatched: anchorOutcome.matched,
    draftCheck: {
      partitionId: ctx.hostInstanceId,
      normalDraftExactMatch: normalDraft?.text === ctx.normalDraftText,
      normalDraftLength: normalDraft?.text.length ?? 0,
      normalDraftContextRefsMatched:
        (normalDraft?.contextRefs.length ?? 0) === 1 &&
        normalDraft?.contextRefs[0]?.kind === 'file',
      normalDraftAttachmentHintMatched:
        normalDraft?.attachmentHints.some((h) => h.name === 'reclaim-diagram.png') ?? false,
      overLimitDraftLength: overLimitDraft?.text.length ?? 0,
      overLimitWasTruncatedToMax:
        overLimitDraft?.text.length === MAX_PERSISTED_COMPOSER_TEXT_CHARS,
      sessionSnapshotExactMatch: sessionSnap?.text === ctx.sessionSnapshotText,
    },
    jobCheck: {
      jobId: ctx.jobId,
      found: jobRecord !== undefined,
      status: typeof jobRecord?.status === 'string' ? jobRecord.status : null,
      logChunkCount,
      latestLogLine,
    },
    artifactRestored: rendered.artifactRestored,
    timestampMs: Date.now(),
  };

  await invoke('lab_emit_to_shell', {
    event: LAB_EVENT_RESTORE_DONE,
    payload,
  });
}

async function bootContent(): Promise<void> {
  await listen<{
    workload: LabWorkload;
    targetBytes: number;
    sessionId: string;
    anchorMessageId: string;
    anchorOffsetPx: number;
    maxBuildMs: number;
  }>(LAB_EVENT_CMD_BUILD_LOAD, (ev) => {
    void buildHeavyWorkload(ev.payload);
  });

  await listen<Record<string, unknown>>(LAB_EVENT_CMD_UNMOUNT, () => {
    const started = performance.now();
    const stats = releaseAllTrackedResources();
    void invoke('lab_emit_to_shell', {
      event: LAB_EVENT_UNMOUNT_DONE,
      payload: {
        generation,
        ...stats,
        elapsedMs: Math.round(performance.now() - started),
      },
    });
  });

  await listen<{ triggerMs?: number }>(LAB_EVENT_CMD_RESTORE, () => {
    const ctx = readPersistedLabContext();
    if (!ctx) return;
    void performRestoreAndVerify(ctx, performance.now());
  });

  await invoke('lab_emit_to_shell', {
    event: LAB_EVENT_CONTENT_READY,
    payload: {
      generation,
      bootMs: Math.round(performance.now() - bootStartPerf),
      timestampMs: Date.now(),
    },
  });

  // Auto-restore on Group B (reload with actionStartedAtMs > 0) or Group C (generation >= 2)
  const existingCtx = readPersistedLabContext();
  if (existingCtx && existingCtx.actionStartedAtMs > 0) {
    if (generation >= 2 || existingCtx.group === 'B') {
      await sleep(20);
      await performRestoreAndVerify(existingCtx, bootStartPerf);
    }
  }
}

void bootContent();
