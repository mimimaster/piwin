/**
 * 排队轮次（Queued Turn）的持久化结构与限额常量。
 * 当前台 Run 正在执行时，用户新提交的提问会按 `next`（排队等待）或 `replace`（中断并替换当前 Run）入队，
 * 供 Host 依次调度并在多端间同步状态。
 */
import type { PromptInput } from '../host/host.js';

/** 排队轮次的状态：`pending`/`starting` 表示等待或启动中，`started`/`cancelled`/`failed` 表示已结束。 */
/** Durable normal prompt waiting for Host admission after a foreground Run. */
export type QueuedTurnStatus = 'pending' | 'starting' | 'started' | 'cancelled' | 'failed';

/** 排队模式：`next`（当前 Run 结束后再执行）或 `replace`（先取消目标 Run 再立即执行）。 */
export type QueuedTurnMode = 'next' | 'replace';

/** 排队轮次未正常启动或被转换的原因码（如 `user-cancelled` 用户取消、`host-restarted` Host 重启、`converted-to-intervention` 转为中途干预）。 */
export type QueuedTurnTerminalReason =
  | 'user-cancelled'
  | 'run-replaced'
  | 'session-closed'
  | 'prompt-rejected'
  | 'preparation-failed'
  | 'media-unavailable'
  | 'runtime-unavailable'
  | 'replacement-target-mismatch'
  | 'replacement-cancellation-timeout'
  | 'host-restarted'
  | 'converted-to-intervention';

/** 单条持久化的排队轮次记录，按 `sequence` 排序并保存提交时冻结的 `PromptInput` 与并发版本号 `revision`。 */
export type QueuedTurnRecord = {
  queuedTurnId: string;
  revision: number;
  sessionId: string;
  sequence: number;
  userMessageId: string;
  mode: QueuedTurnMode;
  status: QueuedTurnStatus;
  input: PromptInput;
  submittedAt: string;
  updatedAt: string;
  /** Set only for a Replace Run record. */
  replaceRunId?: string;
  /** Set once the frozen input is admitted as an ordinary Run. */
  startedRunId?: string;
  terminalReason?: QueuedTurnTerminalReason;
};

/** 单个会话最多允许同时排队的轮次数（20 条）。 */
export const QUEUED_TURN_MAX_PENDING_PER_SESSION = 20;
/** 单条排队轮次文本内容的最大字节数（64 KiB）。 */
export const QUEUED_TURN_MAX_TEXT_BYTES = 64 * 1024;
/** 单个会话所有待执行排队轮次的累计文本字节上限（512 KiB）。 */
export const QUEUED_TURN_MAX_PENDING_BYTES_PER_SESSION = 512 * 1024;

/** 判断排队轮次是否已进入不可再变的终态（`started`、`cancelled` 或 `failed`）。 */
export function isQueuedTurnTerminal(status: QueuedTurnStatus): boolean {
  return status === 'started' || status === 'cancelled' || status === 'failed';
}

/** 判断排队轮次是否仍在排队或启动中（`pending` 或 `starting`）。 */
export function isQueuedTurnPending(status: QueuedTurnStatus): boolean {
  return status === 'pending' || status === 'starting';
}
