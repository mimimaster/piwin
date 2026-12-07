/**
 * 上下文压缩（Compaction）期间的文件读写摘要类型（CE-COMP）。
 * 直接透传 Pi 内核在压缩阶段收集的 `FileOperations`，供界面展示本次压缩涉及的已读/已改文件列表，不在产品层重复追踪。
 */
/** CE-COMP: Pi FileOperations surface on product events (no reimplementation of Pi). */

/** 单次上下文压缩事件附带的文件读写摘要。 */
export type CompactionFileOps = {
  /** 本次压缩覆盖区段内被 Agent 读取过的文件路径列表（如 `['src/index.ts']`）。 */
  readFiles: string[];
  /** 本次压缩覆盖区段内被 Agent 修改过的文件路径列表（如 `['src/app.ts']`）。 */
  modifiedFiles: string[];
  /** 因列表截断而省略的其余文件数；存在时表示上述列表已截断。 */
  omittedCount?: number;
};
