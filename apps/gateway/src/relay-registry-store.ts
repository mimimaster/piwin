/**
 * @file relay-registry-store.ts
 * @description
 * users.json 的磁盘读写（持久化层）。
 *
 * 两个要点：
 * - load：文件不存在 = 全新空注册表（不算错误）；文件存在但读不了或格式
 *   非法 = 直接报错拒绝启动。宁可起不来，也不能静默丢掉所有用户授权。
 * - save：原子替换 —— 先写到临时文件再 rename 过去，即使中途崩掉
 *   也不会留下半个损坏的 users.json；文件权限锁到仅属主可读写（0o600）。
 */

import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  emptyRelayRegistry,
  parseRelayRegistry,
  RelayRegistryError,
  type RelayRegistryState,
} from './relay-user-registry.js';

/**
 * Reads `users.json`. A missing file is an empty registry (a fresh relay); a
 * present but unreadable or invalid file is an error, so a typo never opens
 * the relay to nobody — or silently drops every user.
 */
/**
 * 读取并校验 users.json。
 * @param path users.json 的绝对路径
 * @returns 校验通过的注册表状态；文件不存在返回空表，格式非法抛 RelayRegistryError
 */
export async function loadRelayRegistry(path: string): Promise<RelayRegistryState> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (isMissingFile(error)) {
      return emptyRelayRegistry();
    }
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new RelayRegistryError(`${path} is not valid JSON`);
  }
  return parseRelayRegistry(value);
}

/**
 * 原子替换写入 users.json（先写临时文件再 rename，权限 0o600）。
 * @param path  目标文件路径
 * @param state 要写入的完整注册表状态（通常来自 registry.snapshot()）
 */
export async function saveRelayRegistry(path: string, state: RelayRegistryState): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    await chmod(temporary, 0o600);
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT'
  );
}
