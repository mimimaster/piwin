/**
 * 闪卡学习轮次（Study Round）的 HostPush 状态变更推送定义。
 */
import type { FlashcardStudySnapshot } from './flashcard-study.js';

/** 触发学习轮次状态变更的原因（如 `start` 新开轮次、`rate` 打分、`undo` 撤销、`claim` 接管控制权）。 */
export type FlashcardStudyChangedReason =
  | 'start'
  | 'checkpoint'
  | 'next'
  | 'rate'
  | 'undo'
  | 'claim'
  | 'pause'
  | 'resume'
  | 'end'
  | 'content-changed'
  | 'reconcile';

/** 广播给各客户端的闪卡学习变更推送；全局订阅者仅收到轮次 ID、版本号与原因，按需附带完整快照。 */
/** Recoverable study push. Global fans get ids/revision/reason; snapshot is optional. */
export type FlashcardStudyChangedPush = {
  type: 'flashcards/study/changed';
  roundId: string;
  revision: number;
  reason: FlashcardStudyChangedReason;
  snapshot?: FlashcardStudySnapshot;
};
