/**
 * 单模型自定义请求体配置、校验与深合并工具（ADR 0095）。
 *
 * 允许为单个模型附加 JSON 对象（如 OpenRouter 路由策略 `{"provider":{"order":["anthropic"]}}` 或采样参数 `{"temperature":0.2}`），
 * 由 Host 在每次发包前深合并到 Pi 构造的供应商请求体中。Desktop 配置表单与 Host 请求整形共用本模块的校验与合并规则。
 */
/**
 * Per-model custom request body (ADR 0095).
 *
 * A model may carry a JSON object that Host deep-merges into every request
 * body Pi builds for it — e.g. OpenRouter provider routing
 * (`{"provider":{"order":["anthropic"],"allow_fallbacks":false}}`) or sampling
 * parameters. This module is the only place that defines the merge rule and
 * the guard rails; Desktop validation and Host request shaping both use it.
 */
import type { ModelConfigEntry, ModelProviderConfig } from '../config/config.js';
import { isSubscriptionProvider } from './subscription-oauth.js';

/** 自定义请求体内允许出现的合法 JSON 值类型（递归定义）。 */
/** JSON value accepted inside a custom request body. */
export type RequestBodyJsonValue =
  | string
  | number
  | boolean
  | null
  | RequestBodyJsonValue[]
  | { [key: string]: RequestBodyJsonValue };

/** 模型自定义请求体对象（如 `{"temperature": 0.2}`），发送前会深合并到供应商请求体中。 */
/** A custom request body: a JSON object merged into the provider payload. */
export type ModelRequestBody = { [key: string]: RequestBodyJsonValue };

/**
 * 禁止在自定义请求体中覆写的顶层保留字段（如 `model`、`messages`、`tools`、`stream`）。
 * 这些字段由 piwin 生成并控制对话内容、工具列表与流式传输，覆写会破坏正常请求。
 */
/**
 * Top-level fields piwin generates on every wire (OpenAI Chat/Responses,
 * Anthropic Messages, Gemini, Bedrock Converse). Overriding them would replace
 * the conversation, the tool list or the streaming contract, so they are
 * rejected rather than merged.
 */
export const RESERVED_REQUEST_BODY_KEYS: readonly string[] = [
  'model',
  'modelId',
  'messages',
  'input',
  'instructions',
  'contents',
  'system',
  'tools',
  'stream',
];

/** 自定义请求体序列化后的最大允许字节数（16 KiB），用于约束其仅作为配置而非正文内容。 */
/** Serialized size ceiling; a body is configuration, not content. */
export const MAX_REQUEST_BODY_BYTES = 16 * 1024;
/** 自定义请求体允许的最大 JSON 嵌套深度（根对象计为第 1 层）。 */
/** Nesting ceiling (the root object is depth 1). */
export const MAX_REQUEST_BODY_DEPTH = 8;

/** 自定义请求体校验失败时的结构化错误项，便于 UI 本地化展示与 Host 诊断汇报。 */
export type RequestBodyIssue =
  | { code: 'not-object' }
  | { code: 'not-json'; path: string }
  | { code: 'reserved-key'; key: string }
  | { code: 'too-large'; limitBytes: number }
  | { code: 'too-deep'; limitDepth: number };

/**
 * 校验解析后的自定义请求体是否合法（必须为纯对象、不含保留顶层键、所有值可 JSON 化且未超出深度与字节上限）；
 * 返回空数组表示校验通过。
 */
/** Validate a parsed custom request body; empty list = acceptable. */
export function validateModelRequestBody(value: unknown): RequestBodyIssue[] {
  if (!isPlainObject(value)) return [{ code: 'not-object' }];
  const issues: RequestBodyIssue[] = [];
  for (const key of Object.keys(value)) {
    if (RESERVED_REQUEST_BODY_KEYS.includes(key)) {
      issues.push({ code: 'reserved-key', key });
    }
  }
  const shapeIssue = findNonJsonValue(value, '', 1);
  if (shapeIssue) {
    issues.push(shapeIssue);
    return issues;
  }
  if (new TextEncoder().encode(JSON.stringify(value)).length > MAX_REQUEST_BODY_BYTES) {
    issues.push({ code: 'too-large', limitBytes: MAX_REQUEST_BODY_BYTES });
  }
  return issues;
}

/** 将结构化校验错误 {@link RequestBodyIssue} 格式化为英文诊断文本，供 Host 日志与报告使用。 */
/** English description for Host-side validation reports. */
export function describeRequestBodyIssue(issue: RequestBodyIssue): string {
  switch (issue.code) {
    case 'not-object':
      return 'request body must be a JSON object';
    case 'not-json':
      return `request body value at "${issue.path}" is not JSON`;
    case 'reserved-key':
      return `request body cannot override "${issue.key}"; piwin generates it`;
    case 'too-large':
      return `request body exceeds ${issue.limitBytes} bytes`;
    case 'too-deep':
      return `request body nests deeper than ${issue.limitDepth} levels`;
  }
}

/**
 * 解析指定供应商下某模型最终应生效的自定义请求体。
 * 当未配置、为空对象、校验不通过，或供应商为订阅制渠道（线格式由订阅传输层独占）时返回 `undefined`。
 */
/**
 * The custom body that applies to `model` on `provider`. Undefined when none
 * is set, when it is empty or invalid, or on subscriptions (their wire is
 * owned by the subscription transport).
 */
export function resolveModelRequestBody(
  provider: Pick<ModelProviderConfig, 'source'>,
  model: Pick<ModelConfigEntry, 'extraBody'> | undefined,
): ModelRequestBody | undefined {
  const body = model?.extraBody;
  if (!body || isSubscriptionProvider(provider)) return undefined;
  if (Object.keys(body).length === 0) return undefined;
  return validateModelRequestBody(body).length === 0 ? body : undefined;
}

/**
 * 将自定义请求体 `extra` 深合并到供应商原始请求体 `payload` 中（不修改原对象）。
 * 规则：纯对象按键递归合并；数组与基本类型直接替换；值为 `null` 时删除对应键（如 `{"top_p": null}` 会删掉 `top_p`）；
 * 顶层保留键始终跳过。
 */
/**
 * Deep-merge `extra` into a provider payload. Objects merge key by key;
 * arrays and scalars replace; a `null` value deletes the key. Reserved
 * top-level keys are never touched. The payload is not mutated.
 */
export function mergeModelRequestBody(payload: unknown, extra: ModelRequestBody | undefined): unknown {
  if (!extra || !isPlainObject(payload)) return payload;
  const merged: Record<string, unknown> = { ...payload };
  for (const [key, value] of Object.entries(extra)) {
    if (RESERVED_REQUEST_BODY_KEYS.includes(key)) continue;
    mergeEntry(merged, key, value);
  }
  return merged;
}

function mergeEntry(target: Record<string, unknown>, key: string, value: RequestBodyJsonValue): void {
  if (value === null) {
    delete target[key];
    return;
  }
  if (isPlainObject(value)) {
    const current = target[key];
    const next: Record<string, unknown> = isPlainObject(current) ? { ...current } : {};
    for (const [childKey, childValue] of Object.entries(value)) {
      mergeEntry(next, childKey, childValue);
    }
    target[key] = next;
    return;
  }
  target[key] = value;
}

function findNonJsonValue(value: unknown, path: string, depth: number): RequestBodyIssue | undefined {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return undefined;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? undefined : { code: 'not-json', path: path || '$' };
  }
  if (Array.isArray(value) || isPlainObject(value)) {
    if (depth > MAX_REQUEST_BODY_DEPTH) return { code: 'too-deep', limitDepth: MAX_REQUEST_BODY_DEPTH };
    const entries: Array<[string, unknown]> = Array.isArray(value)
      ? value.map((item, index) => [`${path}[${index}]`, item])
      : Object.entries(value).map(([key, item]) => [path ? `${path}.${key}` : key, item]);
    for (const [childPath, child] of entries) {
      const issue = findNonJsonValue(child, childPath, depth + 1);
      if (issue) return issue;
    }
    return undefined;
  }
  return { code: 'not-json', path: path || '$' };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
