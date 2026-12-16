/**
 * Runtime plugin seam for the 8 official optional feature modules (ADR 0106).
 *
 * Core Host code imports ONLY these types and loads concrete entries dynamically
 * via `FeatureModuleManager` / `bundled-module-loader` (pruned in `standard`
 * builds and loaded from `<piwinRoot>/modules/<id>/payload/host-entry.mjs`
 * when installed offline).
 */
import type {
  AgentEvent,
  ClientToolRequestDisplay,
  CronJob,
  ExecutionRunRecord,
  FeatureModuleId,
  HostCommand,
  HostResponse,
  HostToolRegistration,
  ModelRef,
  PiwinConfig,
  PromptContextRef,
  ResolvedArtifactCapability,
  WebPageRenderer,
} from '@piwin/contracts';
import type { BrowserSession } from '@piwin/browser';
import type { FolderRag } from '@piwin/doc-rag';
import type { CardStore, StudyService } from '@piwin/flashcards';
import type { NoteStore } from '@piwin/notes';
import type { DomainDispatchContext } from '../commands/domain-command-dispatch.js';
import type { HostCommandContext } from '../commands/host-command-context.js';
import type { HostRuntimeKernel } from '../host-runtime-kernel.js';
import type { HostRuntimeOptions } from '../host-runtime-types.js';
import type { PetStateStore } from '../pet-state-store.js';
import type { SecretResolver } from '../secret-resolver.js';

export type BuildModuleSessionToolsContext = {
  sessionId: string;
  piwinRoot?: string | undefined;
  rootDir: string;
  projectPath?: string | undefined;
  config?: PiwinConfig | undefined;
  model?: ModelRef | undefined;
  effectiveModules?: ReadonlySet<FeatureModuleId> | undefined;
  secretResolver?: SecretResolver | undefined;
  getBrowserSession?: (() => BrowserSession | undefined) | undefined;
  getFolderRag?: (() => Promise<FolderRag>) | undefined;
  getNotesServices?: (() => Promise<{ store: NoteStore }>) | undefined;
  getCardStore?: (() => Promise<CardStore>) | undefined;
  getStudyService?: (() => Promise<StudyService>) | undefined;
  isIndexing?: ((folderKey: string) => boolean) | undefined;
  deviceTools?:
    | {
        execution: import('@piwin/contracts').ClientToolExecutionPort;
        healthBudget: import('../health-tool-run-budget.js').HealthToolRunBudget;
        readHealthCache?:
          | import('../health-read-context-tool.js').HealthReadContextToolOptions['readCache']
          | undefined;
        resolveHealthDisplay?:
          | import('../health-read-context-tool.js').HealthReadContextDisplayResolver
          | undefined;
      }
    | undefined;
  artifactCapability?: ResolvedArtifactCapability | undefined;
  onDiagnostic?: ((diagnostic: { capability: string; message: string }) => void) | undefined;
};

export type OfficialHostModuleEntry = {
  readonly id: FeatureModuleId;

  /** Startup hook called during `initializeHostRuntime` (or after async package load). */
  initSync?: (deps: HostRuntimeKernel, options: HostRuntimeOptions) => HostRuntimeOptions | void;

  /** Cleanup called during `disposeHostRuntime`. */
  dispose?: (deps: HostRuntimeKernel) => Promise<void> | void;

  /** Early command dispatch before `dispatchDomainCommands` (e.g. `agent-backends`). */
  handleEarlyCommand?: (
    deps: HostRuntimeKernel,
    command: HostCommand,
    requestId: string | undefined,
  ) => Promise<HostResponse | null>;

  /** Domain command dispatch inside `dispatchDomainCommands`. */
  handleDomainCommand?: (
    command: HostCommand,
    requestId: string | undefined,
    context: DomainDispatchContext,
  ) => Promise<HostResponse | null>;

  /** Catalog command dispatch for optional subsets (`creative`, `personalization`). */
  handleCatalogCommand?: (
    command: HostCommand,
    requestId: string | undefined,
    context: HostCommandContext,
  ) => Promise<HostResponse | null>;

  /** Compose session Host tools owned by this module. */
  buildSessionTools?: (ctx: BuildModuleSessionToolsContext) => Promise<HostToolRegistration[]>;

  /** Build optional `web_fetch` browser page renderer (`browser` module). */
  buildWebPageRenderer?: () => WebPageRenderer;

  /** Build `knowledge` command context lazily without static Core imports. */
  buildKnowledgeContext?: (
    deps: HostRuntimeKernel,
  ) => import('../commands/knowledge-commands.js').KnowledgeCommandContext;

  /** Basic flashcards need only Study. Knowledge is optional for folder retrieval. */
  buildFlashcardsContext?: (
    deps: HostRuntimeKernel,
    knowledgeAvailable: boolean,
  ) => import('../commands/flashcards-commands.js').FlashcardsCommandContext;

  /** Build `flashcards/study` command context lazily without static Core imports. */
  buildFlashcardStudyContext?: (
    deps: HostRuntimeKernel,
  ) => import('../commands/flashcard-study-commands.js').FlashcardStudyCommandContext;

  /** Hook called before `composeSessionHostToolsForSession` (e.g. ensure passive browser session). */
  prepareToolSurfaceSession?: (deps: HostRuntimeKernel, sessionId: string) => Promise<void>;

  /** Return health provider disclosure helper (`health` module). */
  getHealthProviderDisclosure?: (
    model: ModelRef | undefined,
    config: PiwinConfig | undefined,
  ) => ClientToolRequestDisplay['provider'] | undefined;

  /** Detect explicit Apple Health turns on prompt recording (`health` module). */
  isExplicitAppleHealthTurn?: (refs: readonly PromptContextRef[] | undefined) => boolean;

  /** Release per-run health budget when a run terminates. */
  releaseHealthRunBudget?: (deps: HostRuntimeKernel, runId: string) => void;

  /** Validate requested knowledge base IDs on session/create (`knowledge` module). */
  assertKnownKnowledgeBaseIds?: (
    deps: HostRuntimeKernel,
    baseIds: readonly string[],
  ) => Promise<void>;

  /** Load mounted knowledge base names for session/subagent prompt compilation (`knowledge` module). */
  loadMountedKnowledgeBaseNames?: (
    piwinRoot: string | undefined,
    sessionId: string,
  ) => Promise<string[]>;

  /** Check whether a knowledge folder ingestion job is currently running. */
  isKnowledgeFolderIndexing?: (deps: HostRuntimeKernel, folderKey: string) => boolean;

  /** Session AgentEvent hook (pet mood reducer, automation hooks, external context estimate). */
  onRoutedAgentEvent?: (
    deps: HostRuntimeKernel,
    sessionId: string,
    event: AgentEvent,
  ) => void;

  /** Foreground turn terminal hook (automation `turn_end` hook). */
  onForegroundTurnTerminal?: (
    deps: HostRuntimeKernel,
    run: ExecutionRunRecord,
  ) => void;

  /** Lazily ensure module-owned services. */
  getNotesServices?: (deps: HostRuntimeKernel) => Promise<{ store: NoteStore }>;
  getCardStore?: (deps: HostRuntimeKernel) => Promise<CardStore>;
  getStudyService?: (deps: HostRuntimeKernel) => Promise<StudyService>;
  getFolderRag?: (deps: HostRuntimeKernel) => Promise<FolderRag>;
  ensureBrowserSession?: (
    deps: HostRuntimeKernel,
    sessionId?: string,
  ) => Promise<BrowserSession>;
  ensureBrowserSessionBestEffort?: (
    deps: HostRuntimeKernel,
    sessionId: string,
  ) => Promise<BrowserSession | undefined>;
  releaseBrowserRun?: (
    deps: HostRuntimeKernel,
    sessionId: string,
    runId: string,
  ) => void;
  ensurePetStateStore?: (deps: HostRuntimeKernel) => Promise<PetStateStore>;
  runCronJob?: (
    deps: HostRuntimeKernel,
    job: CronJob,
  ) => Promise<{ ok: boolean; message?: string }>;
  dispatchHooksForAgentEvent?: (
    deps: HostRuntimeKernel,
    sessionId: string,
    event: AgentEvent,
  ) => Promise<void>;
  reconcileExternalAgentBackends?: (deps: HostRuntimeKernel) => Promise<void>;
  readBackendRequestUsage?: (
    deps: HostRuntimeKernel,
    from: string,
  ) => Promise<import('@piwin/contracts').UsageRecord[]>;
  readSessionUsageTotalsWithBackend?: (
    deps: HostRuntimeKernel,
    sessionId: string,
  ) => Promise<import('@piwin/contracts').SessionUsageTotals>;
};
