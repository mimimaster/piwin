/**
 * @module doc-rag
 * 按目录隔离的文档索引与检索类型（供闪卡生成使用，见 `docs/specs/doc-flashcards.md`）。
 * `~/.piwin/doc-rag/` 下的 SQLite 索引只是可重建缓存，闪卡记录才是持久数据；
 * 支持的文件后缀从当前分块器（`DocChunker.supportedExtensions`）动态读取，不硬编码。
 */
/**
 * Doc RAG contracts — folder-scoped document indexing & retrieval for
 * flashcard generation. See docs/specs/doc-flashcards.md.
 *
 * Invariants: the sqlite index under `~/.piwin/doc-rag/` is a rebuildable
 * cache; cards are the truth. Supported file types come from the active
 * chunker (`supportedExtensions`), never a hardcoded list.
 */

/** 由 {@link DocChunker} 切分出的单个文档片段（含相对路径、从 1 开始的起止行号和语言标识）。 */
/** A chunk of a document, produced by a `DocChunker`. */
export type DocChunk = {
  /** Path relative to the folder root (posix, no `..`). */
  filePath: string;
  content: string;
  /** 1-based inclusive start line. */
  startLine: number;
  /** 1-based inclusive end line. */
  endLine: number;
  language: string;
};

/** 文档分块器接口（实现位于 `@piwin/doc-rag`），负责声明支持的文件扩展名并将文本切分为 {@link DocChunk}。 */
/** Splits file content into `DocChunk` units. Implementations live in `@piwin/doc-rag`. */
export type DocChunker = {
  /** Extensions this chunker can process. Dynamic — queried at runtime. */
  readonly supportedExtensions: readonly string[];
  /** Chunk a file's content into `DocChunk` units. */
  chunk(filePath: string, content: string): DocChunk[];
};

/** 扫描目录时发现的受支持文档文件摘要。 */
/** File discovered by scanning a folder. */
export type ScannedDocFile = {
  relativePath: string;
  sizeBytes: number;
  language: string;
};

/** `FolderRag.retrieve` / `doccards/retrieve` 的检索选项（`fileAllowlist` 省略表示搜索全部文件，传空数组 `[]` 视为非法）。 */
/** Options for `FolderRag.retrieve` / `doccards/retrieve`. */
export type RetrieveOptions = {
  /** Default 10. */
  limit?: number;
  /**
   * Relative paths; when non-empty, only chunks from these files are
   * eligible. An empty array is an error (caller must omit to mean "all").
   */
  fileAllowlist?: string[];
  /** Default 24_000 — token-budget proxy; truncates by whole chunks. */
  maxTotalChars?: number;
  signal?: AbortSignal;
};

/** 检索命中的文档切片，附带相关性得分与高亮片段摘要。 */
/** A retrieved chunk with ranking metadata. */
export type RetrievedChunk = DocChunk & {
  score: number;
  snippet: string;
};

/** `FolderRag.indexFolder` / `doccards/index-folder` 的目录索引选项（支持文件白名单、取消信号与阶段进度回调）。 */
/** Options for `FolderRag.indexFolder` / `doccards/index-folder`. */
export type IndexFolderOptions = {
  /** If set, only chunk these relative paths. Empty array is an error. */
  includeFiles?: string[];
  signal?: AbortSignal;
  onProgress?: (update: {
    completedFiles: number;
    totalFiles: number;
    currentFile?: string;
    stage: 'parsing' | 'chunking' | 'embedding' | 'indexing';
  }) => void;
};

/** `doccards/index-folder` 返回的索引汇总（`degraded: true` 表示未配置向量模型，退化为纯全文检索 FTS）。 */
/** Result of `doccards/index-folder`. */
export type IndexFolderResult = {
  indexed: number;
  chunks: number;
  /** True ⇒ FTS-only (no embedding provider configured). */
  degraded: boolean;
  skipped: number;
  /** Supported files that failed parse/chunk in this run. */
  failed?: number;
  warnings: string[];
};

/** `doccards/retrieve` 命令返回的检索结果及目录规范绝对路径（用于来源归属）。 */
/** Result of `doccards/retrieve`. */
export type RetrieveResult = {
  chunks: RetrievedChunk[];
  /** Canonical absolute path of the folder (for sourceFolder attribution). */
  canonicalPath: string;
  degraded: boolean;
};

/** `doccards/scan-folder` 返回的目录扫描结果（区分可直接索引的文件与缺少解析器的文件，如未配 MinerU 的 PDF）。 */
/** Result of `doccards/scan-folder`. */
export type ScanFolderResult = {
  /** Currently supported files (checkbox candidates). */
  files: ScannedDocFile[];
  /** Visible-but-unusable types (PDF without MinerU, Office without Unstructured). */
  unsupported?: import('./doc-rag-v2.js').ScannedFileV2[];
  supportedExtensions: string[];
};

/** `doccards/list-by-folder` 命令返回的目录关联闪卡列表与目录存在状态。 */
/** Result of `doccards/list-by-folder`. */
export type ListByFolderResult = {
  records: import('./flashcards.js').FlashcardRecord[];
  folderExists: boolean;
  canonicalPath: string;
};

/** `doccards/open-source` 命令返回的来源文件打开结果（仅在宿主校验路径合法后返回绝对路径）。 */
/** Result of `doccards/open-source`. */
export type OpenSourceResult = {
  opened: boolean;
  /** Absolute path the host resolved (only after host-side validation). */
  path?: string;
};

/** 应用层用来组装提示词的闪卡生成参数（如目录、选中文件、主题、难度），仅在应用内部使用，不是跨进程命令。 */
/** Generation parameters used by the app to assemble the prompt. Not an IPC command. */
export type FlashcardGenerationParams = {
  folderPath?: string;
  fileSelection?: string[];
  topic?: string;
  difficulty?: 'easy' | 'medium' | 'hard';
  count?: 'fewer' | 'standard' | 'more';
};
