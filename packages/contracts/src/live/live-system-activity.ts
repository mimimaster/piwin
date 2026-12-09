/**
 * 操作系统级实时通话状态展示与控制定义（如 iOS Live Activity / 灵动岛）。
 * 仅传递通话状态与会话名称，不含任何服务商凭证或对话文本。
 */
import type { LiveCallActivity, LiveCallPhase } from './voice-live.js';

/** 面向系统原生灵动岛/锁屏组件展示的通话活动状态快照。 */
/** Public system UI contains no provider bootstrap, transcript, or credentials. */
export type LiveSystemActivity = {
  callId: string;
  sessionId: string;
  sessionLabel: string;
  startedAt: string;
  phase: LiveCallPhase;
  activity: LiveCallActivity;
  muted: boolean;
};

/** 系统原生通话组件回传的控制指令（如切换静音 `toggle-muted`、挂断 `end`、跳转会话 `open-session`）。 */
export type LiveSystemControl = {
  callId: string;
  action: 'toggle-muted' | 'end' | 'open-session';
};

/** 解析并校验来自系统原生 UI 的通话控制指令，字段不合法时返回 `null`。 */
export function parseLiveSystemControl(value: unknown): LiveSystemControl | null {
  if (!value || typeof value !== 'object') return null;
  const { callId, action } = value as Record<string, unknown>;
  if (typeof callId !== 'string' || !callId.trim() || callId.length > 256) return null;
  if (action !== 'toggle-muted' && action !== 'end' && action !== 'open-session') return null;
  return { callId, action };
}
