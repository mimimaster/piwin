/**
 * Host 自有工具的描述信息与进程内调用接口。
 * 用于将 Host 侧工具（如闪卡、健康数据、任务编排等）以 JSON Schema 形式暴露给模型，
 * 并由 Agent 后端通过 `HostToolExecutionPort` 发起带会话 ID 和取消信号的受控执行。
 *
 * Host-owned tool descriptors and execution port.
 */

import type { ScriptReadonlyInvocation } from '../tools/codemode.js';
import type { ToolResult } from '../tools/tool-result.js';

/**
 * 暴露给模型的 Host 工具描述（包含名称、用途说明和 JSON Schema 参数定义）。
 * JSON-safe model-visible description of a Host-owned tool.
 */
export type HostToolDescriptor = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

/**
 * 单次执行 Host 自有工具的只读上下文和入参（如会话 ID、当前运行 ID、工具名和参数）。
 * Frozen input for one Host-owned tool execution.
 */
export type HostToolExecutionInput = {
  sessionId: string;
  runtimeGenerationId: string;
  runId: string;
  /** 归属的工具调用 ID（后端可确定时提供，用于与消息中的工具卡片关联）。Generation-normalized tool call that owns this execution, when proven. */
  toolCallId?: string;
  toolName: string;
  arguments: Record<string, unknown>;
  /**
   * 仅限 Host 内部注入的只读脚本约束；Agent 后端禁止从模型入参或 worker 消息中复制此字段。
   * Host-only script restriction. Backends must not copy this from model
   * arguments or worker frames.
   */
  scriptInvocation?: ScriptReadonlyInvocation;
};

/**
 * Host 自有工具的执行返回结果，直接复用 `ToolResult`。
 * Normalized result returned by the Host-owned tool execution port.
 */
export type HostToolExecutionResult = ToolResult;

/**
 * Agent 后端在进程内调用 Host 自有工具的接口，支持传入 `AbortSignal` 中止执行。
 * In-process port used by an agent backend to invoke a Host-owned tool.
 */
export interface HostToolExecutionPort {
  execute(input: HostToolExecutionInput, signal: AbortSignal): Promise<HostToolExecutionResult>;
}
