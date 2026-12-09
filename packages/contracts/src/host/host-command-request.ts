/**
 * Host 命令请求信封与解析器。
 * 为本地 JSONL / Tauri IPC 入口提供带版本号的请求信封，用于附带防重键（`idempotencyKey`）
 * 与客户端身份（`clientPrincipalId`），同时兼容直接发送裸 `HostCommand` 对象。
 */
import type { HostCommand } from '../ipc/ipc.js';
import { remoteCommandRequiresIdempotencyKey } from '../remote/remote-idempotency.js';

/** 当前 Host 命令请求信封的版本号（`1`）。 */
export const HOST_COMMAND_REQUEST_ENVELOPE_VERSION = 1 as const;

/**
 * 带版本号的本地 JSONL / Tauri 命令信封（如 `{ v: 1, command, idempotencyKey }`）。
 * Versioned local JSONL / Tauri ingress envelope.
 */
export type HostCommandRequestEnvelope = {
  v: typeof HOST_COMMAND_REQUEST_ENVELOPE_VERSION;
  command: HostCommand;
  idempotencyKey?: string;
  clientPrincipalId?: string;
};

/**
 * 解析信封或裸命令后得到的统一请求结构，供 Host 准入与防重检查使用。
 * Transport-neutral mutation identity after envelope or bare-command parse.
 */
export type HostCommandRequest = {
  command: HostCommand;
  idempotencyKey?: string;
  clientPrincipalId?: string;
};

/** 判断输入是否为合法的 v1 `HostCommandRequestEnvelope`。 */
export function isHostCommandRequestEnvelope(value: unknown): value is HostCommandRequestEnvelope {
  if (!isRecord(value) || value.v !== HOST_COMMAND_REQUEST_ENVELOPE_VERSION) {
    return false;
  }
  return isRecord(value.command) && typeof value.command.type === 'string';
}

/**
 * 解析带版本号的请求信封或裸 `HostCommand` 对象，并去除 `idempotencyKey` / `clientPrincipalId` 首尾空白。
 * 要求带防重键的裸写命令不会自动补全 key，保持缺省以便后续准入检查拒绝。
 *
 * Accept a versioned envelope or a bare `HostCommand` line. Bare mutations
 * that require a key keep the key absent so admission can refuse them.
 */
export function parseHostCommandRequest(value: unknown): HostCommandRequest | { error: string } {
  if (!isRecord(value)) {
    return { error: 'Host command request must be an object' };
  }
  if (isHostCommandRequestEnvelope(value)) {
    return {
      command: value.command,
      ...(typeof value.idempotencyKey === 'string' && value.idempotencyKey.trim().length > 0
        ? { idempotencyKey: value.idempotencyKey.trim() }
        : {}),
      ...(typeof value.clientPrincipalId === 'string' && value.clientPrincipalId.trim().length > 0
        ? { clientPrincipalId: value.clientPrincipalId.trim() }
        : {}),
    };
  }
  if (typeof value.type !== 'string' || value.type.length === 0) {
    return { error: 'Host command request requires a command type' };
  }
  return { command: value as unknown as HostCommand };
}

/** 判断某条 `HostCommand` 是否属于必须带 `idempotencyKey` 的写命令。 */
export function hostCommandRequestRequiresIdempotencyKey(command: HostCommand): boolean {
  return remoteCommandRequiresIdempotencyKey(command.type);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
