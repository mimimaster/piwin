/**
 * @file resolve-agent-worker-script.ts
 * @description
 * 解析 RPC 模式下 Agent worker 子进程脚本的路径。
 *
 * 查找顺序：
 * 1. 环境变量 PIWIN_AGENT_WORKER_SCRIPT（显式指定，测试/特殊部署用）；
 * 2. 本入口文件同目录下的 agent-worker.mjs（打包产物默认布局）；
 * 两处都找不到 → 返回 undefined（SDK 模式不需要 worker，属正常情况）。
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type ResolveAgentWorkerScriptOptions = {
  /** 注入的环境变量（默认读真实 process.env，测试时可传假环境）。 */
  env?: NodeJS.ProcessEnv;
  /** Override import.meta.url so tests can point at a fixture directory. */
  importMetaUrl?: string;
};

/**
 * Worker path for standalone Host (`apps/host` / host-listen.mjs).
 * Env wins; otherwise `agent-worker.mjs` next to this entry.
 */

/**
 * @param options 可选参数（env / importMetaUrl），不传时按真实环境解析
 * @returns worker 脚本绝对路径；不存在时返回 undefined（SDK 模式无需 worker）
 */
export function resolveAgentWorkerScript(
  options: ResolveAgentWorkerScriptOptions = {},
): string | undefined {
  const fromEnv = options.env?.PIWIN_AGENT_WORKER_SCRIPT?.trim();
  if (fromEnv !== undefined && fromEnv.length > 0) {
    return resolve(fromEnv);
  }
  const beside = fileURLToPath(new URL('./agent-worker.mjs', options.importMetaUrl ?? import.meta.url));
  return existsSync(beside) ? beside : undefined;
}
