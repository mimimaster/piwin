/**
 * @module configured-chat-models
 * 提供给远程客户端（Desktop/CLI/Mobile）的无密钥对话模型列表生成与解析工具。
 * 输出结果绝不包含 `apiKey*`、`baseUrl`、`headers` 或宿主机本地路径。
 */
/**
 * Secret-free chat model list for remote shells.
 * Never include apiKey*, baseUrl, headers, or Host paths.
 */
import type {
  ModelCapability,
  ModelInputModality,
  ModelProviderConfig,
  PiwinConfig,
} from '../config/config.js';
import { isModelEnabled, isProviderEnabled, modelSupportsCapability } from '../config/config.js';
import { isThinkingLevel, type ThinkingLevel } from '../host/host.js';
import type { ConfiguredChatModelGroup, ModelSource } from './subscription-oauth.js';

/** 脱敏后的单个可用对话模型项，供模型选择器与远程客户端展示名称、能力及上下文窗口限制。 */
export type ConfiguredChatModel = {
  /** 所属提供商 ID。 */
  providerId: string;
  /** 提供商展示名称（如 `"Claude"`），让无权调用 `config/get` 的远程客户端直接渲染“提供商 / 模型”标签。 */
  /**
   * Provider display name (config `providers[].name`). Lets a shell label a
   * model row with "Claude / Sonnet" instead of the raw providerId without
   * needing `config/get` (remote shells cannot read it).
   */
  providerName?: string;
  /** 渠道协议（订阅来源模型不透出协议细节）。 */
  protocol?: ModelProviderConfig['protocol'];
  /** 模型唯一 ID。 */
  modelId: string;
  /** 模型展示标签。 */
  label?: string;
  /** 默认思考强度档位。 */
  thinkingLevel?: ThinkingLevel;
  /** 模型支持的思考强度档位列表。 */
  thinkingLevels?: readonly ThinkingLevel[];
  /** 是否支持推理/思考模式。 */
  reasoning?: boolean;
  /** 支持的输入模态列表（文本/图像）。 */
  input?: readonly ModelInputModality[];
  /** 模型能力标签列表。 */
  capabilities?: readonly ModelCapability[];
  /** 上下文窗口上限（正整数 token 数）。 */
  contextWindow?: number;
  /** 最大输出 token 上限（正整数）。 */
  maxOutputTokens?: number;
  /** 模型来源分类（`channel` / `subscription` / `extension`）。 */
  source?: ModelSource;
  /** 模型分组标识（与 `source` 一致，如 `subscription`、`channel`，供界面分组显示）。 */
  group?: ConfiguredChatModelGroup;
};

/** `models/configured` 接口返回的无密钥对话模型列表及全局默认模型设置。 */
export type ConfiguredChatModelsData = {
  /** 全局默认提供商 ID。 */
  defaultProviderId?: string;
  /** 全局默认模型 ID。 */
  defaultModelId?: string;
  /** 过滤并脱敏后的可用对话模型列表。 */
  models: ConfiguredChatModel[];
};

/**
 * 从宿主配置中提取无密钥的可用对话模型列表 {@link ConfiguredChatModelsData}。
 * 自动跳过已禁用的提供商/模型及不支持 `chat` 的模型；若模型配置了 `thinkingLevels` 但未指定默认 `thinkingLevel`，优先取 `'medium'` 或首项。
 */
export function projectConfiguredChatModels(
  config: Pick<PiwinConfig, 'providers' | 'defaultProviderId' | 'defaultModelId'>,
): ConfiguredChatModelsData {
  const models: ConfiguredChatModel[] = [];
  for (const provider of config.providers) {
    if (!isProviderEnabled(provider)) {
      continue;
    }
    for (const model of provider.models) {
      if (!isModelEnabled(model) || !modelSupportsCapability(model, 'chat')) {
        continue;
      }
      const source = provider.source === 'subscription' ? 'subscription' : provider.source === 'extension' ? 'extension' : 'channel';
      const entry: ConfiguredChatModel = {
        providerId: provider.id,
        modelId: model.id,
        source,
        group: source,
      };
      const providerName = provider.name?.trim();
      if (providerName) {
        entry.providerName = providerName;
      }
      if (source !== 'subscription') {
        entry.protocol = provider.protocol;
      }
      if (typeof model.label === 'string' && model.label.trim().length > 0) {
        entry.label = model.label;
      }
      if (model.thinkingLevel !== undefined) {
        entry.thinkingLevel = model.thinkingLevel;
      } else if (model.thinkingLevels !== undefined && model.thinkingLevels.length > 0) {
        const defaultLevel = model.thinkingLevels.includes('medium')
          ? 'medium'
          : model.thinkingLevels[0];
        if (defaultLevel !== undefined) {
          entry.thinkingLevel = defaultLevel;
        }
      }
      if (model.thinkingLevels !== undefined && model.thinkingLevels.length > 0) {
        entry.thinkingLevels = model.thinkingLevels;
      }
      if (typeof model.reasoning === 'boolean') {
        entry.reasoning = model.reasoning;
      }
      if (model.input !== undefined && model.input.length > 0) {
        entry.input = model.input;
      }
      if (model.capabilities !== undefined && model.capabilities.length > 0) {
        entry.capabilities = model.capabilities;
      }
      assignPositiveInteger(entry, 'contextWindow', model.contextWindow);
      assignPositiveInteger(entry, 'maxOutputTokens', model.maxOutputTokens);
      models.push(entry);
    }
  }

  const data: ConfiguredChatModelsData = { models };
  if (typeof config.defaultProviderId === 'string' && config.defaultProviderId.length > 0) {
    data.defaultProviderId = config.defaultProviderId;
  }
  if (typeof config.defaultModelId === 'string' && config.defaultModelId.length > 0) {
    data.defaultModelId = config.defaultModelId;
  }
  return data;
}

/**
 * 校验并解析 `models/configured` 返回的未知数据为 {@link ConfiguredChatModelsData}。
 * 跳过格式不合法的模型项，只保留模型标识与非敏感参数（如上下文窗口、最大输出 token）。
 */
/**
 * Parse the secret-free `models/configured` payload.
 * Copies chat identity plus non-secret model limits (context window / max output).
 */
export function readConfiguredChatModelsData(data: unknown): ConfiguredChatModelsData {
  const record = isRecord(data) ? data : undefined;
  const models: ConfiguredChatModel[] = [];
  const rawModels = record?.models;
  if (Array.isArray(rawModels)) {
    for (const item of rawModels) {
      const model = readConfiguredChatModel(item);
      if (model) {
        models.push(model);
      }
    }
  }
  const next: ConfiguredChatModelsData = { models };
  if (typeof record?.defaultProviderId === 'string' && record.defaultProviderId.length > 0) {
    next.defaultProviderId = record.defaultProviderId;
  }
  if (typeof record?.defaultModelId === 'string' && record.defaultModelId.length > 0) {
    next.defaultModelId = record.defaultModelId;
  }
  return next;
}

/**
 * 校验并解析单条未知对象为 {@link ConfiguredChatModel}。
 * 要求 `providerId`/`modelId` 为字符串，且来源属于受支持的渠道协议、`subscription` 或 `extension` 之一；不合法时返回 `undefined`。
 */
export function readConfiguredChatModel(item: unknown): ConfiguredChatModel | undefined {
  if (!isRecord(item) || typeof item.providerId !== 'string' || typeof item.modelId !== 'string') {
    return undefined;
  }
  const protocol = item.protocol;
  const isChannelProtocol =
    protocol === 'openai-compatible' ||
    protocol === 'anthropic-compatible' ||
    protocol === 'google-gemini' ||
    protocol === 'google-vertex' ||
    protocol === 'amazon-bedrock';
  const isSubscription = item.source === 'subscription';
  const isExtension = item.source === 'extension';
  if (!isChannelProtocol && !isSubscription && !isExtension) {
    return undefined;
  }
  const model: ConfiguredChatModel = {
    providerId: item.providerId,
    modelId: item.modelId,
    source: isSubscription ? 'subscription' : isExtension ? 'extension' : 'channel',
    group: isSubscription ? 'subscription' : isExtension ? 'extension' : 'channel',
  };
  if (typeof item.providerName === 'string' && item.providerName.trim().length > 0) {
    model.providerName = item.providerName.trim();
  }
  if (isChannelProtocol) {
    model.protocol = protocol;
  }
  if (typeof item.label === 'string' && item.label.trim().length > 0) {
    model.label = item.label;
  }
  if (isThinkingLevel(item.thinkingLevel)) {
    model.thinkingLevel = item.thinkingLevel;
  }
  if (Array.isArray(item.thinkingLevels)) {
    const thinkingLevels = item.thinkingLevels.filter(isThinkingLevel);
    if (thinkingLevels.length > 0) {
      model.thinkingLevels = thinkingLevels;
    }
  }
  if (typeof item.reasoning === 'boolean') {
    model.reasoning = item.reasoning;
  }
  if (Array.isArray(item.input)) {
    const input = item.input.filter(
      (m): m is ModelInputModality => m === 'text' || m === 'image',
    );
    if (input.length > 0) {
      model.input = input;
    }
  }
  if (Array.isArray(item.capabilities)) {
    const capabilities = item.capabilities.filter(
      (c): c is ModelCapability =>
        c === 'chat' ||
        c === 'image-generation' ||
        c === 'video-generation' ||
        c === 'speech-to-text' ||
        c === 'text-to-speech' ||
        c === 'realtime-audio' ||
        c === 'native-web-search',
    );
    if (capabilities.length > 0) {
      model.capabilities = capabilities;
    }
  }
  assignPositiveInteger(model, 'contextWindow', item.contextWindow);
  assignPositiveInteger(model, 'maxOutputTokens', item.maxOutputTokens);
  return model;
}

function assignPositiveInteger(
  target: ConfiguredChatModel,
  key: 'contextWindow' | 'maxOutputTokens',
  value: unknown,
): void {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    target[key] = value;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
