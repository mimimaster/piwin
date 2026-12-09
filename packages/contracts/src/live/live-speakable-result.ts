/**
 * 语音 Live 第 ④ 层结果裁剪工具。
 * 将工作 Agent 的详细回复压缩为简短、适合口语播报的 `takeaway`（最多 600 字），
 * 剔除代码块并标明 `display-not-verified`，避免语音模型朗读代码或误称界面已完成验证。
 */
/**
 * Layer ④: Live only hears a short takeaway it can continue from.
 */

/** 回传给语音层的可播报摘要最大字符数上限。 */
export const LIVE_SPEAKABLE_RESULT_MAX_CHARS = 600;

/**
 * 将工作会话单轮结果整理为语音续讲文本块（含 `status` / `evidence` / `takeaway` / `continue`）。
 * - 任务未完成：返回 `status: incomplete`，要求语音层如实说明未完成、不要编造结果。
 * - 已完成但去掉代码块后无正文：告知无可播报内容，引导查看聊天页。
 * - 正常完成：附带截断后的要点摘要及 `assistant-report; display-not-verified` 标记。
 */
export function sanitizeLiveSpeakableResult(input: {
  assistantText: string;
  completed: boolean;
}): string {
  if (!input.completed) {
    return [
      'status: incomplete',
      'takeaway:',
      'continue: Continue from your last spoken line. Say the work did not finish and they can check the chat or try again. Do not invent results. Do not announce a system.',
    ].join('\n');
  }
  const takeaway = clipSpeakableText(input.assistantText);
  if (!takeaway) {
    return [
      'status: done',
      'takeaway:',
      'continue: Continue from your last spoken line. A work turn ended with no speakable result. Do not claim anything was rendered or verified; refer to the chat if needed.',
    ].join('\n');
  }
  return [
    'status: done',
    'evidence: assistant-report; display-not-verified',
    `takeaway: ${takeaway}`,
    'continue: Continue from your last spoken line. No claims of visible/verified UI. No system announcement.',
  ].join('\n');
}

function clipSpeakableText(raw: string): string {
  const withoutFences = raw.replace(/```[\s\S]*?```/g, ' ');
  const collapsed = withoutFences.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  if (collapsed.length <= LIVE_SPEAKABLE_RESULT_MAX_CHARS) return collapsed;
  return `${collapsed.slice(0, LIVE_SPEAKABLE_RESULT_MAX_CHARS).trimEnd()}…`;
}
