/**
 * 共享知识平面（Knowledge Plane）的服务接口与配置结构（Doc Cards V2）。
 *
 * - 定义笔记搜索与文档 RAG 共用的向量嵌入和重排接口（`SharedEmbeddingProvider`、`SharedReranker`），
 *   实现位于 `@piwin/notes` 等包，由 Host 启动时注入，避免包间循环依赖。
 * - 定义文档解析、分块、向量化、检索融合、重排、上下文窗口及 LLM 抽取/制卡配置。
 * - 外部服务鉴权只保存环境变量名（`apiKeyEnv`）或密钥引用 ID（`apiKeyRef`），不保存明文 API Key。
 */
/**
 * Shared knowledge-plane provider config (Doc Cards V2).
 *
 * Types only in P0 — `PiwinConfig.knowledge` is unwired until P1.
 * Secrets stay as env/ref names, never inline keys.
 */

/** 单个文档目录默认允许扫描/索引的文件数量上限，防止误选大目录导致索引失控。 */
/** Default upper bound on files scanned/indexed per document folder. */
export const DEFAULT_MAX_FILES = 2_000;
/** 文档类目录的默认文件数上限别名（与 `DEFAULT_MAX_FILES` 保持一致）。 */
export const DEFAULT_MAX_DOC_FILES = 2_000;

/**
 * 供笔记搜索与文档 RAG 共用的通用向量嵌入端口。
 * 具体实现位于 `@piwin/notes`，由 Host 运行时按依赖倒置注入。
 */
/**
 * Generic embedding port for notes + doc-rag.
 * Implementations live in `@piwin/notes`; Host injects them.
 */
export type SharedEmbeddingProvider = {
  readonly providerId: string;
  readonly modelId: string;
  /** 可选的固定向量维度；提供方支持截断或校验时用于一致性检查。 */
  readonly dimension?: number;
  /** 批量计算文档分块的嵌入向量，支持通过 `signal` 中止长耗时请求。 */
  embedDocuments(texts: string[], signal?: AbortSignal): Promise<number[][]>;
  /** 计算单条检索查询的嵌入向量。 */
  embedQuery(text: string, signal?: AbortSignal): Promise<number[]>;
};

/**
 * 通用重排器端口，面向抽象 `{ id, text }` 候选列表而非特定领域的 `NoteSearchHit`，
 * 以便笔记检索与文档 RAG 共用同一重排实现。
 */
/** Reranker over { id, text } — not NoteSearchHit. */
export type SharedReranker = {
  readonly providerId: string;
  readonly modelId: string;
  /** 按查询相关性对候选文档重新打分并截断返回前 `topK` 条结果。 */
  rerank(
    input: {
      query: string;
      documents: Array<{ id: string; text: string }>;
      topK: number;
    },
    signal?: AbortSignal,
  ): Promise<Array<{ id: string; score: number }>>;
};

/** 知识平面 HTTP 服务的通用鉴权配置；仅允许间接引用密钥，禁止明文落盘。 */
export type KnowledgeHttpAuth = {
  /** 保存 API Key 的环境变量名。 */
  /** Env var name holding the API key. */
  apiKeyEnv?: string;
  /** 密钥链 / SecretRef 引用 ID，绝不存放明文密钥。 */
  /** Keychain / SecretRef id. Never an inline secret. */
  apiKeyRef?: string;
};

/** 基于 HTTP 接口的文档解析服务（如 Unstructured）配置。 */
export type KnowledgeParserHttpConfig = KnowledgeHttpAuth & {
  enabled?: boolean;
  mode?: 'http';
  baseUrl?: string;
  timeoutMs?: number;
  maxConcurrency?: number;
};

/** MinerU 文档解析配置，支持远程 HTTP 服务与本地命令行（`local-command`）两种执行模式。 */
export type KnowledgeMineruConfig = KnowledgeHttpAuth & {
  enabled?: boolean;
  mode?: 'http' | 'local-command';
  baseUrl?: string;
  /** `mode === 'local-command'` 时调用的本地可执行命令模板。 */
  command?: string;
  timeoutMs?: number;
  maxConcurrency?: number;
};

/** 文档结构化递归分块参数，控制目标分块大小、硬上限、短块合并阈值与相邻重叠长度。 */
export type KnowledgeChunkingConfig = {
  strategy?: 'structure_recursive';
  targetMinTokens?: number;
  targetMaxTokens?: number;
  hardMaxTokens?: number;
  /** 低于该 token 数的碎片块尝试与相邻块合并。 */
  mergeBelowTokens?: number;
  overlapTokens?: number;
};

/** 知识平面向量嵌入服务配置（支持 OpenAI 兼容接口或本地 Ollama）。 */
export type KnowledgeEmbeddingConfig = KnowledgeHttpAuth & {
  enabled?: boolean;
  provider?: 'openai-compatible' | 'ollama';
  baseUrl?: string;
  model?: string;
  dimension?: number;
  batchSize?: number;
  timeoutMs?: number;
  maxConcurrency?: number;
};

/** 混合检索召回配额配置，分别约束向量召回、全文 FTS 召回及融合后的候选上限。 */
export type KnowledgeRetrievalConfig = {
  vectorTopK?: number;
  ftsTopK?: number;
  fusedTopK?: number;
};

/** 检索重排服务配置；`failureMode` 决定重排服务异常时降级回退原排序（`fallback`）或直接报错（`fail`）。 */
export type KnowledgeRerankerConfig = KnowledgeHttpAuth & {
  enabled?: boolean;
  provider?: string;
  baseUrl?: string;
  model?: string;
  topK?: number;
  timeoutMs?: number;
  failureMode?: 'fallback' | 'fail';
};

/** 命中分块扩展上下文窗口配置，用于补全前后邻近分块并限制送入模型的总 token 上限。 */
export type KnowledgeContextConfig = {
  neighborBefore?: number;
  neighborAfter?: number;
  maxTokens?: number;
};

/** 知识抽取或闪卡生成阶段使用的 LLM 参数配置。 */
export type KnowledgeLlmConfig = {
  /** 指向已配置模型目录中的 provider + model 引用标识。 */
  /** Resolves to an existing provider + model id. */
  modelRef?: string;
  temperature?: number;
  maxOutputTokens?: number;
};

/** 知识点去重与筛选阈值配置。 */
export type KnowledgePointsConfig = {
  /** 文本相似度超过该阈值（如 0.85）时视为重复知识点并合并。 */
  dedupSimilarity?: number;
  /** 低于该重要度分数的知识点将被过滤。 */
  minimumImportance?: number;
};

/** 知识后台任务并发度配置，分别隔离摄入索引与卡片生成两类负载。 */
export type KnowledgeJobsConfig = {
  ingestionConcurrency?: number;
  generationConcurrency?: number;
};

/** 知识平面总配置入口（挂载于 `PiwinConfig.knowledge`）。 */
export type KnowledgeConfig = {
  parser?: {
    unstructured?: KnowledgeParserHttpConfig;
    mineru?: KnowledgeMineruConfig;
  };
  chunking?: KnowledgeChunkingConfig;
  embedding?: KnowledgeEmbeddingConfig;
  retrieval?: KnowledgeRetrievalConfig;
  reranker?: KnowledgeRerankerConfig;
  context?: KnowledgeContextConfig;
  extractionLlm?: KnowledgeLlmConfig;
  flashcardLlm?: KnowledgeLlmConfig;
  knowledgePoints?: KnowledgePointsConfig;
  jobs?: KnowledgeJobsConfig;
};
