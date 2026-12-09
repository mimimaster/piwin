/**
 * @module knowledge-base
 * 统一知识库（Unified Knowledge Base）接口定义（见 `docs/specs/2026-09-11-unified-knowledge-base.md`）。
 * 将内置笔记库（`@piwin/notes`）、LLM Wiki 与 `@piwin/doc-rag` 目录索引整合为统一的知识库入口；
 * 知识库清单由 Host 统一维护，客户端不本地缓存目录列表。包含 ID 编解码、引用结果、Wiki 提炼与防冲突更新、
 * 外部端点连通测试及 IPC 命令与变更推送。
 *
 * Unified knowledge base (docs/specs/2026-09-11-unified-knowledge-base.md).
 *
 * One user-facing "knowledge base" concept over two engines: the built-in
 * notes library (`@piwin/notes`) and user folders indexed by `@piwin/doc-rag`.
 * The Host owns the registry; clients never keep their own folder list.
 */
import type { KnowledgeWorkspaceHostCommand } from './knowledge-workspace.js';
import type {
  KnowledgeDocumentListCommand,
  KnowledgeDocumentReadCommand,
} from './knowledge-library.js';

/** 知识库类型：内置笔记库（`notes`）、用户文件夹索引库（`folder`）或 LLM Wiki（`wiki`）。 */
export type KnowledgeBaseKind = 'notes' | 'folder' | 'wiki';

/**
 * 知识库实时状态（每次读取时按实际索引情况计算，不落盘保存）：
 * - `notes`：`empty` | `ready`
 * - `folder`：`missing`（目录不存在）| `not-indexed` | `indexing` | `ready` | `partial`（部分文档失败）
 * - `wiki`：`empty` | `ready`
 *
 * Derived at read time, never persisted in the registry.
 * - notes: `empty` | `ready`
 * - folder: `missing` | `not-indexed` | `indexing` | `ready` | `partial`
 * - wiki: `empty` | `ready`
 */
export type KnowledgeBaseState =
  | 'empty'
  | 'missing'
  | 'not-indexed'
  | 'indexing'
  | 'ready'
  | 'partial';

/**
 * 内置笔记库的固定知识库 ID。
 * The built-in notes library always uses this id.
 */
export const NOTES_KNOWLEDGE_BASE_ID = 'notes';

/**
 * 内置 Wiki 知识库的固定知识库 ID。
 * The built-in wiki knowledge base always uses this id.
 */
export const WIKI_KNOWLEDGE_BASE_ID = 'wiki';

const FOLDER_ID_PREFIX = 'folder:';
const FOLDER_KEY_PATTERN = /^[0-9a-f]{16}$/;

/**
 * 将 `doc-rag` 的 16 位十六进制 `folderKey` 拼装为目录知识库 ID（如 `folder:a1b2c3d4e5f60718`）。
 * 复用 `folderKey` 后，即使注册表丢失也能从 `~/.piwin/doc-rag/<folderKey>/.source-path` 重建映射。
 *
 * Folder base ids reuse doc-rag's `folderKey` so a lost registry can be
 * rebuilt from `~/.piwin/doc-rag/<folderKey>/.source-path` sidecars.
 */
export function folderKnowledgeBaseId(folderKey: string): string {
  return `${FOLDER_ID_PREFIX}${folderKey}`;
}

/** 解析后的知识库结构化标识。 */
export type ParsedKnowledgeBaseId =
  | { kind: 'notes' }
  | { kind: 'wiki' }
  | { kind: 'folder'; folderKey: string };

/**
 * 解析知识库 ID（如 `'notes'`、`'wiki'` 或 `'folder:<16位十六进制>'`）；格式不合法时返回 `null`。
 */
export function parseKnowledgeBaseId(id: string): ParsedKnowledgeBaseId | null {
  if (id === NOTES_KNOWLEDGE_BASE_ID) {
    return { kind: 'notes' };
  }
  if (id === WIKI_KNOWLEDGE_BASE_ID) {
    return { kind: 'wiki' };
  }
  if (!id.startsWith(FOLDER_ID_PREFIX)) {
    return null;
  }
  const folderKey = id.slice(FOLDER_ID_PREFIX.length);
  return FOLDER_KEY_PATTERN.test(folderKey) ? { kind: 'folder', folderKey } : null;
}

/** 面向列表展示与状态监控的单个知识库摘要。 */
export type KnowledgeBaseSummary = {
  id: string;
  kind: KnowledgeBaseKind;
  name: string;
  /** Canonical absolute Host path. Folder bases only. */
  folderPath?: string;
  state: KnowledgeBaseState;
  /** No embedding provider: retrieval runs full-text only. */
  degraded: boolean;
  /** Note count, or READY document count for folders. */
  documentCount: number;
  /** Folder bases: documents whose last ingestion FAILED. */
  failedDocumentCount?: number;
  chunkCount?: number;
  lastIndexedAt?: string;
  lastUsedAt?: string;
  createdAt?: string;
};

/** One retrieved passage, addressable by the `[ref]` marker the model writes. */
export type KnowledgeCitation = {
  /**
   * 1-based marker. Unique across every knowledge tool result within one
   * session run, so `[n]` in the assistant reply resolves to exactly one
   * citation. `knowledge/search` numbers from 1 per call.
   */
  ref: number;
  baseId: string;
  baseName: string;
  kind: KnowledgeBaseKind;
  /** Note title, or the folder-relative path. */
  title: string;
  noteId?: string;
  relativePath?: string;
  headingPath?: string[];
  startLine?: number;
  endLine?: number;
  pageStart?: number;
  pageEnd?: number;
  text: string;
  score?: number;
  /**
   * Frontmatter fields parsed off the source document (notes always carry
   * `title`/`tags`; sources without frontmatter omit this entirely).
   */
  metadata?: Record<string, unknown>;
};

/** 检索时跳过某个知识库的原因（如目录丢失 `missing`、尚未建索引 `not-indexed` 或正在索引 `indexing`）。 */
export type KnowledgeSearchSkipReason = 'unknown' | 'missing' | 'not-indexed' | 'indexing' | 'error';

/** `knowledge/search` 返回的引用片段列表、降级库清单及跳过原因明细。 */
export type KnowledgeSearchResult = {
  citations: KnowledgeCitation[];
  /**
   * 仅执行全文检索（无向量嵌入）的降级知识库 ID 列表。
   * Searched bases that ran full-text only.
   */
  degradedBaseIds: string[];
  /**
   * 未能参与检索的知识库及跳过原因。
   * Requested bases that could not be searched.
   */
  skipped: Array<{ baseId: string; reason: KnowledgeSearchSkipReason; message?: string }>;
};

/** 知识检索默认返回条数上限。 */
export const KNOWLEDGE_SEARCH_DEFAULT_LIMIT = 8;
/** 知识检索允许请求的最大条数硬上限。 */
export const KNOWLEDGE_SEARCH_MAX_LIMIT = 30;

/**
 * 暴露给模型的知识库工具名常量。
 * 注意：`note_search`/`note_read` 不与本组工具并存，但用于枚举笔记的 `note_list` 仍保留注册。
 *
 * Agent tool names. `note_search`/`note_read` are not registered alongside these; `note_list` (enumerate notes) still is.
 */
export const KNOWLEDGE_TOOL_NAMES = {
  list: 'knowledge_list',
  search: 'knowledge_search',
  read: 'knowledge_read',
} as const;

/** `ToolResult.details.kind` 的类型标识常量，用于标记知识库引用数据。 */
export const KNOWLEDGE_CITATIONS_DETAILS_KIND = 'knowledge-citations';

/**
 * `knowledge_search` / `knowledge_read` 写入 `ToolResult.details` 的引用详情，供客户端渲染引用卡片。
 * `ToolResult.details` of `knowledge_search` / `knowledge_read`, read by clients to render citations.
 */
export type KnowledgeToolDetails = {
  kind: typeof KNOWLEDGE_CITATIONS_DETAILS_KIND;
  citations: KnowledgeCitation[];
  degradedBaseIds: string[];
};

/**
 * 从未知类型的 `ToolResult.details` 中安全提取 `KnowledgeToolDetails`。
 * 仅当 `kind` 匹配且 `citations` 为数组时返回结果，否则返回 `null`；缺省 `degradedBaseIds` 补为空数组。
 */
export function readKnowledgeToolDetails(details: unknown): KnowledgeToolDetails | null {
  if (typeof details !== 'object' || details === null) {
    return null;
  }
  const candidate = details as Partial<KnowledgeToolDetails>;
  if (candidate.kind !== KNOWLEDGE_CITATIONS_DETAILS_KIND || !Array.isArray(candidate.citations)) {
    return null;
  }
  return {
    kind: KNOWLEDGE_CITATIONS_DETAILS_KIND,
    citations: candidate.citations,
    degradedBaseIds: Array.isArray(candidate.degradedBaseIds) ? candidate.degradedBaseIds : [],
  };
}

/** `knowledge/open-source` 的打开定位结果：笔记返回 `noteId`，目录文档返回绝对路径与起止位置。 */
export type KnowledgeOpenSourceResult =
  | { kind: 'notes'; noteId: string }
  | {
      kind: 'folder';
      absolutePath: string;
      startLine?: number;
      pageStart?: number;
      /**
       * 本地 Host 已直接调用系统打开文件时为 `true`。
       * True when the Host opened the file itself (local Host only).
       */
      opened: boolean;
    };

/** `knowledge/bases/list` 的返回数据。 */
export type KnowledgeBaseListResult = { bases: KnowledgeBaseSummary[] };
/** 知识库新增或重命名后的返回数据。 */
export type KnowledgeBaseMutationResult = { base: KnowledgeBaseSummary };
/** `knowledge/bases/remove` 的返回数据。 */
export type KnowledgeBaseRemoveResult = { removed: true; baseId: string };
/** `session/set-knowledge-bases` 返回的会话已挂载知识库 ID 列表。 */
export type SessionKnowledgeBasesResult = { sessionId: string; baseIds: string[] };

/** LLM Wiki 概览列表中的单条概念摘要项。 */
export type WikiConceptItem = {
  title: string;
  slug: string;
  summary?: string;
  tags: string[];
  updatedAt: string;
  relativePath: string;
};

/** Wiki 页面类型：`concept`（概念页）、`note`（笔记页）或 `topic`（主题页）。 */
export type WikiPageKind = 'concept' | 'note' | 'topic';

/** 单个 Wiki 概念页的完整详情，含正文、关联链接、来源切片及更新防冲突用的 `contentHash`。 */
export type WikiConceptDetail = {
  title: string;
  slug: string;
  content: string;
  summary?: string;
  tags: string[];
  aliases?: string[];
  links: string[];
  updatedAt: string;
  relativePath: string;
  /** Provenance captured at create time; absent on pages written before sources. */
  sources?: WikiSourceRef[];
  /** sha256 of the raw file; CAS token for `knowledge/wiki/update`. */
  contentHash?: string;
  /** Defaults to `concept` when omitted (pages written before kinds). */
  kind?: WikiPageKind;
};

/** One material slice a wiki page was saved from. Identity is base + path. */
export type WikiSourceRef = {
  baseId: string;
  relativePath: string;
  lineStart?: number;
  lineEnd?: number;
  snapshotText?: string;
};

/** Create a wiki concept. Host refuses when the slug already exists. */
export type WikiWriteInput = {
  title: string;
  content: string;
  summary?: string;
  tags?: string[];
  sources?: WikiSourceRef[];
  logMessage?: string;
  kind?: WikiPageKind;
};

/** Patch an existing wiki page. `expectedContentHash` is the last `wiki/concept` hash. */
export type WikiUpdateInput = {
  slug: string;
  expectedContentHash: string;
  title?: string;
  content?: string;
  summary?: string;
  tags?: string[];
  sources?: WikiSourceRef[];
  kind?: WikiPageKind;
  logMessage?: string;
};

/** `knowledge/wiki/overview` 返回的 Wiki 索引页、日志片段及概念目录。 */
export type WikiOverviewResult = {
  indexContent: string;
  logSnippet: string;
  concepts: WikiConceptItem[];
  totalConcepts: number;
};

/** One concept distilled from a source base, plus where it came from. */
export type WikiDistillResult = {
  concept: WikiConceptDetail;
  /** Source base the raw slices were read from. */
  baseId: string;
  /** Relative paths of the slices that fed the synthesis. */
  sourcePaths: string[];
};

/** Existing wiki page that the draft might update instead of creating. */
export type WikiRelatedPage = {
  slug: string;
  title: string;
  summary?: string;
  reason: 'same-slug' | 'title' | 'tag';
};

/** Synthesised concept that has not been written yet. */
export type WikiDistillDraft = {
  title: string;
  summary: string;
  tags: string[];
  content: string;
  sources: WikiSourceRef[];
  relatedPages: WikiRelatedPage[];
  existingPage?: {
    slug: string;
    title: string;
    content: string;
    contentHash: string;
  };
};

/** Which knowledge capability endpoint a Host-side connection probe targets. */
export type KnowledgeConnectionTestKind = 'embedding' | 'reranker' | 'mineru' | 'unstructured';

/**
 * Host 侧知识端点连通性探活结果，返回耗时与（嵌入端点可选的）向量维度。
 */
export type KnowledgeConnectionTestResult = {
  durationMs: number;
  /**
   * 嵌入模型探活时返回服务端实际输出的向量维度。
   * Embedding probes report the vector width the endpoint returned.
   */
  dimension?: number;
};

/**
 * Probes one knowledge endpoint from the Host.
 *
 * The desktop WebView runs under a CSP with `connect-src 'self' ipc: …`, so a
 * renderer-side fetch to an embedding / reranker / parser base URL never leaves
 * the app. The probe therefore runs where the network is — the Host — and only
 * the timings travel back.
 *
 * `baseUrl` / `model` carry the live draft values: the point of the button is
 * to test before saving. `apiKey` is one-shot and never persisted;
 * `apiKeyRef` / `apiKeyEnv` are resolved by the Host secret store so a stored
 * key never travels back into the renderer.
 */
export type KnowledgeConnectionTestCommand = {
  id?: string;
  type: 'knowledge/test-connection';
  kind: KnowledgeConnectionTestKind;
  baseUrl: string;
  provider?: 'openai-compatible' | 'ollama';
  model?: string;
  apiKey?: string;
  apiKeyRef?: string;
  apiKeyEnv?: string;
};

/** Lists embedding model IDs from the draft endpoint without changing config.
 * A remote shell may send a redacted stored-secret marker; Host resolves its
 * saved credential. A just-typed apiKey is used only for this request.
 */
export type KnowledgeEmbeddingModelsDiscoverCommand = {
  id?: string;
  type: 'knowledge/embedding-models/discover';
  baseUrl: string;
  apiKey?: string;
  apiKeyRef?: string;
  apiKeyEnv?: string;
};

/** 统一知识库相关的 Host IPC 命令集合（如知识库增删改查、跨库检索、Wiki 提炼与更新、连通测试及文档浏览）。 */
export type KnowledgeBaseHostCommand =
  | { id?: string; type: 'knowledge/bases/list' }
  /** Idempotent: re-adding a registered folder returns the existing base. */
  | { id?: string; type: 'knowledge/bases/add'; folderPath: string; name?: string }
  | { id?: string; type: 'knowledge/bases/rename'; baseId: string; name: string }
  /** `deleteIndex` also drops `~/.piwin/doc-rag/<folderKey>/`. The notes base cannot be removed. */
  | { id?: string; type: 'knowledge/bases/remove'; baseId: string; deleteIndex: boolean }
  /** Omitted `baseIds` searches every `ready` / `partial` base. */
  /**
   * `tags` narrows the candidate set (frontmatter `metadata.tags` equality,
   * any-of) *before* ranking and `limit` — never a post-hoc filter on results,
   * or a match past the cut would come back as no results. Not a relevance signal.
   */
  | {
      id?: string;
      type: 'knowledge/search';
      query: string;
      baseIds?: string[];
      tags?: string[];
      limit?: number;
    }
  | { id?: string; type: 'knowledge/open-source'; citation: KnowledgeCitation; openFile?: boolean }
  /** Replaces the session's mounted bases. Unknown ids are rejected. */
  | { id?: string; type: 'session/set-knowledge-bases'; sessionId: string; baseIds: string[] }
  /** LLM Wiki overview (index, log snippet, concept summaries). */
  | { id?: string; type: 'knowledge/wiki/overview' }
  /** Read full detail of one concept by slug or name. */
  | { id?: string; type: 'knowledge/wiki/concept'; slug: string }
  /**
   * Synthesises one wiki concept from a source base's indexed slices and
   * writes it into the wiki (INDEX.md and LOG.md follow). Needs a configured
   * model; `topic` narrows which slices are retrieved.
   */
  | { id?: string; type: 'knowledge/wiki/distill'; baseId: string; topic?: string }
  /** Synthesise a draft without writing. `relativePaths` limits retrieval to those files. */
  | {
      id?: string;
      type: 'knowledge/wiki/distill-draft';
      baseId: string;
      topic?: string;
      relativePaths?: string[];
    }
  /** Create-only: never overwrites an existing concept file. */
  | { id?: string; type: 'knowledge/wiki/write'; input: WikiWriteInput }
  /** CAS update: refuses when the file no longer matches `expectedContentHash`. */
  | { id?: string; type: 'knowledge/wiki/update'; input: WikiUpdateInput }
  /** Connectivity probe for one configured knowledge endpoint (see the type above). */
  | KnowledgeConnectionTestCommand
  | KnowledgeEmbeddingModelsDiscoverCommand
  /** Workspace-level reads (topic collections). See `knowledge-workspace.ts`. */
  | KnowledgeWorkspaceHostCommand
  /** Bounded document browsing and reading. See `knowledge-library.ts`. */
  | KnowledgeDocumentListCommand
  | KnowledgeDocumentReadCommand;

/**
 * 知识库清单或索引状态变化时推送的最新完整列表。
 * Full list on any registry or derived-state change.
 */
export type KnowledgeBasesChangedPush = {
  type: 'knowledge/bases-changed';
  bases: KnowledgeBaseSummary[];
};

/**
 * 判断 Host 是否支持统一知识库能力；旧版 Host 未声明该开关时，客户端回退到笔记/闪卡入口。
 * Old Hosts omit this flag; clients fall back to the flashcards / notes entries.
 */
export function hostSupportsKnowledgeBases(
  capabilities: { knowledgeBases?: boolean } | undefined,
): boolean {
  return capabilities?.knowledgeBases === true;
}
