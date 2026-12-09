/**
 * 纯文本尾部重复循环检测工具。
 *
 * 供 Host 空闲循环提醒（idle-loop notice）与 `@piwin/agent-host` 推理死循环守卫（ADR 0092）共用；
 * 放在 `contracts` 中以便在 Pi 流式输出或独立 RPC Worker 进程里直接调用，捕获模型连续复读同一句话的死循环。
 *
 * Pure text-loop finder shared by the Host idle-loop notice
 * (docs/plans/2026-09-28-run-idle-loop-notice.md) and the agent-host
 * reasoning-loop guard (ADR 0092). It lives in contracts because the guard
 * runs inside the Pi stream, which may be an RPC worker process.
 *
 * 2026-09-30 session-muny5im0-8df7puba: a model streamed one 107-character
 * sentence 748 times in a single reply. Tool-call fingerprints never see
 * that, so the reply text itself is checked for a periodic tail.
 */

import { RUN_TEXT_LOOP_MIN_REPEATS, RUN_TEXT_LOOP_MIN_UNIT_CHARS } from '../run/run-idle-loop.js';

/**
 * Default tail scanned per check. It bounds the prefix-function pass; a loop
 * longer than the window is then measured by comparing backwards, which is
 * linear. A unit is only found when `minRepeats` copies fit in the window.
 */
const DEFAULT_TAIL_WINDOW_CHARS = 8_192;

/** 尾部重复检测的可选参数（如最小重复单元长度、最少连续重复次数、扫描窗口大小）。 */
export type TrailingRepetitionOptions = {
  /** Shortest unit that counts; defaults to RUN_TEXT_LOOP_MIN_UNIT_CHARS. */
  minUnitChars?: number;
  /** Fewest back-to-back copies that count; defaults to RUN_TEXT_LOOP_MIN_REPEATS. */
  minRepeats?: number;
  /** Tail scanned per call; defaults to 8192 characters. */
  tailWindowChars?: number;
};

/** 检测到的尾部重复结果，包含单次重复文本 `unit`、连续重复次数 `repeats` 及重复片段总字数 `chars`。 */
export type TrailingRepetition = {
  /** One full repetition, taken from where the periodic tail begins. */
  unit: string;
  repeats: number;
  /** Length of the periodic tail in characters. */
  chars: number;
};

/**
 * 检测文本末尾是否由长度不少于 `minUnitChars` 的最小重复单元连续出现至少 `minRepeats` 次构成。
 * 通过反转尾部 + KMP 前缀函数定位最长重复后缀并向前线性回溯，且仅取最小周期，
 * 因此不会误报分隔线（如 `====`）、短交替字符（如 `ababab`）或早已结束的历史重复段。
 *
 * Finds a tail made of one unit of at least `minUnitChars` repeated at least
 * `minRepeats` times back to back (defaults: the idle-loop notice thresholds).
 *
 * The unit is the smallest period of the tail, so `====` rules, `ab` runs and
 * other short-period output never qualify however long they are.
 */
export function findTrailingRepetition(
  text: string,
  options: TrailingRepetitionOptions = {},
): TrailingRepetition | undefined {
  const minUnitChars = options.minUnitChars ?? RUN_TEXT_LOOP_MIN_UNIT_CHARS;
  const minRepeats = options.minRepeats ?? RUN_TEXT_LOOP_MIN_REPEATS;
  const length = text.length;
  if (length < minUnitChars * minRepeats) return undefined;
  const tail = text.slice(-(options.tailWindowChars ?? DEFAULT_TAIL_WINDOW_CHARS));
  const reversed = reverse(tail);
  const border = borderLengths(reversed);

  // A suffix of `tail` is a prefix of `reversed`; its smallest period is
  // (prefix length - longest border). Keep the longest qualifying prefix.
  let bestLength = 0;
  let bestPeriod = 0;
  for (let index = 0; index < reversed.length; index += 1) {
    const prefixLength = index + 1;
    const period = prefixLength - (border[index] ?? 0);
    if (
      period >= minUnitChars &&
      Math.floor(prefixLength / period) >= minRepeats
    ) {
      bestLength = prefixLength;
      bestPeriod = period;
    }
  }
  if (bestPeriod === 0) return undefined;
  // Only suffixes are considered, so a loop the reply already left behind is
  // never reported. Extend backwards past the window to measure the whole run.
  let start = length - bestLength;
  while (start > 0 && text[start - 1] === text[start - 1 + bestPeriod]) start -= 1;
  const chars = length - start;
  return {
    unit: text.slice(start, start + bestPeriod),
    repeats: Math.floor(chars / bestPeriod),
    chars,
  };
}

function reverse(text: string): string {
  let out = '';
  for (let index = text.length - 1; index >= 0; index -= 1) out += text[index];
  return out;
}

/** Prefix function: `border[i]` is the longest proper border of `text[0..i]`. */
function borderLengths(text: string): Uint32Array {
  const border = new Uint32Array(text.length);
  let matched = 0;
  for (let index = 1; index < text.length; index += 1) {
    while (matched > 0 && text[index] !== text[matched]) matched = border[matched - 1] ?? 0;
    if (text[index] === text[matched]) matched += 1;
    border[index] = matched;
  }
  return border;
}
