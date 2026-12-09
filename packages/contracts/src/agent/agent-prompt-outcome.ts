/**
 * 单次提示词（Prompt）在 Pi 及原生重试结束后返回的最终结果（完成、失败或中止）。
 * 不引入 Pi 依赖，仅按字符串名称映射原生 `stopReason`；未知值一律转为协议错误，不静默当成完成。
 */
/**
 * Final result of one Agent session prompt after Pi (and native retry) settle.
 * No Pi imports — native stop-reason strings are mapped by name only.
 */

import {
  createUnknownAgentFailure,
  isAgentFailure,
  type AgentFailure,
  normalizeAgentFailure,
} from './agent-failure.js';

/** 表示提示词正常结束的停止原因（`'stop'` 自然结束、`'length'` 达上限、`'toolUse'` 调用工具、`'handled'` 已处理）。 */
export type AgentCompletedStopReason = 'stop' | 'length' | 'toolUse' | 'handled';
/** 表示提示词因错误结束的停止原因（`'error'`）。 */
export type AgentFailedStopReason = 'error';
/** 表示提示词被中止的停止原因（`'aborted'`）。 */
export type AgentAbortedStopReason = 'aborted';
/** 所有提示词结束原因类型。 */
export type AgentPromptStopReason =
  AgentCompletedStopReason | AgentFailedStopReason | AgentAbortedStopReason;

/** 单次提示词执行的最终结果：完成（`completed`）、失败（`failed`，含 `AgentFailure`）或中止（`aborted`）。 */
export type AgentPromptOutcome =
  | {
      status: 'completed';
      stopReason: AgentCompletedStopReason;
    }
  | {
      status: 'failed';
      stopReason: 'error';
      failure: AgentFailure;
    }
  | {
      status: 'aborted';
      stopReason: 'aborted';
      message?: string;
    };

/** 共享常量：自然结束（`stopReason: 'stop'`）的完成结果。 */
export const COMPLETED_STOP_OUTCOME: AgentPromptOutcome = {
  status: 'completed',
  stopReason: 'stop',
};

/** 共享常量：不带附加说明的中止结果。 */
export const ABORTED_PROMPT_OUTCOME: AgentPromptOutcome = {
  status: 'aborted',
  stopReason: 'aborted',
};

const COMPLETED_REASONS: ReadonlySet<string> = new Set(['stop', 'length', 'toolUse', 'handled']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** 检查未知值是否为合法的 `AgentPromptOutcome` 对象（按 `status` 校验对应字段）。 */
export function isAgentPromptOutcome(value: unknown): value is AgentPromptOutcome {
  if (
    !isRecord(value) ||
    typeof value.status !== 'string' ||
    typeof value.stopReason !== 'string'
  ) {
    return false;
  }
  if (value.status === 'completed') {
    return COMPLETED_REASONS.has(value.stopReason);
  }
  if (value.status === 'failed') {
    return value.stopReason === 'error' && isAgentFailure(value.failure);
  }
  if (value.status === 'aborted') {
    return (
      value.stopReason === 'aborted' &&
      (value.message === undefined || typeof value.message === 'string')
    );
  }
  return false;
}

/** 构造 `completed` 状态的提示词结果（如 `stopReason: 'stop'` 或 `'toolUse'`）。 */
export function completedAgentPromptOutcome(
  stopReason: AgentCompletedStopReason,
): AgentPromptOutcome {
  return { status: 'completed', stopReason };
}

/** 构造 `failed` 状态的提示词结果，并对内嵌的 `failure` 做脱敏与规范化处理。 */
export function failedAgentPromptOutcome(failure: AgentFailure): AgentPromptOutcome {
  return {
    status: 'failed',
    stopReason: 'error',
    failure: normalizeAgentFailure(failure, failure.message),
  };
}

/** 构造 `aborted` 状态的提示词结果；未传 `message` 时复用共享常量 `ABORTED_PROMPT_OUTCOME`。 */
export function abortedAgentPromptOutcome(message?: string): AgentPromptOutcome {
  return message === undefined
    ? ABORTED_PROMPT_OUTCOME
    : { status: 'aborted', stopReason: 'aborted', message };
}

/**
 * 将类 Pi 原生 `stopReason` 字符串（如 `'stop'`、`'aborted'`、`'error'`）映射为结构化 `AgentPromptOutcome`。
 * 任何未预期的未知字符串都转为不可重试的 `backend-protocol-error` 失败，绝不静默当成完成。
 */
/**
 * Map a native Pi-like stopReason string. Unexpected values become
 * `backend-protocol-error` and never silently complete.
 */
export function mapNativeStopReason(
  stopReason: string,
  options?: { failure?: AgentFailure; message?: string },
): AgentPromptOutcome {
  if (
    stopReason === 'stop' ||
    stopReason === 'length' ||
    stopReason === 'toolUse' ||
    stopReason === 'handled'
  ) {
    return completedAgentPromptOutcome(stopReason);
  }
  if (stopReason === 'aborted') {
    return abortedAgentPromptOutcome(options?.message);
  }
  if (stopReason === 'error') {
    return failedAgentPromptOutcome(
      options?.failure ?? createUnknownAgentFailure(options?.message ?? 'native stopReason: error'),
    );
  }
  return failedAgentPromptOutcome({
    code: 'backend-protocol-error',
    origin: 'protocol',
    message: options?.message ?? `unexpected native stopReason: ${stopReason}`,
    retriable: false,
  });
}
