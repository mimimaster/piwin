/**
 * 视觉委派（Vision Delegation）IPC 类型定义。
 * 当主模型不支持图片输入时，Host 通过这套接口把图片交给视觉模型（如 Gemini、GPT-4o）转成文字描述。
 */
/**
 * Vision delegation IPC types (text-only primary → describe images).
 */
import type { ModelRef } from '../host/host.js';

/** 视觉委派请求参数，支持传媒体库文件路径或一次性 Base64 图片。 */
export type VisionDelegateInput = {
  /** 媒体根目录下的图片绝对路径（常规路径，优先使用）。 */
  /** Absolute path under media root (preferred). */
  imagePath?: string;
  /** 图片 Base64 内容，仅用于一次性测试（不落盘保存）。 */
  /** Alternative to path for one-shot tests (not stored). */
  imageBase64?: string;
  /** 图片 MIME 类型（如 `image/png`、`image/jpeg`）。 */
  mimeType: string;
  /** 覆盖本次调用默认系统提示词的可选指令（如“只提取截图中的报错堆栈”）。 */
  /** Override system prompt for this call. */
  prompt?: string;
};

/** 视觉委派返回结果，包含生成的图片描述、实际调用的视觉模型、耗时以及是否命中缓存。 */
export type VisionDelegateResult = {
  /** 视觉模型生成的图片文字描述。 */
  description: string;
  /** 实际执行识图的视觉模型引用。 */
  model: ModelRef;
  /** 本次识图耗时（毫秒）。 */
  durationMs: number;
  /** 是否直接命中了历史描述缓存。 */
  cacheHit: boolean;
};
