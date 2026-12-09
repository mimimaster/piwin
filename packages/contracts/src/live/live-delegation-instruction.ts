/**
 * 语音 Live 模式向工作 Agent 移交任务时的文本清洗、停止指令识别与包装工具。
 *
 * - 在语音模型产生候选委派后、进入 Host 意图审核与 Session 执行前，剔除 ASR 噪声标签（如 `[laughter]`、`[咳嗽]`）并过滤纯语气词（如 `嗯`、`okay`）。
 * - 统一维护委派工具说明、停止运行的保留指令（`STOP_CURRENT_RUN`）及 `<voice_brief>` 包装格式，
 *   保证原生委派通道与工具委派通道使用一致的指令规范。
 */
/**
 * Live handover sanitizers. Intent review precedes mechanical Session admission.
 */

import {
  composeLiveSpokenInstructions,
  PIWIN_LIVE_WORK_PREAMBLE,
} from './live-spoken-contract.js';

export {
  composeLiveSpokenInstructions,
  piwinLiveRetargetContext,
  PIWIN_LIVE_CODEX_APPENDIX,
  PIWIN_LIVE_SPOKEN_CONTRACT,
  PIWIN_LIVE_TOOL_APPENDIX,
  PIWIN_LIVE_WORK_PREAMBLE,
} from './live-spoken-contract.js';

/** 用于中止当前工作 Agent 运行的保留控制指令（仅停任务，不打断语音播报）。 */
export const PIWIN_LIVE_STOP_INSTRUCTION = 'STOP_CURRENT_RUN';

/** 原生委派通道（如 Codex Live `session.instructions`）使用的完整口语指令；工具通道应改用 `composeLiveSpokenInstructions('tool-handover')`。 */
/** Codex Live `session.instructions`. Tool channels use `composeLiveSpokenInstructions('tool-handover')`. */
export const PIWIN_LIVE_INSTRUCTIONS = composeLiveSpokenInstructions('native-delegation');

/** 暴露给语音模型的委派工具描述，强调提交内容仅作 Host 意图审核候选、而非直接执行授权。 */
export const PIWIN_LIVE_DELEGATE_TOOL_DESCRIPTION =
  'Candidate work request for Host intent review, not permission to execute. Only for clear work intent; preserve the user wording, negations and constraints. Never turn reactions, confirmations or fragments into work. STOP_CURRENT_RUN only to halt current work, not speech.';

/** 委派工具 `instruction` 参数的字段说明，约束模型保留用户原话、否定词与不确定性且不编造意图。 */
export const PIWIN_LIVE_DELEGATE_INSTRUCTION_DESCRIPTION =
  'The actionable user request in the user language, preserving negations and uncertainty. No filler or ASR tags; do not invent missing intent.';

// Only known non-speech annotations; bracketed filenames/constraints are data.
const NON_SPEECH_TAG = /\[(?:clear throat|clearing throat|throat clearing|laughter|laughing|laughs|cough|coughing|sigh|sighing|breathing|background noise|noise|inaudible|silence|music|咳嗽|清嗓|笑声|叹气|噪音)\]/giu;
const FILLER_ONLY =
  /^(?:[。．，,、!！?？.~…\s]|噢|哦|嗯|啊|呃|额|哈|嘿|唔|唉|uh+|um+|ah+|oh+|hmm+|huh+|mhm+|mm+|ya+|yeah|yes|ok|okay|好|对)+$/iu;

/**
 * 清洗语音委派原文：移除已知 ASR 非语音标签（如 `[cough]`、`[笑声]`，保留方括号里的文件名等正常内容），
 * 折叠多余空白；若清理后为空或只剩语气词/标点（如 `"嗯..."`、`"okay"`）则返回 `null`。
 */
/** Strip ASR event tags and reject filler-only leftover text. */
export function sanitizeLiveDelegationInstruction(raw: string): string | null {
  const withoutTags = raw.replace(NON_SPEECH_TAG, ' ');
  const collapsed = withoutTags.replace(/\s+/g, ' ').trim();
  if (!collapsed) return null;
  if (FILLER_ONLY.test(collapsed)) return null;
  return collapsed;
}

/** 判断指令是否为停止当前运行的控制信号（容忍末尾附带中英文句号或感叹号）。 */
export function isLiveStopInstruction(instruction: string): boolean {
  return instruction.replace(/[。.!！]+$/u, '').trim() === PIWIN_LIVE_STOP_INSTRUCTION;
}

/**
 * 将净化后的语音委派包装为工作 Agent 可识别的 `<voice_brief>` 块。
 * - 空串或 `STOP_CURRENT_RUN` 保持原样返回，避免破坏控制指令判断。
 * - 当 `options.firstForCall === true` 时，在首条委派前注入 `PIWIN_LIVE_WORK_PREAMBLE`，向工作 Agent 声明语音通道约束。
 */
export function wrapLiveDelegationForAgent(
  instruction: string,
  options?: { firstForCall?: boolean },
): string {
  const brief = instruction.trim();
  if (!brief || isLiveStopInstruction(brief)) return brief;
  const body = `<voice_brief>\n${brief}\n</voice_brief>`;
  if (options?.firstForCall !== true) return body;
  return `${PIWIN_LIVE_WORK_PREAMBLE}\n${body}`;
}
