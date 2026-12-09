/**
 * 语音转文字（Speech / ASR）的请求上限与输入输出结构。
 * Desktop 录制的音频（如 `audio/webm`）仅在 Host 内存中临时转写，绝不落盘，响应中也不回传原始音频。
 */

import type { ModelRef } from '../host/host.js';

/**
 * Desktop 语音转写单次允许提交的最大音频体积（15 MiB）。
 *
 * Maximum transient audio payload accepted by the Desktop ASR command.
 */
export const SPEECH_MAX_AUDIO_BYTES = 15 * 1024 * 1024;

/**
 * Desktop 语音转写单次允许提交的最大录音时长（2 分钟，单位毫秒）。
 *
 * Maximum recording duration accepted by the Desktop ASR command.
 */
export const SPEECH_MAX_DURATION_MS = 2 * 60 * 1000;

/**
 * Desktop 发往 Host 的音频转写请求（如 `mimeType: 'audio/webm'` 加 Base64 音频数据）。
 * Host 仅在内存中处理，不得写入磁盘。
 *
 * Audio payload crossing Desktop → Host. The Host must not persist it.
 */
export type SpeechTranscribeInput = {
  mimeType: string;
  base64Data: string;
  durationMs?: number;
};

/**
 * Host 返回的转写结果，仅包含识别出的文字、所用模型与耗时，不含原始音频数据。
 *
 * Safe response from Host ASR; it intentionally contains no audio payload.
 */
export type SpeechTranscribeData = {
  text: string;
  model: ModelRef;
  durationMs: number;
};
