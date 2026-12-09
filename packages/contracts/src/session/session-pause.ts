/**
 * 会话暂停（Pause）、续跑检查点（Checkpoint）与无输出撤回（Retract）数据结构。
 *
 * 用于在 Host 与客户端（Desktop/CLI）之间描述：
 * - 回合被中断后保存的续跑检查点（如记录暂停位置和中断的子代理）；
 * - 暂停/续跑控制命令的响应；
 * - 模型尚未输出任何内容时，将刚发送的提示词和附件退回输入框。
 */

import type { MediaAttachmentRef } from '../host/host.js';
import type { PromptContextRef } from './side-chat.js';
import type { SessionTranscriptMessage } from './session-transcript.js';

const PAUSE_CONTINUE_UTTERANCES = new Set([
  '继续',
  '接着',
  '接着做',
  '往下',
  '往下做',
  'continue',
  'keep going',
  'resume',
  'go on',
]);

/**
 * 判断用户输入是否在表达“继续上一个已暂停回合”（如「继续」「接着做」「continue」「resume」或空文本），而非发起新问题。
 * 会先去除首尾空白与末尾标点再做中英文匹配；Desktop 端在纯文本无附件时据此触发检查点续跑。
 *
 * True when the user is asking to continue a paused turn, not start a new one.
 * Desktop maps these (text-only, no attachments) to checkpoint resume.
 */
export function isPauseContinueUtterance(text: string): boolean {
  const normalized = text
    .trim()
    .toLowerCase()
    .replace(/[!！。.?？~～]+$/g, '')
    .trim();
  return normalized.length === 0 || PAUSE_CONTINUE_UTTERANCES.has(normalized);
}

/**
 * 续跑时必须沿用的单次发送回合策略。
 * 续跑延续的是被暂停的同一回合，因此必须保留原回合的编排方案，
 * 且绝不能把原本 `disabled` 的委派模式放宽回 `auto`。
 *
 * Per-send turn choices a resume must carry over. A resume continues the same
 * turn, so it keeps the paused run's scheme instead of the composer's current
 * pick, and must never widen a `disabled` delegation back to `auto`.
 */
export type SessionPauseTurnPolicy = {
  /** 原回合选定的编排方案 ID。 */
  orchestrationSchemeId?: string;
  /** 原回合的子代理委派策略，续跑时保持不变或更严格。 */
  delegationMode?: 'auto' | 'disabled';
};

/**
 * 持久化、不含密钥的暂停检查点，用于续跑被用户中断的会话回合。
 *
 * Durable, non-secret checkpoint used to continue an interrupted session turn.
 */
export type SessionPauseCheckpoint = {
  checkpointId: string;
  sessionId: string;
  /** 被暂停的原始运行 ID。 */
  sourceRunId: string;
  /** 暂停发生时所属的运行时实例 ID。 */
  runtimeGenerationId?: string;
  createdAt: string;
  /** 触发该回合的用户消息 ID。 */
  sourceUserMessageId?: string;
  /** 暂停前已落盘的最后一条助手消息 ID（若有）。 */
  lastAssistantMessageId?: string;
  /** 暂停时的 transcript 版本号，用于校验检查点是否已过时。 */
  transcriptRevision: number;
  /**
   * 请求暂停时仍在运行中的子代理批次运行 ID 列表。
   * 暂停会取消这些子代理运行，但保留其工作树（worktree）与部分结果。
   *
   * Subagent batch runs that were still running when the pause was requested.
   * Pausing cancels them; their worktrees and partial results stay retained.
   */
  interruptedSubagentRunIds?: string[];
  /**
   * 被暂停回合的策略选择；旧版本 Host 生成的检查点可能缺失该字段。
   *
   * Turn choices of the paused run; absent on checkpoints from older Hosts.
   */
  turnPolicy?: SessionPauseTurnPolicy;
  /** 检查点状态：`active` 可续跑、`consumed` 已被续跑使用、`cleared` 已被清除。 */
  status: 'active' | 'consumed' | 'cleared';
  consumedAt?: string;
};

/**
 * Host 创建暂停检查点时的输入结构（省略由存储层管理的状态字段，`checkpointId` 可选）。
 *
 * Fields supplied by Host when creating a checkpoint.
 */
export type SessionPauseCheckpointInput = Omit<
  SessionPauseCheckpoint,
  'checkpointId' | 'status' | 'consumedAt'
> & {
  checkpointId?: string;
};

/**
 * 暂停控制命令的即时确认响应，标明当前处于正在暂停还是已暂停状态，以及未触发实际中断的原因。
 *
 * Immediate acknowledgement for a pause control command.
 */
export type SessionPauseAcceptedData = {
  sessionId: string;
  runId?: string;
  state: 'pausing' | 'paused';
  checkpointId?: string;
  /** 当未能直接暂停目标运行时的诊断原因（无活跃运行、runId 不匹配或仍有活跃子任务）。 */
  reason?: 'no-active-run' | 'run-mismatch' | 'active-descendants';
};

/**
 * 基于暂停检查点发起续跑命令后的即时确认响应。
 *
 * Immediate acknowledgement for a resume control command.
 */
export type SessionResumeRunAcceptedData = {
  sessionId: string;
  runId: string;
  checkpointId: string;
  acceptedAt: string;
};

/**
 * 在模型尚未产生任何输出前，用户停止并撤回的提示词（如刚发送就点停止，还原回输入框继续编辑）。
 * 客户端收到后应将其文本、附件与上下文引用放回输入框。
 *
 * A prompt taken back after the user stopped it before the model produced
 * anything (Cursor-style). Clients put it back into their composer.
 */
export type SessionRetractedPrompt = {
  userMessageId: string;
  text: string;
  attachments?: MediaAttachmentRef[];
  contextRefs?: PromptContextRef[];
};

/**
 * `session/retract-paused-prompt` 命令的成功返回结果：
 * 清除暂停检查点、删除该条用户消息及其空回复，并返回剩余的尾部消息列表（格式与 `session/truncate-from` 一致）。
 *
 * `session/retract-paused-prompt` result: the paused checkpoint is cleared,
 * the prompt row and its empty reply are deleted, and the remaining tail is
 * returned in the requested projection (same shape as `session/truncate-from`).
 */
export type SessionRetractPausedPromptData = {
  sessionId: string;
  retracted: SessionRetractedPrompt;
  removedCount: number;
  remainingCount: number;
  messages?: SessionTranscriptMessage[];
};

/**
 * `session/retract-paused-prompt` 的拒绝错误码常量表（如检查点已过期、模型已有输出），供客户端做对应提示。
 *
 * Stable refusal codes for `session/retract-paused-prompt`.
 */
export const SESSION_RETRACT_REFUSALS = {
  /** 不存在活跃的暂停检查点，或客户端指定的 `checkpointId` 已过期不匹配。 */
  /** No active pause checkpoint, or the client named a different one. */
  checkpointStale: 'retract-checkpoint-stale',
  /** 模型在本回合已产出正文、思考内容或工具调用，不允许无痕撤回。 */
  /** The model already produced text, thinking, or tool calls this turn. */
  hasOutput: 'retract-has-output',
  /** 被暂停的回合并非由普通用户提示词发起，不可撤回至输入框。 */
  /** The paused turn did not start from a plain user prompt. */
  notRetractable: 'retract-not-retractable',
} as const;
