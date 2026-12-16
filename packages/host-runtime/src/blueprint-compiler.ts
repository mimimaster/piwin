/**
 * Phase 7: Compile a real SerializableBlueprint + SerializableProviderRuntime[]
 * from live PiwinConfig + session location + resource discovery.
 *
 * This bridges the gap between the HostRuntime's CreateSessionInput and the
 * worker backend's need for a complete blueprint. The parent adapter
 * calls this before delegating to the worker backend.
 *
 * Authority: parent owns config, trust, resource discovery, and secret
 * resolution. The worker receives only the serializable projection.
 */

import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import {
  projectBlueprintForWorker,
  type SerializableBlueprint,
  type SerializableProviderRuntime,
} from '@piwin/agent-host';
import type {
  BackendSessionBlueprint,
  ContextManifest,
  ContextPolicy,
  CreateSessionInput,
  EphemeralProviderSecret,
  HostToolDescriptor,
  McpConfigDocument,
  PiwinConfig,
  ResourceCatalog,
  ResourceManifest,
  ResolvedSessionLocation,
  SessionCapabilitySnapshot,
  SessionToolFamily,
} from '@piwin/contracts';
import { basename, extname } from 'node:path';
import {
  getFeatureModuleForBundledExtension,
  getFeatureModuleForBundledSkill,
  getFeatureModuleForStandaloneExtension,
  resolveActiveCompactionDelegation,
  type FeatureModuleId,
} from '@piwin/contracts';
import { listEnabledServers, loadMcpConfig } from '@piwin/mcp';
import { compileToolPolicy } from './blueprint-agent-tool-policy.js';
import { compileConversationToolPolicy } from './blueprint-conversation-tool-policy.js';
import { filterMcpConfigForConversation } from './session-mcp-overrides.js';
import { buildProviderEnvelope } from './blueprint-provider-runtime.js';
import {
  buildFallbackResourceCatalog,
  buildResourceManifest,
  computeExtensionSetRevision,
  computeProjectRevision,
  computeResourceRevision,
  discoverResourcesDefault,
  normalizeDisabledResourceIds,
} from './blueprint-resource-compiler.js';
import type {
  DiscoveredResources,
  DiscoverResourcesOptions,
} from './blueprint-resource-compiler.js';
import {
  agentArtifactCapability,
  conversationArtifactCapability,
} from './blueprint-tool-capability.js';
import { formatResidentArtifactPrompt } from './artifact-instructions-tool.js';
import { formatBrowserSystemPrompt } from './browser-system-prompt.js';
import { formatCodeSearchSystemPrompt } from './code-search/code-search-system-prompt.js';
import { resolveResourceActivations } from './capabilities/resource-policy-resolver.js';
import {
  compileSessionCapabilitySnapshot,
  type CompileSnapshotInput,
} from './capabilities/session-capability-resolver.js';
import { loadPiwinConfig } from './config-store.js';
import { discoverContextManifest } from './context-manifest-discovery.js';
import { HOST_TOOLBOX_NAME } from './host-toolbox.js';
import { formatMountedKnowledgeBasePrompt } from './knowledge-system-prompt.js';
import { buildMcpCapabilityBrief, type McpCapabilityBrief } from './mcp-capability-brief.js';
import { getPiAgentDir, getPiwinRoot } from './paths.js';
import { createBundledRuleSet } from './permission-defaults.js';
import { computePermissionRulesRevision } from './permission-rule-revision.js';
import { resolveConfiguredDefaultModelRef, resolveDefaultModelRef } from './provider-helpers.js';
import { resolveChatModel } from './resolve-chat-model.js';
import type { SecretResolver } from './secret-resolver.js';
import type { SubagentReviewCapabilityScope } from './subagent-review-context.js';
import { createSettingsSnapshot } from './settings/settings-service.js';
import {
  isConversationChatSession,
  resolveAgentCwd,
  resolveSessionLocation,
} from './session-scope.js';
import type { SessionBlueprint } from './session-blueprint.js';
import { formatSkillDiscoveryPrompt } from './skills-system-prompt.js';
import { formatCatalogSystemPrompt } from './tool-catalog/catalog-brief.js';
import {
  loadSessionSystemPromptPresetId,
  resolveCompiledSystemPromptOverlay,
  type CompiledSystemPromptOverlay,
  type SystemPromptSurfaceSummary,
} from './system-prompts-compile.js';
import { windowsShellPrompt } from './tools/windows-shell-prompt.js';
import {
  isKnownSubscriptionProviderId,
  subscriptionExtensionResources,
  withSubscriptionExtensions,
} from './blueprint-subscription-extensions.js';

// This module now orchestrates: resource discovery, provider envelopes, and
// tool-policy compilation live in their own modules. They are re-exported here
// so importers of this entry point keep the surface they already depend on.
export type { DiscoveredResources, DiscoverResourcesOptions };
export {
  PROVIDER_SECRET_COMPILE_ERROR_CODE,
  ProviderSecretCompileError,
} from './blueprint-provider-runtime.js';

export type CompiledBlueprint = {
  /** Host-owned exact decision set; never sent over the worker boundary. */
  sessionBlueprint: SessionBlueprint;
  /** Wire-oriented projection retained for diagnostics and existing callers. */
  blueprint: SerializableBlueprint;
  backendBlueprint: BackendSessionBlueprint;
  providers: SerializableProviderRuntime[];
  /** Raw provider secrets kept in memory for the isolated worker bootstrap. */
  providerSecrets?: EphemeralProviderSecret[];
  productSessionId: string;
  settingsRevision?: string;
};

export type CompileBlueprintOptions = {
  piwinRoot?: string;
  sessionId?: string;
  runtimeGenerationId?: string;
  /**
   * Permit apiKeyRef resolution into inline auth. ProductAgentHost enables
   * this only for the in-process SDK path; worker/RPC compilation leaves it
   * disabled because inline secrets must not cross worker JSONL.
   */
  allowInlineProviderSecrets?: boolean;
  /**
   * Resolve apiKeyRef through the one-shot worker bootstrap channel. The raw
   * secret is returned separately from the JSON-safe provider envelope.
   */
  allowWorkerProviderSecretBootstrap?: boolean;
  /**
   * ADR 0106: effective optional feature modules for this Host process.
   * Bundled skills/extensions and prompt fragments owned by inactive modules
   * are filtered out at discovery/compilation time (before activation).
   */
  effectiveModules?: ReadonlySet<FeatureModuleId>;
  /**
   * Compile only these provider ids. This prevents unrelated configured
   * providers from failing a session that never selects them.
   */
  requiredProviderIds?: readonly string[];
  usableSubscriptionProviderIds?: readonly string[];
  subscriptionAccounts?: import('./resolve-chat-model.js').ResolveChatModelAccounts;
  /** Override config load (tests). */
  config?: PiwinConfig;
  /** Override resource discovery (tests). */
  discoverResources?: (options: DiscoverResourcesOptions) => Promise<DiscoveredResources>;
  /** Override secret resolution for focused compiler tests. */
  secretResolver?: Pick<SecretResolver, 'resolveProviderSecret'>;
  /**
   * Concrete Host tool descriptors compiled from real executors by the
   * HostRuntime. When provided, the blueprint uses these exact descriptors
   * instead of name-only placeholders. When omitted, an empty descriptor
   * set is used (no host tools advertised).
   */
  hostToolDescriptors?: HostToolDescriptor[];
  /** Override MCP config for deterministic compilation/tests. */
  mcpConfig?: McpConfigDocument;
  /** Capability brief captured from the same frozen Host tool surface. */
  mcpCapabilityBrief?: McpCapabilityBrief;
  /** Host-local family index derived from the concrete registrations. */
  hostToolFamilyIndex?: ReadonlyMap<SessionToolFamily, readonly string[]>;
  /** Host-bound current child scope, never accepted from CreateSessionInput. */
  reviewScope?: SubagentReviewCapabilityScope;
  /** Revision of the exact permission rules frozen for this generation. */
  rulesRevision?: string;
  /**
   * Resolve whether a project scope is trusted. When omitted, the compiler
   * assumes the parent has already validated trust (backward compat with
   * tests that don't exercise trust enforcement).
   */
  trustResolver?: (projectPath: string) => Promise<boolean>;
  /** Display names of knowledge bases mounted on this session. */
  mountedKnowledgeBaseNames?: string[];
};

/**
 * Compile a complete SerializableBlueprint + provider envelope for the worker.
 * This is the real product path — not a transitional shim.
 */
export async function compileBlueprintForWorker(
  input: CreateSessionInput,
  options: CompileBlueprintOptions = {},
): Promise<CompiledBlueprint> {
  const config = options.config ?? (await loadPiwinConfig(options.piwinRoot));
  const mcpConfig =
    options.mcpConfig ??
    (options.config === undefined || options.piwinRoot !== undefined
      ? await loadMcpConfig(getPiwinRoot(options.piwinRoot))
      : { mcpServers: {} });
  const mcpEnabledServerIds = listEnabledServers(mcpConfig)
    .map((server) => server.id)
    .sort((left, right) => left.localeCompare(right));
  const location = await resolveSessionLocation(input, options.piwinRoot);
  const agentCwd = resolveAgentCwd(location, input.cwd);
  const isConversation = isConversationChatSession(input, location.scope);
  const sessionPresetId =
    input.systemPromptPresetId ??
    ((options.config === undefined || options.piwinRoot !== undefined) && options.sessionId
      ? await loadSessionSystemPromptPresetId(options.piwinRoot, options.sessionId)
      : undefined);
  const systemPromptOverlay = await resolveCompiledSystemPromptOverlay({
    config,
    input,
    location,
    isConversation,
    sessionPresetId,
    piwinRoot: options.piwinRoot,
  });

  // Conversation fast path: pure-chat sessions split before any resource or
  // context discovery so they never pay agent preparation costs and never
  // receive implicit workspace context (Pure Chat spec §5.2).
  const plan = isConversation
    ? compileConversationPlan(input, options, { config, mcpConfig, location, systemPromptOverlay })
    : await compileAgentCapabilityPlan(input, options, {
        config,
        mcpConfig,
        mcpEnabledServerIds,
        location,
        agentCwd,
        systemPromptOverlay,
      });

  return assembleCompiledBlueprint(input, options, { config, location, agentCwd, plan });
}

// Session classification lives in session-scope.ts so the compile path and
// the prompt path share one rule; re-exported here for existing callers.
export { isConversationChatSession };

/** Capability decisions shared by both compile paths. */
type CapabilityCompilePlan = {
  snapshot: SessionCapabilitySnapshot;
  resourceManifest: ResourceManifest;
  contextManifest: ContextManifest;
  hostToolboxTargetNames: string[];
  systemPromptOverride?: string;
  appendSystemPrompt?: string;
  systemPromptSummary: SystemPromptSurfaceSummary;
};

type AgentCompileContext = {
  config: PiwinConfig;
  mcpConfig: McpConfigDocument;
  mcpEnabledServerIds: string[];
  location: ResolvedSessionLocation;
  agentCwd: string;
  systemPromptOverlay: CompiledSystemPromptOverlay;
};

async function compileAgentCapabilityPlan(
  input: CreateSessionInput,
  options: CompileBlueprintOptions,
  ctx: AgentCompileContext,
): Promise<CapabilityCompilePlan> {
  const { config, mcpConfig, mcpEnabledServerIds, location, agentCwd, systemPromptOverlay } = ctx;

  // Discover resource paths (same logic as SDK adapter).
  const resources = options.discoverResources
    ? await options.discoverResources({
        cwd: agentCwd,
        piwinRoot: options.piwinRoot ?? '',
        scope: location.scope,
        config,
      })
    : await discoverResourcesDefault({
        cwd: agentCwd,
        piwinRoot: options.piwinRoot ?? '',
        scope: location.scope,
        config,
      });

  // Resolve trust from the project store when a resolver is provided.
  // When no resolver is given, assume trusted (backward compat — tests
  // that don't exercise trust enforcement get the old behavior).
  let projectTrusted = true;
  if (location.scope.kind === 'project' && options.trustResolver) {
    projectTrusted = await options.trustResolver(location.scope.projectPath);
  }
  const trust: SessionCapabilitySnapshot['trust'] =
    location.scope.kind === 'project'
      ? {
          kind: 'project',
          projectPath: location.scope.projectPath,
          trusted: projectTrusted,
        }
      : { kind: 'general' };

  // Resolve tool policy from config + scope. When the parent provides
  // concrete descriptors, pass their names so the compiler can intersect
  // intersect customToolNames with the actual composed executor names.
  const composedToolNames = options.hostToolDescriptors
    ? options.hostToolDescriptors.map((d) => d.name)
    : undefined;

  // Resolve tool policy from config + scope. Pass the resolved trust so
  // untrusted projects cannot compile write/process/bash/delegate tools.
  const compiledTools = compileToolPolicy(
    config,
    input,
    options.hostToolDescriptors,
    composedToolNames,
    projectTrusted,
    mcpEnabledServerIds,
    options.hostToolFamilyIndex,
    options.mcpCapabilityBrief,
    options.reviewScope,
  );
  const tools = compiledTools.tools;
  const searchRoute = compiledTools.searchRoute;
  const hostToolboxTargetNames = compiledTools.hostToolboxTargetNames;

  const rawCatalog = resources.catalog ?? buildFallbackResourceCatalog(resources);
  const filteredCatalog = filterResourceCatalogByEffectiveModules(
    rawCatalog,
    options.effectiveModules,
  );
  const resourceResolution = resolveResourceActivations({
    catalog: filteredCatalog,
    disabledIdsByKind: {
      skill: normalizeDisabledResourceIds(config.skills?.disabledIds ?? []),
      extension: normalizeDisabledResourceIds(config.extensions?.disabledIds ?? []),
      prompt: normalizeDisabledResourceIds(config.prompts?.disabledIds ?? []),
    },
    familyDisabled: {},
    projectTrusted: location.scope.kind === 'project' && projectTrusted,
  });
  const resourceManifest = withSubscriptionExtensions(
    buildResourceManifest(resourceResolution.activeEntries, resourceResolution.catalog),
    options.subscriptionAccounts,
  );
  const resourcePolicy = resourceResolution.policy;

  // Build context policy + manifest.
  const contextPolicy: ContextPolicy = {
    allowPiNativeInstructions: true,
    allowProjectAgentsFiles: location.scope.kind === 'project' && projectTrusted,
    allowProjectSystemPrompts: location.scope.kind === 'project' && projectTrusted,
  };
  const contextManifest = await discoverContextManifest({
    scope: location.scope,
    workingDirectory: agentCwd,
    agentDir: getPiAgentDir(),
    policy: contextPolicy,
  });

  // Compute content-based revisions from actual config rather than
  // placeholder 'live' strings. This makes the snapshot id deterministic
  // and enables stale-generation detection after settings changes.
  const settingsRevision = createSettingsSnapshot(config).runtimeRevision;
  const rulesRevision =
    options.rulesRevision ?? computePermissionRulesRevision(createBundledRuleSet());
  const projectRevision = `${computeProjectRevision(location.scope)}:${systemPromptOverlay.revisionSeed}`;
  const mcpRevision = computeMcpRevision(mcpConfig);
  const resourceCatalogRevision = computeResourceRevision(resourceResolution.catalog);
  const extensionSetRevision = computeExtensionSetRevision(resourceResolution.activeEntries);

  const compileInput: CompileSnapshotInput = {
    inputs: {
      rulesRevision,
      settingsRevision,
      projectRevision,
      mcpRevision,
      resourceCatalogRevision,
      extensionSetRevision,
    },
    scope: location.scope,
    // The agent runs where `cwd` says (a worktree child), not at the scope's
    // project root. Pi takes its cwd and the "Current working directory" line of
    // its system prompt from here, so a parent path would send the model to the
    // parent checkout and around the worktree isolation.
    workingDirectory: agentCwd,
    trust,
    resources: resourcePolicy,
    resourceManifest,
    context: contextPolicy,
    contextManifest,
    tools,
    searchRoute,
  };

  const snapshot = compileSessionCapabilitySnapshot(compileInput);

  const artifactAppendPrompt = formatResidentArtifactPrompt(
    config.artifact,
    snapshot.tools.hostTools,
    agentArtifactCapability(config, input),
    systemPromptOverlay.artifactDecisionPrompt,
  );

  // MCP guidance is part of the model-visible contract only when the compiled
  // Host surface includes the catalog shell and the MCP family is enabled.
  const hasMcpCatalog =
    snapshot.tools.enabledFamilies.includes('mcp') &&
    snapshot.tools.hostTools.some((tool) => tool.name === HOST_TOOLBOX_NAME);
  const mcpAppendPrompt = hasMcpCatalog
    ? formatCatalogSystemPrompt(
        options.mcpCapabilityBrief ??
          buildMcpCapabilityBrief({
            config: mcpConfig,
            cachedToolsByServer: {},
            directExposedNames: snapshot.tools.hostTools
              .filter((tool) => tool.name.startsWith('mcp__'))
              .map((tool) => tool.name),
          }),
      )
    : undefined;

  const knowledgeEffective =
    options.effectiveModules === undefined || options.effectiveModules.has('knowledge');
  const knowledgeAppendPrompt = knowledgeEffective
    ? formatMountedKnowledgeBasePrompt(options.mountedKnowledgeBaseNames ?? [])
    : undefined;
  const browserAppendPrompt = formatBrowserSystemPrompt(snapshot.tools.hostTools);
  const codeSearchAppendPrompt = formatCodeSearchSystemPrompt(snapshot.tools.hostTools);
  const skillAppendPrompt = formatSkillDiscoveryPrompt({
    skillCount: resourceManifest.skills.length,
    piBuiltinToolNames: snapshot.tools.piBuiltinToolNames,
  });
  const appendSystemPromptParts = [
    systemPromptOverlay.baseAgentPrompt,
    systemPromptOverlay.presetAppendPrompt,
    windowsShellPrompt(options.piwinRoot),
    artifactAppendPrompt,
    mcpAppendPrompt,
    knowledgeAppendPrompt,
    browserAppendPrompt,
    codeSearchAppendPrompt,
    skillAppendPrompt,
  ].filter((prompt): prompt is string => prompt !== undefined && prompt.trim().length > 0);
  const appendSystemPrompt =
    appendSystemPromptParts.length > 0 ? appendSystemPromptParts.join('\n\n') : undefined;

  return {
    snapshot,
    resourceManifest,
    contextManifest,
    hostToolboxTargetNames,
    ...(systemPromptOverlay.systemPromptOverride
      ? { systemPromptOverride: systemPromptOverlay.systemPromptOverride }
      : {}),
    ...(appendSystemPrompt ? { appendSystemPrompt } : {}),
    systemPromptSummary: systemPromptOverlay.summary,
  };
}

/**
 * Shared tail for both compile paths: provider envelope + wire projections.
 * Conversation and Agent sessions differ only in their capability plan, never
 * in session identity, provider handling, or backend blueprint structure.
 */
async function assembleCompiledBlueprint(
  input: CreateSessionInput,
  options: CompileBlueprintOptions,
  ctx: {
    config: PiwinConfig;
    location: ResolvedSessionLocation;
    agentCwd: string;
    plan: CapabilityCompilePlan;
  },
): Promise<CompiledBlueprint> {
  const { config, location, agentCwd, plan } = ctx;
  const settingsRevision = createSettingsSnapshot(config).runtimeRevision;
  const model = input.model
    ? { providerId: input.model.providerId, modelId: input.model.modelId }
    : undefined;

  const compactionDelegation = resolveActiveCompactionDelegation(config.compaction);
  const blueprint = projectBlueprintForWorker(plan.snapshot, {
    ...(input.model
      ? { model: { providerId: input.model.providerId, modelId: input.model.modelId } }
      : {}),
    ...(input.thinkingLevel ? { thinkingLevel: input.thinkingLevel } : {}),
    ...(compactionDelegation
      ? { compactionDelegation: { model: { ...compactionDelegation.model } } }
      : {}),
    ...(plan.systemPromptOverride ? { systemPromptOverride: plan.systemPromptOverride } : {}),
    ...(plan.appendSystemPrompt ? { appendSystemPrompt: plan.appendSystemPrompt } : {}),
  });

  // Build provider envelope from live config.
  const savedDefault = config.providers.find((provider) => provider.id === config.defaultProviderId);
  if (!input.model && config.defaultProviderId && (!savedDefault || savedDefault.source === 'extension') &&
      !resolveConfiguredDefaultModelRef(config, options.subscriptionAccounts)) {
    throw Object.assign(new Error(`Configured default model is unavailable: ${config.defaultProviderId}`), { code: 'provider-unavailable' });
  }
  const defaultModel = resolveDefaultModelRef(config, options.subscriptionAccounts);
  if (input.model) {
    const resolved = resolveChatModel(config, input.model, options.subscriptionAccounts);
    const publicClaim = options.subscriptionAccounts?.publicModelProviders?.some((claim) => claim.providerId === input.model?.providerId);
    if (!resolved && (input.model.source === 'extension' || publicClaim)) {
      throw Object.assign(new Error(`Extension model provider "${input.model.providerId}" is unavailable.`), { code: 'provider-unavailable' });
    }
    if (input.model.source === 'extension' && !publicClaim) {
      throw Object.assign(new Error(`Extension model provider "${input.model.providerId}" is unavailable.`), { code: 'provider-unavailable' });
    }
    if (
      !resolved &&
      isKnownSubscriptionProviderId(input.model.providerId, options.subscriptionAccounts) &&
      !config.providers.some((provider) => provider.id === input.model?.providerId)
    ) {
      throw Object.assign(
        new Error(`Subscription provider "${input.model.providerId}" is not signed in.`),
        { code: 'provider-authentication' },
      );
    }
  }
  const baseRequiredProviderIds =
    options.requiredProviderIds ??
    (input.model ? [input.model.providerId] : defaultModel ? [defaultModel.providerId] : undefined);
  if (baseRequiredProviderIds && options.usableSubscriptionProviderIds) {
    const usable = new Set(options.usableSubscriptionProviderIds);
    const blocked = baseRequiredProviderIds.find(
      (providerId) =>
        isKnownSubscriptionProviderId(providerId, options.subscriptionAccounts) &&
        !config.providers.some((provider) => provider.id === providerId) &&
        !usable.has(providerId),
    );
    if (blocked) {
      throw Object.assign(new Error(`Subscription provider "${blocked}" is not signed in.`), {
        code: 'provider-authentication',
      });
    }
  }
  const delegateProviderId = compactionDelegation?.model.providerId;
  const delegateSubscriptionBlocked =
    delegateProviderId !== undefined &&
    options.usableSubscriptionProviderIds !== undefined &&
    isKnownSubscriptionProviderId(delegateProviderId, options.subscriptionAccounts) &&
    !config.providers.some((provider) => provider.id === delegateProviderId) &&
    !options.usableSubscriptionProviderIds.includes(delegateProviderId);
  const requiredProviderIds =
    baseRequiredProviderIds &&
    delegateProviderId &&
    !delegateSubscriptionBlocked &&
    !baseRequiredProviderIds.includes(delegateProviderId)
      ? [...baseRequiredProviderIds, delegateProviderId]
      : baseRequiredProviderIds;
  const primaryProviderIds =
    baseRequiredProviderIds ?? (defaultModel ? [defaultModel.providerId] : []);
  const optionalProviderIds =
    delegateProviderId && !primaryProviderIds.includes(delegateProviderId)
      ? [delegateProviderId]
      : undefined;
  const providerEnvelope = await buildProviderEnvelope(config, {
    allowInlineProviderSecrets: options.allowInlineProviderSecrets === true,
    allowWorkerProviderSecretBootstrap: options.allowWorkerProviderSecretBootstrap === true,
    ...(requiredProviderIds ? { requiredProviderIds } : {}),
    ...(optionalProviderIds ? { optionalProviderIds } : {}),
    ...(options.usableSubscriptionProviderIds
      ? { usableSubscriptionProviderIds: options.usableSubscriptionProviderIds }
      : {}),
    ...(options.subscriptionAccounts?.publicModelProviders
      ? { publicExtensionProviderIds: options.subscriptionAccounts.publicModelProviders.map((claim) => claim.providerId) } : {}),
    ...(options.secretResolver ? { secretResolver: options.secretResolver } : {}),
    ...(options.subscriptionAccounts?.catalogModelIds
      ? { catalogModelIdsByProvider: options.subscriptionAccounts.catalogModelIds }
      : {}),
  });
  const providers = providerEnvelope.providers;

  const productSessionId = options.sessionId ?? randomUUID();
  const backendBlueprint: BackendSessionBlueprint = {
    version: 1,
    sessionId: productSessionId,
    runtimeGenerationId: options.runtimeGenerationId ?? `generation-${randomUUID()}`,
    capabilitySnapshot: plan.snapshot,
    ...(model ? { model: input.model } : {}),
    ...(input.thinkingLevel ? { thinkingLevel: input.thinkingLevel } : {}),
    ...(compactionDelegation
      ? { compactionDelegation: { model: { ...compactionDelegation.model } } }
      : {}),
    ...(plan.systemPromptOverride ? { systemPromptOverride: plan.systemPromptOverride } : {}),
    ...(plan.appendSystemPrompt ? { appendSystemPrompt: plan.appendSystemPrompt } : {}),
  };

  const sessionBlueprint: SessionBlueprint = {
    sessionId: productSessionId,
    runtimeGenerationId: backendBlueprint.runtimeGenerationId,
    scope: location.scope,
    workingDirectory: agentCwd,
    capabilitySnapshot: plan.snapshot,
    resourceManifest: plan.resourceManifest,
    contextManifest: plan.contextManifest,
    hostToolDescriptors: [...plan.snapshot.tools.hostTools],
    hostToolboxTargetNames: plan.hostToolboxTargetNames,
    backendBlueprint,
    systemPromptSummary: plan.systemPromptSummary,
  };

  return {
    sessionBlueprint,
    blueprint,
    backendBlueprint,
    providers,
    ...(providerEnvelope.providerSecrets.length > 0
      ? { providerSecrets: providerEnvelope.providerSecrets }
      : {}),
    productSessionId,
    ...(settingsRevision ? { settingsRevision } : {}),
  };
}

/** Compute a revision from MCP server configuration. */
function computeMcpRevision(document: McpConfigDocument): string {
  const payload = JSON.stringify(document);
  return createHash('sha256').update(payload).digest('hex').slice(0, 12);
}

import { CONVERSATION_CHAT_SYSTEM_PROMPT } from '@piwin/contracts';

/** Resident system contract for pure-chat sessions: identity. */
export function formatConversationSystemPrompt(): string {
  return CONVERSATION_CHAT_SYSTEM_PROMPT;
}

/**
 * Pure-chat compile path (spec §5). Runs no resource or context discovery and
 * builds an explicitly empty resource/context surface instead of scanning and
 * filtering results.
 */
function compileConversationPlan(
  input: CreateSessionInput,
  options: CompileBlueprintOptions,
  ctx: {
    config: PiwinConfig;
    mcpConfig: McpConfigDocument;
    location: ResolvedSessionLocation;
    systemPromptOverlay: CompiledSystemPromptOverlay;
  },
): CapabilityCompilePlan {
  const { config, mcpConfig, location, systemPromptOverlay } = ctx;

  const contextPolicy: ContextPolicy = {
    allowPiNativeInstructions: false,
    allowProjectAgentsFiles: false,
    allowProjectSystemPrompts: false,
  };
  // Pure chat discovers no resources, but subscription-owning extensions are
  // provider plumbing, not workspace context, so they still load.
  const resourceManifest: ResourceManifest = {
    skills: [],
    extensions: subscriptionExtensionResources(options.subscriptionAccounts),
    prompts: [],
    diagnostics: [],
  };
  const contextManifest: ContextManifest = { agentsFiles: [] };

  // Resolve the resource policy from an explicitly empty catalog. The
  // resolver is pure — no scanner runs — and yields a coherent empty policy.
  const emptyCatalog: ResourceCatalog = { version: 1, entries: [], diagnostics: [] };
  const resourcePolicy = resolveResourceActivations({
    catalog: emptyCatalog,
    disabledIdsByKind: { skill: [], extension: [], prompt: [] },
    familyDisabled: {},
    projectTrusted: false,
  }).policy;

  const conversationMcpConfig = filterMcpConfigForConversation(mcpConfig);
  const conversationMcpEnabledServerIds = listEnabledServers(conversationMcpConfig)
    .map((server) => server.id)
    .sort((left, right) => left.localeCompare(right));
  const compiledTools = compileConversationToolPolicy(config, input, {
    ...options,
    mcpEnabledServerIds: conversationMcpEnabledServerIds,
  });
  const tools = compiledTools.tools;
  const searchRoute = compiledTools.searchRoute;
  const hostToolboxTargetNames = compiledTools.hostToolboxTargetNames;

  // Snapshot identity stays deterministic: resource revision hashes an empty
  // catalog, and mcpRevision hashes only servers explicitly opted in to
  // Conversation chat (identical to `{ mcpServers: {} }` when none opt in).
  const settingsRevision = createSettingsSnapshot(config).runtimeRevision;
  const rulesRevision =
    options.rulesRevision ?? computePermissionRulesRevision(createBundledRuleSet());
  const snapshot = compileSessionCapabilitySnapshot({
    inputs: {
      rulesRevision,
      settingsRevision,
      projectRevision: `${computeProjectRevision(location.scope)}:${systemPromptOverlay.revisionSeed}`,
      mcpRevision: computeMcpRevision(conversationMcpConfig),
      resourceCatalogRevision: computeResourceRevision(emptyCatalog),
      extensionSetRevision: computeExtensionSetRevision(subscriptionExtensionResources(options.subscriptionAccounts)),
    },
    scope: location.scope,
    workingDirectory: location.workingDirectory,
    trust: { kind: 'general' },
    resources: resourcePolicy,
    resourceManifest,
    context: contextPolicy,
    contextManifest,
    tools,
    searchRoute,
  });

  const artifactAppendPrompt = formatResidentArtifactPrompt(
    config.artifact,
    snapshot.tools.hostTools,
    conversationArtifactCapability(config),
    systemPromptOverlay.artifactDecisionPrompt,
  );

  const hasMcpCatalog =
    snapshot.tools.enabledFamilies.includes('mcp') &&
    snapshot.tools.hostTools.some((tool) => tool.name === HOST_TOOLBOX_NAME);
  const mcpAppendPrompt = hasMcpCatalog
    ? formatCatalogSystemPrompt(
        options.mcpCapabilityBrief ??
          buildMcpCapabilityBrief({
            config: conversationMcpConfig,
            cachedToolsByServer: {},
            directExposedNames: snapshot.tools.hostTools
              .filter((tool) => tool.name.startsWith('mcp__'))
              .map((tool) => tool.name),
          }),
      )
    : undefined;

  const knowledgeEffective =
    options.effectiveModules === undefined || options.effectiveModules.has('knowledge');
  const knowledgeAppendPrompt = knowledgeEffective
    ? formatMountedKnowledgeBasePrompt(options.mountedKnowledgeBaseNames ?? [])
    : undefined;
  const appendSystemPromptParts = [
    systemPromptOverlay.baseConversationPrompt,
    systemPromptOverlay.presetAppendPrompt,
    artifactAppendPrompt,
    mcpAppendPrompt,
    knowledgeAppendPrompt,
  ].filter((prompt): prompt is string => prompt !== undefined && prompt.trim().length > 0);
  const appendSystemPrompt =
    appendSystemPromptParts.length > 0 ? appendSystemPromptParts.join('\n\n') : undefined;

  return {
    snapshot,
    resourceManifest,
    contextManifest,
    hostToolboxTargetNames,
    ...(systemPromptOverlay.systemPromptOverride
      ? { systemPromptOverride: systemPromptOverlay.systemPromptOverride }
      : {}),
    ...(appendSystemPrompt ? { appendSystemPrompt } : {}),
    systemPromptSummary: systemPromptOverlay.summary,
  };
}

/**
 * Remove bundled skills and bundled/standalone extensions owned by inactive
 * official feature modules before `resolveResourceActivations` (ADR 0106).
 * User-installed (`user`) and project (`project`) resources are never stripped.
 */
function filterResourceCatalogByEffectiveModules(
  catalog: ResourceCatalog,
  effectiveModules: ReadonlySet<FeatureModuleId> | undefined,
): ResourceCatalog {
  if (effectiveModules === undefined) {
    return catalog;
  }
  const entries = catalog.entries.filter((entry) => {
    const idNorm = entry.resourceId.trim().toLowerCase();
    const nameNorm = entry.name.trim().toLowerCase();
    const normalizedPath = entry.path.replaceAll('\\', '/');
    const fileStem = basename(normalizedPath, extname(normalizedPath)).toLowerCase();

    if (entry.kind === 'skill' && entry.source === 'bundled') {
      const owner =
        getFeatureModuleForBundledSkill(idNorm) ?? getFeatureModuleForBundledSkill(nameNorm);
      if (owner !== undefined && !effectiveModules.has(owner)) {
        return false;
      }
    }

    if (entry.kind === 'extension') {
      const isOfficialBundled =
        entry.source === 'bundled' || normalizedPath.includes('/bundled-extensions/');
      if (isOfficialBundled) {
        const owner =
          getFeatureModuleForBundledExtension(idNorm) ??
          getFeatureModuleForBundledExtension(nameNorm) ??
          getFeatureModuleForBundledExtension(fileStem);
        if (owner !== undefined && !effectiveModules.has(owner)) {
          return false;
        }
      }
      const standaloneMatch = normalizedPath.match(/\/standalone-extensions\/([^/]+)(?:\/|$)/);
      const standaloneSegment = standaloneMatch?.[1]?.toLowerCase();
      if (entry.source === 'bundled' || standaloneSegment !== undefined) {
        const owner =
          getFeatureModuleForStandaloneExtension(idNorm) ??
          getFeatureModuleForStandaloneExtension(nameNorm) ??
          (standaloneSegment !== undefined
            ? getFeatureModuleForStandaloneExtension(standaloneSegment)
            : undefined);
        if (owner !== undefined && !effectiveModules.has(owner)) {
          return false;
        }
      }
    }

    return true;
  });

  if (entries.length === catalog.entries.length) {
    return catalog;
  }
  return {
    ...catalog,
    entries,
  };
}
