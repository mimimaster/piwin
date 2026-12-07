/**
 * 图像生成模型的连通性测试结果类型。
 * 仅返回 MIME 类型、文件大小和耗时等基础信息，避免在测试响应中传输原始图片二进制。
 */

/**
 * 单张测试生成图片的基础信息（如 `{ mimeType: 'image/png', byteSize: 48120 }`）。
 * Safe metadata returned by an image-generation endpoint smoke test.
 */
export type ImageGenerationTestOutput = {
  mimeType: string;
  byteSize: number;
};

/**
 * 对已配置生图模型执行真实调用测试后的返回结果（包含耗时、生成张数与各图元信息）。
 * Result of testing one configured image model through its real generation route.
 */
export type ImageGenerationTestResult = {
  providerId: string;
  modelId: string;
  durationMs: number;
  imageCount: number;
  outputs: ImageGenerationTestOutput[];
};
