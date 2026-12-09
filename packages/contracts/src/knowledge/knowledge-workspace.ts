/**
 * 知识工作区条目身份与主题集合定义（知识产品整合 Stage 0）。
 *
 * - 将知识条目的持久 ID（`KnowledgeContentId`）与显示标题分离：同一份资料被多个集合或引用指向时，
 *   仍保持同一身份，避免重复制卡或因入口不同导致 FSRS 复习进度重置。
 * - Stage 0 先固定只读查询接口与能力检测函数，集合创建与成员写入在资料库阶段补齐（见 `docs/adr/0103-knowledge-workspace-integration.md`）。
 */
/**
 * Knowledge workspace identity and collections (knowledge product integration,
 * stage 0 protocol).
 *
 * Identity is deliberately separate from the display title: one material keeps
 * one identity no matter how many collections, citations or readings point at
 * it, so a card never gets duplicated and an FSRS review record never resets
 * because the same source was reachable from two places.
 *
 * Stage 0 freezes this shape before any writer exists. Collections are
 * read-only today; material membership is added with the materials library.
 * See `docs/adr/0103-knowledge-workspace-integration.md`.
 */

/**
 * 单个知识条目的唯一标识（按内容类型区分）：
 *
 * - `notes`：按笔记 ID 定位（如 `{ kind: 'notes', noteId: 'n_123' }`）。
 * - `material`：按知识库 `baseId` 与相对路径 `relativePath` 定位。
 * - `wiki`：当前按概念页相对路径定位，后续随 Wiki 版本体系改为稳定页面 ID。
 * - `card`：按闪卡条目 ID 定位。
 */
/**
 * Identity of one knowledge item.
 *
 * `wiki` uses the concept's relative path because that is the only durable
 * identity the wiki store has today; a stable page id replaces it together
 * with the wiki revision work, and the ADR records that migration.
 */
export type KnowledgeContentId =
  | { kind: 'notes'; noteId: string }
  | { kind: 'material'; baseId: string; relativePath: string }
  | { kind: 'wiki'; relativePath: string }
  | { kind: 'card'; itemId: string };

/** 知识条目的内容类别标签（与 `KnowledgeContentId['kind']` 保持同步）。 */
export type KnowledgeContentKind = KnowledgeContentId['kind'];

/**
 * 集合内按知识类别统计的成员数量。
 * 同一内容加入多个集合时会在各集合分别计数，但底层存储绝不复制。
 */
/**
 * Per-kind member counts. A content item that belongs to several collections
 * is counted once per collection and never duplicated in storage.
 */
export type KnowledgeCollectionCounts = {
  notes: number;
  materials: number;
  wiki: number;
  cards: number;
};

/**
 * 用户创建的主题集合（如“分布式系统”）。
 * `counts` 在读取时按当前成员实时统计、不单独落盘，避免成员增删后计数不同步。
 */
/**
 * A user-defined topic collection. `counts` are derived from membership on
 * read, not persisted, so a stale count can never outlive the membership.
 */
export type KnowledgeCollection = {
  id: string;
  name: string;
  counts: KnowledgeCollectionCounts;
  createdAt: string;
  updatedAt: string;
};

/** `knowledge/collections/list` 命令的返回结构，包含当前全部主题集合。 */
export type KnowledgeCollectionListResult = {
  collections: KnowledgeCollection[];
};

/** 知识工作区相关的 Host 命令；Stage 0 仅开放只读集合列表查询，创建与成员管理随资料库阶段引入。 */
/** Read-only listing; creation and membership land with the materials library. */
export type KnowledgeWorkspaceHostCommand = {
  id?: string;
  type: 'knowledge/collections/list';
};

/**
 * 判断已连接的 Host 是否支持知识工作区能力。
 * 旧版 Host 未声明该字段时返回 `false`，客户端保留已有模块（如 Wiki、闪卡），仅对缺失功能显示升级提示。
 */
/**
 * Old Hosts omit this flag. Clients keep the sections those Hosts do support
 * (wiki, flashcards) and show an upgrade hint only for the missing ones.
 */
export function hostSupportsKnowledgeWorkspace(
  capabilities: { knowledgeWorkspace?: boolean } | undefined,
): boolean {
  return capabilities?.knowledgeWorkspace === true;
}

/** 提取 `KnowledgeContentId` 的类别标签，便于按内容类型分派路由或统计。 */
export function knowledgeContentKindOf(id: KnowledgeContentId): KnowledgeContentKind {
  return id.kind;
}
