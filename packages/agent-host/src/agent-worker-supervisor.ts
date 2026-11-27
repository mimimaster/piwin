/**
 * CE-WORKER: Agent worker supervisor — manages isolated Pi worker processes.
 *
 * Phase 3 runtime refactor: Worker Isolation and Backend Parity.
 *
 * WI-01: Product RPC uses a piwin-owned Node child process.
 * WI-02: One worker owns one (sessionId, runtimeGenerationId) pair.
 * WI-03: A worker is never reused across sessions or generations.
 * WI-04: Worker lifetime equals runtime-generation lifetime.
 * WI-05: Parent Host owns permissions and all side-effect tool execution.
 * WI-06: Worker owns only Pi session execution, streaming, and event mapping.
 * WI-09: Capacity exhaustion waits or fails explicitly; never changes backend.
 * WI-13: Agent worker processes are internal infrastructure, not Phase 1 Jobs.
 * WI-14: agent-host owns worker spawn/termination; does not import @piwin/process.
 * WI-15: No automatic idle eviction ships in this phase.
 */

import { RpcSdkWorkerClient, type WorkerClientOptions } from './rpc-sdk-worker-client.js';
import {
  ABSOLUTE_MAX_RESIDENT_RUNTIMES,
  DEFAULT_SUBAGENT_MAX_CONCURRENCY,
  deriveSupervisorMaxWorkers,
  WORKER_REPLACEMENT_HEADROOM,
  type AgentEvent,
  type HostToolExecutionResult,
} from '@piwin/contracts';
import type { WorkerToolCallFrame } from './rpc-sdk-worker-protocol.js';
import type { WorkerExtensionUiRequestHandler } from './rpc/parent-extension-ui-relay.js';
import type {
  SerializableBlueprint,
  SerializableWorkerProviderRuntime,
} from './rpc/serializable-blueprint.js';

/** Runtime settings for the worker supervisor (internal, not user PiwinConfig). */
export type AgentWorkerRuntimeSettings = {
  maxActiveWorkers: number;
  startupTimeoutMs: number;
  shutdownTimeoutMs: number;
  maxFrameBytes: number;
};

const MAX_SUPERVISOR_WORKERS = ABSOLUTE_MAX_RESIDENT_RUNTIMES + WORKER_REPLACEMENT_HEADROOM;

export class WorkerCapacityExhaustedError extends Error {
  readonly name = 'WorkerCapacityExhaustedError';
  readonly active: number;
  readonly starting: number;
  readonly max: number;

  constructor(counts: { active: number; starting: number; max: number }) {
    super(
      `worker capacity exhausted (active ${counts.active} + starting ${counts.starting} >= max ${counts.max})`,
    );
    this.active = counts.active;
    this.starting = counts.starting;
    this.max = counts.max;
  }
}

export function computeDefaultWorkerSettings(): AgentWorkerRuntimeSettings {
  return {
    maxActiveWorkers: deriveSupervisorMaxWorkers(DEFAULT_SUBAGENT_MAX_CONCURRENCY),
    startupTimeoutMs: 5_000,
    shutdownTimeoutMs: 2_000,
    maxFrameBytes: 8 * 1024 * 1024,
  };
}

/** A managed worker instance with its associated session/generation. */
interface ManagedWorker {
  client: RpcSdkWorkerClient;
  sessionId: string;
  runtimeGenerationId: string;
  /** Whether the worker has been disposed. */
  disposed: boolean;
  /** False while `client.start()` is still in flight. */
  ready: boolean;
}

/** Options for the supervisor. */
export type AgentWorkerSupervisorOptions = {
  settings?: Partial<AgentWorkerRuntimeSettings>;
  /** Source-mode/test overrides for the packaged worker process. */
  worker?: Omit<WorkerClientOptions, 'onEvent' | 'onToolCall' | 'onExtensionUiRequest'>;
  /** Parent-owned execution port for compiled Host tool descriptors. */
  onToolCall?: (
    frame: WorkerToolCallFrame,
    signal: AbortSignal,
  ) => Promise<HostToolExecutionResult>;
  /** Called when a worker emits a normalized AgentEvent. */
  onEvent?: (sessionId: string, event: AgentEvent) => void;
  /** Called for an unexpected worker exit with its owned generation identity. */
  onWorkerExit?: (identity: {
    sessionId: string;
    runtimeGenerationId: string;
    code: number | null;
  }) => void;
  /** Extension UI request handler. */
  onExtensionUiRequest?: WorkerExtensionUiRequestHandler;
};

/** Status of the worker supervisor. */
export type WorkerSupervisorStatus = {
  activeWorkers: number;
  startingWorkers: number;
  maxActiveWorkers: number;
  /** Always true — this supervisor reports process isolation. */
  processIsolation: boolean;
};

/** Aggregate worker RSS sample (ADR 0040 §8). */
export type WorkerRssSample = {
  /** Sum of sampled worker RSS in MiB. */
  rssMiB: number;
  sampledWorkers: number;
  totalWorkers: number;
  /** 'complete' when every worker answered; 'partial'/'missing' otherwise. */
  sampleCompleteness: 'complete' | 'partial' | 'missing';
};

/**
 * AgentWorkerSupervisor: manages isolated Pi worker processes.
 *
 * WI-02: One worker owns one (sessionId, runtimeGenerationId) pair.
 * WI-09: Capacity exhaustion waits or fails explicitly.
 *
 * The supervisor is the only authority for worker process lifecycle.
 * It is NOT a JobController consumer (WI-13).
 */
export class AgentWorkerSupervisor {
  private settings: AgentWorkerRuntimeSettings;
  private readonly workerOptions: AgentWorkerSupervisorOptions['worker'];
  private readonly onToolCall: AgentWorkerSupervisorOptions['onToolCall'];
  private readonly onEvent: ((sessionId: string, event: AgentEvent) => void) | undefined;
  private readonly onExtensionUiRequest: AgentWorkerSupervisorOptions['onExtensionUiRequest'];
  private readonly onWorkerExit: AgentWorkerSupervisorOptions['onWorkerExit'];
  private readonly workers = new Map<string, ManagedWorker>();
  /** Workers keyed by (sessionId, runtimeGenerationId). */
  private readonly bySessionGeneration = new Map<string, string>();
  /** In-flight starts keyed by (sessionId, runtimeGenerationId). */
  private readonly pendingAcquires = new Map<string, Promise<RpcSdkWorkerClient>>();
  private disposed = false;

  constructor(options: AgentWorkerSupervisorOptions = {}) {
    const defaults = computeDefaultWorkerSettings();
    this.settings = {
      maxActiveWorkers: options.settings?.maxActiveWorkers ?? defaults.maxActiveWorkers,
      startupTimeoutMs: options.settings?.startupTimeoutMs ?? defaults.startupTimeoutMs,
      shutdownTimeoutMs: options.settings?.shutdownTimeoutMs ?? defaults.shutdownTimeoutMs,
      maxFrameBytes: options.settings?.maxFrameBytes ?? defaults.maxFrameBytes,
    };
    this.onToolCall = options.onToolCall;
    this.onEvent = options.onEvent;
    this.onExtensionUiRequest = options.onExtensionUiRequest;
    this.onWorkerExit = options.onWorkerExit;
    this.workerOptions = options.worker;
  }

  /** Get the current supervisor status. */
  getStatus(): WorkerSupervisorStatus {
    return {
      activeWorkers: this.activeWorkerCount(),
      startingWorkers: this.pendingAcquires.size,
      maxActiveWorkers: this.settings.maxActiveWorkers,
      processIsolation: true,
    };
  }

  /**
   * Clamp the process cap to `[1, ABSOLUTE_MAX_RESIDENT_RUNTIMES + headroom]`.
   * Lowering below the current active count does not terminate workers.
   */
  setMaxActiveWorkers(next: number): void {
    const n = Number.isFinite(next) ? Math.trunc(next) : 1;
    this.settings.maxActiveWorkers = Math.max(1, Math.min(MAX_SUPERVISOR_WORKERS, n));
  }

  /** Check if capacity is available for a new worker. */
  hasCapacity(): boolean {
    return this.remainingCapacity() > 0;
  }

  /** Remaining slots = max − ready workers − in-flight starts. */
  private remainingCapacity(): number {
    return this.settings.maxActiveWorkers - this.activeWorkerCount() - this.pendingAcquires.size;
  }

  private activeWorkerCount(): number {
    let ready = 0;
    for (const worker of this.workers.values()) {
      if (worker.ready) ready += 1;
    }
    return ready;
  }

  private capacityExhausted(): WorkerCapacityExhaustedError {
    return new WorkerCapacityExhaustedError({
      active: this.activeWorkerCount(),
      starting: this.pendingAcquires.size,
      max: this.settings.maxActiveWorkers,
    });
  }

  /**
   * Acquire a worker for a (sessionId, runtimeGenerationId) pair.
   * WI-02: One worker owns one pair.
   * WI-09: If capacity is exhausted, throws an explicit error.
   *
   * If a worker already exists for this pair, returns it.
   */
  async acquireWorker(
    sessionId: string,
    runtimeGenerationId: string,
    workerOptions?: WorkerClientOptions,
  ): Promise<RpcSdkWorkerClient> {
    if (this.disposed) {
      throw new Error('AgentWorkerSupervisor is disposed');
    }

    const key = `${sessionId}:${runtimeGenerationId}`;
    const existingId = this.bySessionGeneration.get(key);
    if (existingId) {
      const existing = this.workers.get(existingId);
      if (existing && !existing.disposed) {
        return existing.client;
      }
    }

    const pending = this.pendingAcquires.get(key);
    if (pending) return pending;

    if (this.remainingCapacity() <= 0) {
      throw this.capacityExhausted();
    }

    const acquisition = this.startWorker(sessionId, runtimeGenerationId, key, workerOptions);
    this.pendingAcquires.set(key, acquisition);
    try {
      return await acquisition;
    } finally {
      if (this.pendingAcquires.get(key) === acquisition) {
        this.pendingAcquires.delete(key);
      }
    }
  }

  private async startWorker(
    sessionId: string,
    runtimeGenerationId: string,
    key: string,
    workerOptions?: WorkerClientOptions,
  ): Promise<RpcSdkWorkerClient> {
    if (this.remainingCapacity() <= 0) {
      throw this.capacityExhausted();
    }

    const configuredEnvironment = this.workerOptions?.env ?? {};
    const requestedEnvironment = workerOptions?.env ?? {};
    const workerEnvironment = {
      ...configuredEnvironment,
      ...requestedEnvironment,
    };
    const clientOptions: ConstructorParameters<typeof RpcSdkWorkerClient>[0] = {
      ...this.workerOptions,
      ...workerOptions,
      ...(Object.keys(workerEnvironment).length > 0 ? { env: workerEnvironment } : {}),
      context: { sessionId, runtimeGenerationId },
      helloTimeoutMs: this.settings.startupTimeoutMs,
    };
    if (this.onToolCall) clientOptions.onToolCall = this.onToolCall;
    if (this.onEvent) clientOptions.onEvent = this.onEvent;
    if (this.onExtensionUiRequest) clientOptions.onExtensionUiRequest = this.onExtensionUiRequest;
    const client = new RpcSdkWorkerClient(clientOptions);

    const workerId = `worker-${sessionId}-${runtimeGenerationId}`;
    const managed: ManagedWorker = {
      client,
      sessionId,
      runtimeGenerationId,
      disposed: false,
      ready: false,
    };
    this.workers.set(workerId, managed);
    this.bySessionGeneration.set(key, workerId);

    // Clean up only if this instance still owns the deterministic worker id.
    // A released pair can be reacquired before its old process emits `exit`;
    // that stale callback must not delete the replacement's maps.
    client.on('exit', (code: number | null) => {
      if (this.workers.get(workerId) === managed) {
        this.workers.delete(workerId);
        if (this.bySessionGeneration.get(key) === workerId) {
          this.bySessionGeneration.delete(key);
        }
      }
      if (!managed.disposed && !this.disposed) {
        this.onWorkerExit?.({
          sessionId,
          runtimeGenerationId,
          code,
        });
      }
    });

    try {
      await client.start();
      managed.ready = true;
    } catch (error) {
      // The worker is already registered before startup so an exit during
      // hello negotiation cannot escape the supervisor's lifecycle maps.
      managed.disposed = true;
      if (this.workers.get(workerId) === managed) {
        this.workers.delete(workerId);
        if (this.bySessionGeneration.get(key) === workerId) {
          this.bySessionGeneration.delete(key);
        }
      }
      try {
        client.forceKill();
        await client.close();
      } catch {
        // RpcSdkWorkerClient performs best-effort cleanup at its boundary.
      }
      throw error;
    }

    return client;
  }

  /**
   * Release a worker for a (sessionId, runtimeGenerationId) pair.
   * WI-04: Worker lifetime equals runtime-generation lifetime.
   */
  async releaseWorker(sessionId: string, runtimeGenerationId: string): Promise<void> {
    const key = `${sessionId}:${runtimeGenerationId}`;
    const workerId = this.bySessionGeneration.get(key);
    if (!workerId) return;

    const managed = this.workers.get(workerId);
    if (!managed || managed.disposed) return;

    managed.disposed = true;
    // Unregister before awaiting so the slot is free even if close() stalls.
    this.workers.delete(workerId);
    this.bySessionGeneration.delete(key);
    // A hung worker must not pin releaseWorker (and the caller's teardown).
    await closeWorkerWithin(managed.client, this.settings.shutdownTimeoutMs);
  }

  /** Release every worker belonging to one runtime generation. */
  async releaseGeneration(runtimeGenerationId: string): Promise<void> {
    const ownedPairs = [...this.workers.values()]
      .filter((worker) => worker.runtimeGenerationId === runtimeGenerationId)
      .map((worker) => ({ sessionId: worker.sessionId, runtimeGenerationId }));
    await Promise.all(
      ownedPairs.map((pair) => this.releaseWorker(pair.sessionId, pair.runtimeGenerationId)),
    );
  }

  /** Get the worker for a session/generation pair, if it exists. */
  getWorker(sessionId: string, runtimeGenerationId: string): RpcSdkWorkerClient | undefined {
    const key = `${sessionId}:${runtimeGenerationId}`;
    const workerId = this.bySessionGeneration.get(key);
    if (!workerId) return undefined;
    const managed = this.workers.get(workerId);
    return managed?.client;
  }

  /**
   * Aggregate current worker RSS (ADR 0040 §8). Each worker answers a strict,
   * bounded resource query with its `process.memoryUsage()` snapshot. The
   * aggregate never exposes per-process PIDs or secrets. Missing/stale
   * answers mark the sample incomplete so no false low-memory claim is made.
   */
  async sampleAggregateWorkerRssMiB(timeoutMs = 750): Promise<WorkerRssSample> {
    const workers = [...this.workers.values()];
    if (workers.length === 0) {
      return {
        rssMiB: 0,
        sampledWorkers: 0,
        totalWorkers: 0,
        sampleCompleteness: 'complete',
      };
    }
    const results = await Promise.allSettled(
      workers.map((worker) => worker.client.requestResourceSnapshot(timeoutMs)),
    );
    let rssBytes = 0;
    let sampledWorkers = 0;
    for (const result of results) {
      if (result.status === 'fulfilled') {
        rssBytes += result.value.memory.rssBytes;
        sampledWorkers += 1;
      }
    }
    const sampleCompleteness: WorkerRssSample['sampleCompleteness'] =
      sampledWorkers === workers.length ? 'complete' : sampledWorkers > 0 ? 'partial' : 'missing';
    return {
      rssMiB: Math.round(rssBytes / 1024 / 1024),
      sampledWorkers,
      totalWorkers: workers.length,
      sampleCompleteness,
    };
  }

  /**
   * Create a session in a worker for the given session/generation pair.
   * Acquires a worker if one doesn't exist.
   */
  async createSession(
    sessionId: string,
    runtimeGenerationId: string,
    blueprint: SerializableBlueprint,
    providers?: SerializableWorkerProviderRuntime[],
  ): Promise<string> {
    const client = await this.acquireWorker(sessionId, runtimeGenerationId);
    const result = await client.createSession({
      productSessionId: sessionId,
      blueprint,
      ...(providers ? { providers } : {}),
    });
    return result.sessionId;
  }

  /** Dispose all workers (graceful then forceful within deadline). */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;

    const workers = [...this.workers.values()];
    this.workers.clear();
    this.bySessionGeneration.clear();

    await Promise.all(
      workers.map(async (worker) => {
        worker.disposed = true;
        await closeWorkerWithin(worker.client, this.settings.shutdownTimeoutMs);
      }),
    );
  }
}

/**
 * Graceful close raced against a deadline, then SIGKILL if still alive.
 * The deadline timer is cleared on settle so fast releases leave no pending
 * timers behind. Close/kill failures are best-effort: the process is either
 * already gone or will be reaped by the force-kill.
 */
async function closeWorkerWithin(client: RpcSdkWorkerClient, timeoutMs: number): Promise<void> {
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      client.close(),
      new Promise<void>((resolve) => {
        deadline = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } catch {
    // Graceful close failed; fall through to the force-kill below.
  } finally {
    if (deadline !== undefined) clearTimeout(deadline);
  }
  try {
    client.forceKill();
  } catch {
    // Process already exited; nothing left to kill.
  }
}
