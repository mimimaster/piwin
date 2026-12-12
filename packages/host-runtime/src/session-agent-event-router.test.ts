import { describe, expect, it, vi } from 'vitest';
import type { AgentEvent, ContextMeasurement, HostPush } from '@piwin/contracts';
import type { HostRuntimeKernel } from './host-runtime-kernel.js';
import { RunEventCorrelator } from './run-event-correlator.js';
import { RunRegistry } from './run-registry.js';
import { routeSessionAgentEvent } from './session-agent-event-router.js';
import { ToolLoopProgressTracker } from './tools/tool-loop-progress.js';

function createRouterKernel(input: {
  sessionId: string;
  registry: RunRegistry;
  correlator?: RunEventCorrelator;
  executionRunId?: string;
  generationId?: string;
}): {
  deps: HostRuntimeKernel;
  pushes: HostPush[];
  petEvents: AgentEvent[];
  ledgerWrites: unknown[];
  hookEvents: AgentEvent[];
  measurements: ContextMeasurement[];
  finalized: unknown[];
  sessionFilesTouched: Map<string, string>;
} {
  const pushes: HostPush[] = [];
  const petEvents: AgentEvent[] = [];
  const ledgerWrites: unknown[] = [];
  const hookEvents: AgentEvent[] = [];
  const measurements: ContextMeasurement[] = [];
  const finalized: unknown[] = [];
  const sessionFilesTouched = new Map<string, string>();
  const correlator = input.correlator ?? new RunEventCorrelator();
  const deps = {
    runtimeController: {
      getStatus: () => ({ generationId: input.generationId ?? 'gen-1' }),
    },
    runRegistry: input.registry,
    runEventCorrelator: correlator,
    runExecutionContext: {
      getStore: () => input.executionRunId,
    },
    push: (message: HostPush) => {
      pushes.push(message);
    },
    sessionProjects: new Map(),
    sessionFilesTouched,
    orchestrationSchemeInjectedKeys: new Map(),
    sessionModels: new Map(),
    options: {},
    transcriptRecorders: new Map(),
    ensurePetStateStore: async () => ({
      reduce: async (event: AgentEvent) => {
        petEvents.push(event);
      },
    }),
    sessionUsage: new Map(),
    enqueueUsageLedgerWrite: (_sessionId: string, usage: unknown) => {
      ledgerWrites.push(usage);
    },
    assistantTextBuffers: new Map(),
    runAssistantReply: new Map(),
    dispatchHooksForAgentEvent: async (_sessionId: string, event: AgentEvent) => {
      hookEvents.push(event);
    },
    sessionContextCoordinator: {
      ingestMeasurement: async ({ measurement }: { measurement: ContextMeasurement }) => {
        measurements.push(measurement);
      },
      ingestFinalized: async ({ measurement }: { measurement: unknown }) => {
        finalized.push(measurement);
      },
      noteResponseEvidence: async () => undefined,
      noteCompactionStart: async () => undefined,
      noteCompactionEnd: async () => undefined,
    },
  } as unknown as HostRuntimeKernel;
  return {
    deps,
    pushes,
    petEvents,
    ledgerWrites,
    hookEvents,
    measurements,
    finalized,
    sessionFilesTouched,
  };
}

describe('routeSessionAgentEvent', () => {
  it('advertises catalog output after queuing the full event for persistence', () => {
    const sessionId = 'session-1';
    const registry = new RunRegistry();
    const run = registry.createForegroundRun(sessionId);
    const { deps, pushes } = createRouterKernel({ sessionId, registry });
    const event: AgentEvent = {
      type: 'tool/end',
      runId: run.runId,
      toolCallId: 'catalog-1',
      isError: false,
      presentation: {
        kind: 'other',
        title: 'piwin_toolbox',
        actionVerb: 'Tool discovery',
        output: { text: '{"tools":[{"id":"notes_list"}]}' },
      },
    };
    const recordEvent = vi.fn(async (_event: AgentEvent) => {
      expect(pushes).toHaveLength(0);
    });
    deps.transcriptRecorders.set(sessionId, {
      recordEvent,
      recordUserPrompt: async () => undefined,
      flush: async () => undefined,
      dispose: () => undefined,
    });

    routeSessionAgentEvent(deps, { id: sessionId }, event, 'gen-1', undefined, undefined);

    expect(recordEvent.mock.calls).toEqual([[event]]);
    expect(pushes).toContainEqual({
      type: 'event',
      sessionId,
      event: {
        ...event,
        presentation: { ...event.presentation, outputAvailableOnDemand: true },
      },
    });
  });

  it('drops identity-less errors instead of reclaiming the current Run', () => {
    const registry = new RunRegistry();
    const run = registry.createForegroundRun('session-1');
    const note = vi.spyOn(registry, 'noteAgentEvent');
    const { deps, pushes } = createRouterKernel({
      sessionId: 'session-1',
      registry,
    });

    routeSessionAgentEvent(
      deps,
      { id: 'session-1' },
      { type: 'error', message: '404: No endpoints available' },
      'gen-1',
      undefined,
      undefined,
    );

    expect(note).not.toHaveBeenCalled();
    expect(registry.hasAgentErrorEvidence(run.runId)).toBe(false);
    expect(registry.get(run.runId)).toMatchObject({ status: run.status });
    expect(pushes).toEqual([
      {
        type: 'host/log',
        level: 'warn',
        message: 'discarded uncorrelated session event: error',
      },
    ]);
  });

  it('cannot fail a replacement Run with an old identity-less error', () => {
    const registry = new RunRegistry();
    const first = registry.createForegroundRun('session-1');
    const replacement = registry.replaceForegroundRun('session-1', first.runId);
    const { deps, pushes } = createRouterKernel({
      sessionId: 'session-1',
      registry,
    });

    routeSessionAgentEvent(
      deps,
      { id: 'session-1' },
      { type: 'error', message: 'late identity-less error' } satisfies AgentEvent,
      'gen-1',
      undefined,
      undefined,
    );

    expect(registry.hasAgentErrorEvidence(replacement.runId)).toBe(false);
    expect(registry.get(replacement.runId)?.status).not.toBe('failed');
    expect(pushes.some((message) => message.type === 'event')).toBe(false);
  });

  it('routes context/measurement to the coordinator without pet, hooks, or billing', () => {
    const registry = new RunRegistry();
    registry.createForegroundRun('session-1');
    const { deps, pushes, petEvents, ledgerWrites, hookEvents, measurements } = createRouterKernel({
      sessionId: 'session-1',
      registry,
    });
    const measurement: ContextMeasurement = {
      sessionId: 'session-1',
      runtimeGenerationId: 'gen-1',
      sampleSequence: 1,
      occupancy: {
        kind: 'known',
        tokensUsed: 90,
        quality: 'measured',
        coverage: 'complete',
        basis: 'test',
        sampledAt: '2026-08-30T00:00:00.000Z',
      },
      contextBoundary: { activeLeafMessageId: 'msg-1' },
      sampledAt: '2026-08-30T00:00:00.000Z',
    };

    routeSessionAgentEvent(
      deps,
      { id: 'session-1' },
      { type: 'context/measurement', measurement },
      'gen-1',
      undefined,
      undefined,
    );

    expect(measurements).toEqual([measurement]);
    expect(petEvents).toEqual([]);
    expect(hookEvents).toEqual([]);
    expect(ledgerWrites).toEqual([]);
    expect(pushes.some((push) => push.type === 'event')).toBe(false);
  });

  it('drops a late sample from a previous runtimeGenerationId before the coordinator', () => {
    const registry = new RunRegistry();
    const { deps, measurements, pushes } = createRouterKernel({
      sessionId: 'session-1',
      registry,
      generationId: 'gen-2',
    });

    routeSessionAgentEvent(
      deps,
      { id: 'session-1' },
      {
        type: 'context/measurement',
        measurement: {
          sessionId: 'session-1',
          runtimeGenerationId: 'gen-1',
          sampleSequence: 4,
          occupancy: { kind: 'unknown', reason: 'stale' },
          contextBoundary: { activeLeafMessageId: null },
          sampledAt: '2026-08-30T00:00:00.000Z',
        },
      },
      'gen-1',
      undefined,
      undefined,
    );

    expect(measurements).toEqual([]);
    expect(pushes.some((push) => push.type === 'event')).toBe(false);
  });

  it('routes usage/finalized to the coordinator and does not bill via usage/update', () => {
    const registry = new RunRegistry();
    registry.createForegroundRun('session-1');
    const { deps, ledgerWrites, hookEvents, petEvents, finalized, pushes } = createRouterKernel({
      sessionId: 'session-1',
      registry,
    });

    routeSessionAgentEvent(
      deps,
      { id: 'session-1' },
      {
        type: 'usage/finalized',
        measurement: {
          measurementId: 'session-1:gen-1:msg-1',
          sessionId: 'session-1',
          runtimeGenerationId: 'gen-1',
          messageId: 'msg-1',
          totalTokens: 12,
          recordedAt: '2026-08-30T00:00:01.000Z',
        },
      },
      'gen-1',
      undefined,
      undefined,
    );

    expect(finalized).toHaveLength(1);
    expect(ledgerWrites).toEqual([]);
    expect(hookEvents).toEqual([]);
    expect(petEvents).toEqual([]);
    expect(pushes.some((push) => push.type === 'event')).toBe(false);
  });

  it('does not bill streaming usage/update', () => {
    const registry = new RunRegistry();
    registry.createForegroundRun('session-1');
    const { deps, ledgerWrites, hookEvents, pushes } = createRouterKernel({
      sessionId: 'session-1',
      registry,
    });

    routeSessionAgentEvent(
      deps,
      { id: 'session-1' },
      {
        type: 'usage/update',
        sessionId: 'session-1',
        usage: {
          sessionId: 'session-1',
          totalTokens: 12,
          updatedAt: '2026-08-30T00:00:01.000Z',
          source: 'assistant-usage',
        },
      },
      'gen-1',
      undefined,
      undefined,
    );

    expect(ledgerWrites).toEqual([]);
    expect(hookEvents).toEqual([]);
    expect(pushes.some((push) => push.type === 'event')).toBe(false);
  });

  it('normalizes compaction FileOperations once at the Host boundary', () => {
    const registry = new RunRegistry();
    const { deps, pushes, sessionFilesTouched } = createRouterKernel({
      sessionId: 'session-1',
      registry,
    });

    routeSessionAgentEvent(
      deps,
      { id: 'session-1' },
      {
        type: 'compaction/end',
        ok: true,
        fileOps: {
          readFiles: ['src/a.ts', 'src/a.ts', '\u0000bad'],
          modifiedFiles: ['src/b.ts'],
        },
      },
      'gen-1',
      undefined,
      undefined,
    );

    const eventPush = pushes.find(
      (push): push is Extract<HostPush, { type: 'event' }> => push.type === 'event',
    );
    expect(eventPush?.event).toMatchObject({
      type: 'compaction/end',
      fileOps: { readFiles: ['src/a.ts', 'bad'], modifiedFiles: ['src/b.ts'] },
    });
    expect(sessionFilesTouched.get('session-1')).toContain('src/a.ts');
    expect(sessionFilesTouched.get('session-1')).toContain('src/b.ts');
  });

  it('fails a run that only re-reads and greps', () => {
    const registry = new RunRegistry();
    const run = registry.createForegroundRun('session-1');
    const stopRunForToolLoopStall = vi.fn();
    const { deps, pushes } = createRouterKernel({
      sessionId: 'session-1',
      registry,
    });
    deps.toolLoopProgress = new ToolLoopProgressTracker({
      maxInspectOnlyTurns: 2,
      maxInspectStallRounds: 0,
      maxToolLoopTurns: 0,
    });
    deps.stopRunForToolLoopStall = stopRunForToolLoopStall;

    for (let turn = 1; turn <= 2; turn += 1) {
      routeSessionAgentEvent(
        deps,
        { id: 'session-1' },
        {
          type: 'tool/start',
          toolCallId: `read-${turn}`,
          toolName: 'read',
          runId: run.runId,
        },
        'gen-1',
        undefined,
        undefined,
      );
      routeSessionAgentEvent(
        deps,
        { id: 'session-1' },
        { type: 'message/end', messageId: `assistant-${turn}`, runId: run.runId },
        'gen-1',
        undefined,
        undefined,
      );
    }

    expect(stopRunForToolLoopStall).toHaveBeenCalledTimes(1);
    expect(stopRunForToolLoopStall).toHaveBeenCalledWith(
      'session-1',
      run.runId,
      expect.stringContaining('without writing or editing'),
    );
    expect(
      pushes.some(
        (push) =>
          push.type === 'host/log' &&
          push.level === 'warn' &&
          push.message.includes('tool-loop stall stopped'),
      ),
    ).toBe(true);
  });

  it('forwards shell command and read lineRange into the idle-loop monitor', () => {
    const registry = new RunRegistry();
    const run = registry.createForegroundRun('session-1');
    const { deps } = createRouterKernel({
      sessionId: 'session-1',
      registry,
    });
    const observeTool = vi.fn();
    deps.runIdleLoopMonitor = { observeTool } as unknown as HostRuntimeKernel['runIdleLoopMonitor'];

    routeSessionAgentEvent(
      deps,
      { id: 'session-1' },
      {
        type: 'tool/start',
        toolCallId: 'bash-1',
        toolName: 'bash',
        runId: run.runId,
        presentation: {
          kind: 'shell',
          title: 'bash',
          command: "python3 << 'PY'\nprint('split legacy')\nPY",
          inputPreview:
            '{"command":"python3 << \'PY\'\nfrom pathlib import Path\nsrc = Path(\'/Volumes/BigDisk/Projects/Pr…',
        },
      },
      'gen-1',
      undefined,
      undefined,
    );
    routeSessionAgentEvent(
      deps,
      { id: 'session-1' },
      {
        type: 'tool/start',
        toolCallId: 'read-1',
        toolName: 'read',
        runId: run.runId,
        presentation: {
          kind: 'filesystem',
          title: 'read',
          targetPaths: ['apps/desktop/src/EnhancedMarkdownView.tsx'],
          lineRange: 'L100-129',
          inputPreview: '{"path":"apps/desktop/src/EnhancedMarkdownView.tsx","o…',
        },
      },
      'gen-1',
      undefined,
      undefined,
    );

    expect(observeTool).toHaveBeenNthCalledWith(1, run.runId, {
      toolName: 'bash',
      command: "python3 << 'PY'\nprint('split legacy')\nPY",
      inputPreview:
        '{"command":"python3 << \'PY\'\nfrom pathlib import Path\nsrc = Path(\'/Volumes/BigDisk/Projects/Pr…',
    });
    expect(observeTool).toHaveBeenNthCalledWith(2, run.runId, {
      toolName: 'read',
      targetPaths: ['apps/desktop/src/EnhancedMarkdownView.tsx'],
      lineRange: 'L100-129',
      inputPreview: '{"path":"apps/desktop/src/EnhancedMarkdownView.tsx","o…',
    });
  });

  it('routes assistant text streaming events to runIdleLoopMonitor', () => {
    const registry = new RunRegistry();
    const run = registry.createForegroundRun('session-1');
    const { deps } = createRouterKernel({
      sessionId: 'session-1',
      registry,
    });
    const noteMessageStart = vi.fn();
    const observeText = vi.fn();
    const noteMessageEnd = vi.fn();
    deps.runIdleLoopMonitor = {
      noteMessageStart,
      observeText,
      noteMessageEnd,
    } as unknown as HostRuntimeKernel['runIdleLoopMonitor'];

    routeSessionAgentEvent(
      deps,
      { id: 'session-1' },
      { type: 'message/start', messageId: 'msg-1', role: 'assistant', runId: run.runId },
      'gen-1',
      undefined,
      undefined,
    );
    expect(noteMessageStart).toHaveBeenCalledWith(run.runId, 'msg-1');

    routeSessionAgentEvent(
      deps,
      { id: 'session-1' },
      { type: 'message/text_delta', messageId: 'msg-1', delta: 'Hello ', runId: run.runId },
      'gen-1',
      undefined,
      undefined,
    );
    expect(observeText).toHaveBeenCalledWith(run.runId, {
      messageId: 'msg-1',
      text: 'Hello ',
    });

    routeSessionAgentEvent(
      deps,
      { id: 'session-1' },
      { type: 'message/text_delta', messageId: 'msg-1', delta: 'world!', runId: run.runId },
      'gen-1',
      undefined,
      undefined,
    );
    expect(observeText).toHaveBeenCalledWith(run.runId, {
      messageId: 'msg-1',
      text: 'Hello world!',
    });

    routeSessionAgentEvent(
      deps,
      { id: 'session-1' },
      { type: 'message/end', messageId: 'msg-1', runId: run.runId },
      'gen-1',
      undefined,
      undefined,
    );
    expect(noteMessageEnd).toHaveBeenCalledWith(run.runId, 'msg-1');
  });
});
