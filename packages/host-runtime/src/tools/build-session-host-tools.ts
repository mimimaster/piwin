/**
 * Compose the concrete parent-owned Host tools for one session.
 *
 * This is the single source of truth for what Host tool executors exist.
 * The blueprint compiler derives model-visible descriptors from the output
 * of this function. A tool that has no executor here must not appear in any
 * session manifest.
 *
 * Authority: @piwin/host-runtime (product composition root).
 */

import type {
  FeatureModuleId,
  HostToolRegistration,
  McpConfigDocument,
  McpToolMetadata,
  ResolvedArtifactCapability,
  SessionPlan,
} from '@piwin/contracts';
import {
  formatError,
  getFeatureModuleForTool,
  getFeatureModuleForToolboxFamily,
  modelSupportsCapability,
} from '@piwin/contracts';
import type { ClientToolExecutionPort } from '@piwin/contracts';
import { buildSessionTools } from '../session-tools.js';
import { createWebImageTool } from '../web-image-tool.js';
import type { FolderRag } from '@piwin/doc-rag';
import { buildCodemodeTool } from '../codemode/codemode-tool.js';
import { normalizeCodemodeConfig } from '@piwin/contracts';
import { buildExtensionTools, type ExtensionApplyOutcome } from '../extension-tools.js';
import { buildCapabilityTools } from '../capability-tools.js';
import { createPlanCreateTool } from '../plan-create-tool.js';
import { createPlanPresentTool } from '../plan-present-tool.js';
import { createPlanStepTool } from '../plan-step-tool.js';
import { createSubagentRunTool, type SubagentRunSeam } from '../subagent-run-tool.js';
import { createSubagentStartTool } from '../subagent-start-tool.js';
import { createSubagentContinueTool } from '../subagent-continue-tool.js';
import { createSubagentResultApplyTool } from '../subagent-result-apply-tool.js';
import { createSubagentResultDiscardTool } from '../subagent-result-discard-tool.js';
import { createSubagentVerificationSubmitTool } from '../subagent-verification-submit-tool.js';
import { createSubagentWaitTool } from '../subagent-wait-tool.js';
import { createSubagentCancelTool } from '../subagent-cancel-tool.js';
import {
  createSubagentResultReadTool,
  type SubagentResultReadService,
} from '../subagent-result-read-tool.js';
import { createSubagentReviewSubmitTool } from '../subagent-review-submit-tool.js';
import { createSubagentLeadReviewTool } from '../subagent-lead-review-tool.js';
import { createSchemePlaybookTool } from '../scheme-playbook-tool.js';
import type { SubagentReviewService } from '../subagent-review-service.js';
import type { SubagentReviewCapabilityScope } from '../subagent-review-context.js';
import { buildArtifactInstructionsTool } from '../artifact-instructions-tool.js';
import {
  buildHostFilesystemTools,
  type BuildHostFilesystemToolsOptions,
} from './host-filesystem-tools.js';
import { buildCodeSearchTool, resolveCodeSearchBackend } from '../code-search/tool.js';
import type { SecretResolver } from '../secret-resolver.js';
import type {
  HealthReadContextDisplayResolver,
  HealthReadContextToolOptions,
} from '../health-read-context-tool.js';
import type { HealthToolRunBudget } from '../health-tool-run-budget.js';
import {
  createMcpGenerationSnapshot,
  loadMcpConfig,
  type McpGenerationSnapshot,
  type McpLifecycleManager,
} from '@piwin/mcp';
import { resolveWebConfig, type FetchCache } from '@piwin/tools-web';
import {
  findConfiguredModel,
  resolveGenerationSearchRoute,
  shouldEnableNativeWebSearch,
  shouldExposeExternalWebSearch,
} from '../capabilities/search-route-resolver.js';
import type { BrowserSession } from '@piwin/browser';
import type { NoteStore } from '@piwin/notes';
import type { CardStore, StudyService } from '@piwin/flashcards';
import type { JobController } from '@piwin/contracts';
import type { ModelProviderConfig, ModelRef, PiwinConfig } from '@piwin/contracts';
import { getPiwinSessionDir, getPiwinSessionPlanPath, getPiwinRoot } from '../paths.js';
import { getPiwinMediaDir } from '../paths.js';
import { buildCachedMcpToolDefinitions } from '../mcp-cached-tool-definitions.js';
import { buildMcpCapabilityBrief, type McpCapabilityBrief } from '../mcp-capability-brief.js';
import { compactModelToolDescriptor } from '../model-tool-descriptor.js';
import { isHostToolboxTargetFamily } from '../host-toolbox.js';
import { buildHostToolboxRegistration } from '../tool-catalog/catalog-tool.js';
import { createToolCatalogService } from '../tool-catalog/catalog-service.js';
import { buildWebSearchModelDelegate } from '../model-web-search-delegate.js';
import { buildWebFetchExtractDelegate } from '../model-web-fetch-extract-delegate.js';
import { buildWebDocumentExtractor } from '../model-web-document-extractor.js';
import { resolveBuiltinSystemPrompt } from '../system-prompts-compile.js';
import { createSessionFetchSpillStore } from '../fetch-spill-store.js';
import { getWebSearchLogStore } from '../web-search-log-store.js';
import { resolveWebRuntimeCredentials } from '../web-credentials.js';
import { loadSubscriptionChatAuth } from '../subscription-chat-request.js';
import {
  resolveModuleEntryForToolComposition,
  type ModuleRuntimeLoader,
} from '../modules/module-runtime-loader.js';
import type { BuildModuleSessionToolsContext } from '../modules/module-entry-types.js';

/**
 * Lazy provider for notes services. The Host owns the lifecycle; this
 * callback lets the tool builder defer initialization until the first
 * tool call.
 */
export type NotesServicesProvider = () => Promise<{
  store: NoteStore;
}>;

/** Lazy provider for the flashcard store. */
export type CardStoreProvider = () => Promise<CardStore>;

/** Lazy provider for the browser session. */
export type BrowserSessionProvider = () => BrowserSession | undefined;

export type HostToolCompositionDiagnostic = {
  capability: string;
  message: string;
};

/** Options for composing per-session Host tools. */
export type BuildSessionHostToolsOptions = {
  sessionId: string;
  piwinRoot?: string;
  projectPath?: string;

  /** Single Host Job authority for process tools. */
  jobController?: JobController | null;

  getBrowserSession?: BrowserSessionProvider;
  getNotesServices?: NotesServicesProvider;
  getCardStore?: CardStoreProvider;
  getStudyService?: () => Promise<StudyService>;
  getFolderRag?: () => Promise<FolderRag>;
  isIndexing?: (folderKey: string) => boolean;

  /** MCP lifecycle manager for catalog search/describe/call/status. */
  mcpManager?: McpLifecycleManager | null;
  /** Runtime generation identity used to scope MCP transports. */
  runtimeGenerationId?: string;
  /** Frozen MCP config and enabled server ids for this runtime generation. */
  mcpConfig?: McpConfigDocument;
  /** Frozen MCP snapshot; preferred over the compatibility config field. */
  mcpSnapshot?: McpGenerationSnapshot;

  /** Config for tool availability checks (web, notes, flashcards, image-gen). */
  config?: PiwinConfig;
  /**
   * Scope-resolved Artifact capability for this generation. Omitted callers
   * fall back to the master switch alone.
   */
  artifactCapability?: ResolvedArtifactCapability;

  /** Selected chat model for this generation (ADR 0043 search routing). */
  model?: ModelRef;

  /** Secret resolver for provider-backed media generation. */
  secretResolver?: SecretResolver;

  /** Subagent run seam for the delegate tool. */
  subagentSeam?: SubagentRunSeam;

  /** Host-only reviewer scope. Never accepted from model input. */
  reviewScope?: SubagentReviewCapabilityScope;
  resultService?: SubagentResultReadService;
  reviewService?: SubagentReviewService;
  reviewerInvocationId?: string;

  /** Publish mutations made by model-facing plan tools. */
  onPlanUpdated?: (plan: SessionPlan) => void;

  /** Host-scoped extracted-page cache shared across session generations. */
  fetchCache?: FetchCache;

  /** Observe optional capability failures while composing a generation. */
  onDiagnostic?: (diagnostic: { capability: string; message: string }) => void;
  /** Preserve the exact MCP capability brief on the frozen generation surface. */
  onMcpCapabilityBrief?: (brief: McpCapabilityBrief) => void;

  turnChange?: BuildHostFilesystemToolsOptions['turnChange'];
  workspaceWrite?: BuildHostFilesystemToolsOptions['workspaceWrite'];

  /**
   * ADR 0106: effective optional feature modules for this Host process.
   * Optional module tool factories are skipped before creation when their
   * owning module is inactive. Omitted defaults to all modules active.
   */
  effectiveModules?: ReadonlySet<FeatureModuleId>;

  /** ADR 0106: Host module loader for dynamically loaded installed packages. */
  moduleLoader?: ModuleRuntimeLoader;

  /**
   * Schedule `extensions/apply` for this session after `extension_install`
   * stages + enables a revision. Absent → the extension tools are omitted.
   */
  applyExtensions?: (when: 'after-current-run') => Promise<ExtensionApplyOutcome>;

  /**
   * Device tools (ADR 0062). The caller passes this for user-owned root
   * sessions only; `health_read_context` is then registered when a paired
   * device has offered Apple Health.
   */
  /** Real port used by piwin_codemode for nested calls. Absent omits the tool. */
  codemodePort?: import('../codemode/codemode-tool.js').CodemodeSurfaceReader;
  deviceTools?: {
    execution: ClientToolExecutionPort;
    healthBudget: HealthToolRunBudget;
    /** Stored summaries to answer from when the phone cannot be reached. */
    readHealthCache?: HealthReadContextToolOptions['readCache'];
    resolveHealthDisplay?: HealthReadContextDisplayResolver;
  };
};

/**
 * Compose the complete set of parent-owned Host tools for one session.
 * Returns concrete Host registrations with real executors — not
 * name-only descriptors.
 *
 * Tools that cannot be initialized (missing browser session, missing
 * notes services, etc.) are simply omitted. The blueprint compiler must
 * not advertise a tool that this function did not return.
 */
export async function buildSessionHostTools(
  options: BuildSessionHostToolsOptions,
): Promise<HostToolRegistration[]> {
  const tools: HostToolRegistration[] = [];
  const rootDir = getPiwinRoot(options.piwinRoot);
  const isModuleEffective = (id: FeatureModuleId): boolean =>
    options.effectiveModules === undefined || options.effectiveModules.has(id);

  let mcpDocument = options.mcpConfig;
  if (!mcpDocument && options.mcpManager) {
    try {
      mcpDocument = await loadMcpConfig(rootDir);
    } catch (error) {
      reportCompositionDiagnostic(options, 'mcp-config', error);
      // Invalid/unreadable MCP config fails closed: no MCP tool surface.
    }
  }
  const mcpSnapshot =
    options.mcpSnapshot ??
    createMcpGenerationSnapshot(
      mcpDocument ?? { mcpServers: {} },
      options.runtimeGenerationId ?? `${options.sessionId}:direct`,
    );
  const mcpConfig = mcpSnapshot.config;
  // --- Web tools (web_search, web_fetch) ---
  // ADR 0043: expose external web_search only when the resolved search route
  // selected the external backend for this generation's model/policy.
  if (options.config?.web) {
    const webFetchExtractDelegate = options.secretResolver
      ? buildWebFetchExtractDelegate(options.config, options.secretResolver, {
          ...(options.piwinRoot ? { piwinRoot: options.piwinRoot } : {}),
          ...(options.projectPath ? { projectPath: options.projectPath } : {}),
        })
      : undefined;
    const webCredentials = options.secretResolver
      ? await resolveWebRuntimeCredentials(options.config.web, options.secretResolver)
      : undefined;
    const webForGeneration = resolveWebConfig(options.config.web);
    const searchRoute = resolveGenerationSearchRoute({
      config: options.config,
      model: options.model,
      web: webForGeneration,
    });
    // ADR 0043: web_search is the only outlet; the chain runs inside that tool.
    const webSearchDelegate =
      shouldEnableNativeWebSearch(searchRoute) && options.secretResolver
        ? buildWebSearchModelDelegate(
            options.config,
            options.secretResolver,
            {
              loadSubscriptionAuth: (providerId) =>
                loadSubscriptionChatAuth(providerId, { piwinRoot: rootDir }),
            },
            options.model ? { chatModel: options.model } : {},
          )
        : undefined;
    const browserEntryForWeb =
      options.config.web.fetchFallback === 'browser' && isModuleEffective('browser')
        ? await resolveModuleEntryForToolComposition('browser', options.moduleLoader)
        : null;
    const pageRenderer = browserEntryForWeb?.buildWebPageRenderer?.();
    const webRegistration = buildSessionTools({
      webConfig: webForGeneration,
      ...(webCredentials ? { webCredentials } : {}),
      ...(webSearchDelegate ? { webSearchDelegate } : {}),
      ...(webFetchExtractDelegate ? { webFetchExtractDelegate } : {}),
      ...(pageRenderer ? { pageRenderer } : {}),
      documentExtractor: buildWebDocumentExtractor(),
      spillStore: createSessionFetchSpillStore(getPiwinSessionDir(rootDir, options.sessionId)),
      searchLog: getWebSearchLogStore(rootDir),
      ...(options.fetchCache ? { fetchCache: options.fetchCache } : {}),
    });
    const webSearchReady = shouldExposeExternalWebSearch(searchRoute);
    tools.push(
      ...webRegistration.tools.filter(
        (tool) => tool.family !== 'web-search' || webSearchReady,
      ),
    );
    // web_image turns a page/image URL into a session media asset so a reply can
    // show a picture the model found. Independent of the search backend.
    tools.push(
      createWebImageTool({
        mediaRoot: getPiwinMediaDir(rootDir),
        webConfig: webForGeneration,
      }),
    );
  }

  // --- Filesystem + bash tools (read_file, write_file, list_directory, bash, run_bash) ---
  // These are Host-owned executors for the worker manifest. They supplement
  // (not replace) Pi's built-in read/grep/ls with parent-gated write/bash.
  // Pi built-ins remain owned by the Pi backend; these registrations provide
  // the parent-owned surface shared by SDK and RPC execution.
  const fsCwd = options.projectPath ?? rootDir ?? process.cwd();
  const fsTools = buildHostFilesystemTools({
    cwd: fsCwd,
    piwinRoot: rootDir,
    ...(options.jobController ? { jobController: options.jobController } : {}),
    ...(options.turnChange ? { turnChange: options.turnChange } : {}),
    ...(options.workspaceWrite ? { workspaceWrite: options.workspaceWrite } : {}),
  });
  tools.push(...fsTools);

  // --- code_search (Devin Fast Context-aligned search subagent) ---
  // A read-only peer of the filesystem tools: it searches the workspace through
  // a bounded subagent loop and returns file ranges, never mutations.
  if (options.config?.codeSearch?.enabled) {
    const codeSearchConfig = options.config.codeSearch;
    const resolveModel = (
      ref?: ModelRef,
    ): { provider: ModelProviderConfig; modelId: string } | undefined => {
      const found = findConfiguredModel(options.config as PiwinConfig, ref);
      if (!found || !modelSupportsCapability(found.model, 'chat')) {
        return undefined;
      }
      return { provider: found.provider, modelId: found.model.id };
    };
    const secretResolver = options.secretResolver;
    const readiness = resolveCodeSearchBackend({
      cwd: fsCwd,
      config: codeSearchConfig,
      resolveModel,
      ...(rootDir ? { piwinRoot: rootDir } : {}),
      ...(secretResolver
        ? { readSecretByRef: (ref) => secretResolver.readSecretByRef(ref) }
        : {}),
    });
    if (readiness.ready) {
      const codeSearchTool = buildCodeSearchTool({
        cwd: fsCwd,
        config: codeSearchConfig,
        completionPort: readiness.port,
      });
      if (codeSearchTool) {
        tools.push(codeSearchTool);
      }
    } else {
      reportCompositionDiagnostic(options, 'code_search', new Error(readiness.reason));
    }
  }

  // --- Process tools (process_start, process_list, process_logs, process_stop) ---
  if (options.jobController && options.config?.process?.enabled !== false) {
    const { buildProcessTools } = await import('../process-tools.js');
    const processTools = buildProcessTools({
      jobController: options.jobController,
      sessionId: options.sessionId,
      ...(options.projectPath ? { projectPath: options.projectPath } : {}),
    });
    tools.push(...processTools);
  }

  // --- Optional Official Feature Module tools (ADR 0106) ---
  // Resolved through `moduleLoader` (or `bundled-module-loader` in unit tests)
  // so `standard` Host bundles omit optional module code physically.
  const moduleToolsContext: BuildModuleSessionToolsContext = {
    sessionId: options.sessionId,
    ...(options.piwinRoot !== undefined ? { piwinRoot: options.piwinRoot } : {}),
    rootDir,
    ...(options.projectPath !== undefined ? { projectPath: options.projectPath } : {}),
    ...(options.config !== undefined ? { config: options.config } : {}),
    ...(options.model !== undefined ? { model: options.model } : {}),
    ...(options.effectiveModules !== undefined
      ? { effectiveModules: options.effectiveModules }
      : {}),
    ...(options.secretResolver !== undefined ? { secretResolver: options.secretResolver } : {}),
    ...(options.getBrowserSession !== undefined
      ? { getBrowserSession: options.getBrowserSession }
      : {}),
    ...(options.getFolderRag !== undefined ? { getFolderRag: options.getFolderRag } : {}),
    ...(options.getNotesServices !== undefined
      ? { getNotesServices: options.getNotesServices }
      : {}),
    ...(options.getCardStore !== undefined ? { getCardStore: options.getCardStore } : {}),
    ...(options.getStudyService !== undefined ? { getStudyService: options.getStudyService } : {}),
    ...(options.isIndexing !== undefined ? { isIndexing: options.isIndexing } : {}),
    ...(options.deviceTools !== undefined ? { deviceTools: options.deviceTools } : {}),
    ...(options.artifactCapability !== undefined
      ? { artifactCapability: options.artifactCapability }
      : {}),
    onDiagnostic: (diagnostic) => {
      options.onDiagnostic?.(diagnostic);
      if (!options.onDiagnostic) {
        console.warn(`[host-runtime] ${diagnostic.message}`);
      }
    },
  };

  for (const moduleId of ['browser', 'knowledge', 'study'] as const) {
    if (!isModuleEffective(moduleId)) continue;
    const entry = await resolveModuleEntryForToolComposition(moduleId, options.moduleLoader);
    if (entry?.buildSessionTools) {
      tools.push(...(await entry.buildSessionTools(moduleToolsContext)));
    }
  }

  // --- Pi Extension install/list tools (root sessions only) ---
  if (options.applyExtensions && options.config?.extensions?.agentInstall !== false) {
    const extensionTools = buildExtensionTools({
      enabled: true,
      piwinRoot: rootDir ?? options.piwinRoot ?? process.cwd(),
      sessionId: options.sessionId,
      ...(options.config?.extensions ? { extensionsConfig: options.config.extensions } : {}),
      applyExtensions: options.applyExtensions,
    });
    tools.push(...extensionTools);
    // Curated catalog search/install; same opt-out as agent extension installs.
    tools.push(
      ...buildCapabilityTools({
        piwinRoot: rootDir ?? options.piwinRoot ?? process.cwd(),
        ...(options.mcpManager ? { mcpManager: options.mcpManager } : {}),
        applyExtensions: options.applyExtensions,
      }),
    );
  }

  // --- MCP capability brief, gateway, and cached direct tools ---
  // Cache reads are metadata-only and must never connect or start an MCP
  // server. The brief is built once from this frozen generation's config and
  // the valid cache result, including the exact direct tool names.
  let cachedToolsByServer: Record<string, readonly McpToolMetadata[]> = {};
  let directMcpTools: HostToolRegistration[] = [];
  if (options.mcpManager) {
    try {
      const cachedMcpTools = await buildCachedMcpToolDefinitions({
        lifecycleManager: options.mcpManager,
        mcpConfig,
        mcpSnapshot,
      });
      cachedToolsByServer = cachedMcpTools.cachedToolsByServer;
      directMcpTools = cachedMcpTools.tools;
    } catch (error) {
      reportCompositionDiagnostic(options, 'mcp-cached-tools', error);
      // Cache failure degrades to config-only MCP guidance; the catalog remains
      // available through piwin_toolbox and can still describe/call known selectors.
    }
  }

  const mcpCapabilityBrief = buildMcpCapabilityBrief({
    config: mcpConfig,
    cachedToolsByServer,
    directExposedNames: directMcpTools.map((tool) => tool.descriptor.name),
  });
  options.onMcpCapabilityBrief?.(mcpCapabilityBrief);

  if (options.mcpManager) {
    tools.push(...directMcpTools);
  }

  // --- Planning tools ---
  if (rootDir && options.projectPath) {
    const planPath = getPiwinSessionPlanPath(rootDir, options.sessionId);
    tools.push(
      createPlanCreateTool({
        sessionId: options.sessionId,
        projectPath: options.projectPath,
        planPath,
        ...(options.onPlanUpdated ? { onUpdated: options.onPlanUpdated } : {}),
      }),
    );
    tools.push(createPlanPresentTool({ sessionId: options.sessionId, planPath }));
    tools.push(
      createPlanStepTool({
        sessionId: options.sessionId,
        planPath,
        ...(options.onPlanUpdated ? { onUpdated: options.onPlanUpdated } : {}),
      }),
    );
  }

  // --- Artifact instructions (same contract as the resident system prompt) ---
  // The compiled capability decides; without one the master switch does.
  const artifactCapability = options.artifactCapability;
  if (
    options.config &&
    (artifactCapability ? artifactCapability.enabled : options.config.artifact.enabled)
  ) {
    const resolvedArtifactDecision = await resolveBuiltinSystemPrompt({
      config: options.config,
      slotId: 'artifact.decision',
      piwinRoot: options.piwinRoot,
      projectPath: options.projectPath,
    });
    tools.push(
      buildArtifactInstructionsTool(
        options.config.artifact,
        artifactCapability,
        resolvedArtifactDecision.isCustomized
          ? resolvedArtifactDecision.effectiveContent
          : undefined,
      ),
    );
  }

  // --- Subagent run / start / wait / cancel ---
  if (options.subagentSeam) {
    const seam = options.subagentSeam;
    tools.push(
      createSubagentRunTool({
        sessionId: options.sessionId,
        seam,
      }),
      createSubagentStartTool({
        sessionId: options.sessionId,
        seam,
      }),
      createSubagentContinueTool({
        sessionId: options.sessionId,
        seam,
      }),
      createSubagentResultApplyTool({
        sessionId: options.sessionId,
        seam,
        ...(options.projectPath ? { workspacePath: options.projectPath } : {}),
      }),
      createSubagentResultDiscardTool({
        sessionId: options.sessionId,
        seam,
      }),
      createSubagentVerificationSubmitTool({
        sessionId: options.sessionId,
        seam,
      }),
      createSubagentWaitTool({
        sessionId: options.sessionId,
        seam,
      }),
      createSubagentCancelTool({
        sessionId: options.sessionId,
        seam,
      }),
    );
    // A reviewer child registers its own scoped submit under the same name.
    if (!options.reviewScope) {
      tools.push(createSubagentLeadReviewTool({ sessionId: options.sessionId, seam }));
    }
    const getActiveScheme = seam.getActiveScheme;
    if (getActiveScheme) {
      tools.push(createSchemePlaybookTool({ getActiveScheme }));
    }
  }

  if (options.reviewScope && options.resultService) {
    tools.push(
      createSubagentResultReadTool({
        scope: options.reviewScope,
        resultService: options.resultService,
      }),
    );
    if (options.reviewService) {
      tools.push(
        createSubagentReviewSubmitTool({
          scope: options.reviewScope,
          reviewerSessionId: options.sessionId,
          service: options.reviewService,
          ...(options.reviewerInvocationId
            ? { invocationId: options.reviewerInvocationId }
            : {}),
        }),
      );
    }
  }

  // --- Creative & Health tools (ADR 0106) ---
  for (const moduleId of ['creative', 'health'] as const) {
    if (!isModuleEffective(moduleId)) continue;
    const entry = await resolveModuleEntryForToolComposition(moduleId, options.moduleLoader);
    if (entry?.buildSessionTools) {
      tools.push(...(await entry.buildSessionTools(moduleToolsContext)));
    }
  }

  const toolboxTargets = tools.filter((tool) => isHostToolboxTargetFamily(tool.family));
  const catalog = options.mcpManager
    ? createToolCatalogService({
        lifecycleManager: options.mcpManager,
        mcpConfig,
        mcpSnapshot,
      })
    : undefined;
  if (toolboxTargets.length > 0 || catalog) {
    tools.push(
      buildHostToolboxRegistration(toolboxTargets, {
        ...(catalog ? { catalog } : {}),
        mcpBrief: mcpCapabilityBrief,
      }),
    );
  }

  const codemode = normalizeCodemodeConfig(options.config?.codemode);
  if (codemode.enabled && options.codemodePort) {
    tools.push(buildCodemodeTool({ config: codemode, port: options.codemodePort }));
  }

  if (options.effectiveModules !== undefined) {
    return tools.filter((tool) => {
      const toolOwner = getFeatureModuleForTool(tool.descriptor.name);
      if (toolOwner !== undefined && !options.effectiveModules!.has(toolOwner)) {
        return false;
      }
      const familyOwner = getFeatureModuleForToolboxFamily(tool.family);
      if (familyOwner !== undefined && !options.effectiveModules!.has(familyOwner)) {
        return false;
      }
      return true;
    });
  }

  return tools;
}

/**
 * Extract descriptors from concrete tool registrations. This is the only
 * way to produce `HostToolDescriptor[]` for the blueprint compiler —
 * never generate descriptors from tool names alone.
 */
export function descriptorsFromTools(
  tools: readonly HostToolRegistration[],
): import('@piwin/contracts').HostToolDescriptor[] {
  return tools
    .filter((tool) => !isHostToolboxTargetFamily(tool.family))
    .map((tool) => compactModelToolDescriptor(tool.descriptor));
}

function reportCompositionDiagnostic(
  options: BuildSessionHostToolsOptions,
  capability: string,
  error: unknown,
): void {
  const message = formatError(error);
  const diagnostic = {
    capability,
    message: `${capability} composition failed; capability omitted or degraded: ${message}`,
  };
  options.onDiagnostic?.(diagnostic);
  if (!options.onDiagnostic) {
    console.warn(`[host-runtime] ${diagnostic.message}`);
  }
}
