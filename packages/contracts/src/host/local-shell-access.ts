/**
 * Desktop 内嵌终端（TUI）连接本机 Sidecar Host 的专用本地入口定义（ADR 0086）。
 *
 * - 与 `mobile-access/*` 一样，该命令**不是** `HostCommand`，仅由本机 JSONL sidecar 在进入
 *   `HostRuntime.handleCommand` 前拦截处理。
 * - `HostServer` 禁止通过 WebSocket 向远程客户端放行该命令，因为返回值包含可连接本机 Host 的临时令牌。
 */
/**
 * Local-only sidecar command for the terminal shell Desktop embeds (ADR 0086).
 *
 * Like `mobile-access/*`, this is **not** a `HostCommand`. The JSONL sidecar
 * intercepts it before `HostRuntime.handleCommand`, and HostServer must never
 * admit it from a WebSocket client: the reply carries a door token.
 */

/** 请求开启本机回环入口并返回访问凭据的 sidecar 命令类型常量。 */
export const LOCAL_SHELL_ACCESS_OPEN_COMMAND_TYPE = 'local-shell-access/open';

/** 仅允许经由本地 sidecar 通道发送的本地 Shell 访问命令结构。 */
export type LocalShellAccessCommand = { id?: string; type: typeof LOCAL_SHELL_ACCESS_OPEN_COMMAND_TYPE };

/** 本机进程接入 sidecar Host 所需的回环地址与临时准入令牌。 */
/** Where a process on this machine can reach the sidecar Host, and the token that admits it. */
export type LocalShellAccessData = {
  /** 操作系统自动分配端口的本机回环 WebSocket 地址（如 `ws://127.0.0.1:54321`）。 */
  /** Loopback WebSocket URL on an OS-assigned port. */
  endpoint: string;
  /** 每次 sidecar 启动随机生成的一次性访问令牌，绝不持久化落盘。 */
  /** Random per sidecar run; never persisted. */
  authToken: string;
};

/** 运行时类型守卫：判断命令 `type` 字段是否为 `local-shell-access/open`。 */
export function isLocalShellAccessCommandType(
  value: unknown,
): value is typeof LOCAL_SHELL_ACCESS_OPEN_COMMAND_TYPE {
  return value === LOCAL_SHELL_ACCESS_OPEN_COMMAND_TYPE;
}
