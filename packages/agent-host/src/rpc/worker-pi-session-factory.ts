/**
 * Worker-side Pi session factory (Phase 7 plan §5, §6, WP3).
 *
 * Creates a real Pi session inside the worker process from an exact
 * `SerializableBlueprint` + `SerializableProviderRuntime[]` envelope. The
 * factory does NOT load `~/.piwin/config.json`, does NOT scan for resources,
 * and does NOT resolve secrets from keychain — the parent compiled the
 * blueprint and injected only the paths/providers the worker may use.
 *
 * Custom tools are NOT registered here. WP4 registers proxy tools whose
 * executors call back to the parent over JSONL. Until WP4 lands, the worker
 * session runs with Pi built-in tools only (gated by the blueprint's
 * `piBuiltinToolNames` when present).
 */

import {
  CLOUD_CREDENTIAL_CHAIN_API_KEY,
  resolveCloudBaseUrl,
  resolveCloudStreamOptions,
  wrapStreamSimpleWithCloudOptions,
} from '../cloud-provider-stream.js';
import { join } from 'node:path';
import { canRegisterExtensionProvider, compiledChannelProviderIds, nativeRegistrationId, type ExtensionProviderOwner } from '../extension-provider-ownership.js';
import { selectPiPromptText, type PiExtensionCommandSession } from '../pi-extension-command.js';
import { readFile } from 'node:fs/promises';
import type {
  AgentFailure,
  ExtensionUiPort,
  SessionCompactionSeed,
  SessionSeedMessage,
  ThinkingLevel,
} from '@piwin/contracts';
import { bindExtensionUiToPiSession, createExtensionUiContext } from '../extension-ui-bridge.js';
import { buildThinkingLevelMap, mapThinkingLevelToPi } from '../map-thinking-level.js';
import {
  buildPiProviderRegistration,
  resolvePiApiForProvider,
  resolvePiModelCompat,
  resolvePiModelLimits,
  type PiModelRuntime,
  type PiModelRegistration,
} from '../pi-model-runtime.js';

import { resolveRegistrationStreamSimple } from '../attach-provider-stream-simple.js';
import { wrapModelRuntimeReasoningLoopGuard } from '../reasoning-loop-guard.js';
import { disposePiSession, type PiSessionShutdownRunnerLike } from '../dispose-pi-session.js';
import { wrapModelRuntimeStreamTiming } from '../stream-request-timing.js';
import type { NativeSearchStreamSimple } from '../native-web-search.js';
import type { PiBackendCustomToolDefinition } from '../backends/pi-backend-tool-adapter.js';
import type {
  SerializableBlueprint,
  SerializableProviderRuntime,
  SerializableWorkerProviderRuntime,
} from './serializable-blueprint.js';
import type { WorkerPiSessionLike } from './worker-session-runtime.js';
import {
  createSeededPiSessionManager,
  createSeededPiSettingsManager,
} from '../seeded-pi-session.js';
import { createPiwinSettingsManager } from '../pi-settings-manager.js';
import { resolvePiRuntimeAgentDir } from '../pi-runtime-agent-dir.js';
import { mergeSkillAwareReadTool } from '../skill-aware-read-tool.js';
import { mergeCwdAnchoredGrepTool } from '../cwd-anchored-grep-tool.js';
import { registerClaudeCodeOauthProvider } from '../anthropic-oauth/register-claude-code-provider.js';
import { registerDevinOauthProvider } from '../devin/register-devin-provider.js';
import { registerGoogleAiPlanOauthProvider } from '../google-ai-plan/register-google-ai-plan-provider.js';
import {
  readPiAutoCompactionEnabled,
  setPiAutoCompactionEnabled,
  type PiCompactionSettingsManager,
} from '../pi-compaction-settings.js';
import { prioritizeCompactionHooks } from '../compaction-hook-priority.js';
import {
  COMPACTION_DELEGATION_EXTENSION_PATH,
  createCompactionDelegationState,
  installCompactionDelegationHook,
  type CompactionDelegationFailureState,
  type CompactionModelRuntime,
} from '../compaction-delegation-hook.js';
import { mapPiCompactionResult, withPiCompactionReplay, type PiCompactionResult } from '../pi-compaction-result.js';
import {
  activatePiBuiltinTools,
  buildPiSessionExcludedToolNames,
} from '../pi-session-tool-selection.js';
import {
  createStalledStreamFailure,
  isOpenAiCompletionsStreamProtocol,
  readPiHttpIdleTimeoutMs,
  runPiPromptWithParsedStreamGuard,
} from '../pi-parsed-stream-guard.js';
import {
  createRunInterventionStager,
  type PiRunInterventionSession,
} from '../run-intervention-stager.js';
import type { PiImageContent } from '../pi-image-content.js';

/** Input passed to the factory's `createPiSession` callback. */
export type WorkerPiSessionFactoryInput = {
  productSessionId: string;
  runtimeGenerationId: string;
  blueprint: SerializableBlueprint;
  providers?: SerializableWorkerProviderRuntime[];
  /** Opaque bootstrap ids resolved inside the worker, never from JSONL. */
  bootstrapSecrets?: ReadonlyMap<string, string>;
  seedMessages?: readonly SessionSeedMessage[];
  /** `compaction` (default) forces whole-history compaction; `replay` keeps seeds intact. */
  seedMode?: 'compaction' | 'replay';
  compactionSeed?: SessionCompactionSeed;
  extensionUi?: ExtensionUiPort;
  /** Proxy tools to register as Pi customTools (WP4). */
  proxyTools?: PiBackendCustomToolDefinition[];
};

/** Options for the factory builder. */
export type WorkerPiSessionFactoryOptions = {
  /**
   * Host-owned Pi runtime dir (`{PIWIN_ROOT}/pi-agent`) for auth.json / models.json.
   * Defaults from PIWIN_PI_AGENT_DIR or PIWIN_ROOT. The worker does NOT read piwin config.
   */
  agentDir?: string;
  /**
   * Override the Pi module import (test seam). When omitted, the factory
   * dynamically imports `@earendil-works/pi-coding-agent`.
   */
  piModule?: Record<string, unknown>;
  /**
   * Inject a custom model runtime (test seam). When omitted, the factory
   * creates one from the Pi module + provider envelope.
   */
  modelRuntime?: PiModelRuntime;
};

export type CreateBlueprintResourceLoaderOptions = {
  getModelRuntime?: () => CompactionModelRuntime | undefined;
  getRetrySettings?: () => unknown;
  compactionDelegationState?: CompactionDelegationFailureState;
};

/**
 * Build a `DefaultResourceLoader` from the blueprint's exact path lists.
 * No discovery, no scanning — the worker loads only what the parent compiled.
 */
export async function createBlueprintResourceLoader(
  blueprint: SerializableBlueprint,
  agentDir: string,
  piModule: Record<string, unknown>,
  options: CreateBlueprintResourceLoaderOptions = {},
): Promise<unknown> {
  const DefaultResourceLoader = (piModule as { DefaultResourceLoader?: unknown })
    .DefaultResourceLoader;
  if (typeof DefaultResourceLoader !== 'function') {
    throw new Error('DefaultResourceLoader missing from @earendil-works/pi-coding-agent');
  }

  const LoaderCtor = DefaultResourceLoader as new (options: Record<string, unknown>) => {
    reload: () => Promise<void>;
  };

  const agentsFiles = await Promise.all(
    blueprint.contextManifest.agentsFiles.map(async (file) => ({
      path: file.absolutePath,
      content: await readCompiledContextFile(file.absolutePath),
    })),
  );
  const systemPrompt =
    blueprint.systemPromptOverride ??
    (blueprint.contextManifest.systemPrompt
      ? await readCompiledContextFile(blueprint.contextManifest.systemPrompt.absolutePath)
      : undefined);
  const appendSystemPrompts: string[] = [];
  if (blueprint.contextManifest.appendSystemPrompt) {
    appendSystemPrompts.push(
      await readCompiledContextFile(blueprint.contextManifest.appendSystemPrompt.absolutePath),
    );
  }
  const productAppendPrompt = blueprint.appendSystemPrompt?.trim();
  if (productAppendPrompt) {
    appendSystemPrompts.push(productAppendPrompt);
  }

  const loaderOptions: Record<string, unknown> = {
    cwd: blueprint.workingDirectory,
    agentDir,
    // SCR-16: the parent-compiled manifests are authoritative. These flags
    // prevent Pi from rediscovering cwd/global resources behind the Host.
    noContextFiles: true,
    noSkills: true,
    noExtensions: true,
    noPromptTemplates: true,
    noThemes: true,
    additionalSkillPaths: [...blueprint.activeSkillPaths],
    additionalExtensionPaths: [...blueprint.activeExtensionPaths],
    additionalPromptTemplatePaths: [...blueprint.activePromptPaths],
    // Empty explicit sources suppress Pi's SYSTEM/APPEND_SYSTEM discovery;
    // overrides inject only content from the frozen manifest.
    systemPrompt: '',
    appendSystemPrompt: [],
    agentsFilesOverride: () => ({ agentsFiles }),
    systemPromptOverride: () => systemPrompt,
    appendSystemPromptOverride: () => appendSystemPrompts,
  };

  const loader = new LoaderCtor(loaderOptions);
  await loader.reload();
  const bundledPaths = blueprint.resourceManifest.extensions
    .filter((instance) => instance.source === 'bundled')
    .map((instance) => instance.path);
  const delegationInstalled =
    blueprint.compactionDelegation !== undefined &&
    options.getModelRuntime !== undefined &&
    installCompactionDelegationHook({
      resourceLoader: loader,
      delegation: blueprint.compactionDelegation,
      getModelRuntime: options.getModelRuntime,
      ...(options.getRetrySettings ? { getRetrySettings: options.getRetrySettings } : {}),
      piModule,
      state: options.compactionDelegationState ?? createCompactionDelegationState(),
    });
  prioritizeCompactionHooks(
    loader,
    delegationInstalled ? [COMPACTION_DELEGATION_EXTENSION_PATH, ...bundledPaths] : bundledPaths,
  );
  return loader;
}

async function readCompiledContextFile(absolutePath: string): Promise<string> {
  try {
    return await readFile(absolutePath, 'utf8');
  } catch (error) {
    throw new CompiledContextFileReadError(absolutePath, error);
  }
}

class CompiledContextFileReadError extends Error {
  constructor(absolutePath: string, cause: unknown) {
    super(`Failed to read compiled context file: ${absolutePath}`, { cause });
    this.name = 'CompiledContextFileReadError';
  }
}

/**
 * Register provider runtimes from the serializable envelope into a Pi
 * `ModelRuntime`. The worker must not resolve secrets itself — the envelope
 * carries only a worker-safe auth mode (env name already in worker env,
 * one-shot bootstrap id, or none). Inline keys cannot enter this type.
 */
export function registerWorkerProviders(
  modelRuntime: PiModelRuntime,
  providers: SerializableWorkerProviderRuntime[],
  bootstrapSecrets?: ReadonlyMap<string, string>,
): void {
  const referencedBootstrapIds = new Set<string>();
  for (const provider of providers) {
    if (provider.auth.kind === 'oauth' || provider.auth.kind === 'extension') {
      continue;
    }
    if (provider.auth.kind === 'bootstrap') {
      referencedBootstrapIds.add(provider.auth.secretId);
    }
    const apiKey = resolveWorkerProviderApiKey(provider, bootstrapSecrets);
    modelRuntime.registerProvider(
      provider.providerId,
      buildWorkerProviderRegistration(provider, apiKey),
    );
  }
  if (bootstrapSecrets) {
    for (const secretId of bootstrapSecrets.keys()) {
      if (!referencedBootstrapIds.has(secretId)) {
        throw new Error('worker secret bootstrap contains an unreferenced entry');
      }
    }
  }
}

function resolveWorkerProviderApiKey(
  provider: SerializableWorkerProviderRuntime,
  bootstrapSecrets?: ReadonlyMap<string, string>,
): string | undefined {
  switch (provider.auth.kind) {
    case 'env':
      return process.env[provider.auth.envName];
    case 'bootstrap': {
      const apiKey = bootstrapSecrets?.get(provider.auth.secretId);
      if (!apiKey) {
        throw new Error(`Provider "${provider.providerId}" bootstrap secret is unavailable`);
      }
      return apiKey;
    }
    case 'none':
    case 'oauth':
    case 'extension':
      return undefined;
  }
}

/**
 * Build a `PiProviderRegistration` from the serializable envelope (not from
 * `ModelProviderConfig`, which the worker does not load).
 */
export function buildWorkerProviderRegistration(
  provider: SerializableProviderRuntime,
  apiKey: string | undefined,
  streamSimple?: NativeSearchStreamSimple,
): ReturnType<typeof buildPiProviderRegistration> {
  const api = resolvePiApiForProvider(provider.protocol, provider.chatApi);
  // A cloud row may leave the endpoint blank; Pi still requires one to register.
  const providerBaseUrl = resolveCloudBaseUrl({
    ...(provider.protocol ? { protocol: provider.protocol } : {}),
    ...provider.cloud,
    baseUrl: provider.baseUrl,
  });
  const models = provider.models.map((model) => {
    // ADR 0079: Host already resolved an overriding model's wire and base URL.
    const protocol = model.protocol ?? provider.protocol;
    const modelApi = model.protocol
      ? resolvePiApiForProvider(model.protocol)
      : api;
    const thinkingLevelMap =
      model.reasoning === false
        ? undefined
        : buildThinkingLevelMap(model.thinkingLevels, protocol);
    const baseUrl = model.baseUrl || providerBaseUrl;
    const compat = resolvePiModelCompat(modelApi, model.id, model.supportsDeveloperRole, baseUrl);
    return {
      id: model.id,
      name: model.label?.trim() || model.id,
      api: modelApi,
      baseUrl,
      reasoning: model.reasoning ?? true,
      ...(compat ? { compat } : {}),
      ...(thinkingLevelMap ? { thinkingLevelMap } : {}),
      input: model.input ? [...model.input] : (['text'] as Array<'text' | 'image'>),
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      ...resolvePiModelLimits(model),
      ...(model.headers
        ? { headers: model.headers }
        : provider.headers
          ? { headers: provider.headers }
          : {}),
    };
  });
  const cloud = resolveCloudStreamOptions(
    { ...(provider.protocol ? { protocol: provider.protocol } : {}), ...provider.cloud },
    apiKey,
  );
  const registration: ReturnType<typeof buildPiProviderRegistration> = {
    name: provider.providerId,
    baseUrl: providerBaseUrl,
    api,
    authHeader: cloud ? false : Boolean(apiKey || provider.auth.kind !== 'none'),
    models,
  };
  if (apiKey) {
    registration.apiKey = apiKey;
  } else if (cloud) {
    registration.apiKey = CLOUD_CREDENTIAL_CHAIN_API_KEY;
  }
  if (provider.headers) {
    registration.headers = provider.headers;
  }
  // Main-session registration: never wrapped for hosted search (ADR 0043).
  const extraBodiesById = new Map(
    provider.models.flatMap((model) => (model.extraBody ? [[model.id, model.extraBody] as const] : [])),
  );
  const resolvedStream = resolveRegistrationStreamSimple({
    defaultApi: api,
    models: models.map((model) => {
      const extraBody = extraBodiesById.get(model.id);
      return {
        id: model.id,
        api: model.api,
        ...(model.baseUrl ? { baseUrl: model.baseUrl } : {}),
        ...(extraBody ? { extraBody } : {}),
      };
    }),
    // Optional under exactOptionalPropertyTypes: omit rather than pass undefined.
    ...(streamSimple === undefined ? {} : { streamSimple }),
  });
  if (resolvedStream) {
    registration.streamSimple = cloud
      ? wrapStreamSimpleWithCloudOptions(resolvedStream, cloud)
      : resolvedStream;
  }
  return registration;
}

/** Subset of Pi's `ExtensionRuntime` queue that `DefaultResourceLoader` exposes. */
type PendingExtensionProviderQueue = {
  pendingProviderRegistrations: Array<{ name: string; config: unknown; extensionPath: string }>;
  pendingNativeProviderRegistrations: Array<{ provider: unknown; extensionPath: string }>;
};

type ExtensionProviderSink = {
  registerProvider: (providerId: string, config: never) => void;
  registerNativeProvider?: (provider: never) => void;
  refresh: (options: { allowNetwork: boolean }) => Promise<unknown>;
};

function readPendingProviderQueue(resourceLoader: unknown): PendingExtensionProviderQueue | undefined {
  const getExtensions = (resourceLoader as { getExtensions?: unknown } | undefined)?.getExtensions;
  if (typeof getExtensions !== 'function') return undefined;
  const runtime = (getExtensions.call(resourceLoader) as { runtime?: unknown } | undefined)?.runtime;
  if (!runtime || typeof runtime !== 'object') return undefined;
  const queue = runtime as Partial<PendingExtensionProviderQueue>;
  return Array.isArray(queue.pendingProviderRegistrations) &&
    Array.isArray(queue.pendingNativeProviderRegistrations)
    ? (queue as PendingExtensionProviderQueue)
    : undefined;
}

/**
 * Mirror Pi's `createAgentSessionServices`: extensions queue
 * `pi.registerProvider(...)` during load and Pi normally flushes that queue
 * into the model runtime before resolving the session model. piwin supplies
 * its own resource loader and model runtime, so without this flush a model
 * owned by an extension (e.g. an extension subscription provider) is unknown
 * at session creation. The queue is cleared afterwards, exactly as Pi does,
 * so bindCore does not register the same providers twice.
 */
export async function flushExtensionProviderRegistrations(
  resourceLoader: unknown,
  modelRuntime: ExtensionProviderSink | PiModelRuntime,
  policy?: { extensions: readonly ExtensionProviderOwner[]; channelProviderIds?: ReadonlySet<string> },
): Promise<void> {
  const queue = readPendingProviderQueue(resourceLoader);
  if (!queue) return;
  const sink = modelRuntime as ExtensionProviderSink;
  let registered = false;
  for (const { name, config, extensionPath } of queue.pendingProviderRegistrations) {
    if (policy && !canRegisterExtensionProvider(name, extensionPath, policy.extensions, policy.channelProviderIds)) {
      console.warn(`[piwin-agent-host] refused provider ${name} from ${extensionPath}`);
      continue;
    }
    try {
      sink.registerProvider(name, config as never);
      registered = true;
    } catch (error) {
      console.warn(`[piwin-agent-host] extension ${extensionPath} provider ${name} failed to register`, error);
    }
  }
  queue.pendingProviderRegistrations = [];
  if (typeof sink.registerNativeProvider === 'function') {
    for (const { provider, extensionPath } of queue.pendingNativeProviderRegistrations) {
      const providerId = nativeRegistrationId(provider);
      if (policy && (!providerId || !canRegisterExtensionProvider(providerId, extensionPath, policy.extensions, policy.channelProviderIds))) {
        console.warn(`[piwin-agent-host] refused native provider from ${extensionPath}`);
        continue;
      }
      try {
        sink.registerNativeProvider(provider as never);
        registered = true;
      } catch (error) {
        console.warn(`[piwin-agent-host] extension ${extensionPath} native provider failed to register`, error);
      }
    }
    queue.pendingNativeProviderRegistrations = [];
  }
  if (registered) {
    await sink.refresh({ allowNetwork: false });
  }
}

/**
 * Create a `createPiSession` function for the `WorkerSessionRuntime`.
 *
 * The returned function builds a Pi session from the blueprint + provider
 * envelope, applies thinking level / model overrides, and returns a
 * `WorkerPiSessionLike` handle that the runtime drives.
 */
export function createWorkerPiSessionFactory(
  options: WorkerPiSessionFactoryOptions = {},
): (input: WorkerPiSessionFactoryInput) => Promise<WorkerPiSessionLike> {
  const agentDir = resolvePiRuntimeAgentDir(options.agentDir);

  return async (input) => {
    const piModule = options.piModule ?? (await import('@earendil-works/pi-coding-agent'));
    const createAgentSession = (piModule as { createAgentSession?: unknown }).createAgentSession;
    if (typeof createAgentSession !== 'function') {
      throw new Error('createAgentSession export missing from @earendil-works/pi-coding-agent');
    }

    const { blueprint, providers } = input;

    let modelRuntimeRef: PiModelRuntime | undefined;
    let settingsManagerRef: object | undefined;
    const compactionDelegationState = createCompactionDelegationState();
    const resourceLoader = await createBlueprintResourceLoader(
      blueprint,
      agentDir,
      piModule as Record<string, unknown>,
      {
        getModelRuntime: () => modelRuntimeRef,
        getRetrySettings: () =>
          (settingsManagerRef as { getRetrySettings?: () => unknown } | undefined)
            ?.getRetrySettings?.(),
        compactionDelegationState,
      },
    );

    const modelRuntime =
      options.modelRuntime ??
      (await createWorkerModelRuntime(piModule as Record<string, unknown>, agentDir));
    modelRuntimeRef = modelRuntime;
    if (providers && providers.length > 0) {
      registerWorkerProviders(
        modelRuntime,
        providers,
        input.bootstrapSecrets,
      );
      for (const provider of providers) {
        if (provider.auth.kind === 'oauth' && provider.providerId === 'anthropic-claude-code') {
          await registerClaudeCodeOauthProvider(modelRuntime, agentDir, provider);
        }
        if (provider.auth.kind === 'oauth' && provider.providerId === 'devin') {
          registerDevinOauthProvider(
            modelRuntime as { registerProvider(id: string, config: object): void },
            provider,
          );
        }
        if (provider.auth.kind === 'oauth' && provider.providerId === 'google-ai-plan') {
          registerGoogleAiPlanOauthProvider(
            modelRuntime as { registerProvider(id: string, config: object): void },
            provider,
          );
        }
      }
    }
    await flushExtensionProviderRegistrations(resourceLoader, modelRuntime, {
      extensions: blueprint.resourceManifest.extensions,
      channelProviderIds: compiledChannelProviderIds(providers),
    });
    await modelRuntime.refresh({ allowNetwork: false });

    let settingsManager = createPiwinSettingsManager(
      piModule,
      blueprint.workingDirectory,
      agentDir,
    );
    settingsManagerRef = settingsManager;
    // Preserve the configured transport idle policy for compact snapshots;
    // the later in-memory manager intentionally contains only compact-only
    // overrides.
    const streamProgressTimeoutMs = readPiHttpIdleTimeoutMs(settingsManager);
    const sessionOptions: Record<string, unknown> = {
      cwd: blueprint.workingDirectory,
      agentDir,
      resourceLoader,
      modelRuntime,
      settingsManager,
    };
    if (input.seedMessages || input.compactionSeed) {
      sessionOptions.sessionManager = createSeededPiSessionManager(
        piModule as Record<string, unknown>,
        blueprint.workingDirectory,
        input.seedMessages ?? [],
        input.compactionSeed,
      );
      if (input.seedMode !== 'replay') {
        // Compaction/subagent snapshots want Pi to compact the whole seeded
        // history; full-fidelity replay must keep it intact.
        settingsManager = createSeededPiSettingsManager(
          piModule as Record<string, unknown>,
        ) as object;
        settingsManagerRef = settingsManager;
        sessionOptions.settingsManager = settingsManager;
      }
    }
    const compactionSettingsManager = settingsManager as PiCompactionSettingsManager;

    // Inject proxy tools as Pi customTools (WP4). The worker does NOT
    // import tool executors — proxy tools call back to the parent.
    // Skill-aware `read` also runs here: it only remaps SKILL.md paths, then
    // uses the same local filesystem the native Pi read already used.
    // Path-prefixed grep globs must not depend on the worker process cwd.
    const customTools = mergeCwdAnchoredGrepTool(
      await mergeSkillAwareReadTool(input.proxyTools, {
        cwd: blueprint.workingDirectory,
        skills: blueprint.resourceManifest.skills,
        piModule: piModule as Record<string, unknown>,
      }),
      { cwd: blueprint.workingDirectory, piModule: piModule as Record<string, unknown> },
    );
    if (customTools && customTools.length > 0) {
      sessionOptions.customTools = customTools;
    }

    // Apply model override from the blueprint (parent-compiled).
    if (blueprint.model) {
      const selectedModel = modelRuntime.getModel(
        blueprint.model.providerId,
        blueprint.model.modelId,
      );
      if (!selectedModel) {
        throw new Error(
          `Configured model is unavailable: ${blueprint.model.providerId}/${blueprint.model.modelId}`,
        );
      }
      sessionOptions.model = selectedModel;
    }

    // Apply thinking level override from the blueprint.
    if (blueprint.thinkingLevel) {
      const protocol = blueprint.model
        ? inferProtocolFromProviderId(providers, blueprint.model.providerId)
        : undefined;
      sessionOptions.thinkingLevel = mapThinkingLevelToPi(
        blueprint.thinkingLevel as ThinkingLevel,
        protocol,
      );
    }

    // Pi's `tools` allowlist would also drop Pi Extension tools, so exclude
    // only the Pi-native tools the policy does not grant.
    sessionOptions.excludeTools = buildPiSessionExcludedToolNames(blueprint.tools);

    const result = (await (
      createAgentSession as (options: Record<string, unknown>) => Promise<unknown>
    )(sessionOptions)) as { session?: WorkerPiSessionHandle };

    const piSession = result.session;
    if (!piSession) {
      throw new Error('createAgentSession returned no session');
    }
    activatePiBuiltinTools(piSession, blueprint.tools.piBuiltinToolNames);

    const extensionUiPort = input.extensionUi;
    if (extensionUiPort) {
      const uiContext = createExtensionUiContext(
        input.productSessionId,
        {
          request: (request) => extensionUiPort.request(request, new AbortController().signal),
          ...(extensionUiPort.publish
            ? { publish: (update) => extensionUiPort.publish?.(update) }
            : {}),
        },
        () => createWorkerRequestId(),
      );
      await bindExtensionUiToPiSession(piSession, uiContext);
    }

    const initialModel = blueprint.model
      ? modelRuntime.getModel(blueprint.model.providerId, blueprint.model.modelId)
      : undefined;
    return adaptPiSessionForWorker(
      piSession,
      input.productSessionId,
      input.runtimeGenerationId,
      modelRuntime,
      providers,
      streamProgressTimeoutMs,
      initialModel?.api ??
        (blueprint.model
          ? inferProtocolFromProviderId(providers, blueprint.model.providerId)
          : undefined),
      compactionSettingsManager,
      compactionDelegationState,
    );
  };
}

function createWorkerRequestId(): string {
  return `worker-ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Pi session shape we need from `createAgentSession` inside the worker. */
type WorkerPiSessionHandle = PiExtensionCommandSession & {
  extensionRunner?: PiExtensionCommandSession['extensionRunner'] & PiSessionShutdownRunnerLike;
  agent?: PiRunInterventionSession['agent'];
  readonly isStreaming?: boolean;
  sessionId?: string;
  prompt: (
    text: string,
    options?: {
      images?: PiImageContent[];
      streamingBehavior?: 'steer' | 'followUp';
      thinkingLevel?: string;
      model?: { providerId: string; modelId: string };
    },
  ) => Promise<void>;
  steer?: (message: string) => Promise<void>;
  followUp?: (message: string) => Promise<void>;
  abort?: () => Promise<void>;
  dispose?: () => void | Promise<void>;
  readonly messages?: readonly unknown[];
  compact?: (customInstructions?: string) => Promise<PiCompactionResult>;
  abortCompaction?: () => void;
  readonly autoCompactionEnabled?: boolean;
  getAutoCompactionEnabled?: () => boolean;
  setAutoCompactionEnabled?: (enabled: boolean) => void | Promise<void>;
  setModel?: (model: PiModelRegistration) => Promise<void> | void;
  setThinkingLevel?: (level: string) => Promise<void> | void;
  bindExtensions?: (bindings: Record<string, unknown>) => Promise<void>;
  subscribe: (listener: (raw: unknown) => void) => () => void;
  getContextUsage?: () =>
    | { tokens: number | null; contextWindow: number; percent?: number | null }
    | undefined;
};

/** Adapt the raw Pi session to the `WorkerPiSessionLike` interface. */
function adaptPiSessionForWorker(
  piSession: WorkerPiSessionHandle,
  productSessionId: string,
  runtimeGenerationId: string,
  modelRuntime: PiModelRuntime,
  providers: SerializableWorkerProviderRuntime[] | undefined,
  streamProgressTimeoutMs: number,
  initialProtocol?: string,
  compactionSettingsManager?: PiCompactionSettingsManager,
  compactionDelegationState: CompactionDelegationFailureState = createCompactionDelegationState(),
): WorkerPiSessionLike {
  let activeRunId: string | undefined;
  let lastPromptStall: AgentFailure | undefined;
  let selectedApi: string | undefined = initialProtocol;
  const interventionStager = piSession.agent
    ? createRunInterventionStager({
        session: piSession as PiRunInterventionSession,
        sessionId: productSessionId,
        runtimeGenerationId,
        getActiveRunId: () => activeRunId,
      })
    : undefined;
  let disposedPromise: Promise<void> | undefined;
  return {
    id: piSession.sessionId ?? productSessionId,
    setActiveRunId(runId) {
      activeRunId = runId;
    },
    consumeParsedStreamStall() {
      const stalled = lastPromptStall;
      lastPromptStall = undefined;
      return stalled;
    },
    prompt: async (text, options) => {
      if (options?.model && piSession.setModel) {
        const selectedModel = modelRuntime.getModel(
          options.model.providerId,
          options.model.modelId,
        );
        if (!selectedModel) {
          throw new Error(
            `Configured model is unavailable: ${options.model.providerId}/${options.model.modelId}`,
          );
        }
        selectedApi = selectedModel.api;
        await piSession.setModel(selectedModel);
      }
      if (options?.thinkingLevel && piSession.setThinkingLevel) {
        const protocol = options.model
          ? inferProtocolFromProviderId(providers, options.model.providerId)
          : undefined;
        await piSession.setThinkingLevel(
          mapThinkingLevelToPi(options.thinkingLevel as ThinkingLevel, protocol),
        );
      }
      const guard = await runPiPromptWithParsedStreamGuard({
        enabled: isOpenAiCompletionsStreamProtocol(
          selectedApi ??
            (options?.model
              ? inferProtocolFromProviderId(providers, options.model.providerId)
              : undefined),
        ),
        timeoutMs: streamProgressTimeoutMs,
        prompt: () => piSession.prompt(selectPiPromptText(piSession, text, options?.extensionCommandText, Boolean(options?.images?.length)), options),
        abort: () => piSession.abort?.() ?? Promise.resolve(),
        subscribe: (listener) => piSession.subscribe(listener),
      });
      lastPromptStall = guard.stalled
        ? createStalledStreamFailure(streamProgressTimeoutMs, guard.abortError)
        : undefined;
    },
    ...(piSession.steer ? { steer: (message) => piSession.steer!(message) } : {}),
    ...(piSession.followUp ? { followUp: (message) => piSession.followUp!(message) } : {}),
    ...(interventionStager
      ? {
          armRunIntervention: (intervention) => interventionStager.arm(intervention),
          cancelRunIntervention: (interventionId, expectedRevision) =>
            interventionStager.cancel(interventionId, expectedRevision),
          subscribeRunInterventions: (listener) => interventionStager.subscribe(listener),
          settleRunInterventions: (runId) => interventionStager.settleRun(runId),
        }
      : {}),
    ...(piSession.abort ? { abort: () => piSession.abort!() } : {}),
    dispose: () => {
      disposedPromise ??= disposePiSession(piSession);
      return disposedPromise;
    },
    ...(piSession.compact
      ? {
          compact: (customInstructions?: string) =>
            compactionDelegationState.runCompact(async () => {
              const result = customInstructions
                ? await piSession.compact?.(customInstructions)
                : await piSession.compact?.();
              if (!result) {
                throw new Error('Pi session compact returned no result');
              }
              return mapPiCompactionResult(result, piSession);
            }),
        }
      : {}),
    ...(piSession.abortCompaction ? { abortCompaction: () => piSession.abortCompaction?.() } : {}),
    ...(compactionSettingsManager &&
    readPiAutoCompactionEnabled(piSession, compactionSettingsManager) !== undefined
      ? {
          getAutoCompactionEnabled: () =>
            readPiAutoCompactionEnabled(piSession, compactionSettingsManager) ?? true,
          setAutoCompactionEnabled: (enabled: boolean) =>
            setPiAutoCompactionEnabled(piSession, compactionSettingsManager, enabled),
        }
      : {}),
    subscribe: (listener) =>
      piSession.subscribe((raw) =>
        listener(withPiCompactionReplay(compactionDelegationState.transformEvent(raw), piSession)),
      ),
    ...(typeof piSession.getContextUsage === 'function'
      ? {
          getContextUsage: () => piSession.getContextUsage?.(),
        }
      : {}),
  };
}

/** Create a Pi `ModelRuntime` from the agent dir (auth.json + models.json). */
async function createWorkerModelRuntime(
  piModule: Record<string, unknown>,
  agentDir: string,
): Promise<PiModelRuntime> {
  const runtimeConstructor = piModule.ModelRuntime as
    | {
        create: (options: { authPath: string; modelsPath: string }) => Promise<PiModelRuntime>;
      }
    | undefined;
  if (!runtimeConstructor?.create) {
    throw new Error('Pi ModelRuntime export missing from @earendil-works/pi-coding-agent');
  }
  const modelRuntime = await runtimeConstructor.create({
    authPath: join(agentDir, 'auth.json'),
    modelsPath: join(agentDir, 'models.json'),
  });
  wrapModelRuntimeStreamTiming(modelRuntime);
  wrapModelRuntimeReasoningLoopGuard(modelRuntime);
  return modelRuntime;
}

/** Infer the model protocol from the provider envelope for thinking-level mapping. */
function inferProtocolFromProviderId(
  providers: SerializableWorkerProviderRuntime[] | undefined,
  providerId: string,
): SerializableWorkerProviderRuntime['protocol'] | undefined {
  return providers?.find((provider) => provider.providerId === providerId)?.protocol;
}
