/**
 * @module ipc-host-commands
 * 汇总后的公开 `HostCommand` 上行 IPC 命令总类型。
 * 将会话、知识库、平台运行时、单轮变更、设备配对、远程访问、外部 Agent CLI、嵌入式 TUI 及后端用户输入等子模块命令合并为一处（如 `session/prompt`、`knowledge/search`、`host/ping`）。
 *
 * Composed HostCommand union. Public IPC command type.
 */

import type { AgentCliHostCommand } from '../agent/agent-cli.js';
import type { EmbeddedTuiHostCommand } from '../host/embedded-tui.js';
import type { BackendUserInputRespondCommand } from '../agent/backend-user-input-host.js';
import type { KnowledgeHostCommand } from './ipc-knowledge-commands.js';
import type { PlatformHostCommand } from './ipc-platform-commands.js';
import type { SessionHostCommand } from './ipc-session-commands.js';
import type { HostTurnChangeCommand } from './ipc-commands-turn-changes.js';
import type { HostPairingCommand } from '../host/host-pairing.js';
import type { HostRemoteAccessCommand } from '../host/host-remote-access.js';

export type { KnowledgeHostCommand, PlatformHostCommand, SessionHostCommand, HostTurnChangeCommand };

/**
 * 客户端（Desktop / CLI / 远程 Shell）发往 Host 的全部 IPC 命令合集。
 * UI / external client → host
 */
export type HostCommand =
  | SessionHostCommand
  | KnowledgeHostCommand
  | PlatformHostCommand
  | HostTurnChangeCommand
  | HostPairingCommand
  | HostRemoteAccessCommand
  | AgentCliHostCommand
  | EmbeddedTuiHostCommand
  | BackendUserInputRespondCommand;
