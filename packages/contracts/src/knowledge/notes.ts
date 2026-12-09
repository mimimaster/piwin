/**
 * 本地优先笔记库与本地 RAG 检索类型定义（ADR 0018）。
 *
 * `~/.piwin/notes/` 下的 Markdown 文件是实际数据源，SQLite FTS 与向量索引都只是可随时重建的缓存。
 */
/**
 * Notes library contracts (local-first RAG).
 * See docs/adr/0018-notes-flashcards-local-rag.md and
 * docs/specs/notes-flashcards-rag.md.
 *
 * Invariant: markdown files under `~/.piwin/notes/` are the source of truth;
 * any sqlite index is a rebuildable cache.
 */
import type { KnowledgeConfig } from './knowledge.js';

/** 持久化笔记记录（由 Markdown 正文与 frontmatter 解析得到）。 */
/** Persisted note (markdown + frontmatter projection). */
export type NoteRecord = {
  id: string;
  /** 笔记根目录下的顶层分组目录名（如 `work`、`reading`）。 */
  /** Top-level folder grouping under the notes root. */
  collection: string;
  title: string;
  /** 剥离 frontmatter 后的纯 Markdown 正文。 */
  /** Markdown body without frontmatter. */
  content: string;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
  /** 相对于笔记根目录的文件路径（如 `work/adr-notes.md`）。 */
  /** Relative path under the notes root. */
  relativePath: string;
  /** 原始文件内容的 SHA-256 哈希，用于驱动延迟索引对账、CAS 并发写入与闪卡过期检测。 */
  /** sha256 of the raw file; drives lazy index reconcile and card staleness. */
  contentHash: string;
};

/** 新建笔记时的写入输入参数。 */
export type NoteWriteInput = {
  collection?: string;
  title: string;
  content: string;
  tags?: string[];
};

/** 更新已有笔记时的输入参数，支持基于 `expectedContentHash` 的乐观并发控制（CAS）。 */
export type NoteUpdateInput = {
  id: string;
  title?: string;
  content?: string;
  tags?: string[];
  /** 来自上次 `notes/read` 的 `contentHash` 乐观锁令牌，不匹配时拒绝覆盖写入。 */
  /** CAS token from the last `notes/read` `contentHash`. */
  expectedContentHash?: string;
};

/** 笔记检索通道模式：`auto` 在存在向量索引时走混合检索（hybrid），否则自动回退为全文检索（fts）。 */
/** Retrieval channel selection. `auto` = hybrid when embeddings exist, else fts. */
export type NoteSearchMode = 'auto' | 'fts' | 'vector' | 'hybrid';

/** 笔记检索查询条件。 */
export type NoteSearchQuery = {
  query: string;
  collection?: string;
  tags?: string[];
  /** 返回结果条数上限，默认 10。 */
  /** Default 10. */
  limit?: number;
  /** 检索通道模式，默认 `'auto'`。 */
  /** Default 'auto'. */
  mode?: NoteSearchMode;
};

/** 单条笔记检索命中结果，携带融合分数、命中通道与各阶段排名信息。 */
export type NoteSearchHit = {
  note: NoteRecord;
  /** 经倒数排名融合（RRF）后的综合得分；仅单通道执行时为该通道得分。 */
  /** Fused (RRF) score, or single-channel score when only one channel ran. */
  score: number;
  /** 命中上下文摘要片段。 */
  snippet: string;
  /** 实际召回该笔记的检索通道集合。 */
  /** Which retrievers surfaced this hit. */
  channels: Array<'fts' | 'vector'>;
  /** 各检索与重排阶段的 1-based 排名，用于召回评估与调试面板展示。 */
  /** Per-channel 1-based ranks; feeds eval and debug UI. */
  rank: { fts?: number; vector?: number; reranked?: number };
};

/**
 * 可插拔的向量嵌入后端接口（具体实现位于 `@piwin/notes`）。
 * 未配置嵌入提供方时，笔记系统保持纯 FTS 全文检索模式运行。
 */
/**
 * Pluggable embedding backend. Implementations live in `@piwin/notes`;
 * config selects one. Absent provider means FTS-only operation.
 */
export type EmbeddingProvider = {
  readonly id: string;
  readonly model: string;
  readonly dimensions: number;
  embed(texts: string[], signal?: AbortSignal): Promise<Float32Array[]>;
};

/** 可选的二阶段重排器接口，对融合召回后的候选集按查询相关性重排序。 */
/** Optional second-stage reranker over fused hits. */
export type RerankProvider = {
  readonly id: string;
  rerank(
    query: string,
    hits: NoteSearchHit[],
    signal?: AbortSignal,
  ): Promise<NoteSearchHit[]>;
};

/** 单条用户自建的召回率评估基准用例（Golden Query）。 */
/** One golden query for recall evaluation (user-owned). */
export type RecallEvalCase = {
  query: string;
  expectedNoteIds: string[];
  note?: string;
};

/** 一次召回率基准测试的汇总报告（包含 Recall@K、MRR 与逐条明细）。 */
export type RecallEvalReport = {
  runAt: string;
  mode: NoteSearchMode;
  /**
   * 只要任意用例因嵌入后端失败而降级到 FTS 即为 `true`；
   * 此时指标不能代表标称的 `mode`，禁止与非降级报告横向对比。
   */
  /**
   * True when any case degraded to FTS (embedding provider failed) — the
   * numbers then do NOT measure the labeled mode and must not be compared.
   */
  degraded?: boolean;
  k: number;
  cases: number;
  /** Top-K 内至少命中一个期望笔记 ID 的用例占比。 */
  /** Fraction of cases with at least one expected id in top k. */
  recallAtK: number;
  /** 首个期望命中排名的平均倒数排名（Mean Reciprocal Rank）。 */
  /** Mean reciprocal rank of the first expected hit. */
  mrr: number;
  perCase: Array<{
    query: string;
    /** 首个期望命中的 1-based 排名，未命中时为 `null`。 */
    /** 1-based rank of first expected hit, null when missed. */
    hitRank: number | null;
    topIds: string[];
  }>;
};

/** 笔记向量嵌入后端连接配置（密钥仅允许环境变量名或钥匙串引用，禁止明文内联）。 */
export type NotesEmbeddingConfig = {
  provider: 'openai-compatible' | 'ollama';
  baseUrl: string;
  model: string;
  /** 存放 API 密钥的环境变量名（如 `OPENAI_API_KEY`，与 `ModelProviderConfig.apiKeyEnv` 用法相同）。 */
  /** Env var name holding the API key (mirrors ModelProviderConfig.apiKeyEnv). */
  apiKeyEnv?: string;
  /** 系统钥匙串引用标识，绝不存放明文密钥。 */
  /** Keychain reference, never an inline secret. */
  apiKeyRef?: string;
  dimensions?: number;
};

/** 同步镜像到 `NotesConfig` 中的知识库扩展字段子集，用于兼容旧版远端 Host。 */
export type NotesKnowledgeExtras = Pick<
  KnowledgeConfig,
  'parser' | 'reranker' | 'extractionLlm' | 'flashcardLlm'
>;

/** 笔记子系统的全局配置。 */
export type NotesConfig = {
  /** 是否启用笔记库功能，默认 `true`。 */
  /** Default true. */
  enabled?: boolean;
  /** 向量嵌入配置；缺省时仅使用 FTS 全文检索。 */
  /** Absent = FTS-only mode. */
  embedding?: NotesEmbeddingConfig;
  /** 二阶段 LLM 重排开关，默认关闭，开启需具备可用会话模型。 */
  /** Default off; requires a configured session model. */
  rerank?: { provider: 'llm'; enabled?: boolean };
  search?: {
    defaultMode?: NoteSearchMode;
    /** 倒数排名融合（RRF）平滑常数 `k`，默认 60。 */
    /** RRF constant; default 60. */
    rrfK?: number;
  };
  /**
   * 镜像保存的 Doc Cards 知识库扩展配置，确保尚未升级支持独立 `knowledge` 配置域的
   * 远端 Host 仍能持久化 reranker、解析器与提取/制卡 LLM 设置。
   */
  /**
   * Doc Cards extras mirrored onto notes so remote Hosts that predate the
   * `knowledge` settings domain still persist reranker / parsers / LLMs.
   */
  knowledgeExtras?: NotesKnowledgeExtras;
};
