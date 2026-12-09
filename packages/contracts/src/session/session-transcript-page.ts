/**
 * 会话记录（Transcript）分页查询与锚点窗口定位数据结构。
 *
 * 用于 Host 与客户端之间按条数和 UTF-8 字节上限分页加载历史消息（如向上滚动翻页）、
 * 处理并发写入导致的游标过期（`stale-cursor`），以及按指定消息 ID 定位上下文窗口（如搜索结果跳转）。
 */

import type { SessionTranscriptMessage } from './session-transcript.js';

/**
 * 会话记录窗口的默认单页消息条数（原为 16，对编码长会话过小，现提升为 50）。
 *
 * Initial / page size for session transcript windows (was 16 — too small for coding sessions).
 */
export const SESSION_TRANSCRIPT_PAGE_DEFAULT_ITEMS = 50;
/** 单页查询允许请求的最大消息条数硬上限。 */
export const SESSION_TRANSCRIPT_PAGE_MAX_ITEMS = 50;
/**
 * 客户端在对齐实时尾部时单次可附带定位（`locateMessageIds`）的常驻消息 ID 上限。
 *
 * Bounded resident identities a shell can locate while reconciling a live tail.
 */
export const SESSION_TRANSCRIPT_PAGE_MAX_LOCATE_IDS = 160;
/** 分页字节预算允许设置的最小 UTF-8 字节数（16 KiB）。 */
export const SESSION_TRANSCRIPT_PAGE_MIN_BYTES = 16 * 1024;
/** 分页字节预算默认值（256 KiB）。 */
export const SESSION_TRANSCRIPT_PAGE_DEFAULT_BYTES = 256 * 1024;
/** 分页字节预算硬上限（512 KiB）。 */
export const SESSION_TRANSCRIPT_PAGE_MAX_BYTES = 512 * 1024;
/** 锚点窗口查询默认向前（更早方向）包含的消息条数。 */
export const SESSION_TRANSCRIPT_WINDOW_DEFAULT_BEFORE_ITEMS = 8;
/** 锚点窗口查询默认向后（更新方向）包含的消息条数。 */
export const SESSION_TRANSCRIPT_WINDOW_DEFAULT_AFTER_ITEMS = 41;
/** 锚点窗口查询允许返回的窗口总消息条数上限。 */
export const SESSION_TRANSCRIPT_WINDOW_MAX_ITEMS = 50;

/**
 * 修改 transcript 的命令可选的消息返回模式：`full` 返回全量、`tail` 仅返回尾部、`none` 不返回消息体。
 *
 * Optional response projection for transcript-mutating compatibility commands.
 */
export type SessionMessageProjection = 'full' | 'tail' | 'none';

/**
 * Host 管理的尾部或历史分页查询参数。
 *
 * Host-owned query for a tail or older transcript page.
 */
export type SessionTranscriptPageQuery = {
  sessionId: string;
  limit: number;
  /**
   * `messages` 数组允许占用的最大序列化 UTF-8 字节数（如默认 256 KiB）。
   *
   * Maximum serialized UTF-8 bytes retained by the `messages` projection.
   */
  maximumBytes: number;
  /**
   * 上一页 `olderCursor` 返回的翻页游标（不含边界本身）；省略时拉取最新一页。
   *
   * Opaque exclusive upper boundary returned as `olderCursor`.
   */
  beforeCursor?: string;
  /**
   * 在同一活跃路径版本上定位若干常驻消息的索引位置，而无需拉取其正文。
   *
   * Locate resident rows on the same active-path revision without loading their bodies.
   */
  locateMessageIds?: string[];
};

/**
   * 活跃对话分支上单个完整回合的工作量汇总（如工具调用次数、改动文件数、失败次数），
   * 跨页时仍保持完整，不会因分页截断。
   *
   * Complete work totals on the active conversation branch, independent of paging.
   */
export type SessionTurnSummary = {
  turnId: string;
  userMessageId: string | null;
  firstMessageId: string;
  revision: string;
  /**
   * 该回合在完整活跃 transcript 中的起止位置（左闭右开 `[startIndex, endIndex)`）。
   *
   * Inclusive/exclusive positions in the complete active transcript.
   */
  startIndex: number;
  endIndex: number;
  toolCount: number;
  fileCount: number;
  failureCount: number;
  elapsedMs?: number;
};

/** 分页响应的元数据，描述当前页在完整 transcript 中的范围、字节占用、回合汇总与翻页游标。 */
export type SessionTranscriptPageInfo = {
  /**
   * 完整持久化 transcript 的版本标识，用于校验翻页游标是否过期。
   *
   * Opaque revision of the complete durable transcript projection.
   */
  revision: string;
  totalCount: number;
  /**
   * 当前页首条消息在完整 transcript 中的索引（含）。
   *
   * Inclusive source transcript index represented by the first message.
   */
  startIndex: number;
  /**
   * 当前页在完整 transcript 中的结束索引（不含）。
   *
   * Exclusive source transcript index represented by this page.
   */
  endIndex: number;
  /**
   * 当前页消息数组序列化后的 UTF-8 字节数。
   *
   * Serialized UTF-8 bytes retained by the page's message array.
   */
  messageBytes: number;
  /**
   * 响应 `locateMessageIds` 查找到的常驻行位置（即使位于当前页范围之外）。
   *
   * Requested resident rows found on this active path, including rows outside the page.
   */
  messagePositions?: Array<{ messageId: string; index: number }>;
  /**
   * `startIndex` 之前活跃路径上非空用户消息的数量，即本页首条用户消息的全局序号
   * （与用户消息导航索引一致），帮助客户端在整段会话中定位；旧版 Host 可能缺省。
   *
   * Non-empty user messages on the active path before `startIndex` — the
   * ordinal (as in the user-message index) the page's first user message has.
   * Lets a client place the page within the whole session. Absent on older Hosts.
   */
  userOrdinalStart?: number;
  /**
   * 与本页有交集的所有回合的完整统计汇总；旧版 Host 可能缺省。
   *
   * Complete totals for turns intersecting this page. Absent on older Hosts.
   */
  turnSummaries?: SessionTurnSummary[];
  /**
   * 为遵守字节上限而被裁剪展示内容的消息 ID 列表。
   *
   * Messages whose UI projection was clipped to honor the byte boundary.
   */
  truncatedMessageIds?: string[];
  /**
   * 存在时用于拉取更早一页的不透明游标。
   *
   * Fetches the next older page when present.
   */
  olderCursor?: string;
  /**
   * 存在时用于拉取更新一页的不透明游标（预留给双向定位跳转）。
   *
   * Fetches the next newer page when present. Reserved for bidirectional seeks.
   */
  newerCursor?: string;
};

/**
 * 通用分页查询结果。
 * 并发写入新消息导致游标失效时返回 `stale-cursor`（属正常情况），客户端应丢弃本地旧窗口并重新拉取最新尾部页。
 *
 * A stale cursor is a normal concurrent-transcript outcome. Clients replace
 * their local window with a new cursorless tail page before continuing.
 */
export type SessionTranscriptPageResult<Message> =
  | {
      status: 'page';
      messages: Message[];
      page: SessionTranscriptPageInfo;
    }
  | {
      status: 'stale-cursor';
      currentRevision: string;
    };

/** 绑定到产品侧 `SessionTranscriptMessage` 的标准分页结果类型。 */
export type SessionTranscriptPageData = SessionTranscriptPageResult<SessionTranscriptMessage>;

/**
 * 围绕指定消息 ID 向前/向后截取一段上下文窗口的查询参数（如点击搜索命中或大纲节点跳转）。
 *
 * Direct bounded seek around one durable message id.
 */
export type SessionTranscriptWindowQuery = {
  sessionId: string;
  anchorMessageId: string;
  beforeItems: number;
  afterItems: number;
  maximumBytes: number;
};

/** 锚点窗口元数据，在标准分页信息基础上补充锚点消息 ID 及其在当前 `messages` 中的偏移量。 */
export type SessionTranscriptWindowInfo = SessionTranscriptPageInfo & {
  anchorMessageId: string;
  /**
   * 锚点消息在返回的 `messages` 数组中的下标位置。
   *
   * Offset of the anchor inside `messages`.
   */
  anchorOffset: number;
};

/** 锚点窗口定位结果：成功返回消息窗口（`window`）、消息不存在（`not-found`）或版本已过期（`stale-cursor`）。 */
export type SessionTranscriptWindowData =
  | {
      status: 'window';
      messages: SessionTranscriptMessage[];
      window: SessionTranscriptWindowInfo;
    }
  | { status: 'not-found' }
  | { status: 'stale-cursor'; currentRevision: string };
