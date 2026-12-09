/**
 * 传输层解码后的 `AgentEvent` 兼容处理。
 * 用于兼容旧版本发送的、缺少结构化 `failure` 字段的错误事件（`type: 'error'`）。
 */
import type { AgentEvent } from '../host/host.js';
import { normalizeAgentErrorEvent } from './agent-failure.js';

/** 对解码后的 `AgentEvent` 做兼容补全：遇到 `error` 事件时补齐结构化 `failure` 信息，其他事件（如 `text_delta`）原样返回。 */
/** Compatibility decode for released frames that omit `failure`. */
export function normalizeDecodedAgentEvent(event: AgentEvent): AgentEvent {
  return event.type === 'error' ? normalizeAgentErrorEvent(event) : event;
}
