/**
 * @module knowledge-library
 * 资料库（Materials Library）逐文档浏览与分页阅读接口定义（ADR 0103 Stage 2）。
 *
 * 文件浏览不依赖搜索索引：刚注册或索引过期的目录依然可以直接列举和阅读文件，
 * `indexed` / `chunkCount` 只说明该文档是否已建索引、能否被搜到，不阻碍阅读。
 * 同时定义选区范围（`selection` → `page` → `topic` → `global`）、引用锚点与路径安全校验。
 *
 * Materials library protocol: browse a registered folder document by document
 * and read one document in a bounded window.
 *
 * Browsing never consults the search index. A folder that was just registered,
 * or whose index is stale, still lists and reads its files — "not indexed" is a
 * search capability state, not a readability state. `indexed` / `chunkCount`
 * are reported per document so the UI can say "readable, not yet searchable"
 * instead of blocking the list.
 *
 * See `docs/adr/0103-knowledge-workspace-integration.md` and plan stage 2.
 */

/**
 * 文档文本可读性状态：可直接按文本打开（`text`）或需要外部解析器暂不支持（`unsupported`）。
 * Why a listed file can (or cannot) be opened as text.
 */
export type KnowledgeDocumentReadability = 'text' | 'unsupported';

/**
 * 资料库文档列表项；`relativePath` 作为知识库内的唯一文档标识。
 * One document row. `relativePath` is the identity inside the base.
 */
export type KnowledgeDocumentEntry = {
  relativePath: string;
  /** Basename without the extension; the reader shows the path as context. */
  title: string;
  extension: string;
  sizeBytes: number;
  language: string;
  /** ISO timestamp from the file's `mtime`, when the Host could stat it. */
  updatedAt?: string;
  /** True when this document has chunks in the derived index. */
  indexed: boolean;
  chunkCount: number;
  readability: KnowledgeDocumentReadability;
  /** Why the file needs a parser (PDF without MinerU, Office without Unstructured). */
  unsupportedReason?: string;
};

/** `knowledge/documents/list` 的分页返回结果。 */
export type KnowledgeDocumentListResult = {
  baseId: string;
  /**
   * 宿主机目录绝对路径，仅用于界面展示；客户端严禁基于此拼接文件路径。
   * Absolute folder path, for display only; the client never builds paths.
   */
  folderPath: string;
  items: KnowledgeDocumentEntry[];
  /**
   * 下一页游标；末页时省略。
   * Pass back as `cursor` for the next page; absent on the last page.
   */
  nextCursor?: string;
  /**
   * 匹配当前过滤条件的文档总数（跨所有分页）。
   * Documents matching the filter, across all pages.
   */
  total: number;
};

/** 分页列举指定知识库内文档的 IPC 命令。 */
export type KnowledgeDocumentListCommand = {
  id?: string;
  type: 'knowledge/documents/list';
  baseId: string;
  /**
   * 上一页返回的游标（即上一页最后一条的 `relativePath`，如 `docs/intro.md`）。
   * Opaque cursor from the previous page (the last `relativePath` seen).
   */
  cursor?: string;
  /**
   * 单页条数上限（默认 50，受 Host 上限裁剪）。
   * Default 50, capped by the Host.
   */
  limit?: number;
  /**
   * 针对 `relativePath` 的大小写不敏感子串过滤词。
   * Case-insensitive substring match on `relativePath`.
   */
  query?: string;
};

/** `knowledge/document/read` 返回的按行截取文本及文档信息。 */
export type KnowledgeDocumentReadResult = {
  baseId: string;
  relativePath: string;
  title: string;
  language: string;
  /**
   * 精确对应 `startLine..endLine` 的有界文本窗口。
   * The bounded window, exactly `startLine`..`endLine`.
   */
  text: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  /**
   * `endLine` 之后是否仍有更多行可读。
   * More lines exist after `endLine`.
   */
  hasMore: boolean;
  /**
   * 当存在单行超过 Host 字符上限被截断时为 `true`。
   * One line exceeded the Host's character cap and was cut.
   */
  truncatedChars: boolean;
  indexed: boolean;
  chunkCount: number;
  readability: KnowledgeDocumentReadability;
};

/** 按起始行号与行数上限读取单个知识库文档的 IPC 命令。 */
export type KnowledgeDocumentReadCommand = {
  id?: string;
  type: 'knowledge/document/read';
  baseId: string;
  relativePath: string;
  /**
   * 1-based 起始行号，默认 1。
   * 1-based, default 1.
   */
  startLine?: number;
  /**
   * 请求窗口行数，默认 400；Host 会按上限裁剪并在结果中回报实际窗口。
   * Window size, default 400; the Host caps it and reports what it returned.
   */
  maxLines?: number;
};

/**
 * 判断 Host 是否支持逐文档浏览与按行阅读；旧版 Host 未声明该开关时回退到来源级浏览。
 * Old Hosts omit this flag; the library falls back to source-level browsing.
 */
export function hostSupportsKnowledgeDocuments(
  capabilities: { knowledgeDocuments?: boolean } | undefined,
): boolean {
  return capabilities?.knowledgeDocuments === true;
}

/**
 * 资料库提问或选区操作的范围，按从窄到宽依次为 `selection` → `page` → `topic` → `global`。
 * 窄范围下没有选中文本时，调用方可按此顺序向外逐级回退。
 *
 * How much of the library a question or an action is scoped to. The four
 * scopes are deliberately ordered from narrowest to widest so a caller can
 * fall back outward when a narrower scope has no text (`selection` -> `page`
 * -> `topic` -> `global`) without guessing at enum values.
 */
export type KnowledgeSelectionScope = 'selection' | 'page' | 'topic' | 'global';

/**
 * 资料库选区文本快照与来源位置（如 `notes/sleep-debt.md` 第 3–5 行）。
 * 由 `baseId` + `relativePath` + 行区间唯一标识；Host 实际使用前会再次限制 `snapshotText` 长度，
 * 客户端不自行拼接宿主机绝对路径。
 *
 * A captured piece of library text, plus where it came from.
 *
 * `baseId` + `relativePath` + the line range is the identity; `snapshotText`
 * is what the user actually saw, re-bounded by the Host on use. The client
 * never builds an absolute path from this — `folderPath` stays a Host-only
 * display value.
 */
export type KnowledgeSelectionAnchor = {
  baseId: string;
  scope: KnowledgeSelectionScope;
  /** Absent for `topic` / `global`, which are not bound to one document. */
  relativePath?: string;
  /** 1-based inclusive line range inside `relativePath`. */
  lineStart?: number;
  lineEnd?: number;
  /** The selection as shown, already capped by the client. */
  snapshotText: string;
  /** Short human label, e.g. `notes/sleep-debt.md · 3–5`. */
  label: string;
};

/**
 * 资料库选区菜单提供的 5 种快捷动作（复制、提问、加入对话、存为笔记、生成闪卡）。
 * The four selection actions the library menu offers, plus Copy.
 */
export type KnowledgeSelectionAction =
  | 'copy'
  | 'ask-ai'
  | 'add-to-chat'
  | 'save-note'
  | 'generate-flashcard';

/**
 * 将选区作用域向外放宽一级（`selection` → `page` → `topic` → `global`），到达 `global` 后保持不变。
 * 当窄作用域下无可用文本时供调用方执行回退。
 *
 * Narrower scopes win; widest is `global`. Used when a scope has no text.
 */
export function widenKnowledgeScope(scope: KnowledgeSelectionScope): KnowledgeSelectionScope {
  switch (scope) {
    case 'selection':
      return 'page';
    case 'page':
      return 'topic';
    case 'topic':
      return 'global';
    case 'global':
      return 'global';
  }
}

/**
 * 挂载到 Prompt 的资料库选区上下文引用卡片；Host 会重新校验边界，UI 永不构造路径。
 * Prompt context chip for a library selection. Host re-bounds; UI never builds paths.
 */
export type KnowledgeContextRef = KnowledgeSelectionAnchor & {
  kind: 'knowledge-selection';
};

const KNOWLEDGE_SELECTION_SCOPES: ReadonlySet<KnowledgeSelectionScope> = new Set([
  'selection',
  'page',
  'topic',
  'global',
]);

/**
 * 校验知识库文档相对路径是否安全：非空且长度 ≤ 512，禁止反斜杠、空字节、目录穿越（`..`）、
 * POSIX 绝对路径前缀 `/` 以及 Windows 盘符前缀。
 *
 * Relative library paths only — no `..`, drive letters, or absolute roots.
 */
export function isSafeKnowledgeRelativePath(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 512 &&
    !value.includes('\\') &&
    !value.includes('\0') &&
    !value.includes('..') &&
    !value.startsWith('/') &&
    !/^[A-Za-z]:/.test(value)
  );
}

/**
 * 提示词准备阶段与远程 Host 边界共用的 `KnowledgeContextRef` 校验函数。
 * 拦截未知 `scope`、超长字段（`baseId`/`label`/`snapshotText`）、非法或倒置行号及不安全路径（如含 `..`）；
 * `selection` / `page` 范围必须提供合法 `relativePath`。不访问宿主机文件系统。
 *
 * Shape + range gate used by prompt preparation and the remote Host boundary.
 * Rejects unknown scopes, escaped paths, and inverted line ranges. Never
 * inspects filesystem paths — callers must not log `folderPath` on failure.
 */
export function isUsableKnowledgeContextRef(ref: KnowledgeContextRef): boolean {
  if (!KNOWLEDGE_SELECTION_SCOPES.has(ref.scope)) return false;
  if (ref.baseId.length === 0 || ref.baseId.length > 256) return false;
  if (ref.label.length === 0 || ref.label.length > 512) return false;
  if (ref.snapshotText.length === 0 || ref.snapshotText.length > 64 * 1024) return false;
  if (ref.lineStart !== undefined && (!Number.isSafeInteger(ref.lineStart) || ref.lineStart < 1)) {
    return false;
  }
  if (ref.lineEnd !== undefined && (!Number.isSafeInteger(ref.lineEnd) || ref.lineEnd < 1)) {
    return false;
  }
  if (
    ref.lineStart !== undefined &&
    ref.lineEnd !== undefined &&
    ref.lineEnd < ref.lineStart
  ) {
    return false;
  }
  if (ref.scope === 'selection' || ref.scope === 'page') {
    return ref.relativePath !== undefined && isSafeKnowledgeRelativePath(ref.relativePath);
  }
  return ref.relativePath === undefined || isSafeKnowledgeRelativePath(ref.relativePath);
}
