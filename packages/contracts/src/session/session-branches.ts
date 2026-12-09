/**
 * 会话内对话分支树的数据结构（ADR 0055）。
 * 分支树由 Host 侧会话消息库维护（通过 `parent_message_id` 和当前活跃叶子节点记录），客户端不缓存整棵树，
 * 而是用 `session/branch-list` 渲染 `‹n/m›` 切换器、用 `session/branch-switch` 切换分支。
 * 编辑旧提问走 `branchFromMessageId`，同回合重试走 `retryUserMessageId`（ADR 0064）且不新增用户兄弟节点。
 *
 * In-session conversation tree contracts (ADR 0055).
 *
 * The tree authority is the per-session product transcript store
 * (`parent_message_id` + one active leaf). Clients never hold the tree:
 * `SessionTranscriptMessage` carries no parent field. The ‹n/m› switcher
 * renders from `session/branch-list` data and switches with
 * `session/branch-switch`. Prompt edits use `branchFromMessageId`; same-turn
 * retries use `retryUserMessageId` (ADR 0064) and never create a user sibling.
 */

import type { SessionSummary } from '../host/host.js';
import type { SessionTranscriptMessage } from './session-transcript.js';
import type { SessionTranscriptPageInfo } from './session-transcript-page.js';
import type { WorkspaceWrites } from '../workspace/workspace-writes.js';

/** 某个分叉点下的单个兄弟分支摘要。 */
export type TranscriptBranchSibling = {
  /** 该分支的首条消息 ID（其父节点即分叉锚点）。First message of the branch (the row whose parent is the anchor). */
  headMessageId: string;
  /**
   * 兄弟分支头消息的角色：`user` 表示编辑提示词产生的分支，`assistant` 表示同一提示词下的多版本回答（ADR 0064）。
   * Role of the sibling head. User heads are prompt forks; assistant heads
   * are answer versions under one prompt (ADR 0064).
   */
  role: 'user' | 'assistant';
  /** 分支头消息的有界文本预览。Bounded preview of the head message text. */
  preview: string;
  /** 对应提示词分支直接助手回复的有界预览（若存在）。Bounded preview of the direct assistant reply to the fork prompt, if any. */
  responsePreview?: string | undefined;
  /** 直接回复或首条助手响应的状态（完成、错误、流式、中断）。Status of the direct reply / first assistant response (e.g. done, error, interrupted). */
  responseStatus?: 'done' | 'error' | 'streaming' | 'interrupted' | undefined;
  /** 该分支最深处叶子消息的有界文本预览。Bounded preview of the deepest message of the branch. */
  leafPreview: string;
  /** 该分支子树包含的消息总条数。Rows in the branch subtree. */
  messageCount: number;
  /**
   * 该分支子树中是否有写工作区文件的记录（ADR 0055 §6.1），用于在弹窗确认前提示可能遗留的磁盘改动；
   * 早期无记录的旧消息按 `false` 处理，实际切换时仍以 Host 侧校验结果为准。
   * Any row in the branch subtree recorded workspace writes (ADR 0055 §6.1).
   * Drives the panel's write marker so a switch that will strand file changes
   * is visible before the confirmation card appears. Rows written before the
   * write boundary shipped carry no metadata and read as `false`; the switch
   * check stays authoritative.
   */
  writesWorkspace: boolean;
  /** 该分支子树中最新一条消息的时间戳（ISO 字符串）。Newest message timestamp in the branch subtree. */
  updatedAt: string;
};

/** 对话树中的一个分叉点，聚合共享同一父节点的多个兄弟分支。 */
export type TranscriptBranchPoint = {
  /** 各兄弟分支头的共同父消息 ID；根节点分叉时为 null。Shared parent of the sibling heads; null when the fork is at the root. */
  anchorMessageId: string | null;
  /** 若锚点或分支头为用户提示词，则提供共享提示词预览。Shared prompt text if the anchor or sibling head is a user prompt. */
  promptPreview?: string | undefined;
  /** 当前活跃分支在 `siblings` 数组中的下标（按序列顺序）。Index of the active branch within `siblings` (sequence order). */
  activeIndex: number;
  /** 该分叉点下的全部兄弟分支列表。 */
  siblings: TranscriptBranchSibling[];
};

/**
 * 判断分叉点是否为“编辑提示词分叉”（兄弟头为 `user` 消息；缺失角色时默认按此类处理）。
 * Prompt-edit fork: sibling heads are user rows. Missing role is treated as this.
 */
export function isPromptForkPoint(point: TranscriptBranchPoint): boolean {
  return point.siblings[0]?.role !== 'assistant';
}

/**
 * 判断分叉点是否为“同提示词多版本回答”（兄弟头为 `assistant` 消息）。
 * Same-prompt answer versions: sibling heads are assistant rows.
 */
export function isAnswerVariantPoint(point: TranscriptBranchPoint): boolean {
  return point.siblings[0]?.role === 'assistant';
}

/** `session/branch-list` 命令的返回结果。 */
export type SessionBranchListData = {
  sessionId: string;
  /** 与消息分页同源的版本令牌，每次切换活跃叶子节点都会更新。Same token family as transcript pages; changes on every leaf move. */
  revision: string;
  branchPoints: TranscriptBranchPoint[];
};

/** `session/branch-switch` 命令的返回结果：切换成功（`switched`）、存在未回滚写盘需二次确认（`needs-confirmation`）、或因前台 Run 运行中而拒绝（`run-active`）。 */
export type SessionBranchSwitchData =
  | {
      status: 'switched';
      sessionId: string;
      activeLeafMessageId: string;
      session: SessionSummary;
      messages?: SessionTranscriptMessage[];
      transcriptPage?: SessionTranscriptPageInfo;
    }
  | {
      /**
       * 被切离分支上存在目标路径未见的磁盘写入；磁盘文件不会随分支切换回滚，需客户端向用户二次确认。
       * Abandoned-branch writes that the destination path never saw.
       * Disk does not follow the switch; the client must confirm.
       */
      status: 'needs-confirmation';
      offPathWrites: WorkspaceWrites;
    }
  | {
      /** 当前有活跃的前台 Run，此时切换分支会破坏运行状态。A foreground run is active; switching now would corrupt the run. */
      status: 'run-active';
    };
