/**
 * @module ipc
 * Desktop / CLI 与 Host 之间的统一 IPC 导出入口（传输层无关，M2 桥接层）。
 * 汇总导出媒体操作接口、上行命令（`HostCommand`）、下行推送（`HostPush`）、响应格式及回合变更命令。
 *
 * Desktop/CLI host IPC surface (M2 bridge). Transport-agnostic.
 */

export * from './ipc-media.js';
export * from './ipc-host-commands.js';
export * from './ipc-host-push.js';
export * from './ipc-host-responses.js';
export type { HostTurnChangeCommand } from './ipc-commands-turn-changes.js';
