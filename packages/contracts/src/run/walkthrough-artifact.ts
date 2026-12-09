/**
 * Walkthrough 交付报告制品（WalkthroughArtifact）类型（规范 §7.1）及 IPC 响应结构（§8.2）。
 *
 * 每份报告绑定到单条最终 Assistant 消息（`sessionId + messageId`）并以 Markdown 保存。
 * `markdown` 属于不可信的模型输出，前端必须按不可信 Markdown 渲染，严禁执行内嵌 HTML 或脚本。
 */
/**
 * Walkthrough Artifact contract (spec §7.1) and IPC response data shapes (§8.2).
 *
 * An Artifact is bound to a single final Assistant message (`sessionId + messageId`)
 * and persisted as Markdown. It is untrusted output: renderers must treat the
 * `markdown` field as untrusted Markdown and never execute embedded HTML/scripts.
 */

import type { ModelRef } from '../host/host.js';
import type { WalkthroughMode } from './walkthrough.js';

/** Walkthrough 报告生成状态：`generating` 生成中、`ready` 已完成、`error` 生成失败。 */
export type WalkthroughGenerationStatus = 'generating' | 'ready' | 'error';

/** Walkthrough 生成与取消命令可能返回的错误码（如 `model-not-configured`、`provider-timeout`、`cancelled`）。 */
export type WalkthroughErrorCode =
  | 'disabled'
  | 'not-eligible'
  | 'session-not-found'
  | 'message-not-found'
  | 'model-unavailable'
  | 'provider-not-found'
  | 'model-not-configured'
  | 'missing-credentials'
  | 'unsupported-provider'
  | 'provider-request-failed'
  | 'provider-timeout'
  | 'empty-output'
  | 'invalid-config'
  | 'cancelled';

/** Walkthrough 生成失败时的错误信息，仅包含可安全展示给用户的脱敏文案。 */
export type WalkthroughError = {
  code: WalkthroughErrorCode;
  /** 面向用户的安全错误提示，严禁包含 API Key 或服务商原始响应体。 */
  /** Safe, user-facing message. Must not contain credentials or raw provider body. */
  message: string;
};

type WalkthroughArtifactBase = {
  version: 1;
  id: string;
  sessionId: string;
  messageId: string;
  runId?: string;
  planId?: string;
  mode: WalkthroughMode;
  model?: ModelRef;
  /** 证据摘要的哈希值，用于去重和判断源内容是否变化；不在此保存原始提示词证据。 */
  /** Hash of the bounded evidence source; never store raw prompt evidence here. */
  sourceHash: string;
  createdAt: string;
  updatedAt: string;
};

/**
 * 面向用户的交付报告制品（按 `status` 区分三种形态）：
 * - `generating`：异步生成中，携带 `generationId`；
 * - `ready`：已生成可用，包含不可信 `markdown` 正文且必填实际使用的 `model`；
 * - `error`：生成失败，携带脱敏后的 `WalkthroughError`。
 */
export type WalkthroughArtifact =
  | (WalkthroughArtifactBase & {
      status: 'generating';
      generationId: string;
    })
  | (WalkthroughArtifactBase & {
      status: 'ready';
      markdown: string;
      truncated?: boolean;
      generatedAt: string;
      // `model` is required on `ready` artifacts (spec §7.1). The base declares
      // `model?: ModelRef`; intersecting with `model: ModelRef` narrows it to
      // required for this variant only.
      model: ModelRef;
    })
  | (WalkthroughArtifactBase & {
      status: 'error';
      error: WalkthroughError;
      generatedAt: string;
    });

/* ------------------------------------------------------------------ */
/* IPC response data shapes (spec §8.2).                              */
/* These are the `HostResponse.data` payloads for walkthrough commands. */
/* ------------------------------------------------------------------ */

/** `walkthrough/list` 命令的返回数据，列出指定会话下的全部 Walkthrough 报告。 */
/** `walkthrough/list` response data. */
export type WalkthroughListData = {
  sessionId: string;
  artifacts: WalkthroughArtifact[];
};

/**
 * `walkthrough/generate` 命令的返回数据：
 * 异步触发生成时返回 `status: 'generating'`；若已有最新的同源报告则直接返回 `status: 'ready'` 及报告内容。
 */
/** `walkthrough/generate` response data. */
export type WalkthroughGenerateData =
  | {
      sessionId: string;
      messageId: string;
      generationId: string;
      status: 'generating';
    }
  | {
      sessionId: string;
      messageId: string;
      generationId?: string;
      status: 'ready';
      artifact: WalkthroughArtifact;
    };

/** `walkthrough/cancel` 命令的返回数据，确认已取消对应消息的报告生成任务。 */
/** `walkthrough/cancel` response data. */
export type WalkthroughCancelData = {
  sessionId: string;
  messageId: string;
  generationId?: string;
  status: 'cancelled';
};
