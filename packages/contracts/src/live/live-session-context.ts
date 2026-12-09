/**
 * 语音 Live 层与绑定工作会话之间的上下文同步工具。
 *
 * - 定义通话开始时的历史摘要注入格式、通话期间用户在聊天页打字时的同步说明，以及统一的对话记录筛选规则。
 * - 摘要内容仅发给语音模型作为参考，不会放入面向前端广播的 `LiveCallView`。
 */
/**
 * Bound-session continuity for the Live spoken surface.
 * Summary text is owner/provider material only — never LiveCallView.
 */

import type { SessionTranscriptMessage } from '../session/session-transcript.js';

/** 通话启动时注入给语音模型的历史摘要最大字符数上限。 */
export const LIVE_STARTUP_CONTEXT_MAX_CHARS = 1_200;
/** 生成启动摘要时允许读取的原始转录文本字节上限（24 KiB）。 */
export const LIVE_STARTUP_CONTEXT_INPUT_MAX_BYTES = 24 * 1024;
/** 通话期间同步用户在聊天页键入内容时的单条截断字符上限。 */
export const LIVE_TYPED_INPUT_MAX_CHARS = 500;

/** 注入启动上下文时附带的系统提示头，指示语音模型仅在相关时参考，并以聊天页为准。 */
export const PIWIN_LIVE_STARTUP_CONTEXT_HEADER = [
  'Startup context from the bound work session before this call started.',
  'It may be summarized. Use it to answer questions about the earlier conversation.',
  'Do not recite it unless relevant. The chat page remains the source of truth.',
].join(' ');

/** 将裁剪后的会话摘要包装为 `<startup_context>` 块并拼接提示头，供语音模型初始化上下文。 */
export function renderLiveStartupContext(summary: string): string {
  return `${PIWIN_LIVE_STARTUP_CONTEXT_HEADER}\n<startup_context>\n${summary.trim()}\n</startup_context>`;
}

/**
 * 生成用户在通话期间直接于聊天页打字时的上下文说明。
 * 不对执行状态做任何承诺（该消息可能仍在排队、被替换或取消），并要求语音模型不要重复委派或播报进度。
 */
/**
 * Commentary when the user types into the bound session during a call.
 * Deliberately promises nothing about admission: the typed turn may still be
 * queued, replaced, or cancelled on the chat page.
 */
export function piwinLiveTypedInputContext(text: string): string {
  const clipped = clipLiveContextText(text, LIVE_TYPED_INPUT_MAX_CHARS);
  return [
    'The user typed this into the bound work session, so you did not hand it over.',
    'Update your context and do not delegate it.',
    'Do not claim you started, queued, or finished it, and do not narrate its progress.',
    `<typed_input>\n${clipped}\n</typed_input>`,
  ].join(' ');
}

/** 折叠连续空白并在超出 `maxChars` 时截断补省略号，确保注入语音层的文本有界。 */
export function clipLiveContextText(raw: string, maxChars: number): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, maxChars).trimEnd()}…`;
}

/** 经标准化后的语音上下文单轮转录结构；`label` 区分普通用户输入、助手回复与语音移交。 */
export type LiveContextTranscriptTurn = {
  role: 'user' | 'assistant';
  label: 'User' | 'Assistant' | 'Voice handover';
  text: string;
};

/**
 * 语音层读取会话记录的统一筛选函数：只保留已完成（`status === 'done'`）且非空的 `user`/`assistant` 消息。
 * 启动摘要、缓存键计算与意图审核共用这一规则，保证三处读取口径一致。
 */
/**
 * Single definition of which transcript rows any Live layer may read, so the
 * startup summary, the cache key, and the intent-review excerpt cannot drift.
 */
export function toLiveContextTranscriptTurn(
  message: SessionTranscriptMessage,
): LiveContextTranscriptTurn | null {
  if (message.status !== 'done') return null;
  if (message.role !== 'user' && message.role !== 'assistant') return null;
  const text = message.text.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if (message.role === 'assistant') return { role: 'assistant', label: 'Assistant', text };
  return {
    role: 'user',
    label: message.source === 'voice-delegation' ? 'Voice handover' : 'User',
    text,
  };
}