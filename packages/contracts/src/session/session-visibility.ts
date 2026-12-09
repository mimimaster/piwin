/**
 * 判断一条会话记录是否应展示在主会话列表中（如左侧边栏、`session/list`、`session/search` 及 `session/index-updated` 推送）。
 *
 * 侧边对话（`side-chat`）与子代理子会话（`subagent`）分别在右侧面板和父会话中展示，不混入主列表；
 * 旧记录缺少 `kind` 时默认视为主会话，确保历史数据可见。
 *
 * Product main-list visibility (sidebar / session/list / session/search and
 * the `session/index-updated` pushes that feed them).
 *
 * Side chats and subagent children are durable sessions reached through their
 * own surfaces (right-panel side chat, parent transcript); they never share
 * the user conversation list. Missing `kind` is main so legacy records stay
 * visible. One rule for Host listings and shell push handling.
 */
export function isPrimarySessionRecord(record: {
  kind?: 'main' | 'subagent' | 'side-chat';
}): boolean {
  return record.kind !== 'side-chat' && record.kind !== 'subagent';
}
