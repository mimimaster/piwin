/**
 * 外部智能体插件的原生模型用量查询（`catalog/usage`）。
 * 按外部原生会话统计模型 token 与费用消耗，不依赖产品 Run 是否正常结束。
 */
import type { AssistantUsageMeasurement } from '../model/assistant-usage.js';

/** 单次外部模型请求的用量记录（剥离 Host 侧会话/消息 ID，附带外部 `requestId` 与 `backendSessionId`）。 */
/** Native model request accounting, independent of a product Run's terminal outcome. */
export type AgentPluginRequestUsage = Omit<AssistantUsageMeasurement,
  'measurementId' | 'sessionId' | 'messageId' | 'runId' | 'runtimeGenerationId'> & {
  /** 外部后端的原生请求 ID，用于去重与关联。 */
  requestId: string;
  /** 所属外部智能体的原生会话 ID。 */
  backendSessionId: string;
};

/** 向插件查询指定时间之后各原生会话模型用量的参数。 */
export type AgentPluginRequestUsageQuery = {
  /** 查询起始时间（ISO 时间戳，如 `'2026-04-01T00:00:00Z'`）。 */
  from: string;
  /** 待查询的外部原生会话列表（含工作目录与可选模型 ID 提示）。 */
  sessions: readonly { backendSessionId: string; workingDirectory: string; modelId?: string }[];
};
