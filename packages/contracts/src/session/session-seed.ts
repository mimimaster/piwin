/**
 * 临时或重建 Agent 会话的历史种子消息（Seed）定义。
 *
 * 用于 `@piwin/host-runtime` 向 `@piwin/agent-host` 预装历史消息与原生压缩摘要（如重启、分叉或子代理续跑时），
 * 同时让 Pi 原生消息数据对上层应用包与客户端保持透明无感。
 *
 * Initial product-history messages for an ephemeral agent session.
 */

import type { SessionCompactionSeed } from './compaction.js';

/**
 * 序列化后的 Pi 原生消息副本（spec: session-conversation-tree §4.1）。
 * 仅 `@piwin/agent-host` 负责编解码 `payload`；上层产品包与客户端只按普通字符串透传。
 *
 * Opaque serialized Pi-native message copy (spec: session-conversation-tree §4.1).
 * Only `@piwin/agent-host` may encode or decode `payload`; product packages and
 * clients must treat it as an opaque string.
 */
export type NativeContextEntry = {
  format: 'pi-message-v1';
  /**
   * 单条 Pi `Message` 的 JSON 字符串；当 `truncated` 为 `true` 时为空字符串。
   *
   * JSON of one Pi `Message`. Empty when `truncated` is set.
   */
  payload: string;
  byteLength: number;
  /**
   * 原生消息内容超出单条体积上限时会被丢弃并置为 `true`；回放时降级为纯文本。
   *
   * Payload exceeded the per-entry cap and was dropped; replay falls back to text.
   */
  truncated?: boolean;
};

/** 预装进新会话上下文的单条历史种子消息。 */
export type SessionSeedMessage = {
  role: 'user' | 'assistant';
  text: string;
  /**
   * 毫秒级 Unix 时间戳，与 Pi 消息时间戳格式对齐。
   *
   * Unix timestamp in milliseconds, matching Pi message timestamps.
   */
  timestamp: number;
  /**
   * 存在时后端优先回放这些原生消息副本，而非降级使用 `text`。
   *
   * When present the backend replays these native messages instead of `text`.
   */
  native?: NativeContextEntry[];
};

/** 创建临时或重建 Agent 会话时的上下文初始化选项。 */
export type CreateSessionOptions = {
  /**
   * 在会话返回给调用方前预加载的历史消息；这些种子历史不由 Host 或 Pi 重复持久化。
   *
   * History to load into a temporary agent session before it is returned.
   * The history is not persisted by the host or by Pi.
   */
  seedMessages?: readonly SessionSeedMessage[];
  /**
   * 种子加载模式：
   * - `compaction`（默认）：启用积极的近期上下文压缩（适合紧凑快照与子代理续跑）；
   * - `replay`：完整回放历史，不强制触发压缩。
   *
   * `compaction` (default) keeps the aggressive keep-recent compaction override
   * used by compact snapshots and subagent continuations. `replay` seeds
   * full-fidelity history and must not force compaction.
   */
  seedMode?: 'compaction' | 'replay';
  /**
   * 持久化原生压缩摘要，重建运行时前置于上下文头部；该摘要不会出现在用户可见的产品 transcript 中。
   *
   * Durable native compaction summary to prepend to a reconstructed runtime.
   * The summary is kept out of the visible product transcript.
   */
  compactionSeed?: SessionCompactionSeed;
};
