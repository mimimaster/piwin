import type { EmbeddedTuiPorts } from './tui/embedded-tui-service.js';
import type {
  CreateSessionInput,
  HostCommand,
  HostMode,
  HostPush,
  HostToolRegistration,
  ExtensionDeploymentRecord,
  ExtensionsApplyData,
  PermissionMode,
  SessionRunPhase,
} from '@piwin/contracts';

import { RunRegistry } from './run-registry.js';
import type { McpCapabilityBrief } from './mcp-capability-brief.js';
import { type PiwinRootOwnerKind } from './piwin-root-lease.js';
import type { SubagentRuntimeSnapshot } from '@piwin/contracts';

export const TRANSCRIPT_STORE_LEASED_COMMANDS = new Set<HostCommand['type']>([
  'session/resume',
  'session/pause',
  'session/resume-run',
  'session/outline-page',
  'session/user-message-index',
  'session/transcript-page',
  'session/transcript-window',
  'session/messages',
  'session/context-get',
  'session/resources',
  'session/queued-turn-submit',
  'session/queued-turn-list',
  'session/queued-turn-edit',
  'session/queued-turn-cancel',
  'session/queued-turn-reorder',
  'session/replace-run',
  'session/export',
  'session/truncate-from',
  'session/retract-paused-prompt',
  'session/branch-list',
  'session/branch-switch',
  'session/duplicate',
  'session/fork',
  'walkthrough/list',
  'walkthrough/generate',
  'run/idle-loop-dismiss',
]);

export type ExtensionApplyCommand = Extract<HostCommand, { type: 'extensions/apply' }> & {
  deploymentId: string;
};

export type ExtensionDeploymentPatch = {
  phase: ExtensionDeploymentRecord['phase'];
  generationId?: string;
  targetExtensionSetRevision?: string;
  expectedSettingsRevision?: string;
  error?: string;
};

/**
 * Deployment phases that still own an in-flight apply. A repeated apply for
 * the same deploymentId re-ACKs the current durable state instead of starting
 * a second, overlapping activation.
 */
/**
 * Commands that change the extension registry revision. Startup recovery
 * classifies leftover deployments against one registry read, so these must
 * not run before it settles.
 */
export const EXTENSION_REGISTRY_MUTATING_COMMANDS = new Set<HostCommand['type']>([
  'extensions/set_enabled',
  'extensions/install',
  'extensions/uninstall',
  'extensions/ensure-bundled',
]);

export const EXTENSION_DEPLOYMENT_IN_FLIGHT_PHASES = new Set<ExtensionDeploymentRecord['phase']>([
  'queued',
  'validating',
  'waiting-current-run',
  'compiling',
  'creating-runtime',
  'publishing',
]);

export function extensionApplyDataFromRecord(
  record: ExtensionDeploymentRecord,
  stateOverride?: ExtensionsApplyData['state'],
): ExtensionsApplyData {
  const state =
    stateOverride ?? (record.when === 'new-sessions-only' ? 'new-sessions-only' : 'active');
  return {
    sessionId: record.sessionId,
    deploymentId: record.deploymentId,
    state,
    when: record.when,
    registryRevision: record.targetRegistryRevision,
    ...(record.generationId ? { generationId: record.generationId } : {}),
    ...(record.expectedSettingsRevision
      ? { settingsRevision: record.expectedSettingsRevision }
      : {}),
    ...(record.targetExtensionSetRevision
      ? { extensionSetRevision: record.targetExtensionSetRevision }
      : {}),
  };
}

/**
 * Test-only view into a session's cold activation: the points where a Run can
 * be stopped while its runtime is prepared and created. A returned promise
 * holds the activation at that point. Production Hosts never set this.
 */
export type SessionActivationProbe = {
  /** A caller asked for the session's runtime (it may join one in flight). */
  requested?: (step: { sessionId: string; runId?: string }) => void;
  /** Residency admitted the activation; nothing is allocated yet. */
  admitted?: (step: { sessionId: string; runId?: string }) => void | Promise<void>;
  /** The runtime is about to be created under this generation. */
  creating?: (step: {
    sessionId: string;
    runId?: string;
    runtimeGenerationId: string;
  }) => void | Promise<void>;
  /** A created runtime was released because its Run was stopped meanwhile. */
  dropped?: (step: { sessionId: string; runId?: string; runtimeGenerationId: string }) => void;
};

export type HostRuntimeOptions = {
  mode: HostMode;
  mock?: boolean;
  /** Tests only; see `SessionActivationProbe`. */
  activationProbe?: SessionActivationProbe;
  /**
   * Mock mode only: compose the subagent lifecycle stand-in so shells can
   * exercise start, result and follow-up. Off by default, so a plain mock Host
   * keeps reporting subagent orchestration as not ready.
   */
  mockSubagents?: boolean;
  /**
   * Mock mode only: a prompt starting with "改文件" writes a real file into the
   * session's project and records it as a turn change, so shells can exercise
   * diff and undo. Off by default: a mock Host a user turned on in settings
   * must never write into their workspace.
   */
  mockFileChanges?: boolean;
  piwinRoot?: string;
  /**
   * Cross-process ownership of the canonical piwin data root. Production
   * defaults to enabled; tests default to disabled unless explicitly enabled.
   */
  rootOwnership?: {
    enabled: boolean;
    ownerKind?: PiwinRootOwnerKind;
    hostInstanceId?: string;
  };
  rpcCommand?: string;
  /** Explicit internal worker artifact for source-mode diagnostics/soak. */
  agentWorkerScript?: string;
  onPush?: (message: HostPush) => void;
  /**
   * ADR 0102: run the terminal shell on this machine for shells that cannot
   * (`tui/open`). Only `host serve` provides it; absent, the capability is off.
   */
  embeddedTui?: EmbeddedTuiPorts;
  /**
   * Explicit test seam used only by the JSONL integration harness. Production
   * callers omit it and always create sessions through the Pi adapter.
   */
  testFixture?: HostRuntimeTestFixture;
  /**
   * ADR 0082: external agent adapters. `false` disables them (default in mock
   * mode). Adapters are spawned from installed plugin artifacts, so tests
   * enable them by installing a fixture artifact rather than injecting a
   * transport.
   */
  externalAgents?:
    | false
    | {
        env?: NodeJS.ProcessEnv;
        /** Supported-OS simulation in mock fixtures only, never a production override. */
        testPlatform?: 'darwin' | 'win32' | 'linux';
      };
  /**
   * Session-level permission mode override (ADR 0019 §3). Takes precedence
   * over `config.permissions.mode` without persisting to disk.
   */
  permissionModeOverride?: PermissionMode;
  /** Shared DeviceToolBroker from the composition root. */
  clientToolExecution?: import('@piwin/contracts').ClientToolExecutionPort;
  /** ADR 0106: explicit distribution manifest edition override (`standard` | `full`). */
  distributionEdition?: import('@piwin/contracts').PiwinEdition;
  /** ADR 0106: explicit bundled-assets root containing optional `distribution-manifest.json`. */
  bundledAssetsRoot?: string;
  /** ADR 0106: test override for installed module states. */
  installedModulesOverride?: Partial<
    Record<
      import('@piwin/contracts').FeatureModuleId,
      import('./modules/feature-module-manager.js').InstalledModuleInfo
    >
  >;
};

export type HostRuntimeTestFixture =
  'hang-until-abort' | 'slow-first-token' | 'high-rate-tool-output';

/** Narrow live-run snapshot for HostServer hydration. Not a RunRegistry leak. */
export type HostForegroundRunSnapshot = {
  sessionId: string;
  runId: string;
  status: 'queued' | 'running' | 'cancelling';
  phase?: SessionRunPhase;
};

/** Narrow pending-permission snapshot for HostServer hydration. */
export type HostPendingPermissionSnapshot = {
  sessionId: string;
  requestId: string;
  action: string;
};

export type SessionLineage = {
  parentSessionId?: string;
  kind?: 'main' | 'subagent' | 'side-chat';
  depth?: number;
  subagentStatus?: 'running' | 'done' | 'failed' | 'cancelled';
  task?: string;
  subagentMode?: 'readonly' | 'worktree';
  subagentApplyPolicy?: 'none' | 'auto' | 'explicit';
  subagentAllowedOutputPaths?: string[];
  subagentRetainWorktree?: boolean;
  subagentRole?: string;
  worktreePath?: string;
  worktreeBranch?: string;
  /** CE-SUB-PROF: immutable runtime snapshot (source of truth for resume). */
  subagentRuntime?: import('@piwin/contracts').SubagentRuntimeSnapshot;
  /** CE-SUB-LIFE: orthogonal execution/summary/integration state axes. */
  subagentLifecycle?: import('@piwin/contracts').SubagentLifecycleState;
  presentation?: import('@piwin/contracts').CreateSessionInput['presentation'];
};

export type ComposedSessionHostTools = {
  tools: HostToolRegistration[];
  permissionGate: import('./tools/tool-admission.js').HostToolAdmission;
  mcpCapabilityBrief: McpCapabilityBrief;
};
