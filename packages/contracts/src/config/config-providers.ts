/**
 * @module config-providers
 * 模型提供商与模型条目的配置类型，以及默认值和能力判断工具函数。
 * 覆盖多协议提供商（OpenAI、Anthropic、Gemini、Vertex、Bedrock）、原生联网搜索与生图/生视频接口格式、模型发现结果和订阅模型删除记录。
 */
/** Provider/model configuration and pure defaults. */
import { THINKING_LEVEL_OPTIONS } from '../host/host.js';
import type { ThinkingLevel } from '../host/host.js';
import type { ModelRequestBody } from '../model/model-request-body.js';
import type { ModelSource } from '../model/subscription-oauth.js';
import type { SystemPromptRoleMode } from '../prompts/system-prompt-role.js';

/** 模型能力标签（如 `chat`、`image-generation`、`native-web-search`），用于工具路由和设置页分组。 */
/** Model capability tags. Drives tool routing and settings UI grouping. */
export type ModelCapability =
  | 'chat'
  | 'image-generation'
  | 'video-generation'
  | 'speech-to-text'
  | 'text-to-speech'
  | 'realtime-audio'
  | 'native-web-search';

/**
 * 提供商原生联网搜索的请求格式类型（如 `openai-responses-tool`、`google-search-tool`）。
 * 独立于能力标签与普通对话协议，专门决定 Host `web_search` 子请求的实际接口形态。
 */
/**
 * Request-shaping mechanism for provider-native web search. The value is
 * deliberately separate from both the model capability tag and the transport
 * protocol: `native-web-search` declares that the model CAN search natively;
 * `nativeSearchAdapter` declares HOW the provider wants that search expressed
 * on the wire.
 *
 * - `openai-web-search-options` — chat/completions `web_search_options` field.
 * - `openai-responses-tool`       — Responses API `tools: [{type: web_search}]`.
 * - `xai-web-search-tool`         — xAI Responses API `tools: [{type: web_search}]`.
 * - `anthropic-web-search-tool`   — Anthropic versioned `web_search_*` tool entry.
 * - `google-search-tool`          — Gemini `googleSearch` tool in `config.tools`.
 *
 * The adapter is the Host `web_search` sub-request wire shape. It is
 * independent of the provider's ordinary chat transport.
 */
export type NativeSearchAdapterKind =
  | 'openai-web-search-options'
  | 'openai-responses-tool'
  | 'xai-web-search-tool'
  | 'anthropic-web-search-tool'
  | 'google-search-tool';

/** 独立于提供商协议的 Pi 对话传输接口类型（如 `openai-completions`、`openai-responses`、`anthropic-messages`）。 */
/** Pi chat transport selected independently from provider protocol. */
export type ProviderChatApi =
  | 'openai-completions'
  | 'openai-responses'
  | 'anthropic-messages'
  | 'google-generative-ai'
  | 'google-vertex'
  | 'bedrock-converse-stream';

/** Anthropic 原生联网搜索工具的版本化类型标识（如 `web_search_20260318`）。 */
export type AnthropicWebSearchToolType =
  | 'web_search_20250305'
  | 'web_search_20260209'
  | 'web_search_20260318';

/** 针对特定原生搜索适配器的附加选项（如 OpenAI Responses 的 `includeSources`），仅在对应适配器生效时使用。 */
export type NativeSearchAdapterOptions = {
  /** Options used only with `openai-responses-tool`. Default includeSources=true. */
  openaiResponses?: {
    includeSources?: boolean;
  };
  /** Options used only with `anthropic-web-search-tool`. */
  anthropic?: {
    toolType?: AnthropicWebSearchToolType;
    /** Newer tool versions default to `['direct']` when omitted. */
    allowedCallers?: readonly string[];
    /** Optional compatibility token merged into `anthropic-beta`. */
    betaToken?: string;
  };
};

/** 异步视频生成接口的厂商请求格式（如 `google-veo`、`runway-tasks`、`minimax-tasks`），独立于对话协议。 */
/**
 * Provider wire formats used by the asynchronous video-generation adapters.
 * The value is deliberately separate from the provider protocol: vendors such
 * as Runway, Luma, and MiniMax do not share the OpenAI-compatible response
 * shape even when their base URL is configured alongside OpenAI providers.
 */
export type VideoGenerationApiStyle =
  | 'openai-videos'
  | 'google-veo'
  | 'runway-tasks'
  | 'luma-generations'
  | 'minimax-tasks'
  | 'xgrok-videos'
  | 'custom';

/** 图像生成接口的厂商请求格式（`openai`、`imagen`、`gemini`），独立于提供商主协议，方便多格式网关混配模型。 */
/**
 * Provider wire formats for image-generation routes. Like video api styles,
 * the value is independent of the provider protocol: a gateway registered as
 * an openai-compatible channel can still expose a Gemini-native image model
 * (e.g. `gemini-3.1-flash-image` behind `:generateContent`), and a
 * google-gemini channel can host OpenAI-shaped endpoints.
 *
 * - `openai` — POST /images/generations with an OpenAI body; parses
 *   `data[].b64_json` / `data[].url` (default for openai-compatible providers).
 * - `imagen` — POST /models/{id}:predict with `instances`/`parameters`;
 *   parses `predictions[].bytesBase64Encoded` (default for google-gemini).
 * - `gemini` — POST /models/{id}:generateContent with `contents` and
 *   `generationConfig.responseModalities: ['TEXT','IMAGE']`; parses
 *   `candidates[].content.parts[].inlineData` (and `fileData.fileUri`).
 */
export type ImageGenerationApiStyle = 'openai' | 'imagen' | 'gemini';

/** 模型可接受的输入模态（文本或图像），供 Pi 目录与 ModelRuntime 判断是否支持原生视觉输入。 */
/** Input modalities a model accepts (Pi catalog / ModelRuntime). */
export type ModelInputModality = 'text' | 'image';

/** 按能力覆盖的单模型路由设置（如自定义接口路径 `/images/generations`、超时、接口格式、异步轮询间隔）。 */
/** Per-capability route override (request path + timeout). */
export type ModelRouteConfig = {
  /** Custom request path appended to provider baseUrl (e.g. '/images/generations'). */
  path?: string;
  /** Request timeout in milliseconds. */
  timeoutMs?: number;
  /**
   * Provider wire format. Video routes use {@link VideoGenerationApiStyle};
   * image-generation routes use {@link ImageGenerationApiStyle} (defaults:
   * `openai` for openai-compatible, `imagen` for google-gemini). Chat routes
   * leave this unset.
   */
  apiStyle?: VideoGenerationApiStyle | ImageGenerationApiStyle;
  /** Polling cadence for async video jobs, in milliseconds. */
  pollIntervalMs?: number;
};

/** 单个模型的配置项，包含标识、能力标签、思考档位、上下文窗口和路由覆盖等。 */
/** Per-model identity and optional runtime limits. */
export type ModelConfigEntry = {
  id: string;
  label?: string;
  /** Categorization: 'package' (subscription / preset bundle model) or 'custom' (user custom model). */
  category?: ModelCategory;
  /**
   * Model context window in tokens.
   * Used for usage ring / limit when host does not report tokensLimit.
   * Default applied at UI/host edges: {@link DEFAULT_MODEL_CONTEXT_WINDOW}.
   */
  contextWindow?: number;
  /** Maximum output tokens accepted by this model endpoint. */
  maxOutputTokens?: number;
  /** Optional Markdown shown when the model is hovered in a picker. */
  tooltipMarkdown?: string;
  /** Optional default thinking/reasoning effort level for this model. */
  thinkingLevel?: ThinkingLevel;
  /**
   * Thinking/reasoning effort levels supported by this model.
   * Omit or use an empty array to hide the composer effort selector.
   * `thinkingLevel`, when present, is the default selected value and must be
   * included in this list when the list is configured.
   */
  thinkingLevels?: readonly ThinkingLevel[];
  /** Capabilities this model supports. Omit = ['chat'] for backward compat. */
  capabilities?: ModelCapability[];
  /**
   * Request protocol for this model when it differs from its provider's
   * (ADR 0079), e.g. a Gemini model on a multi-format gateway row. Omitted =
   * inherit. Resolve through `resolveModelEndpoint`; ignored on subscriptions.
   */
  protocol?: ModelProviderConfig['protocol'];
  /**
   * Wire mechanism for native web search (ADR 0043). Optional: when omitted
   * on a tagged model, Host infers from protocol / official vendor host.
   * An explicit incompatible value fails closed.
   */
  nativeSearchAdapter?: NativeSearchAdapterKind;
  /** Adapter-specific native-search options. Ignored unless the adapter matches. */
  nativeSearchOptions?: NativeSearchAdapterOptions;
  /** Per-capability route overrides (path, timeout). */
  routes?: Partial<Record<ModelCapability, ModelRouteConfig>>;
  /**
   * Input modalities. Omit = treat as `['text']` (safe default: do not assume vision).
   * Source: catalog autocomplete / user checkbox / discover+catalog enrich.
   */
  input?: readonly ModelInputModality[];
  /**
   * Whether the model supports reasoning/thinking.
   * When omitted at Pi registration time, defaults to `true` (legacy behavior).
   */
  reasoning?: boolean;
  /** Overrides the provider `systemPromptRole` (ADR 0082). Omitted = inherit. */
  systemPromptRole?: SystemPromptRoleMode;
  /**
   * Extra HTTP headers for this model's requests, layered over the provider
   * `headers` (a same-named header, compared case-insensitively, wins).
   * Resolve through `resolveModelEndpoint` / `resolveModelHeaders`.
   */
  headers?: Record<string, string>;
  /**
   * Custom JSON deep-merged into every request body for this model (ADR 0095),
   * e.g. OpenRouter `provider` routing. Resolve through
   * `resolveModelRequestBody`; ignored on subscriptions.
   */
  extraBody?: ModelRequestBody;
  /**
   * Whether this model is available for use. Default true when omitted.
   * Disabled models remain in config but are excluded from Pi registration,
   * composer model lists, and default-model resolution.
   */
  enabled?: boolean;
};

/** 模型省略 `contextWindow` 时使用的默认上下文窗口大小（128,000 tokens）。 */
/** Default context window when a model omits `contextWindow`. */
export const DEFAULT_MODEL_CONTEXT_WINDOW = 128_000;

/** 模型省略 `maxOutputTokens` 时使用的默认最大输出 token 上限（8,192）。 */
/** Default maximum output tokens when a model omits `maxOutputTokens`. */
export const DEFAULT_MODEL_MAX_OUTPUT_TOKENS = 8_192;

/** 重新导出有序的思考强度档位列表，便于配置消费方直接引用。 */
/** Re-export the ordered thinking-level option set for consumers of this package. */
export { THINKING_LEVEL_OPTIONS };

/** 模型分类：`package`（订阅或内置预设包）或 `custom`（自填 Key 或自建网关）。 */
/** Categorization for models and providers: 'package' (subscription / preset bundle) or 'custom' (BYOK / self-hosted). */
export type ModelCategory = 'package' | 'custom';

/** OpenAI 兼容协议提供商配置（默认走 `openai-completions`，Responses API 需显式指定）。 */
export type OpenAiCompatibleProviderConfig = {
  id: string;
  protocol: 'openai-compatible';
  /**
   * Actual Pi chat transport. Omitted legacy configs resolve to
   * `openai-completions`; Responses must be selected explicitly.
   */
  chatApi?: ProviderChatApi;
  name: string;
  /** Categorization: 'package' (subscription / preset package) or 'custom' (BYOK / self-hosted). */
  category?: ModelCategory;
  /** Omitted or `channel` is BYOK. `subscription` is a Models-page OAuth provider. */
  source?: ModelSource;
  baseUrl: string;
  apiKeyEnv?: string;
  apiKeyRef?: string;
  /** Whether this provider is active. Default true when omitted. */
  enabled?: boolean;
  /** Extra HTTP headers sent with discovery and (when wired) provider requests. */
  headers?: Record<string, string>;
  /** System prompt role (ADR 0082). Omitted = Pi default (`developer` for reasoning models). */
  systemPromptRole?: SystemPromptRoleMode;
  models: ModelConfigEntry[];
};

/** Anthropic 兼容协议提供商配置（默认走 `anthropic-messages`）。 */
export type AnthropicCompatibleProviderConfig = {
  id: string;
  protocol: 'anthropic-compatible';
  /** Actual Pi chat transport. Defaults to anthropic-messages. */
  chatApi?: ProviderChatApi;
  name: string;
  /** Categorization: 'package' (subscription / preset package) or 'custom' (BYOK / self-hosted). */
  category?: ModelCategory;
  source?: ModelSource;
  baseUrl: string;
  apiKeyEnv?: string;
  apiKeyRef?: string;
  /** Whether this provider is active. Default true when omitted. */
  enabled?: boolean;
  /** Extra HTTP headers sent with discovery and (when wired) provider requests. */
  headers?: Record<string, string>;
  models: ModelConfigEntry[];
};

/** Google Generative Language API（Gemini）协议提供商配置。 */
/** Google Generative Language API-compatible provider configuration. */
export type GoogleGeminiProviderConfig = {
  id: string;
  protocol: 'google-gemini';
  /** Actual Pi chat transport. Defaults to google-generative-ai. */
  chatApi?: ProviderChatApi;
  name: string;
  /** Categorization: 'package' (subscription / preset package) or 'custom' (BYOK / self-hosted). */
  category?: ModelCategory;
  source?: ModelSource;
  baseUrl: string;
  apiKeyEnv?: string;
  apiKeyRef?: string;
  /** Whether this provider is active. Default true when omitted. */
  enabled?: boolean;
  /** Extra HTTP headers sent with discovery and (when wired) provider requests. */
  headers?: Record<string, string>;
  models: ModelConfigEntry[];
};

/**
 * Google Vertex AI 提供商配置（支持 ADC 凭据链自动刷新或 Express 模式 API Key，`baseUrl` 可留空走区域默认端点）。
 */
/**
 * Google Vertex AI provider (Pi `google-vertex`). Auth is Google ADC
 * (`gcloud auth application-default login`, service account JSON via
 * `credentialsFile` / GOOGLE_APPLICATION_CREDENTIALS) with automatic token
 * refresh, or an optional Vertex API key (express mode) via apiKeyRef/apiKeyEnv.
 * `baseUrl` is optional (empty = Google default endpoint for `location`).
 */
export type GoogleVertexProviderConfig = {
  id: string;
  protocol: 'google-vertex';
  chatApi?: ProviderChatApi;
  name: string;
  category?: ModelCategory;
  source?: ModelSource;
  baseUrl: string;
  apiKeyEnv?: string;
  apiKeyRef?: string;
  enabled?: boolean;
  headers?: Record<string, string>;
  /** GCP project id (falls back to GOOGLE_CLOUD_PROJECT). Also sent as x-goog-user-project. */
  project?: string;
  /** Vertex location, e.g. `global` or `us-central1` (default `global`). */
  location?: string;
  /** Optional service-account JSON path (else ADC default chain). */
  credentialsFile?: string;
  models: ModelConfigEntry[];
};

/**
 * Amazon Bedrock 提供商配置（走 `bedrock-converse-stream`，支持 AWS 默认凭据链/SSO Profile 或 Bedrock Bearer Token）。
 */
/**
 * Amazon Bedrock provider (Pi `bedrock-converse-stream`, Converse/ConverseStream).
 * Auth is the AWS default credential chain (env, profile, SSO, IMDS) or an
 * optional Bedrock API key (bearer, AWS_BEARER_TOKEN_BEDROCK) via apiKeyRef/apiKeyEnv.
 * `baseUrl` is optional (empty = standard bedrock-runtime endpoint for `region`).
 */
export type AmazonBedrockProviderConfig = {
  id: string;
  protocol: 'amazon-bedrock';
  chatApi?: ProviderChatApi;
  name: string;
  category?: ModelCategory;
  source?: ModelSource;
  baseUrl: string;
  apiKeyEnv?: string;
  apiKeyRef?: string;
  enabled?: boolean;
  headers?: Record<string, string>;
  /** AWS region (falls back to AWS_REGION / AWS_DEFAULT_REGION, then us-east-1). */
  region?: string;
  /** Named AWS profile from ~/.aws/config (SSO profiles supported). */
  profile?: string;
  models: ModelConfigEntry[];
};

/**
 * 所有受支持模型提供商配置的联合类型，附加扩展来源提示及用户从订阅中删除的模型 ID 记录。
 */
export type ModelProviderConfig = (
  | OpenAiCompatibleProviderConfig
  | AnthropicCompatibleProviderConfig
  | GoogleGeminiProviderConfig
  | GoogleVertexProviderConfig
  | AmazonBedrockProviderConfig
) & {
  /** Host projection of the owning extension; shells display it as plain text. */
  extension?: { bundled?: boolean; notice?: string };
  /**
   * Model ids the user removed from a subscription provider. Live catalog
   * refresh must not seed them again until the user adds the id back.
   */
  removedModelIds?: string[];
};

/**
 * 更新提供商模型列表时，记录用户从订阅提供商中手动移除的模型 ID。
 * 这样后续在线刷新目录时不会把已删模型重新加回；若用户重新添加某模型，则将其从 `removedModelIds` 移除。
 * 非订阅提供商直接替换 `models`，不记录删除历史。
 */
/** Persist subscription deletions across catalog refresh / Host reseed. */
export function rememberRemovedProviderModels(
  provider: ModelProviderConfig,
  nextModels: ModelConfigEntry[],
): ModelProviderConfig {
  if (provider.source !== 'subscription') {
    return { ...provider, models: nextModels };
  }
  const kept = new Set(nextModels.map((model) => model.id));
  const removed = new Set(provider.removedModelIds ?? []);
  for (const model of provider.models) {
    if (!kept.has(model.id)) {
      removed.add(model.id);
    }
  }
  for (const id of kept) {
    removed.delete(id);
  }
  const next: ModelProviderConfig = { ...provider, models: nextModels };
  if (removed.size === 0) {
    if (next.removedModelIds === undefined) {
      return next;
    }
    const { removedModelIds: _removed, ...rest } = next;
    return rest;
  }
  return { ...next, removedModelIds: [...removed].sort() };
}

/** Vertex 提供商未填写区域时的默认值（`global`）。 */
/** Default Vertex location when the provider row leaves it blank. */
export const DEFAULT_VERTEX_LOCATION = 'global';
/** Bedrock 提供商与环境变量均未指定区域时的默认值（`us-east-1`）。 */
/** Default Bedrock region when neither the row nor the environment sets one. */
export const DEFAULT_BEDROCK_REGION = 'us-east-1';

/** 判断协议是否采用云平台凭据链认证（Vertex / Bedrock），此类协议不强制要求配置 API Key。 */
/** Cloud protocols whose auth is a platform credential chain, not a required API key. */
export function isCloudCredentialProtocol(protocol: ModelProviderConfig['protocol'] | undefined): boolean {
  return protocol === 'google-vertex' || protocol === 'amazon-bedrock';
}

/** 返回旧版配置（未写 `chatApi` 时）按提供商协议推导的默认对话接口（如 `openai-compatible` → `openai-completions`）。 */
/** Canonical transport for configs written before `chatApi` existed. */
export function defaultChatApiForProtocol(
  protocol: ModelProviderConfig['protocol'],
): ProviderChatApi {
  switch (protocol) {
    case 'openai-compatible':
      return 'openai-completions';
    case 'anthropic-compatible':
      return 'anthropic-messages';
    case 'google-gemini':
      return 'google-generative-ai';
    case 'google-vertex':
      return 'google-vertex';
    case 'amazon-bedrock':
      return 'bedrock-converse-stream';
  }
}

/** 解析提供商实际使用的对话传输 API：优先采用显式 `chatApi`，缺省时回退到协议默认传输。 */
/** Resolve the explicit transport while preserving legacy provider configs. */
export function resolveProviderChatApi(
  provider: { protocol: ModelProviderConfig['protocol']; chatApi?: ProviderChatApi },
): ProviderChatApi {
  return provider.chatApi ?? defaultChatApiForProtocol(provider.protocol);
}

/** 提供商可选 `enabled` 字段的默认值（`true`）。 */
/** Default for the optional `enabled` field on providers. */
export const DEFAULT_PROVIDER_ENABLED = true;

/** 判断提供商是否处于启用状态（仅当显式为 `false` 时视为禁用）。 */
/** A provider is active unless explicitly disabled. */
export function isProviderEnabled(provider: { enabled?: boolean }): boolean {
  return provider.enabled !== false;
}

/** 模型可选 `enabled` 字段的默认值（`true`）。 */
/** Default for the optional `enabled` field on models. */
export const DEFAULT_MODEL_ENABLED = true;

/** 判断模型是否可用（仅当显式为 `false` 时视为禁用）。 */
/** A model is available unless explicitly disabled. */
export function isModelEnabled(model: { enabled?: boolean }): boolean {
  return model.enabled !== false;
}

/**
 * 解析提供商归属分类（`package` 或 `custom`）。
 * 优先级：显式 `category` > `source` 为 `subscription`/`extension` 时归为 `package` > 其余归为 `custom`。
 */
/**
 * Resolves whether a provider belongs to 'package' (subscription / preset package)
 * or 'custom' (BYOK / self-hosted).
 *
 * Precedence:
 * 1. Explicit `category` ('package' | 'custom')
 * 2. `source === 'subscription'` -> 'package'
 * 3. Otherwise -> 'custom'
 */
export function resolveProviderCategory(provider: {
  category?: ModelCategory;
  source?: string;
}): ModelCategory {
  if (provider.category === 'package' || provider.category === 'custom') {
    return provider.category;
  }
  return provider.source === 'subscription' || provider.source === 'extension' ? 'package' : 'custom';
}

/**
 * 解析单个模型的归属分类：模型显式指定 `category` 时优先使用，否则继承所属提供商分类，无提供商上下文时默认 `custom`。
 */
/**
 * Resolves whether a model belongs to 'package' or 'custom'.
 * If the model has an explicit category, uses it; otherwise inherits from the provider.
 */
export function resolveModelCategory(
  model: { category?: ModelCategory },
  provider?: { category?: ModelCategory; source?: string },
): ModelCategory {
  if (model.category === 'package' || model.category === 'custom') {
    return model.category;
  }
  if (provider) {
    return resolveProviderCategory(provider);
  }
  return 'custom';
}

/**
 * 判断模型是否支持指定能力（如 `chat`、`image-generation`）。
 * 为兼容旧配置，省略 `capabilities`、空数组或仅含 `native-web-search` 时，均视为支持 `chat`。
 */
/** Resolve one model's product capability with the legacy chat default. */
export function modelSupportsCapability(
  model: Pick<ModelConfigEntry, 'capabilities'>,
  capability: ModelCapability,
): boolean {
  const capabilities = model.capabilities;
  if (capability === 'chat') {
    return (
      capabilities === undefined ||
      capabilities.length === 0 ||
      capabilities.includes('chat') ||
      // Provider-native search produces a text answer, so the tag implies the
      // chat surface even when older UI writes only the auxiliary capability.
      capabilities.includes('native-web-search')
    );
  }
  return capabilities?.includes(capability) ?? false;
}

/** 从提供商模型列表接口发现并整理后的单条模型信息（可附带宿主目录补全的能力、输入模态和视频生成建议）。 */
/** Normalized model identity returned from a provider's discovery endpoint. */
export type DiscoveredModel = {
  id: string;
  label?: string;
  /** Filled by host catalog enrich after discover (optional). */
  input?: readonly ModelInputModality[];
  reasoning?: boolean;
  contextWindow?: number;
  maxOutputTokens?: number;
  /**
   * Capabilities inferred by the host during discovery.
   * Image-only registry rows get `['image-generation']`; chat+image hybrids
   * (Gemini image, heuristic gateway ids) also include `chat`.
   */
  capabilities?: ModelCapability[];
  /**
   * Suggested native-search wire shape from official-vendor discovery.
   * Desktop import fills `ModelConfigEntry.nativeSearchAdapter` only when
   * the configured row does not already have one.
   */
  nativeSearchAdapter?: NativeSearchAdapterKind;
  /**
   * Thinking effort levels supported by the model (e.g. from Pi subscription catalog).
   */
  thinkingLevels?: readonly ThinkingLevel[];
  /** Per-capability route overrides (e.g. Codex image or Grok image/video routes). */
  routes?: Partial<Record<ModelCapability, ModelRouteConfig>>;
  /**
   * Video-generation suggestion from explicit provider metadata, the curated
   * registry, or a name heuristic. Registry and provider matches may also set
   * `capabilities` to include `video-generation`; heuristic-only matches never
   * auto-enable the capability (ADR 0043).
   */
  videoGenerationSuggestion?: {
    reason: 'provider' | 'registry' | 'heuristic';
    apiStyle?: VideoGenerationApiStyle;
    path?: string;
    label?: string;
  };
};

/** 脱敏后的模型发现结果，绝不包含任何 API 凭据。 */
/** Safe model discovery payload. Never includes API credentials. */
export type ModelDiscoveryResult = {
  providerId: string;
  protocol: ModelProviderConfig['protocol'];
  models: DiscoveredModel[];
  /**
   * Present when the provider answered but exposes no usable `/models`
   * (404/405 or a non-list body). Not a connection failure — chat may still
   * work. Auth, 5xx, timeout and network errors stay thrown.
   */
  catalogUnavailable?: {
    httpStatus?: number;
  };
};
