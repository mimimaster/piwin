/**
 * 回合结束后的回复改写配置与判定函数（spec: reply-writer）。
 * 供 Host 在主会话产出草稿后，决定是否交由指定的写手模型做二次润色或翻译（如将英文技术草稿改写为流畅中文）。
 *
 * Post-turn reply rewrite (spec: reply-writer).
 * Pure types and helpers — no runtime deps on other `@piwin/*` packages.
 */

import type { ModelRef } from '../host/host.js';

/** 回复改写目标语言：`zh-CN` 固定中文、`en` 固定英文、`follow-user` 跟随用户输入语言。 */
export type ReplyWriterLanguage = 'zh-CN' | 'en' | 'follow-user';

/** 支持的回复改写目标语言常量列表（`zh-CN`、`en`、`follow-user`）。 */
export const REPLY_WRITER_LANGUAGES = ['zh-CN', 'en', 'follow-user'] as const;

/** 回复改写调用的默认超时时间（毫秒，60 秒）。 */
export const DEFAULT_REPLY_WRITER_TIMEOUT_MS = 60_000;

/** 回复改写功能配置。 */
export type ReplyWriterConfig = {
  /** 是否启用改写，默认 false；配置缺失时按关闭处理。Default false. Missing config is treated as disabled. */
  enabled: boolean;
  /** 用于改写的模型引用；缺失或无效时跳过改写。Writer model. Invalid or missing refs skip the rewrite. */
  model?: ModelRef;
  /** 目标改写语言，默认 `zh-CN`。Default `zh-CN`. */
  language?: ReplyWriterLanguage;
  /** 自定义覆盖改写阶段使用的系统提示词。Override system prompt for the rewrite call. */
  systemPrompt?: string;
  /** 单次改写请求的超时上限（毫秒），默认 60_000。Default 60_000. */
  timeoutMs?: number;
};

/**
 * 记录在已改写助手消息上的来源信息（改写所用模型、目标语言及原始草稿文本），便于界面展示与审计回溯。
 * Attribution stored on the rewritten assistant transcript row.
 */
export type ReplyWriterAttribution = {
  /** 执行改写的模型引用。 */
  model: ModelRef;
  /** 本次改写采用的目标语言策略。 */
  language: ReplyWriterLanguage;
  /** 原始执行模型产出的草稿正文，保留以便审计和回溯。Worker draft kept so the rewrite is auditable. */
  sourceText: string;
};

/** 返回默认关闭、语言为 `zh-CN` 的回复改写配置。 */
export function createDefaultReplyWriterConfig(): ReplyWriterConfig {
  return { enabled: false, language: 'zh-CN' };
}

/** 校验输入是否为合法的改写目标语言（`zh-CN`、`en` 或 `follow-user`）。 */
export function isReplyWriterLanguage(value: unknown): value is ReplyWriterLanguage {
  return value === 'zh-CN' || value === 'en' || value === 'follow-user';
}

/** 比较两个模型引用是否指向同一 provider 与 modelId；任一缺省返回 false。 */
export function replyWriterModelsEqual(left?: ModelRef, right?: ModelRef): boolean {
  if (!left || !right) return false;
  return left.providerId === right.providerId && left.modelId === right.modelId;
}

/**
 * 判断本回合是否需要触发回复改写。
 * 以下情况直接跳过：未开启或未选定写手模型、非主会话（`subagent`/`side-chat`）、
 * 回复正文为空白、或写手模型与当前执行模型完全相同。
 */
export function shouldRewriteReply(params: {
  config: ReplyWriterConfig | undefined;
  assistantText: string;
  workerModel?: ModelRef;
  sessionKind?: 'main' | 'subagent' | 'side-chat';
}): boolean {
  const config = params.config;
  if (!config?.enabled || !config.model) return false;
  if (params.sessionKind === 'subagent' || params.sessionKind === 'side-chat') return false;
  if (params.assistantText.trim().length === 0) return false;
  if (replyWriterModelsEqual(config.model, params.workerModel)) return false;
  return true;
}
