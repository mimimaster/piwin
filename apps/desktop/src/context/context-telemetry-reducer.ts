import type {
  AssistantUsageMeasurement,
  SessionContextSnapshot,
} from '@piwin/contracts';

/** Same bound as inactive transcript warm: two left sessions. */
export const MAX_CONTEXT_TELEMETRY_WARM = 2;

/** A successful compact is delivered separately from its Host occupancy snapshot. */
type CompactionGap = { boundary: string; previousVersion: number };

export type ContextTelemetryWarmEntry = {
  compactionGap?: CompactionGap | undefined;
  snapshot: SessionContextSnapshot;
  lastRequestUsage: AssistantUsageMeasurement | null;
};

export type ContextTelemetryState = {
  hostInstanceId: string | null;
  selectedSessionId: string | null;
  selectionEpoch: number;
  capabilitySupported: boolean;
  disconnected: boolean;
  displayed: SessionContextSnapshot | null;
  compactionGap?: CompactionGap | undefined;
  lastRequestUsage: AssistantUsageMeasurement | null;
  warmBySessionId: Record<string, ContextTelemetryWarmEntry>;
  warmOrder: string[];
};

export type ContextTelemetryAction =
  | {
      type: 'select';
      sessionId: string | null;
      hostInstanceId?: string | null;
    }
  | {
      type: 'snapshot';
      snapshot: SessionContextSnapshot;
      source: 'hydrate' | 'live' | 'replay';
      awaitingTranscript?: boolean;
      hostInstanceId?: string | null;
    }
  | {
      type: 'last-request';
      sessionId: string;
      usage: AssistantUsageMeasurement | null;
    }
  | { type: 'capability'; supported: boolean }
  | { type: 'compacted'; sessionId: string; boundary: string }
  | { type: 'disconnect' }
  | { type: 'reconnect' }
  | { type: 'host-instance'; hostInstanceId: string | null }
  | { type: 'invalidate'; sessionId: string };

export function createInitialContextTelemetryState(): ContextTelemetryState {
  return {
    hostInstanceId: null,
    selectedSessionId: null,
    selectionEpoch: 0,
    capabilitySupported: false,
    disconnected: false,
    displayed: null,
    lastRequestUsage: null,
    warmBySessionId: {},
    warmOrder: [],
  };
}

export function applyContextTelemetry(
  state: ContextTelemetryState,
  action: ContextTelemetryAction,
): ContextTelemetryState {
  switch (action.type) {
    case 'capability':
      return state.capabilitySupported === action.supported
        ? state
        : { ...state, capabilitySupported: action.supported };
    case 'compacted': {
      const current = state.displayed;
      // The snapshot push can beat the buffered agent event. In that case
      // even a larger measured value is more authoritative than the estimate.
      if (
        !current ||
        current.sessionId !== action.sessionId ||
        state.selectedSessionId !== action.sessionId ||
        (current.contextBoundary.compactionBoundary === action.boundary &&
          current.phase !== 'compacting')
      ) return state;
      return {
        ...state,
        compactionGap: { boundary: action.boundary, previousVersion: current.contextVersion },
      };
    }
    case 'disconnect':
      return state.disconnected ? state : { ...state, disconnected: true };
    case 'reconnect':
      return state.disconnected ? { ...state, disconnected: false } : state;
    case 'host-instance':
      return resetForHostInstance(state, action.hostInstanceId);
    case 'select':
      return selectSession(state, action.sessionId, action.hostInstanceId);
    case 'last-request':
      return applyLastRequest(state, action.sessionId, action.usage);
    case 'snapshot':
      void action.awaitingTranscript;
      return applySnapshot(state, action);
    case 'invalidate':
      return invalidateSession(state, action.sessionId);
    default:
      return state;
  }
}

function resetForHostInstance(
  state: ContextTelemetryState,
  hostInstanceId: string | null,
): ContextTelemetryState {
  if (state.hostInstanceId === hostInstanceId) {
    return state;
  }
  return {
    ...createInitialContextTelemetryState(),
    hostInstanceId,
    selectedSessionId: state.selectedSessionId,
    selectionEpoch: state.selectionEpoch + 1,
    capabilitySupported: state.capabilitySupported,
  };
}

function selectSession(
  state: ContextTelemetryState,
  sessionId: string | null,
  hostInstanceId: string | null | undefined,
): ContextTelemetryState {
  let next = state;
  if (hostInstanceId !== undefined && hostInstanceId !== state.hostInstanceId) {
    next = resetForHostInstance(state, hostInstanceId);
  }
  const switching = next.selectedSessionId !== sessionId;
  if (!switching && next.selectedSessionId === sessionId) {
    return next;
  }
  let warmBySessionId = next.warmBySessionId;
  let warmOrder = next.warmOrder;
  if (switching && next.selectedSessionId && next.displayed) {
    const stashed = stashWarm(next, next.selectedSessionId, {
      snapshot: next.displayed,
      compactionGap: next.compactionGap,
      lastRequestUsage: next.lastRequestUsage,
    });
    warmBySessionId = stashed.warmBySessionId;
    warmOrder = stashed.warmOrder;
  }
  if (sessionId) {
    const warm = warmBySessionId[sessionId];
    return {
      ...next,
      selectedSessionId: sessionId,
      selectionEpoch: next.selectionEpoch + 1,
      displayed: warm?.snapshot ?? null,
      compactionGap: warm?.compactionGap,
      lastRequestUsage: warm?.lastRequestUsage ?? null,
      disconnected: next.disconnected,
      warmBySessionId,
      warmOrder,
    };
  }
  return {
    ...next,
    selectedSessionId: null,
    selectionEpoch: next.selectionEpoch + 1,
    displayed: null,
    compactionGap: undefined,
    lastRequestUsage: null,
    disconnected: next.disconnected,
    warmBySessionId,
    warmOrder,
  };
}

function applyLastRequest(
  state: ContextTelemetryState,
  sessionId: string,
  usage: AssistantUsageMeasurement | null,
): ContextTelemetryState {
  if (state.selectedSessionId !== sessionId) {
    return state;
  }
  if (state.lastRequestUsage === usage) {
    return state;
  }
  return { ...state, lastRequestUsage: usage };
}

function remainingGap(
  gap: CompactionGap | undefined,
  snapshot: SessionContextSnapshot,
): CompactionGap | undefined {
  // A late pre-compact sample can have a higher revision but the *same*
  // context version. Never allow it to bring the previous fill back.
  if (!gap || snapshot.contextVersion > gap.previousVersion ||
      (snapshot.contextBoundary.compactionBoundary === gap.boundary && snapshot.phase !== 'compacting')) {
    return undefined;
  }
  return gap;
}

function applySnapshot(
  state: ContextTelemetryState,
  action: Extract<ContextTelemetryAction, { type: 'snapshot' }>,
): ContextTelemetryState {
  let next = state;
  if (
    action.hostInstanceId !== undefined &&
    action.hostInstanceId !== state.hostInstanceId
  ) {
    next = resetForHostInstance(state, action.hostInstanceId);
    if (action.hostInstanceId !== undefined) {
      next = { ...next, selectedSessionId: state.selectedSessionId };
    }
  }
  if (next.selectedSessionId !== action.snapshot.sessionId) {
    return applyWarmSnapshot(next, action.snapshot);
  }
  const current = next.displayed;
  if (current && current.sessionId === action.snapshot.sessionId) {
    if (action.snapshot.revision < current.revision) {
      return next;
    }
    if (action.snapshot.revision === current.revision) {
      return next;
    }
  }
  return {
    ...next,
    displayed: action.snapshot,
    compactionGap: remainingGap(next.compactionGap, action.snapshot),
    disconnected: false,
  };
}

function invalidateSession(state: ContextTelemetryState, sessionId: string): ContextTelemetryState {
  const dropped = dropWarm(state.warmBySessionId, state.warmOrder, sessionId);
  const clearingDisplayed = state.selectedSessionId === sessionId && state.displayed !== null;
  if (!clearingDisplayed && dropped.warmBySessionId === state.warmBySessionId) {
    return state;
  }
  return {
    ...state,
    displayed: state.selectedSessionId === sessionId ? null : state.displayed,
    compactionGap: clearingDisplayed ? undefined : state.compactionGap,
    lastRequestUsage: state.selectedSessionId === sessionId ? null : state.lastRequestUsage,
    warmBySessionId: dropped.warmBySessionId,
    warmOrder: dropped.warmOrder,
  };
}

function applyWarmSnapshot(
  state: ContextTelemetryState,
  snapshot: SessionContextSnapshot,
): ContextTelemetryState {
  if (snapshot.phase === 'empty' || snapshot.phase === 'invalidated') {
    return dropWarmSession(state, snapshot.sessionId);
  }
  const existing = state.warmBySessionId[snapshot.sessionId];
  if (existing) {
    if (snapshot.revision < existing.snapshot.revision) {
      return state;
    }
    if (snapshot.revision === existing.snapshot.revision) {
      return state;
    }
  }
  const stashed = stashWarm(state, snapshot.sessionId, {
    snapshot,
    compactionGap: remainingGap(existing?.compactionGap, snapshot),
    lastRequestUsage: null,
  });
  return { ...state, ...stashed };
}

function dropWarmSession(
  state: ContextTelemetryState,
  sessionId: string,
): ContextTelemetryState {
  const dropped = dropWarm(state.warmBySessionId, state.warmOrder, sessionId);
  if (dropped.warmBySessionId === state.warmBySessionId) {
    return state;
  }
  return { ...state, ...dropped };
}

function dropWarm(
  byId: Record<string, ContextTelemetryWarmEntry>,
  order: string[],
  sessionId: string,
): Pick<ContextTelemetryState, 'warmBySessionId' | 'warmOrder'> {
  if (!byId[sessionId]) {
    return { warmBySessionId: byId, warmOrder: order };
  }
  const nextById = { ...byId };
  delete nextById[sessionId];
  return {
    warmBySessionId: nextById,
    warmOrder: order.filter((id) => id !== sessionId),
  };
}

function stashWarm(
  state: ContextTelemetryState,
  sessionId: string,
  entry: ContextTelemetryWarmEntry,
): Pick<ContextTelemetryState, 'warmBySessionId' | 'warmOrder'> {
  const nextById: Record<string, ContextTelemetryWarmEntry> = {
    ...state.warmBySessionId,
    [sessionId]: entry,
  };
  const nextOrder = [...state.warmOrder.filter((id) => id !== sessionId), sessionId];
  while (nextOrder.length > MAX_CONTEXT_TELEMETRY_WARM) {
    const evictId = nextOrder.shift();
    if (evictId) {
      delete nextById[evictId];
    }
  }
  return { warmBySessionId: nextById, warmOrder: nextOrder };
}

/** Prune warm context telemetry entries whose session ids are no longer warm. */
export function retainWarmContextTelemetry(
  state: ContextTelemetryState,
  keepSessionIds: ReadonlySet<string>,
): ContextTelemetryState {
  const nextOrder = state.warmOrder.filter(
    (id) => keepSessionIds.has(id) && state.warmBySessionId[id] !== undefined,
  );
  if (
    nextOrder.length === state.warmOrder.length &&
    Object.keys(state.warmBySessionId).length === nextOrder.length
  ) {
    return state;
  }
  const nextById: Record<string, ContextTelemetryWarmEntry> = {};
  for (const id of nextOrder) {
    const entry = state.warmBySessionId[id];
    if (entry !== undefined) {
      nextById[id] = entry;
    }
  }
  return { ...state, warmBySessionId: nextById, warmOrder: nextOrder };
}

