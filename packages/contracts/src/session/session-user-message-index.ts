/**
 * Host 维护的用户消息导航索引（用于长会话右侧的滚动刻度轨道）。
 *
 * 返回数量和字节数均受限的用户消息锚点列表（支持逐条精确模式与长会话区间采样模式），
 * 并汇总每个回合的关键标记（如报错 `error`、压缩 `compaction`、分支 `branch`、产物 `artifact`），
 * 避免客户端为画导航栏而拉取整段历史消息。
 *
 * Bounded Host-owned navigation index for user-authored transcript messages.
 */

/** 客户端未显式指定时默认请求的导航刻度（锚点）数量。 */
export const SESSION_USER_MESSAGE_INDEX_DEFAULT_TICKS = 128;
/** 允许请求的最小导航刻度数量下限。 */
export const SESSION_USER_MESSAGE_INDEX_MIN_TICKS = 16;
/** 允许请求的最大导航刻度数量上限。 */
export const SESSION_USER_MESSAGE_INDEX_MAX_TICKS = 256;
/** 单条用户消息预览文本的最大字符截取长度。 */
export const SESSION_USER_MESSAGE_PREVIEW_CHARS = 120;
/**
 * 返回给客户端的锚点列表序列化后的 UTF-8 字节上限（128 KiB）。
 *
 * Hard serialized anchor budget returned to a client.
 */
export const SESSION_USER_MESSAGE_INDEX_MAX_BYTES = 128 * 1024;

/** 查询会话用户消息导航索引的请求参数。 */
export type SessionUserMessageIndexQuery = {
  sessionId: string;
  /**
   * 客户端期望的最大可见锚点数量（Host 会在允许区间内钳制）。
   *
   * Maximum number of visible anchors requested by the client.
   */
  maximumTicks: number;
  /**
   * 可选：仅返回指定零基序号闭区间 `[startOrdinal, endOrdinal]` 内的用户消息锚点。
   * 必须与 `endOrdinal` 成对出现；用于超长会话下悬浮聚合刻度条时按需拉取完整条目。
   *
   * Optional inclusive 0-based ordinal range `[startOrdinal, endOrdinal]` to
   * fetch exact anchors inside a collapsed rail cluster without loading the
   * entire session.
   */
  startOrdinal?: number;
  /**
   * 可选：闭区间终点零基序号（含），必须与 `startOrdinal` 成对出现且不小于 `startOrdinal`。
   */
  endOrdinal?: number;
};

/**
 * 单个回合（从当前用户消息到下一条用户消息之间）的关键事件标记；
 * 数组顺序即展示优先级（高优先级在前）：`error > compaction > branch > artifact`。
 *
 * Notable events inside a turn (a user message and everything up to the next
 * one), so a navigation rail can show where errors, artifacts, compactions
 * and branch points sit. Order here is display priority, highest first.
 */
export const SESSION_USER_MESSAGE_TURN_MARKS = ['error', 'compaction', 'branch', 'artifact'] as const;
/** 回合关键事件标记联合类型。 */
export type SessionUserMessageTurnMark = (typeof SESSION_USER_MESSAGE_TURN_MARKS)[number];

/** 导航轨道上的单个用户消息锚点（如长会话采样模式下，一个锚点可代表连续多条用户消息）。 */
export type SessionUserMessageAnchor = {
  /**
   * 用于定位跳转的稳定产品消息 ID。
   *
   * Stable product message id used for seeking.
   */
  messageId: string;
  /**
   * 在非空用户消息序列中的零基序号。
   *
   * Zero-based ordinal among non-empty user messages.
   */
  ordinal: number;
  createdAt: string;
  preview: string;
  /**
   * 该锚点所覆盖的用户消息序号区间起点（含）。
   *
   * User-message ordinal span represented by this anchor.
   */
  spanStartOrdinal: number;
  /**
   * 该锚点所覆盖的用户消息序号区间终点（含）。
   *
   * Last user-message ordinal represented by this anchor, inclusive.
   */
  spanEndOrdinal: number;
  /**
   * 该锚点覆盖区间内所有回合标记的并集，按 `SESSION_USER_MESSAGE_TURN_MARKS` 优先级排序；
   * 无标记或旧版 Host 时省略。
   *
   * Union of turn marks across the whole span, in
   * `SESSION_USER_MESSAGE_TURN_MARKS` order. Omitted when the span has none
   * (and on older Hosts).
   */
  marks?: SessionUserMessageTurnMark[];
};

/** 用户消息导航索引查询响应，标明精确或采样模式及字节占用。 */
export type SessionUserMessageIndexData = {
  sessionId: string;
  /**
   * 仅当被索引的用户消息内容或顺序变化时才更新的版本标识，便于客户端跳过重复刷新。
   *
   * Changes only when indexed user content/order changes.
   */
  revision: string;
  totalUserMessages: number;
  /** `exact` 表示逐条覆盖全部用户消息；`sampled` 表示因超出刻度/字节预算而做了区间采样。 */
  mode: 'exact' | 'sampled';
  anchors: SessionUserMessageAnchor[];
  /**
   * 锚点列表序列化后的 UTF-8 字节数。
   *
   * Serialized UTF-8 bytes of the anchors projection.
   */
  anchorBytes: number;
};
