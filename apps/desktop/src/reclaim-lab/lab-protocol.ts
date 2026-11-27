import { invoke } from '@tauri-apps/api/core';

export type LabGroup = 'A' | 'B' | 'C';
export type LabWorkload = 'chat' | 'browser-artifact';

export type LabConfig = {
  trialId: string;
  group: LabGroup;
  workload: LabWorkload;
  targetGib: number;
  clearProcessCacheInC: boolean;
  wkCloseBeforeDropInC?: boolean;
  unloadWindowMs: number;
  sampleSeconds: number[];
  reportPath: string;
  piwinRoot: string;
  maxLoadBuildSeconds?: number;
};

export type ProcessSnapshot = {
  pid: number;
  alive: boolean;
  startClock?: string;
  footprintBytes?: number;
  residentBytes?: number;
};

export type WebviewSnapshot = {
  label: string;
  pid: number | null;
  startClock?: string | null;
  footprintBytes?: number | null;
  residentBytes?: number | null;
};

export type RetiredSnapshot = {
  label: string;
  pid: number | null;
  startClock?: string | null;
  footprintBytesBeforeClose?: number | null;
  closedAtMs: number;
  clearProcessCache: boolean;
  stillAlive: boolean;
  currentFootprintBytes?: number | null;
};

export type LabNativeSnapshot = {
  timestampMs: number;
  activeContentLabel: string | null;
  desktop: ProcessSnapshot;
  host: ProcessSnapshot | null;
  webviews: WebviewSnapshot[];
  retired: RetiredSnapshot[];
};

export type ContentReadyEvent = {
  generation: number;
  bootMs: number;
  timestampMs: number;
};

export type LoadBuiltEvent = {
  generation: number;
  workload: LabWorkload;
  batchesBuilt: number;
  canvasCount: number;
  imageCount: number;
  artifactFrameCount: number;
  turnCount: number;
  anchorMessageId: string;
  anchorOffsetPx: number;
  elapsedMs: number;
  reachedTarget: boolean;
  measuredFootprintBytes: number | null;
};

export type UnmountDoneEvent = {
  generation: number;
  clearedCanvases: number;
  revokedUrls: number;
  elapsedMs: number;
};

export type RestoreDoneEvent = {
  generation: number;
  firstMeaningfulFrameMs: number;
  hostFetchMs: number;
  sessionId: string;
  restoredMessageCount: number;
  anchorExpectedMessageId: string;
  anchorRestoredMessageId: string | null;
  anchorExpectedOffsetPx: number;
  anchorActualOffsetPx: number | null;
  anchorMatched: boolean;
  draftCheck: {
    partitionId: string;
    normalDraftExactMatch: boolean;
    normalDraftLength: number;
    normalDraftContextRefsMatched: boolean;
    normalDraftAttachmentHintMatched: boolean;
    overLimitDraftLength: number;
    overLimitWasTruncatedToMax: boolean;
    sessionSnapshotExactMatch: boolean;
  };
  jobCheck: {
    jobId: string;
    found: boolean;
    status: string | null;
    logChunkCount: number;
    latestLogLine: string | null;
  };
  artifactRestored: boolean;
  timestampMs: number;
};

export const LAB_EVENT_CONTENT_READY = 'reclaim-lab:content-ready';
export const LAB_EVENT_CMD_BUILD_LOAD = 'reclaim-lab:cmd-build-load';
export const LAB_EVENT_LOAD_BUILT = 'reclaim-lab:load-built';
export const LAB_EVENT_CMD_UNMOUNT = 'reclaim-lab:cmd-unmount';
export const LAB_EVENT_UNMOUNT_DONE = 'reclaim-lab:unmount-done';
export const LAB_EVENT_CMD_RESTORE = 'reclaim-lab:cmd-restore';
export const LAB_EVENT_RESTORE_DONE = 'reclaim-lab:restore-done';

export const LAB_CONTEXT_STORAGE_KEY = 'piwin.reclaim-lab.active-context.v1';

export type PersistedLabContext = {
  trialId: string;
  group: LabGroup;
  workload: LabWorkload;
  hostInstanceId: string;
  sessionId: string;
  jobId: string;
  anchorMessageId: string;
  anchorOffsetPx: number;
  normalDraftId: string;
  normalDraftText: string;
  overLimitDraftId: string;
  overLimitDraftExpectedLength: number;
  sessionSnapshotText: string;
  actionStartedAtMs: number;
};

export type HostResponseEnvelope = {
  type?: string;
  id?: string;
  success?: boolean;
  data?: Record<string, unknown>;
  error?: { message?: string; code?: string };
};

let labIdempotencySeq = 0;

export async function hostRequest(
  command: Record<string, unknown>,
  timeoutMs = 30_000,
): Promise<HostResponseEnvelope> {
  labIdempotencySeq += 1;
  const idempotencyKey =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `reclaim-lab-${Date.now()}-${labIdempotencySeq}`;
  const envelope = {
    v: 1,
    command,
    idempotencyKey,
    clientPrincipalId: 'reclaim-lab',
  };
  const res = await invoke<HostResponseEnvelope>('host_request', {
    command: envelope,
    timeoutMs,
  });
  if (res && res.success === false) {
    throw new Error(
      `host_request ${String(command.type)} failed: ${res.error?.message ?? JSON.stringify(res)}`,
    );
  }
  return res;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function formatMib(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return 'n/a';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

export function buildDeterministicLongText(prefix: string, targetChars: number): string {
  const unit = `${prefix} — 中文草稿保真校验 / TypeScript architecture invariant check 0123456789abcdef\n`;
  let out = '';
  while (out.length < targetChars) {
    out += unit;
  }
  return out.slice(0, targetChars);
}

export function readPersistedLabContext(): PersistedLabContext | null {
  try {
    const raw = window.localStorage.getItem(LAB_CONTEXT_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as PersistedLabContext;
  } catch {
    return null;
  }
}

export function writePersistedLabContext(ctx: PersistedLabContext): void {
  window.localStorage.setItem(LAB_CONTEXT_STORAGE_KEY, JSON.stringify(ctx));
}
