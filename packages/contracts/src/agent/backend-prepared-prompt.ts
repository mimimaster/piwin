/**
 * Host 发往底层 Agent 后端（`@piwin/agent-host`）的预处理提示词结构。
 * 由 `@piwin/host-runtime` 的 PromptPreparation 完成图片读取、扩展命令提取和 `runId` 绑定后生成，后端只消费这份纯数据，不直接碰宿主文件系统或上层状态。
 */
import type { ModelRef, ThinkingLevel } from '../host/host.js';

type BackendPreparedPromptFields = {
  /** 准备发送给模型的最终文本提示词。 */
  text: string;
  /** 由 Host 提取出的裸命令文本（如 `'/review'`）；后端仅在已注册对应扩展命令时按命令路由。 */
  /** Host-derived bare user command. Backend uses it only for a currently registered extension command. */
  extensionCommandText?: string;
  /** 以原生 base64 + MIME 形式传递的图片列表（如 `image/png`），不把图片 base64 拼进文本正文。 */
  images?: Array<{ dataBase64: string; mimeType: string }>;
  /** 会话正在流式输出时的插话方式：`steer` 立即引导转向，`followUp` 排在当前轮次后执行。 */
  streamingBehavior?: 'steer' | 'followUp';
  /** 本次请求临时指定的模型（如切换为其他 provider/model）。 */
  model?: ModelRef;
  /** 本次请求临时指定的思考深度（如 `'high'`）。 */
  thinkingLevel?: ThinkingLevel;
};

/**
 * 供前台 Agent 后端消费的已冻结提示词，必须带有 Host 分配的 `runId` 以关联事件流与 Host 工具调用。
 */
/** Frozen prompt projection consumed by a foreground agent backend. */
export type BackendPreparedPrompt = BackendPreparedPromptFields & {
  /** Host 分配的本次运行唯一 ID，用于关联 Worker 事件帧和 Host 工具的权限/追踪上下文。 */
  /** Host-owned execution identity for worker frames and Host tools. */
  runId: string;
};

/**
 * 未绑定产品级 Run 的后端提示词（用于后台或临时任务，如摘要生成）。
 * 所有前台会话轮次必须使用带必填 `runId` 的 {@link BackendPreparedPrompt}。
 */
/**
 * Prompt projection for a caller that is not bound to a product Run
 * (background/ephemeral). Foreground session turns must use
 * {@link BackendPreparedPrompt}.
 */
export type UnownedBackendPreparedPrompt = BackendPreparedPromptFields & {
  runId?: string;
};
