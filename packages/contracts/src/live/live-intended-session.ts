/**
 * 语音 Live 通话切换目标工作会话（Intended Session）的参数定义。
 * 客户端可在通话中把语音委派动态绑定到用户当前聚焦的会话，或切到空面板/草稿页时解绑。
 */

/** 更新指定语音通话 `callId` 目标工作会话的输入参数。 */
export type LiveSetIntendedSessionInput = {
  callId: string;
  /**
   * 当前聚焦的工作会话 ID；传入 `null` 表示当前没有聚焦任何会话（例如空面板、新建 Agent 草稿或尚未建会话的项目）。
   */
  /**
   * Focused work session. `null` means the owner has no focused session
   * (empty pane, new-agent draft, project with no session).
   */
  intendedSessionId: string | null;
};
