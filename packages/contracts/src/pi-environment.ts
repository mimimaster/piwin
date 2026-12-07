/**
 * 本地 Pi CLI 环境（`~/.pi/agent`）的探测、迁移预览与导入应用类型定义。
 */
/** Detect / preview / apply of a local Pi CLI home into Host-owned state. */

/** 无法探测或跳过导入本地 Pi 环境的原因码（`non-default-root` 非默认配置目录，`not-found` 未找到 `~/.pi/agent`）。 */
export type PiEnvironmentDetectReason = 'non-default-root' | 'not-found';

/** 本地 Pi 环境探测结果。 */
export type PiEnvironmentDetectData = {
  available: boolean;
  reason?: PiEnvironmentDetectReason;
  piAgentDir?: string;
};

/** 迁移预览结果：列出待补齐的 Provider ID（如 `['openai', 'anthropic']`）以及关联的扩展与技能数量。 */
export type PiEnvironmentPreviewData = {
  available: boolean;
  reason?: PiEnvironmentDetectReason;
  sourcePath?: string;
  missingProviderIds: string[];
  followedExtensionCount: number;
  followedSkillCount: number;
};

/** 实际执行本地 Pi 环境导入后的回执结果。 */
export type PiEnvironmentApplyData = {
  ok: boolean;
  skipped: boolean;
  reason?: PiEnvironmentDetectReason;
  copiedProviderIds: string[];
  receiptPath?: string;
};

/** Pi 环境迁移相关的 Host IPC 命令。 */
export type PiEnvironmentHostCommand =
  | { id?: string; type: 'pi-environment/detect' }
  | { id?: string; type: 'pi-environment/preview' }
  | { id?: string; type: 'pi-environment/apply' };
