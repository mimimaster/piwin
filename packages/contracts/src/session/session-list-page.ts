/**
 * 会话列表分页查询与翻页游标定义。
 * 支持按锚点会话直接定位到对应页（如重新打开应用时恢复上次会话），
 * 并在列表并发变动导致游标失效（`stale-cursor`）时提示客户端从第 1 页重新拉取。
 */
import type { SessionScope, SessionSummary } from '../host/host.js';

/** 单页会话列表最多返回的条目数（50 条）。 */
export const SESSION_LIST_PAGE_MAX_ITEMS = 50;

/** 会话列表排序方式：`updated` 按最近更新时间倒序，`alphabetical` 按名称字母序。 */
export type SessionListOrder = 'updated' | 'alphabetical';
/** 会话状态筛选：`active`（活跃未归档）或 `archived`（已归档）。 */
export type SessionListLifecycle = 'active' | 'archived';

/**
 * 向 Host 请求单页会话列表的查询参数（如按项目、归档状态和排序方式翻页）。
 * Host-owned query for one deterministic session-index page.
 */
export type SessionListPageQuery = {
  scope: SessionScope;
  lifecycle: SessionListLifecycle;
  order: SessionListOrder;
  limit: number;
  /**
   * 首次请求（未传 `cursor`）时，若该会话在当前筛选结果中，则直接返回它所在的那一页，
   * 方便客户端恢复较早的活跃会话而无需逐页翻找；传入 `cursor` 时会忽略此字段。
   * On a cursorless request, start at the page containing this session when it
   * belongs to the filtered projection. This lets shells restore an older
   * active session without walking every preceding page. Ignored when a
   * cursor is present.
   */
  anchorSessionId?: string;
  /** 上一页返回的翻页游标，与当前查询条件绑定，客户端无需解析其内容。Opaque, query-bound continuation returned by an earlier page. */
  cursor?: string;
};

/** 当前分页的元信息（如页码、总条数）与前后翻页游标。 */
export type SessionListPageInfo = {
  /** 当前筛选与排序结果的版本标识；列表变动时会更新，用于判断翻页游标是否过期。Opaque revision of the filtered, ordered Host projection. */
  revision: string;
  pageIndex: number;
  pageCount: number;
  totalCount: number;
  previousCursor?: string;
  nextCursor?: string;
};

/**
 * 会话列表分页查询结果。
 * 当并发新建、删除或重命名会话导致翻页游标失效时，返回 `stale-cursor` 属于正常业务分支而非通信错误，
 * 客户端应沿用原查询条件从第 1 页重新拉取。
 *
 * A stale cursor is a normal concurrent-index outcome, not a transport error.
 * Clients restart from the first page using the same query.
 */
export type SessionListPageResult<Session> =
  | {
      status: 'page';
      sessions: Session[];
      page: SessionListPageInfo;
    }
  | {
      status: 'stale-cursor';
      currentRevision: string;
    };

/** 以 {@link SessionSummary} 为条目的会话分页返回数据。 */
export type SessionListPageData = SessionListPageResult<SessionSummary>;
