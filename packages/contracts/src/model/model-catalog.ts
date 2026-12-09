/**
 * 参考模型目录（Reference Model Catalog）与多模态生成模型注册表（由 Host 持有内存快照）。
 *
 * - 前端不直接导入 Pi 包，而是通过 IPC（`models/catalog/search`、`models/catalog/status`、
 *   `models/catalog/sync`、`models/image-catalog/search`）查询只读参考目录；用户可编辑的模型列表仍在 `providers[].models`。
 * - 内置图片生成（如 `gpt-image-1`、`FLUX.1-schnell`）、视频生成（如 `sora-2`、`veo-3`，ADR 0043）与实时语音模型的注册表、
 *   查找及启发式识别函数，兼容混合中转网关与国产推理平台（如 SiliconFlow）的非标准模型 ID。
 */
/**
 * Reference model catalog types (Host-owned snapshot).
 * Writable catalog remains `providers[].models`. Apps never import Pi packages;
 * they query via IPC `models/catalog/search`, `models/catalog/status`, and
 * `models/catalog/sync`.
 */
import type {
  ImageGenerationApiStyle,
  ModelInputModality,
  ModelProviderConfig,
  VideoGenerationApiStyle,
} from '../config/config.js';
import { isCloudCredentialProtocol } from '../config/config.js';

/**
 * 返回云凭据协议（`amazon-bedrock`、`google-vertex`）对应的参考目录提供方 ID，以便按原样匹配平台模型 ID；
 * 其他协议返回 `undefined`，表示在整个参考目录中搜索。
 */
/**
 * Catalog provider whose model ids a cloud platform row accepts verbatim
 * (Bedrock inference-profile ids, Vertex publisher ids). Other protocols
 * search the whole catalog.
 */
export function platformCatalogProviderId(protocol: ModelProviderConfig['protocol']): string | undefined {
  return isCloudCredentialProtocol(protocol) ? protocol : undefined;
}

/** 对话参考模型目录中的单条模型信息（支持模态、上下文窗口、费率与推理能力）。 */
export type ModelCatalogEntry = {
  /**
   * Pi 参考目录中的提供方 ID（如 `anthropic` / `openai`），仅用于展示与筛选，绝不直接写入 piwin 的 providerId。
   */
  /**
   * Pi catalog provider id (anthropic / openai / …).
   * Display + filter only — never written as piwin provider id.
   */
  catalogProviderId: string;
  modelId: string;
  name: string;
  input: readonly ModelInputModality[];
  reasoning: boolean;
  contextWindow: number;
  maxTokens: number;
  /** 每百万 token 价格（美元）。 */
  /** USD per million tokens. */
  cost: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  };
  /** 缺失定价的费率字段列表（缺失不代表免费；旧版目录快照可能省略此字段）。 */
  /** Missing rates are not free. Omitted in older catalog snapshots. */
  missingCostFields?: readonly (keyof ModelCatalogEntry['cost'])[];
};

/** `models/catalog/search` 命令的检索筛选条件。 */
export type ModelCatalogSearchRequest = {
  /** 按模型 ID 或名称的不区分大小写子串过滤；为空时不按文本过滤。 */
  /** Model id or name substring, case-insensitive. Empty = no text filter. */
  query?: string;
  /** 仅匹配指定参考目录提供方（可选）。 */
  /** Match only this catalog provider (optional). */
  catalogProviderId?: string;
  /** 要求模型输入模态包含指定类型（可选）。 */
  /** Require input to include this modality (optional). */
  inputIncludes?: ModelInputModality;
  /** 返回条数上限（默认 50，最大 200）。 */
  /** Default 50, max 200. */
  limit?: number;
};

/** `models/catalog/search` 命令的返回结果及对应目录版本号。 */
export type ModelCatalogSearchResult = {
  entries: ModelCatalogEntry[];
  /** 目录版本标识（如 `pi-ai` 包版本号或 `models.dev` 快照 ID）。 */
  /** e.g. pi-ai package version, or models.dev snapshot id. */
  catalogVersion: string;
};

/** Host 当前内存中参考模型目录的数据来源（在线同步的 `models.dev` 或内置兜底 `pi-bootstrap`）。 */
/** Where the Host in-memory reference catalog currently comes from. */
export type ModelCatalogSource = 'models.dev' | 'pi-bootstrap';

/** `models/catalog/status` 返回的当前目录快照元信息与条目计数。 */
export type ModelCatalogStatus = {
  source: ModelCatalogSource;
  catalogVersion: string;
  /** 最近一次远程同步的 ISO 时间戳；`pi-bootstrap` 内置快照时省略。 */
  /** ISO timestamp; omit for pi-bootstrap. */
  fetchedAt?: string;
  entryCount: number;
  imageEntryCount: number;
};

/** `models/catalog/sync` 同步成功时的返回数据（失败走标准 Host 错误响应）。 */
/** Successful `models/catalog/sync` payload. Failures use the Host error response. */
export type ModelCatalogSyncResult = ModelCatalogStatus & { ok: true };

/**
 * Pi 图像生成模型参考目录条目（通过 `models/image-catalog/search` 查询）。
 * Pi 单独维护与对话模型分离的 `ImagesModel` 目录，此结构供图像生成设置页使用。
 */
/**
 * Pi image-generation model catalog projection.
 *
 * Pi maintains a separate `ImagesModel` catalog (35 built-in models) distinct
 * from the chat `Model` catalog.  These types mirror the shape needed by the
 * Image Generation settings page — apps fetch via IPC
 * `models/image-catalog/search`.
 */
export type ImageModelCatalogEntry = {
  catalogProviderId: string;
  modelId: string;
  name: string;
  input: readonly ModelInputModality[];
  output: readonly ModelInputModality[];
};

/** `models/image-catalog/search` 命令的返回结果。 */
export type ImageModelCatalogSearchResult = {
  entries: ImageModelCatalogEntry[];
  catalogVersion: string;
};

/** 提取模型 ID 中最后一个 `/` 之后的纯模型名片段（如 `"openai/gpt-image-1"` → `"gpt-image-1"`）。 */
/**
 * Extract the model-name segment after the last `/`.
 * `"openai/gpt-image-1"` → `"gpt-image-1"`.
 */
export function splitModelName(modelId: string): string {
  const index = modelId.lastIndexOf('/');
  return index >= 0 ? modelId.slice(index + 1) : modelId;
}

/** 图像参考目录条目与已发现模型 ID 的单条匹配结果。 */
export type SuggestionMatch = {
  entry: ImageModelCatalogEntry;
  /** 命中的已发现模型原始 ID（用于展示）。 */
  /** The discovered model id that matched (for display). */
  matchedId: string;
};

/** `matchImageCatalog` 的三分法匹配结果：已匹配、未匹配，以及仅在发现列表中识别出的图像模型。 */
export type SuggestionResult = {
  /** 与已发现模型成功匹配的 Pi 图像目录条目。 */
  /** Pi image models that have a matching discovered model. */
  matched: SuggestionMatch[];
  /** 未命中任何已发现模型的 Pi 图像目录条目。 */
  /** Pi image models with no matching discovered model. */
  unmatched: ImageModelCatalogEntry[];
  /**
   * 未匹配任何 Pi 目录条目、但经能力标签或启发式判断具备生图能力的已发现模型
   * （常见于 SiliconFlow 或本地网关的自定义命名），应始终置顶展示在主下拉列表中。
   */
  /**
   * Discovered models that look image-capable but did not match any Pi catalog
   * entry (common for SiliconFlow / local gateways whose ids differ from
   * OpenRouter catalog ids). Always surface these in the primary dropdown.
   */
  discoveredOnly: Array<{
    modelId: string;
    label: string;
  }>;
};

/**
 * 将 Pi 图像目录与已发现的模型 ID 按优先级（完整 ID → `/` 后片段 → 去标点归一 → 家族前缀，如 `flux.2-pro` ↔ `FLUX.1-schnell`）
 * 分为 `matched`、`unmatched` 与 `discoveredOnly`。保持原目录顺序，且同一个发现 ID 不会被多个家族条目重复占用。
 */
/**
 * Partition Pi image catalog entries into matched / unmatched against
 * a set of discovered model ids. Matching is case-insensitive on the
 * split name segment (after last `/`), or on the full id.
 *
 * Order is preserved from the Pi catalog — no re-sorting.
 */
export function matchImageCatalog(
  catalog: readonly ImageModelCatalogEntry[],
  discoveredIds: readonly string[],
  options?: {
    /** 按发现 ID 索引的可选展示标签（用于 `discoveredOnly` 展示）。 */
    /** Optional labels keyed by discovered id (for discoveredOnly display). */
    labelsById?: ReadonlyMap<string, string> | Record<string, string>;
    /** 按发现 ID 索引的可选能力标签集合。 */
    /** Optional capability tags keyed by discovered id. */
    capabilitiesById?: ReadonlyMap<string, readonly string[]> | Record<string, readonly string[]>;
  },
): SuggestionResult {
  // Build a lookup: lowercased split-name → original discovered id.
  const bySplitName = new Map<string, string>();
  const byFullId = new Map<string, string>();
  const normalizedDiscovered = new Map<string, string>();
  for (const id of discoveredIds) {
    const trimmed = id.trim();
    if (!trimmed) continue;
    byFullId.set(trimmed.toLowerCase(), trimmed);
    const name = splitModelName(trimmed).toLowerCase();
    if (!bySplitName.has(name)) {
      bySplitName.set(name, trimmed);
    }
    const normalized = normalizeModelToken(name);
    if (normalized && !normalizedDiscovered.has(normalized)) {
      normalizedDiscovered.set(normalized, trimmed);
    }
  }

  const matched: SuggestionMatch[] = [];
  const unmatched: ImageModelCatalogEntry[] = [];
  const matchedDiscoveredIds = new Set<string>();

  for (const entry of catalog) {
    const fullIdLower = entry.modelId.toLowerCase();
    const splitNameLower = splitModelName(entry.modelId).toLowerCase();
    const normalizedCatalog = normalizeModelToken(splitNameLower);

    // Prefer exact full-id match, then split-name match.
    const exact = byFullId.get(fullIdLower);
    const byName = bySplitName.get(splitNameLower);
    const byNormalized = normalizedCatalog
      ? normalizedDiscovered.get(normalizedCatalog)
      : undefined;
    // Family match: catalog "flux.2-pro" ↔ discovered "FLUX.1-schnell".
    // Skip discovered ids already claimed by a stronger/earlier match so one
    // SiliconFlow FLUX model does not light up every flux.* catalog row.
    const byFamily = matchImageFamily(splitNameLower, bySplitName, matchedDiscoveredIds);
    const matchedId = exact ?? byName ?? byNormalized ?? byFamily;

    if (matchedId) {
      matched.push({ entry, matchedId });
      matchedDiscoveredIds.add(matchedId.toLowerCase());
    } else {
      unmatched.push(entry);
    }
  }

  const labelsById = toStringMap(options?.labelsById);
  const capabilitiesById = toStringArrayMap(options?.capabilitiesById);
  const discoveredOnly: SuggestionResult['discoveredOnly'] = [];
  for (const id of discoveredIds) {
    const trimmed = id.trim();
    if (!trimmed) continue;
    if (matchedDiscoveredIds.has(trimmed.toLowerCase())) continue;
    const label = labelsById.get(trimmed) ?? labelsById.get(trimmed.toLowerCase()) ?? trimmed;
    const capabilities =
      capabilitiesById.get(trimmed) ?? capabilitiesById.get(trimmed.toLowerCase()) ?? [];
    if (!isLikelyImageGenerationModel(trimmed, label, capabilities)) {
      continue;
    }
    discoveredOnly.push({ modelId: trimmed, label });
  }

  return { matched, unmatched, discoveredOnly };
}

/** 按不区分大小写的子串过滤模型建议列表（匹配 `modelId` 或 `name`），保持原输入顺序不变。 */
/**
 * Filter suggestion entries by a text query (case-insensitive substring
 * on modelId or name). Preserves input order.
 */
export function filterSuggestions<T extends ImageModelCatalogEntry>(
  entries: readonly T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...entries];
  return entries.filter(
    (entry) =>
      entry.modelId.toLowerCase().includes(q) ||
      entry.name.toLowerCase().includes(q),
  );
}

/**
 * 启发式判断已发现模型是否为图像生成模型（如 `FLUX.1-schnell`、`Kolors`、`gpt-image-1`）：
 * 优先看 `capabilities` 中是否带 `image-generation`，否则用关键字正则匹配 `modelId` 与 `label`。
 */
/**
 * Heuristic: does this discovered model look like an image-generation model?
 * Used when provider ids do not line up with Pi's OpenRouter-centric catalog.
 */
export function isLikelyImageGenerationModel(
  modelId: string,
  label?: string,
  capabilities?: readonly string[],
): boolean {
  if (capabilities?.includes('image-generation')) {
    return true;
  }
  const haystack = `${modelId} ${label ?? ''}`.toLowerCase();
  return IMAGE_MODEL_HINT_PATTERN.test(haystack);
}

/** Strip punctuation so "flux.2-pro" and "flux-2-pro" compare equal. */
function normalizeModelToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/**
 * Match catalog split-name family against discovered split names.
 * e.g. catalog `flux.2-pro` family `flux` → discovered `FLUX.1-schnell`.
 */
function matchImageFamily(
  catalogSplitName: string,
  discoveredBySplitName: Map<string, string>,
  alreadyMatchedDiscoveredIds: Set<string>,
): string | undefined {
  const family = extractImageFamilyToken(catalogSplitName);
  if (!family) return undefined;
  for (const [discoveredName, discoveredId] of discoveredBySplitName) {
    if (alreadyMatchedDiscoveredIds.has(discoveredId.toLowerCase())) {
      continue;
    }
    const discoveredFamily = extractImageFamilyToken(discoveredName);
    if (discoveredFamily && discoveredFamily === family) {
      return discoveredId;
    }
    // Also accept discovered names that start with the family token.
    if (
      discoveredName === family ||
      discoveredName.startsWith(`${family}.`) ||
      discoveredName.startsWith(`${family}-`)
    ) {
      return discoveredId;
    }
  }
  return undefined;
}

function extractImageFamilyToken(splitName: string): string | undefined {
  const lower = splitName.toLowerCase();
  // Prefer known image families over the raw first token (avoids matching "google").
  for (const family of KNOWN_IMAGE_FAMILIES) {
    if (lower === family || lower.startsWith(`${family}.`) || lower.startsWith(`${family}-`) || lower.startsWith(family)) {
      // Require the family to appear as a prefix-ish token, not a mid-string accident
      // for very short families already guarded by the list.
      if (lower.startsWith(family)) {
        return family;
      }
    }
  }
  return undefined;
}

const KNOWN_IMAGE_FAMILIES = [
  'flux',
  'seedream',
  'recraft',
  'gpt-image',
  'gptimage',
  'dall-e',
  'dalle',
  'stable-diffusion',
  'sdxl',
  'sd3',
  'imagen',
  'ideogram',
  'kolors',
  'cogview',
  'wanx',
  'qwen-image',
  'grok-imagine',
  'riverflow',
  'mai-image',
] as const;

/**
 * Tokens that strongly suggest an image-generation model id/label.
 * Deliberately broad for Chinese gateways (SiliconFlow, etc.).
 */
const IMAGE_MODEL_HINT_PATTERN =
  /(?:^|[^a-z0-9])(?:gpt-?image|dall-?e|dalle|flux|kolors|seedream|step-?image|recraft|stable-?diffusion|sdxl|sd-?3|midjourney|imagen|ideogram|cogview|wanx|qwen-?image|hunyuan-?image|playground|cascade|kandinsky|aura-?flow|riverflow|grok-?imagine-image|mai-?image|janus|bagel|image-gen|text2image|txt2img|t2i)(?:[^a-z0-9]|$)|(?:^|[^a-z0-9])(?:image)(?:[^a-z0-9]|$)/i;

function toStringMap(
  value: ReadonlyMap<string, string> | Record<string, string> | undefined,
): Map<string, string> {
  if (!value) return new Map();
  if (value instanceof Map) return new Map(value);
  return new Map(Object.entries(value));
}

function toStringArrayMap(
  value:
    | ReadonlyMap<string, readonly string[]>
    | Record<string, readonly string[]>
    | undefined,
): Map<string, readonly string[]> {
  if (!value) return new Map();
  if (value instanceof Map) return new Map(value);
  return new Map(Object.entries(value));
}


/**
 * 精选视频生成模型注册表条目（ADR 0043），按协议与模型 ID/别名映射默认异步 API 风格与创建任务路径（如 `sora-2` → `/videos`）。
 */
/**
 * Curated video-generation model registry entry (ADR 0043).
 * Keyed by provider protocol and exact model id / aliases.
 */
export type VideoGenerationRegistryEntry = {
  /** 可选协议过滤；省略表示适用于任意协议。 */
  /** Optional protocol filter; omit means any protocol. */
  protocol?: 'openai-compatible' | 'anthropic-compatible' | 'google-gemini' | 'google-vertex' | 'amazon-bedrock';
  /** 规范模型 ID。 */
  /** Canonical model id. */
  modelId: string;
  /** 不区分大小写的别名列表，用于匹配已发现或手动配置的模型 ID。 */
  /** Case-insensitive aliases matched against discovered / configured ids. */
  aliases?: readonly string[];
  /** 为 `true` 时允许按 `modelId-…` / `modelId.…` 前缀匹配衍生版本（如 `grok-imagine-video-1.5-preview`）。 */
  /** Match `modelId-…` / `modelId.…` variants (grok-imagine-video-1.5-preview). */
  prefix?: boolean;
  /** 设置页展示名称。 */
  /** Display label for settings. */
  label?: string;
  /** 视频设置表单默认选用的异步任务 API 风格。 */
  /** Preferred async API style for the Video settings form. */
  apiStyle: VideoGenerationApiStyle;
  /** 适配器默认的创建任务接口路径。 */
  /** Default create-task path for the adapter. */
  path?: string;
};

/** 精选图像生成模型注册表条目，记录接口风格、默认路径及是否同时保留在对话模型选择器中。 */
export type ImageGenerationRegistryEntry = {
  protocol?: 'openai-compatible' | 'anthropic-compatible' | 'google-gemini' | 'google-vertex' | 'amazon-bedrock';
  modelId: string;
  aliases?: readonly string[];
  prefix?: boolean;
  label?: string;
  apiStyle: ImageGenerationApiStyle;
  path?: string;
  /**
   * 为 `true` 时模型发现会同时附加 `chat` 标签使其保留在会话选择器中（如 Gemini 多模态生图）；
   * 纯辅助生图模型（DALL·E、FLUX、gpt-image）省略此项。
   */
  /**
   * When true, discovery also tags `chat` so the model stays in the session
   * picker. Omit for auxiliary-only image models (DALL·E, FLUX, gpt-image).
   */
  chatSurface?: boolean;
};

/** 精选视频生成模型注册表的发布版本号；精确/别名命中可自动打标 `video-generation`，启发式仅作建议。 */
/**
 * Versioned curated registry of known video-generation models.
 * Exact id / alias matches may auto-tag `video-generation`; heuristics only suggest.
 */
export const VIDEO_GENERATION_MODEL_REGISTRY_VERSION = '2026-08-10';

/** 已知视频生成模型及其异步任务协议的精选只读注册表。 */
export const VIDEO_GENERATION_MODEL_REGISTRY: readonly VideoGenerationRegistryEntry[] = [
  {
    protocol: 'openai-compatible',
    modelId: 'sora-2',
    aliases: ['sora-2-pro', 'sora-2-turbo', 'openai/sora-2'],
    label: 'Sora 2',
    apiStyle: 'openai-videos',
    path: '/videos',
  },
  {
    protocol: 'openai-compatible',
    modelId: 'sora',
    aliases: ['openai/sora'],
    label: 'Sora',
    apiStyle: 'openai-videos',
    path: '/videos',
  },
  {
    protocol: 'google-gemini',
    modelId: 'veo-3.0-generate-001',
    aliases: [
      'veo-3',
      'veo-3.0',
      'veo-2.0-generate-001',
      'veo-2',
      'models/veo-3.0-generate-001',
      'models/veo-2.0-generate-001',
    ],
    label: 'Google Veo',
    apiStyle: 'google-veo',
    path: '/models/{model}:predictLongRunning',
  },
  {
    modelId: 'gen4-turbo',
    aliases: ['runway-gen4', 'gen4', 'gen3a_turbo', 'gen3-turbo'],
    label: 'Runway Gen',
    apiStyle: 'runway-tasks',
    path: '/v1/text_to_video',
  },
  {
    modelId: 'ray-2',
    aliases: ['ray-flash-2', 'luma-ray-2', 'dream-machine'],
    label: 'Luma Ray',
    apiStyle: 'luma-generations',
    path: '/dream-machine/v1/generations/video',
  },
  {
    modelId: 'MiniMax-Hailuo-02',
    aliases: ['minimax-video', 'hailuo-02', 'T2V-01', 'I2V-01'],
    label: 'MiniMax Hailuo',
    apiStyle: 'minimax-tasks',
    path: '/v2/video_generation',
  },
  {
    modelId: 'grok-imagine-video',
    aliases: ['grok-imagine-video-lite', 'grok-imagine-video-1.5-preview', 'grok-imagine-video-1.5'],
    prefix: true,
    label: 'Grok Imagine Video',
    apiStyle: 'xgrok-videos',
    path: '/videos/generations',
  },
];

/** 精选图像生成模型注册表的发布版本号。 */
export const IMAGE_GENERATION_MODEL_REGISTRY_VERSION = '2026-08-19';

/**
 * 已知图像生成模型的接口风格注册表。
 * 通道协议不等于生图协议：同一混合中转网关下可能同时挂着 OpenAI images、Gemini 原生与 Imagen 接口。
 */
/**
 * Known image-generation wire formats. Channel protocol is not the image
 * protocol: a mixed CPA can host OpenAI images, Gemini native, and Imagen.
 */
export const IMAGE_GENERATION_MODEL_REGISTRY: readonly ImageGenerationRegistryEntry[] = [
  {
    modelId: 'grok-imagine-image',
    aliases: [
      'grok-imagine-image-lite',
      'grok-imagine-image-quality',
      'grok-imagine-image-quality-lite',
    ],
    prefix: true,
    label: 'Grok Imagine Image',
    apiStyle: 'openai',
    path: '/images/generations',
  },
  {
    modelId: 'gpt-image-1',
    aliases: ['gpt-image-1.5', 'gpt-image-2', 'gpt-image'],
    prefix: true,
    label: 'GPT Image',
    apiStyle: 'openai',
    path: '/images/generations',
  },
  {
    modelId: 'dall-e-3',
    aliases: ['dall-e-2', 'dalle-3', 'dalle3', 'dall-e'],
    prefix: true,
    label: 'DALL·E',
    apiStyle: 'openai',
    path: '/images/generations',
  },
  {
    modelId: 'imagen-3.0-generate-002',
    aliases: ['imagen-4.0-generate-001', 'imagen-3', 'imagen-4', 'imagen'],
    prefix: true,
    label: 'Imagen',
    apiStyle: 'imagen',
  },
  {
    modelId: 'gemini-2.5-flash-image',
    aliases: [
      'gemini-3.1-flash-image',
      'gemini-3-pro-image',
      'gemini-3.0-pro-image',
      'gemini-2.0-flash-preview-image-generation',
      'gemini-2.5-flash-image-preview',
    ],
    label: 'Gemini Image',
    apiStyle: 'gemini',
    chatSurface: true,
  },
  {
    modelId: 'FLUX.1-schnell',
    aliases: ['flux.1-schnell', 'flux.1-dev', 'flux.1-pro', 'flux'],
    label: 'FLUX',
    apiStyle: 'openai',
    path: '/images/generations',
  },
  {
    modelId: 'Qwen-Image',
    aliases: ['qwen-image', 'qwen-image-plus'],
    prefix: true,
    label: 'Qwen Image',
    apiStyle: 'openai',
    path: '/images/generations',
  },
  {
    modelId: 'Kolors',
    aliases: ['kolors'],
    label: 'Kolors',
    apiStyle: 'openai',
    path: '/images/generations',
  },
];

/** Tokens that strongly suggest video *generation* (not understanding/vision). */
const VIDEO_GENERATION_HINT_PATTERN =
  /(?:^|[^a-z0-9])(?:sora|veo[-_]?\d*|runway|gen[-_]?[34]|ray[-_]?\d*|hailuo|seedance|luma|dream-?machine|text2video|txt2vid|t2v|i2v|video-?gen(?:eration)?|kling|pika|lumaai|grok-?imagine-video)(?:[^a-z0-9]|$)/i;

/** Tokens that indicate video understanding / vision rather than generation. */
const VIDEO_UNDERSTANDING_HINT_PATTERN =
  /(?:^|[^a-z0-9])(?:video-?(?:understand|understanding|analysis|analyze|caption|qa|chat|llm)|multimodal-?video|vision-?video)(?:[^a-z0-9]|$)/i;

/** 视频生成注册表查询结果，包含命中条目及匹配方式（`exact` 精确、`alias` 别名、`prefix` 前缀）。 */
export type VideoGenerationLookupResult = {
  entry: VideoGenerationRegistryEntry;
  matchedId: string;
  matchKind: 'exact' | 'alias' | 'prefix';
};

/** 图像生成注册表查询结果，包含命中条目及匹配方式（`exact` 精确、`alias` 别名、`prefix` 前缀）。 */
export type ImageGenerationLookupResult = {
  entry: ImageGenerationRegistryEntry;
  matchedId: string;
  matchKind: 'exact' | 'alias' | 'prefix';
};

type GenerationRegistryEntry = {
  protocol?: 'openai-compatible' | 'anthropic-compatible' | 'google-gemini' | 'google-vertex' | 'amazon-bedrock';
  modelId: string;
  aliases?: readonly string[];
  prefix?: boolean;
};

function matchRegistryCandidate(
  modelId: string,
  candidate: string,
  entryModelId: string,
  allowPrefix: boolean,
): 'exact' | 'alias' | 'prefix' | undefined {
  const fullLower = modelId.toLowerCase();
  const splitLower = splitModelName(modelId).toLowerCase();
  const candidateLower = candidate.trim().toLowerCase();
  if (!candidateLower) return undefined;
  const candidateSplit = splitModelName(candidateLower).toLowerCase();
  if (
    fullLower === candidateLower ||
    splitLower === candidateLower ||
    fullLower === candidateSplit ||
    splitLower === candidateSplit
  ) {
    return candidateLower === entryModelId.toLowerCase() ? 'exact' : 'alias';
  }
  if (
    allowPrefix &&
    candidateLower.length >= 8 &&
    (fullLower.startsWith(`${candidateLower}-`) ||
      fullLower.startsWith(`${candidateLower}.`) ||
      splitLower.startsWith(`${candidateLower}-`) ||
      splitLower.startsWith(`${candidateLower}.`))
  ) {
    return 'prefix';
  }
  return undefined;
}

function lookupGenerationRegistry<T extends GenerationRegistryEntry>(
  registry: readonly T[],
  modelId: string,
  protocol?: 'openai-compatible' | 'anthropic-compatible' | 'google-gemini' | 'google-vertex' | 'amazon-bedrock',
): { entry: T; matchedId: string; matchKind: 'exact' | 'alias' | 'prefix' } | undefined {
  const trimmed = modelId.trim();
  if (!trimmed) return undefined;
  let loose:
    | { entry: T; matchedId: string; matchKind: 'exact' | 'alias' | 'prefix' }
    | undefined;
  for (const entry of registry) {
    const protocolMismatch = Boolean(entry.protocol && protocol && entry.protocol !== protocol);
    const candidates = [entry.modelId, ...(entry.aliases ?? [])];
    for (const candidate of candidates) {
      const kind = matchRegistryCandidate(
        trimmed,
        candidate,
        entry.modelId,
        entry.prefix === true,
      );
      if (!kind) continue;
      const hit = { entry, matchedId: trimmed, matchKind: kind };
      if (!protocolMismatch) return hit;
      loose ??= hit;
      break;
    }
  }
  return loose;
}

/**
 * 按协议与模型 ID 查询精选视频生成注册表（不区分大小写，支持完整 ID、`/` 后片段、别名与前缀）。
 * 同协议命中优先；混合网关下允许回退到跨协议的模型 ID 命中，确保 Sora/Grok 保持正确接口格式。
 */
/**
 * Look up a curated video-generation registry entry by protocol + model id.
 * Matching is case-insensitive on full id, split name after `/`, and aliases.
 * A protocol filter prefers the same-channel row; mixed gateways still fall
 * back to the model-id match so Sora/Grok keep their working wire format.
 */
export function lookupVideoGenerationRegistry(
  modelId: string,
  protocol?: 'openai-compatible' | 'anthropic-compatible' | 'google-gemini' | 'google-vertex' | 'amazon-bedrock',
): VideoGenerationLookupResult | undefined {
  return lookupGenerationRegistry(VIDEO_GENERATION_MODEL_REGISTRY, modelId, protocol);
}

/** 按模型 ID（如 `gemini-2.5-flash-image`、`gpt-image-1`）查询对应的图像生成接口配置。 */
/** Look up the working image wire format by model id, not channel protocol. */
export function lookupImageGenerationRegistry(
  modelId: string,
  protocol?: 'openai-compatible' | 'anthropic-compatible' | 'google-gemini' | 'google-vertex' | 'amazon-bedrock',
): ImageGenerationLookupResult | undefined {
  return lookupGenerationRegistry(IMAGE_GENERATION_MODEL_REGISTRY, modelId, protocol);
}

/**
 * 启发式判断模型是否为视频**生成**模型（如 `sora-2`、`veo-3`、`kling`，ADR 0043）。
 * 刻意排除裸 `"video"` 及视频理解/视觉分析关键词，避免把多模态视频理解模型误标为视频生成模型。
 */
/**
 * Heuristic: does this model look like a video-*generation* model?
 * Deliberately excludes bare "video" so vision/understanding models are not
 * silently tagged (ADR 0043).
 */
export function isLikelyVideoGenerationModel(
  modelId: string,
  label?: string,
  capabilities?: readonly string[],
): boolean {
  if (capabilities?.includes('video-generation')) {
    return true;
  }
  const haystack = `${modelId} ${label ?? ''}`.toLowerCase();
  if (VIDEO_UNDERSTANDING_HINT_PATTERN.test(haystack)) {
    return false;
  }
  return VIDEO_GENERATION_HINT_PATTERN.test(haystack);
}

const REALTIME_AUDIO_HINT_PATTERN = /\brealtime\b|grok-voice|speech-to-speech|voice-agent/i;
const REALTIME_AUDIO_EXCLUDE_PATTERN = /\b(whisper|grok-stt|speech-to-text|asr)\b/i;

/**
 * 启发式判断模型是否为实时语音对话（如 `gpt-realtime`、`grok-voice`）模型。
 * 排除纯语音识别（`whisper`、`grok-stt`、`asr`）模型，普通对话音频预览模型也不归入实时语音。
 */
/**
 * Heuristic: OpenAI-Realtime / speech-to-speech voice models.
 * ASR-only ids (whisper, grok-stt) stay out; chat audio-preview is not Live.
 */
export function isLikelyRealtimeAudioModel(
  modelId: string,
  label?: string,
  capabilities?: readonly string[],
): boolean {
  if (capabilities?.includes('realtime-audio')) {
    return true;
  }
  const haystack = `${modelId} ${label ?? ''}`.toLowerCase();
  if (REALTIME_AUDIO_EXCLUDE_PATTERN.test(haystack)) {
    return false;
  }
  return REALTIME_AUDIO_HINT_PATTERN.test(haystack);
}
