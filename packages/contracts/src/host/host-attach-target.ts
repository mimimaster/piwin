/**
 * 桌面端或 CLI 连接目标 Host 时的地址与凭据定义。
 * 鉴权凭据（`authToken` / `deviceCredential`）独立于命令行参数传递，避免泄露到日志或进程列表。
 */
import type { TrustedDeviceCredential } from '../remote/remote.js';

/**
 * 桌面端或 CLI 连接目标 Host 的地址（如 `ws://127.0.0.1:4123`）与鉴权凭据。
 * A shell attaches to this Host; credentials travel outside command arguments.
 */
export type HostAttachTarget = {
  endpoint: string;
  authToken?: string;
  deviceCredential?: TrustedDeviceCredential;
};
