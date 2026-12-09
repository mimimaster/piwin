/**
 * @module doc-rag-v2
 * Doc Cards V2 文档解析、分块索引、知识点抽取与闪卡生成流程的数据类型。
 * 包含解析后的文档块、V2 分块与清单、异步索引/生成任务状态、检索上下文包、知识点、生成闪卡和错误码。
 */
/**
 * Doc Cards V2 job / generation types.
 * Scan returns supported `ScannedDocFile`s plus optional `unsupported`.
 */

/** 文档解析出的内容块类型（如标题 `heading`、段落 `paragraph`、表格 `table`、代码块 `code`）。 */
export type ParsedBlockType =
  | 'title'
  | 'heading'
  | 'paragraph'
  | 'list'
  | 'table'
  | 'code'
  | 'quote';

/** 单个解析后的文档块，保留标题路径、页码和行号范围，便于跳转回原文。 */
export type ParsedBlock = {
  blockId: string;
  order: number;
  type: ParsedBlockType;
  text: string;
  headingPath?: string[];
  page?: number;
  startLine?: number;
  endLine?: number;
};

/** 解析完成的整篇文档，记录解析器版本与剥离出的 frontmatter 元数据（各块行号仍从原文件第 1 行起算）。 */
export type ParsedDocument = {
  documentId: string;
  relativePath: string;
  title?: string;
  blocks: ParsedBlock[];
  parser: { id: string; version: string };
  /**
   * Frontmatter fields, when the parser strips a leading frontmatter block
   * (e.g. markdown `---\n...\n---`) before producing `blocks`. `startLine`/
   * `endLine` on every block still count from line 1 of the original file —
   * stripping frontmatter for embedding never shifts the line-number contract.
   */
  metadata?: Record<string, unknown>;
};

/**
 * V2 文档索引切片，包含内容哈希、前后相邻切片 ID、解析器/分块器版本以及从父文档复制的 `metadata`，
 * 检索或扩展上下文时无需再查父文档。
 */
export type DocChunkV2 = {
  chunkId: string;
  documentId: string;
  folderKey: string;
  relativePath: string;
  content: string;
  contentHash: string;
  headingPath?: string[];
  sourceOrder: number;
  startLine?: number;
  endLine?: number;
  pageStart?: number;
  pageEnd?: number;
  previousChunkId?: string;
  nextChunkId?: string;
  language?: string;
  tokenCount: number;
  parserId: string;
  parserVersion: string;
  chunkerId: string;
  chunkerVersion: string;
  /** Denormalized from the parent `ParsedDocument.metadata` so retrieval needs no extra lookup. */
  metadata?: Record<string, unknown>;
};

/** V2 目录扫描出的单条文件信息，标明可索引或不可用原因（如未配置 MinerU 解析 PDF、不支持该文件类型）。 */
export type ScannedFileV2 = {
  relativePath: string;
  extension: string;
  sizeBytes: number;
  support: 'supported' | 'unsupported';
  unsupportedReason?:
    | 'MINERU_NOT_CONFIGURED'
    | 'UNSTRUCTURED_NOT_CONFIGURED'
    | 'UNSUPPORTED_FILE_TYPE';
};

/** 单篇文档在 V2 索引流程中的处理状态（如 `PARSING`、`EMBEDDING`、`READY`、`FAILED`）。 */
export type DocumentIndexStatus =
  | 'DISCOVERED'
  | 'PARSING'
  | 'CHUNKING'
  | 'EMBEDDING'
  | 'INDEXING'
  | 'READY'
  | 'FAILED'
  | 'UNSUPPORTED';

/** 单篇文档的持久化索引清单，用于基于 `fileHash` 的增量索引判定与错误追踪。 */
export type DocumentManifest = {
  documentId: string;
  folderKey: string;
  relativePath: string;
  extension: string;
  fileSize: number;
  fileHash: string;
  status: DocumentIndexStatus;
  lastErrorCode?: string;
  lastErrorMessage?: string;
  indexedAt?: string;
  /** Frontmatter fields parsed off this document, when the source had any. */
  metadata?: Record<string, unknown>;
};

/** 目录索引异步任务状态（`COMPLETED_DEGRADED` 表示降级完成，如未配向量模型退回纯全文检索，或跳过了部分失败文件）。 */
export type IngestionJobStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'COMPLETED'
  | 'COMPLETED_DEGRADED'
  | 'FAILED'
  | 'CANCELED';

/** 目录入库索引作业的完整进度与阶段统计快照。 */
export type IngestionJob = {
  id: string;
  folderKey: string;
  workspaceName: string;
  folderPath: string;
  includeFiles: string[];
  status: IngestionJobStatus;
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
  skippedUnsupported: number;
  stageCounts: { parsing: number; chunking: number; embedding: number; indexing: number };
  warnings: Array<{ file: string; code: string; message: string }>;
  startedAt?: string;
  completedAt?: string;
};

/** 提交目录索引请求后的异步受理回执。 */
export type IndexFolderAccepted = {
  jobId: string;
  status: 'PENDING' | 'RUNNING';
};

/** 闪卡生成异步任务的各阶段状态（从 `CHECKING_INDEX`、`RETRIEVING`、`EXTRACTING_KNOWLEDGE` 到 `PERSISTING`、`COMPLETED`）。 */
export type GenerationJobStatus =
  | 'PENDING'
  | 'CHECKING_INDEX'
  | 'RETRIEVING'
  | 'RERANKING'
  | 'ASSEMBLING_CONTEXT'
  | 'EXTRACTING_KNOWLEDGE'
  | 'PROCESSING_KNOWLEDGE'
  | 'GENERATING_CARDS'
  | 'VALIDATING'
  | 'PERSISTING'
  | 'OPENING_SESSION'
  | 'COMPLETED'
  | 'COMPLETED_DEGRADED'
  | 'FAILED'
  | 'CANCELED';

/** 单次文档闪卡生成任务的运行状态与结果摘要（含生成的卡片 ID 列表、会话 ID 与不含密钥的失败原因）。 */
export type GenerationJob = {
  id: string;
  folderKey: string;
  folderPath: string;
  workspaceName: string;
  includeFiles: string[];
  topic?: string;
  status: GenerationJobStatus;
  sequenceId?: string;
  createdCardIds?: string[];
  sessionId?: string;
  created?: number;
  skipped?: number;
  startedAt?: string;
  completedAt?: string;
  /** Safe failure reason for FAILED / CANCELED. Never a secret. */
  error?: string;
};

/** 发起 V2 文档闪卡生成的请求参数（目录、可选文件白名单、主题、难度、密度与目标卡组）。 */
export type FlashcardGenerationRequest = {
  folder: string;
  includeFiles?: string[];
  topic?: string;
  difficulty?: 'easy' | 'medium' | 'hard';
  density?: 'concise' | 'standard' | 'detailed';
  deck?: string;
};

/** 装配进检索上下文包的单条来源切片，记录召回通道（混合/FTS/邻接）及检索与重排得分。 */
export type ContextPackSource = {
  chunkId: string;
  documentId: string;
  relativePath: string;
  headingPath?: string[];
  startLine?: number;
  endLine?: number;
  pageStart?: number;
  pageEnd?: number;
  text: string;
  retrievalScore?: number;
  rerankScore?: number;
  retrievedBy: 'hybrid' | 'fts' | 'neighbor';
  /** Frontmatter fields off the parent document, when the source had any. */
  metadata?: Record<string, unknown>;
};

/** 传给知识抽取阶段的聚合上下文包，标明实际检索模式（`hybrid` 或降级后的 `fts_only`）。 */
export type ContextPack = {
  query: string;
  folderKey: string;
  retrievalMode: 'hybrid' | 'fts_only';
  degraded: boolean;
  sources: ContextPackSource[];
};

/** 知识点类型分类（如定义 `definition`、机制 `mechanism`、对比 `comparison`、公式 `formula`）。 */
export type KnowledgePointType =
  | 'definition'
  | 'fact'
  | 'property'
  | 'structure'
  | 'mechanism'
  | 'reason'
  | 'relationship'
  | 'comparison'
  | 'procedure'
  | 'application'
  | 'example'
  | 'exception'
  | 'formula';

/** 知识抽取阶段产出的原始知识点（使用临时 `tempId`，尚未完成去重、排序与稳定 ID 分配）。 */
export type RawKnowledgePoint = {
  tempId: string;
  concept: string;
  statement: string;
  type: KnowledgePointType;
  importance: number;
  sourceChunkIds: string[];
};

/** 经过去重、排序并分配稳定 `id` 后的知识点，作为闪卡生成的输入。 */
export type KnowledgePoint = {
  id: string;
  concept: string;
  statement: string;
  type: KnowledgePointType;
  importance: number;
  sourceChunkIds: string[];
  sourceOrder: number;
};

/** 由知识点生成的单张闪卡草稿（支持问答卡与 `{{cN::answer}}` 填空卡），保留知识点与来源切片溯源链接。 */
export type GeneratedFlashcard = {
  position: number;
  model?: import('./flashcards.js').FlashcardModel;
  front?: string;
  back?: string;
  /** Cloze passage with `{{cN::answer}}` markers when model is `cloze`. */
  text?: string;
  cardType: string;
  relationFromPrevious?: string;
  knowledgePointIds: string[];
  sourceChunkIds: string[];
};

/** 单次生成任务产出的有序闪卡序列视图。 */
export type DocCardSequenceView = {
  sequenceId: string;
  generationId: string;
  workspaceName: string;
  cardIds: string[];
};

/** Doc Cards V2 索引与闪卡生成流程的错误码（如 `MINERU_NOT_CONFIGURED`、`INDEX_NOT_READY`、`NO_VALID_FLASHCARDS`）。 */
export type DoccardsErrorCode =
  | 'UNSUPPORTED_FILE_TYPE'
  | 'MINERU_NOT_CONFIGURED'
  | 'UNSTRUCTURED_NOT_CONFIGURED'
  | 'PARSER_FAILED'
  | 'INDEX_NOT_READY'
  | 'INDEX_FAILED'
  | 'INDEX_RUNNING'
  | 'NO_SUPPORTED_FILES'
  | 'HOST_RESTARTED'
  | 'GENERATION_RUNNING'
  | 'NO_RETRIEVAL_RESULTS'
  | 'RERANKER_FAILED'
  | 'KNOWLEDGE_EXTRACTION_FAILED'
  | 'NO_VALID_KNOWLEDGE_POINTS'
  | 'FLASHCARD_GENERATION_FAILED'
  | 'NO_VALID_FLASHCARDS'
  | 'GENERATION_MODEL_NOT_CONFIGURED';
