/**
 * Host 下发给 Agent 后端（SDK / RPC Worker）的会话初始化配置。
 * 将会话能力、模型设置、压缩专用模型和系统提示词整理成可 JSON 序列化的纯对象，单向传给 `@piwin/agent-host`，避免反向依赖。
 */
import type { CompactionDelegationTarget } from '../session/compaction.js';
import type { ModelRef, ThinkingLevel } from '../host/host.js';
import type { SessionCapabilitySnapshot } from '../session/session-capability.js';

/**
 * 供 Agent 后端启动会话实例使用的 JSON 配置对象（如首次打开会话或切换模型重建实例时传入）。
 */
/** JSON-safe capability projection consumed by an agent backend. */
export type BackendSessionBlueprint = {
  /** 蓝图格式版本号，目前固定为 `1`。 */
  version: 1;
  /** 目标会话唯一标识。 */
  sessionId: string;
  /** 本次后端运行时实例的唯一编号；重建或热重载时会换新值，用于过滤旧实例遗留的事件。 */
  runtimeGenerationId: string;
  /** 会话生效的能力快照（包含可用工具、技能、MCP、权限和作用域配置）。 */
  capabilitySnapshot: SessionCapabilitySnapshot;
  /** 会话默认或临时指定的模型（如 `{ provider: 'anthropic', modelId: 'claude-sonnet-4-5' }`）。 */
  model?: ModelRef;
  /** 会话默认或临时指定的思考深度（如 `'medium'`、`'high'`）。 */
  thinkingLevel?: ThinkingLevel;
  /**
   * 上下文压缩摘要专用的模型设置（如用更轻量的模型跑总结）；设置后 SDK/RPC Worker 会把 `session_before_compact` 交由该模型执行。
   */
  /**
   * Dedicated model override for context compaction summarization.
   * When set, sdk/rpc workers route `session_before_compact` through this model.
   */
  compactionDelegation?: CompactionDelegationTarget;
  /**
   * 可选的 Pi 基础系统提示词替换文本（当启用的系统提示词预设为 `replace` 模式时生效）。
   */
  /**
   * Optional override for Pi's base system prompt (used when an active
   * system-prompt preset runs in `replace` mode).
   */
  systemPromptOverride?: string;
  /**
   * 追加在所有系统提示词末尾的附加文本，用于注入产品级规则（如 Artifact 决策和渲染说明，ADR 0029）。
   */
  /**
   * Additional system prompt appended after all other system prompts.
   * Used for product-level contracts (artifact decision + runtime, ADR 0029).
   */
  appendSystemPrompt?: string;
};
