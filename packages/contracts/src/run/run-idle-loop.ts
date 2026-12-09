/**
 * 运行空转/复读循环提示的数据结构与阈值（docs/plans/2026-09-28-run-idle-loop-notice.md）。
 * 当 Host 检测到某个 Run 反复执行相同的少数几个工具调用（如连续多次读同一文件）或回复尾部不断复读同一段话时，
 * 仅做标记提示，绝不自动中断 Run，由用户决定是否干预。
 *
 * Run idle-loop notice (docs/plans/2026-09-28-run-idle-loop-notice.md).
 *
 * Detection only: the Host flags a Run whose recent tool calls keep
 * repeating the same few signatures, or whose reply repeats one passage, and
 * never stops it. Idle loops are
 * almost always upstream (provider context loss, model degeneration), so the
 * notice tells the user rather than intervening.
 */

/** 检测工具调用重复所观察的最近调用滑动窗口大小。Recent tool calls inspected for repetition. */
export const RUN_IDLE_LOOP_WINDOW = 12;
/** 滑动窗口内不同调用签名数不超过该阈值时判定为工具循环。A window with at most this many distinct call signatures is a loop. */
export const RUN_IDLE_LOOP_MAX_DISTINCT = 3;
/** 仅计数变化时的最小推送刷新间隔（毫秒），防止高频刷屏。Count-only updates are published at most this often. */
export const RUN_IDLE_LOOP_REFRESH_MS = 3_000;
/**
 * 文本复读检测的最小重复单元字符数。短于此长度的重复常为分隔线、表格边框或列表符号，属于正常输出。
 *
 * Text loop: a reply whose tail is one unit of at least this many characters
 * repeated back to back. Shorter units are separators, table rules or list
 * markers, which legitimate output repeats freely.
 */
export const RUN_TEXT_LOOP_MIN_UNIT_CHARS = 24;
/** 文本复读在回复尾部连续重复的最小次数阈值。... repeated at least this many times in a row. */
export const RUN_TEXT_LOOP_MIN_REPEATS = 6;
/** 写入提示卡片的重复单元最大预览字符数（卡片仅展示单行）。Longest repeating unit clipped into the notice; the card shows one line. */
export const RUN_TEXT_LOOP_MAX_UNIT_PREVIEW_CHARS = 160;

/** 空转检测状态：`looping` 表示仍在循环中，`recovered` 表示后续已恢复正常进展。 */
export type RunIdleLoopState = 'looping' | 'recovered';

/**
 * 单条被重复执行的工具调用摘要（用于安全展示）。
 * One repeated call, bounded for display.
 */
export type RunIdleLoopCall = {
  /** 被重复调用的工具名称。 */
  toolName: string;
  /** 截断后的参数预览（如文件路径或命令前缀），用于安全展示，不含完整原始参数。Display-safe, clipped argument preview (never a full payload). */
  preview: string;
  /** 该签名在循环期间的累计出现次数。 */
  count: number;
};

/**
 * 回复退化为连续复读同一段落时的检测记录。
 *
 * A reply that degenerated into repeating one passage (2026-09-30
 * session-muny5im0-8df7puba: one sentence 748 times in a single message).
 */
export type RunTextRepeat = {
  /** 截断后的重复单元正文（取回复末尾最后一次完整重复）。Clipped repeating unit (the last full repetition in the reply). */
  unit: string;
  /** 该单元在回复尾部连续出现的次数。Back-to-back repetitions of the unit at the tail of the reply. */
  repeats: number;
  /** 回复尾部重复片段的总字符长度。Length in characters of the repeating tail. */
  chars: number;
  /** 发生复读的助手消息 ID。Assistant message that holds the repetition. */
  messageId: string;
};

/** 挂载在 Run 记录上的空转/复读提示信息（可同时记录工具循环和文本复读）。 */
export type RunIdleLoopNotice = {
  /** 当前循环状态（循环中或已恢复）。 */
  state: RunIdleLoopState;
  /**
   * 整个 Run 所有循环片段内累计重复的工具调用次数；若仅由文本复读触发则为 0。
   * Tool calls made while looping, across every looping episode of the Run.
   * Zero when the notice was raised only by a text loop.
   */
  repeatedCalls: number;
  /** 出现最频繁的循环调用摘要，每轮循环最多保留 `RUN_IDLE_LOOP_MAX_DISTINCT` 项。Most frequent loop calls, at most RUN_IDLE_LOOP_MAX_DISTINCT per episode. */
  calls: RunIdleLoopCall[];
  /** 首个进入循环窗口的工具调用序号（从 1 开始）。1-based tool-call index where the first looping window began. */
  firstToolIndex: number;
  /** 最近一次循环工具调用的序号（从 1 开始）。1-based tool-call index of the latest looping call. */
  lastToolIndex: number;
  /** 首次检测到循环的时间（ISO 字符串）。 */
  detectedAt: string;
  /** 最近一次更新检测记录的时间（ISO 字符串）。 */
  updatedAt: string;
  /** 本次 Run 中最严重的文本复读记录，与工具调用循环相互独立。Worst text loop of the Run; independent of the tool-call loop. */
  textRepeat?: RunTextRepeat;
  /** 用户主动关闭提示卡片标记；置为 true 后在同一次 Run 内不再重新弹出。User closed the card; it must not reappear for this Run. */
  dismissed?: boolean;
};
