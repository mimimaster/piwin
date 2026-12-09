/**
 * @file relay-registry-watch.ts
 * @description
 * 监听 users.json 的变化，让运维改动无需重启中继即可生效。
 *
 * 实现选择：用轮询（watchFile，默认每 2 秒看一次 mtime）而不是 fs.watch 事件 ——
 * 因为轮询在 Docker 挂载卷、NFS 等场景下行为一致可靠。
 * 安全兜底：如果新文件解析失败，只记日志、继续用上一份好的注册表，
 * 绝不会因为一次手滑编辑把整个中继的用户授权清空。
 */

import { unwatchFile, watchFile, type Stats } from 'node:fs';
import { loadRelayRegistry } from './relay-registry-store.js';
import type { RelayLogger } from './relay-log.js';
import type { RelayUserRegistry } from './relay-user-registry.js';

/**
 * Picks up edits from `piwin-gateway user …` (or a hand edit) without a
 * restart. Polling, not fs.watch: it behaves the same on bind-mounted Docker
 * volumes. A file that fails to parse is reported and the last good registry
 * stays in force.
 */

/**
 * 开始监听 users.json 变化；返回值是停止监听的函数。
 *
 * @param input.path        要监听的 users.json 路径
 * @param input.registry    热加载成功后要更新的内存注册表对象
 * @param input.onReloaded  注册表真的换了之后的通知回调（server 用来重检查在线 Host）
 * @param input.log         日志器（成功 reload 和解析失败都要记录）
 * @param input.intervalMs  轮询间隔，默认 2000ms
 */
export function watchRelayRegistry(input: {
  path: string;
  registry: RelayUserRegistry;
  onReloaded: () => void;
  log: RelayLogger;
  intervalMs?: number;
}): () => void {
  let reloading = Promise.resolve();
  const listener = (current: Stats, previous: Stats): void => {
    if (current.mtimeMs === previous.mtimeMs && current.size === previous.size) {
      return;
    }
    reloading = reloading.then(() => reload());
  };
  watchFile(input.path, { interval: input.intervalMs ?? 2_000, persistent: false }, listener);
  return () => unwatchFile(input.path, listener);

  async function reload(): Promise<void> {
    try {
      input.registry.replace(await loadRelayRegistry(input.path));
      input.log({ kind: 'registry-reloaded', users: input.registry.list().length });
      input.onReloaded();
    } catch (error) {
      input.log({
        kind: 'registry-error',
        detail: error instanceof Error ? error.message : 'reload failed',
      });
    }
  }
}
