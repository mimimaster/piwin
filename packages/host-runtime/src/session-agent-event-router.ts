/**
 * Session.subscribe AgentEvent routing. HostRuntime.bindSession calls this
 * so a late/replaced generation cannot reach transcript, usage, hooks, or UI.
 */
import type { AgentEvent } from '@piwin/contracts';
import { formatError, isRunTerminal } from '@piwin/contracts';
import { isToolboxCatalogLookup } from '@piwin/session';
import { enrichAgentEventSessionModel } from './agent-event-session-model.js';
import { enrichAgentEventDocumentTargets } from './document-targets.js';
import { shouldSuppressControlledAbortError } from './run-agent-event-policy.js';
import { getPiwinRoot } from './paths.js';
import { formatFilesTouchedBlock, normalizeCompactionFileOps } from './compaction-file-ops.js';
import type { HostRuntimeKernel } from './host-runtime-kernel.js';
import { failRunForToolLoopStall } from './tools/tool-loop-breaker.js';
import { maybeEstimateExternalSessionContext } from './session-external-context.js';

export function readEventRunId(event: AgentEvent): string | undefined {
  return 'runId' in event && typeof event.runId === 'string' ? event.runId : undefined;
}

export function hasExplicitRunId(event: AgentEvent): boolean {
  return 'runId' in event && typeof event.runId === 'string';
}

export function routeSessionAgentEvent(
  deps: HostRuntimeKernel,
  session: { id: string },
  event: AgentEvent,
  boundRuntimeGenerationId: string | undefined,
  parentSessionId: string | undefined,
  projectPath: string | undefined,
): void {
  const currentRuntimeGenerationId = deps.runtimeController.getStatus(session.id).generationId;
  if (event.type === 'context/measurement' || event.type === 'usage/finalized') {
    routeContextTelemetryEvent(deps, session.id, event, boundRuntimeGenerationId, currentRuntimeGenerationId);
    return;
  }
  if (currentRuntimeGenerationId !== boundRuntimeGenerationId) {
    // A late callback from a disposed generation must not reach transcript,
    // usage, hooks, or UI state after replacement/recovery.
    return;
  }
  const activeRun = deps.runRegistry.getForegroundRun(session.id);
  const correlation = deps.runEventCorrelator.correlate(
    session.id,
    event,
    activeRun?.runId,
    deps.runExecutionContext.getStore(),
  );
  const correlatedEvent = correlation.event;
  if (!correlation.accepted) {
    if (!hasExplicitRunId(event)) {
      deps.push({
        type: 'host/log',
        level: 'warn',
        message: `discarded uncorrelated session event: ${event.type}`,
      });
    }
    return;
  }
  const correlatedRunId = readEventRunId(correlatedEvent);
  const activeRunId = activeRun?.runId;
  const correlatedRun = correlatedRunId ? deps.runRegistry.get(correlatedRunId) : undefined;
  const correlatedRunSignal =
    correlatedRunId === undefined ? undefined : deps.runRegistry.getSignal(correlatedRunId);
  const correlatedAbortReason =
    correlatedRunId === undefined ? undefined : deps.runRegistry.getAbortReason(correlatedRunId);
  if (
    shouldSuppressControlledAbortError(correlatedEvent, {
      ...(correlatedRunSignal !== undefined ? { signal: correlatedRunSignal } : {}),
      ...(correlatedRun !== undefined ? { runStatus: correlatedRun.status } : {}),
      ...(correlatedRunId !== undefined
        ? { pauseRequested: deps.runRegistry.isPauseRequested(correlatedRunId) }
        : {}),
      ...(correlatedAbortReason !== undefined ? { abortReason: correlatedAbortReason } : {}),
    })
  ) {
    return;
  }
  if (
    correlatedRunId !== undefined &&
    ((correlatedRun !== undefined && isRunTerminal(correlatedRun.status)) ||
      (activeRunId !== undefined && correlatedRunId !== activeRunId))
  ) {
    // Context-owned events can have no explicit runId. The correlator
    // annotates them, and this second check prevents old async callbacks
    // from reaching push, hooks, usage, or transcript recording.
    return;
  }
  if (correlatedEvent.type === 'message/native_context') {
    // Native context copies are host-internal (spec: session-conversation-tree
    // §4.3): persist through the recorder, never push to clients, hooks,
    // usage, naming, or the pet reducer.
    const nativeRecorder = deps.transcriptRecorders.get(session.id);
    if (nativeRecorder) {
      void nativeRecorder.recordEvent(correlatedEvent).catch((error: unknown) => {
        const message = formatError(error);
        deps.push({
          type: 'host/log',
          level: 'warn',
          message: `native context write failed: ${message}`,
        });
      });
    }
    return;
  }
  if (correlatedEvent.type === 'usage/update') {
    // Occupancy/billing use context/measurement and usage/finalized. Compatible
    // usage/update is a finalized projection from the coordinator only.
    return;
  }
  // Attach logical documentTargets for Doc Preview without rewriting
  // targetPaths (actual tool evidence stays intact).
  const projectPathForTargets = deps.sessionProjects.get(session.id) ?? projectPath ?? null;
  let eventForClients = enrichAgentEventSessionModel(
    enrichAgentEventDocumentTargets(correlatedEvent, {
      ...(projectPathForTargets ? { projectPath: projectPathForTargets } : {}),
      piwinRoot: getPiwinRoot(deps.options.piwinRoot),
    }),
    deps.sessionModels.get(session.id),
  );
  if (eventForClients.type === 'compaction/end' && eventForClients.fileOps) {
    const fileOps = normalizeCompactionFileOps(eventForClients.fileOps);
    eventForClients = { ...eventForClients, fileOps };
    deps.sessionFilesTouched.set(session.id, formatFilesTouchedBlock(fileOps));
  }
  const recorder = deps.transcriptRecorders.get(session.id);
  // Queue the write before notifying clients so a subsequent snapshot read
  // can flush it, even when a recipient opens the row immediately.
  if (recorder) {
    void recorder.recordEvent(eventForClients).catch((error: unknown) => {
      const message = formatError(error);
      deps.push({
        type: 'host/log',
        level: 'warn',
        message: `transcript event write failed: ${message}`,
      });
    });
  }
  const clientEvent =
    recorder &&
    eventForClients.type === 'tool/end' &&
    !eventForClients.isError &&
    eventForClients.presentation?.output?.text.trim() &&
    isToolboxCatalogLookup(eventForClients.presentation)
      ? {
          ...eventForClients,
          presentation: { ...eventForClients.presentation, outputAvailableOnDemand: true as const },
        }
      : eventForClients;
  deps.push({ type: 'event', sessionId: session.id, event: clientEvent });
  // Forward child session events to parent for inline subagent stream UX.
  if (parentSessionId) {
    deps.push({
      type: 'subagent/stream',
      parentSessionId,
      childSessionId: session.id,
      event: eventForClients,
    });
  }
  void deps.ensurePetStateStore().then((store) => store.reduce(eventForClients));
  const eventRunId = correlatedRunId ?? activeRunId;
  if (eventRunId !== undefined) {
    deps.runRegistry.noteAgentEvent(eventRunId, eventForClients);
    observeToolLoopProgress(deps, session.id, eventRunId, eventForClients);
  }
  if (eventForClients.type === 'permission/request') {
    deps.push({
      type: 'permission/request',
      sessionId: session.id,
      requestId: eventForClients.requestId,
      action: eventForClients.action,
      detail: eventForClients.detail,
      defaultDecision: eventForClients.defaultDecision,
      ...(eventForClients.runId ? { runId: eventForClients.runId } : {}),
    });
  }
  if (eventForClients.type === 'compaction/start') {
    void deps.sessionContextCoordinator?.noteCompactionStart(session.id).catch((error: unknown) => {
      logCoordinatorFailure(deps, error);
    });
  }
  if (eventForClients.type === 'compaction/end' && eventForClients.ok === true) {
    // The summary may have dropped the scheme preamble; next send resends it.
    deps.orchestrationSchemeInjectedKeys.delete(session.id);
  }
  if (eventForClients.type === 'compaction/end') {
    void deps.sessionContextCoordinator
      ?.noteCompactionEnd(session.id, {
        // An omitted status is not proof that Pi committed a boundary. The
        // mapper normally supplies a boolean, but fail closed for legacy or
        // custom adapters so an unknown end cannot advance context state.
        ok: eventForClients.ok === true,
        ...(typeof eventForClients.tokensAfter === 'number'
          ? { tokensAfter: eventForClients.tokensAfter }
          : {}),
        ...(typeof eventForClients.tokensBefore === 'number'
          ? { tokensBefore: eventForClients.tokensBefore }
          : {}),
      })
      .catch((error: unknown) => {
        logCoordinatorFailure(deps, error);
      });
  }
  noteResponseEvidenceFromEvent(deps, session.id, eventForClients, correlatedRunId ?? activeRunId);
  // CE-NAME: capture the assistant reply from the event stream so
  // auto-naming can give the LLM title generator exchange context.
  const replyRunId = correlatedRunId ?? activeRunId;
  if (correlatedEvent.type === 'message/start' && correlatedEvent.role === 'assistant') {
    deps.assistantTextBuffers.set(correlatedEvent.messageId, '');
    if (replyRunId) {
      deps.runIdleLoopMonitor?.noteMessageStart(replyRunId, correlatedEvent.messageId);
    }
  } else if (correlatedEvent.type === 'message/text_delta') {
    const buffer = deps.assistantTextBuffers.get(correlatedEvent.messageId);
    if (buffer !== undefined) {
      const nextText = buffer + correlatedEvent.delta;
      recordAssistantReply(deps, correlatedEvent.messageId, nextText, replyRunId);
      if (replyRunId) {
        deps.runIdleLoopMonitor?.observeText(replyRunId, {
          messageId: correlatedEvent.messageId,
          text: nextText,
        });
      }
    }
  } else if (correlatedEvent.type === 'message/text_snapshot') {
    const buffer = deps.assistantTextBuffers.get(correlatedEvent.messageId);
    if (buffer !== undefined) {
      recordAssistantReply(deps, correlatedEvent.messageId, correlatedEvent.text, replyRunId);
      if (replyRunId) {
        deps.runIdleLoopMonitor?.observeText(replyRunId, {
          messageId: correlatedEvent.messageId,
          text: correlatedEvent.text,
        });
      }
    }
  } else if (correlatedEvent.type === 'message/end') {
    const reply = deps.assistantTextBuffers.get(correlatedEvent.messageId);
    if (reply !== undefined) {
      deps.assistantTextBuffers.delete(correlatedEvent.messageId);
      if (replyRunId) {
        deps.runAssistantReply.set(replyRunId, reply);
        deps.runIdleLoopMonitor?.noteMessageEnd(replyRunId, correlatedEvent.messageId);
      }
    }
    void maybeEstimateExternalSessionContext(deps, session.id);
  }
  // CE-HOOK: arm matching hooks on normalized AgentEvent (best-effort, never fails turn).
  void deps.dispatchHooksForAgentEvent(session.id, eventForClients).catch((error: unknown) => {
    const message = formatError(error);
    deps.push({
      type: 'host/log',
      level: 'warn',
      message: `hook dispatch failed: ${message}`,
    });
  });
}

function routeContextTelemetryEvent(
  deps: HostRuntimeKernel,
  sessionId: string,
  event: Extract<AgentEvent, { type: 'context/measurement' | 'usage/finalized' }>,
  boundRuntimeGenerationId: string | undefined,
  currentRuntimeGenerationId: string | undefined,
): void {
  const measurement = event.measurement;
  if (measurement.sessionId !== sessionId) {
    return;
  }
  if (
    measurement.runtimeGenerationId !== undefined &&
    boundRuntimeGenerationId !== undefined &&
    measurement.runtimeGenerationId !== boundRuntimeGenerationId
  ) {
    return;
  }
  if (currentRuntimeGenerationId !== boundRuntimeGenerationId) {
    return;
  }
  const coordinator = deps.sessionContextCoordinator;
  if (coordinator === undefined) {
    return;
  }
  if (event.type === 'context/measurement') {
    void coordinator
      .ingestMeasurement({
        sessionId,
        measurement: event.measurement,
        ...(boundRuntimeGenerationId !== undefined ? { boundGenerationId: boundRuntimeGenerationId } : {}),
      })
      .catch((error: unknown) => {
        logCoordinatorFailure(deps, error);
      });
    return;
  }
  void coordinator
    .ingestFinalized({
      sessionId,
      measurement: event.measurement,
      ...(boundRuntimeGenerationId !== undefined ? { boundGenerationId: boundRuntimeGenerationId } : {}),
    })
    .catch((error: unknown) => {
      logCoordinatorFailure(deps, error);
    });
}

function noteResponseEvidenceFromEvent(
  deps: HostRuntimeKernel,
  sessionId: string,
  event: AgentEvent,
  runId: string | undefined,
): void {
  const coordinator = deps.sessionContextCoordinator;
  if (coordinator === undefined) {
    return;
  }
  let messageId: string | undefined;
  if (event.type === 'message/text_delta' && event.delta.trim().length > 0) {
    messageId = event.messageId;
  } else if (event.type === 'message/thinking_delta' && event.delta.trim().length > 0) {
    messageId = event.messageId;
  } else if (event.type === 'message/text_snapshot' && event.text.trim().length > 0) {
    messageId = event.messageId;
  } else if (event.type === 'tool/start') {
    messageId = event.responseMessageId;
  } else {
    return;
  }
  void coordinator
    .noteResponseEvidence({
      sessionId,
      ...(runId !== undefined ? { runId } : {}),
      ...(messageId !== undefined ? { messageId } : {}),
    })
    .catch((error: unknown) => {
      logCoordinatorFailure(deps, error);
    });
}

/**
 * Mirror the streaming reply onto the Run as it grows. `run/terminal` can fire
 * before the final `message/end` (cancellation, late async callbacks) and Live
 * reads this map at terminal time, so an end-only write would deliver no text.
 */
function recordAssistantReply(
  deps: HostRuntimeKernel,
  messageId: string,
  text: string,
  runId: string | undefined,
): void {
  deps.assistantTextBuffers.set(messageId, text);
  if (runId) deps.runAssistantReply.set(runId, text);
}

function observeToolLoopProgress(
  deps: HostRuntimeKernel,
  sessionId: string,
  runId: string,
  event: AgentEvent,
): void {
  if (event.type === 'tool/start') {
    const observation = {
      toolName: event.toolName,
      ...(event.presentation?.targetPaths !== undefined
        ? { targetPaths: event.presentation.targetPaths }
        : {}),
      ...(event.presentation?.inputPreview !== undefined
        ? { inputPreview: event.presentation.inputPreview }
        : {}),
      ...(event.presentation?.command !== undefined
        ? { command: event.presentation.command }
        : {}),
      ...(event.presentation?.lineRange !== undefined
        ? { lineRange: event.presentation.lineRange }
        : {}),
    };
    // Detection-only notice: independent of the (default-off) breaker below.
    deps.runIdleLoopMonitor?.observeTool(runId, observation);
    deps.toolLoopProgress?.observeTool(runId, observation);
    return;
  }
  const tracker = deps.toolLoopProgress;
  if (tracker === undefined) {
    return;
  }
  if (event.type !== 'message/end') {
    return;
  }
  const decision = tracker.closeAssistantTurn(runId);
  if (decision.action !== 'stop') {
    return;
  }
  deps.push({
    type: 'host/log',
    level: 'warn',
    message: `tool-loop stall stopped ${sessionId}/${runId}: ${decision.reason}`,
  });
  if (typeof deps.stopRunForToolLoopStall === 'function') {
    deps.stopRunForToolLoopStall(sessionId, runId, decision.message);
    return;
  }
  failRunForToolLoopStall(deps, { sessionId, runId, message: decision.message });
}

function logCoordinatorFailure(deps: HostRuntimeKernel, error: unknown): void {
  deps.push({
    type: 'host/log',
    level: 'warn',
    message: `session context coordinator failed: ${formatError(error)}`,
  });
}
