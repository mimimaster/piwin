/**
 * 文档卡片（Doc Card）界面展示模型。
 *
 * 将闪卡复习数据转为固定展示字段（如正反面、序号、来源位置），确保各端换肤不破坏核心展示内容。
 */
import type { FlashcardReviewCard } from './flashcards.js';

/** Fixed visual slots for one Doc Card. Skin may change; these fields may not. */
export type DocCardSurfaceCard = {
  id: string;
  workspaceName: string;
  /** 当前卡片在卡组中的序号（从 1 开始，如 `1`、`2`）。 */
  position: number;
  /** 去掉正面为空白的卡片后的总张数。 */
  total: number;
  front: string;
  back: string;
  /** 来源位置标签（如 `notes.md:42`）。 */
  sourceLabel?: string;
  /** 是否具备目录与文件名，可点击跳转到源文件。 */
  canOpenSource: boolean;
};

/** 单个知识库工作区的 Doc Card 展示模型。 */
export type DocCardSurfaceModel = {
  workspaceName: string;
  cards: DocCardSurfaceCard[];
};

/** 将原始闪卡列表转为 Doc Card 展示模型，跳过正面为空白的卡片并回填 `position` 和 `total`。 */
export function buildDocCardSurface(input: {
  workspaceName: string;
  cards: FlashcardReviewCard[];
}): DocCardSurfaceModel {
  const cards: DocCardSurfaceCard[] = [];
  for (const card of input.cards) {
    if (!card.front.trim()) continue;
    const sourceLabel = formatSourceLabel(card);
    cards.push({
      id: card.cardId,
      workspaceName: input.workspaceName,
      position: cards.length + 1,
      total: 0,
      front: card.front,
      back: card.back,
      ...(sourceLabel ? { sourceLabel } : {}),
      canOpenSource: Boolean(card.sourceFolder && card.sourceFile),
    });
  }
  return {
    workspaceName: input.workspaceName,
    cards: cards.map((card) => ({ ...card, total: cards.length })),
  };
}

function formatSourceLabel(card: FlashcardReviewCard): string | undefined {
  if (!card.sourceFile) return undefined;
  return typeof card.sourceLine === 'number' ? `${card.sourceFile}:${card.sourceLine}` : card.sourceFile;
}
