#!/usr/bin/env node
/**
 * @file main.ts
 * @description
 * `apps/gateway` 的命令行入口与启动调度中心。
 * 
 * 它的核心职责：
 * 1. 解析命令行参数（如 `serve` 启动服务，或者管理用户/Host 的 admin 命令）。
 * 2. 加载和热监听用户授权注册表（users.json）。
 * 3. 启动 Relay 中继服务器，监听指定端口。
 * 4. 处理系统信号（SIGINT, SIGTERM）实现优雅退出（Graceful Shutdown）。
 */

import { resolve } from 'node:path';
import { RELAY_ADMIN_USAGE, runRelayAdminCommand } from './relay-admin-cli.js';
import { parseRelayArgs, readIntegerFlag, type ParsedRelayArgs } from './relay-cli-args.js';
import { RelayEnrollToken } from './relay-enroll-token.js';
import { createConsoleRelayLogger } from './relay-log.js';
import { loadRelayRegistry, saveRelayRegistry } from './relay-registry-store.js';
import { watchRelayRegistry } from './relay-registry-watch.js';
import { createRelayServer } from './relay-server.js';
import { RelayUserRegistry } from './relay-user-registry.js';

const SERVE_USAGE = `Usage:
  piwin-gateway serve [--port 7466] [--host 0.0.0.0] [--users ./users.json]
                      [--web-root <dir>] [--trust-proxy] [--log-ips]

各参数含义：
  --port         监听端口，默认 7466（也可用环境变量 PORT）
  --host         绑定地址：0.0.0.0 = 接受所有网卡；127.0.0.1 = 只限本机
  --users        用户授权表 users.json 的路径，默认当前目录下 ./users.json
  --web-root     浏览器版 piwin 壳的静态文件目录；不传则不提供网页
  --trust-proxy  信任反代的 X-Forwarded-For 头取真实客户端 IP（仅在自建反代后开启）
  --log-ips      日志里记录真实客户端 IP（默认打码为 ip=redacted）

Environment:
  PIWIN_RELAY_ENROLL_TOKEN  lets a Host register its user on first connect
  PIWIN_RELAY_USERS         default for --users
  PORT                      default for --port

The relay speaks plain ws://; put a TLS reverse proxy in front of it.`;

/**
 * 主入口异步函数：分发子命令（serve 或管理命令）。
 */
async function main(argv: readonly string[]): Promise<number> {
  const args = parseRelayArgs(argv);
  const usersPath = resolve(
    args.flags.get('users') ?? process.env.PIWIN_RELAY_USERS ?? 'users.json',
  );
  const command = args.positionals[0];
  if (command === 'serve') {
    return serve(args, usersPath);
  }
  if (command === 'user' || command === 'host') {
    return runRelayAdminCommand(args, { usersPath, out: (line) => console.log(line) });
  }
  console.log(`${SERVE_USAGE}\n\n${RELAY_ADMIN_USAGE}`);
  return args.flags.has('help') || command === 'help' ? 0 : 1;
}

/**
 * 启动中继服务器的核心逻辑：
 * - 读取端口、IP、静态目录等配置
 * - 初始化用户注册表与注册令牌
 * - 监听注册表文件热更新
 * - 启动 HTTP/WS 服务并等待终止信号
 *
 * @param args 解析后的命令行参数（parseRelayArgs 的结果）
 * @param usersPath users.json 的绝对路径（决定谁有权连入这个中继）
 * @returns 进程退出码：0 = 正常退出（收到 SIGINT/SIGTERM）
 */
async function serve(args: ParsedRelayArgs, usersPath: string): Promise<number> {
  const port =
    readIntegerFlag(args.flags, 'port', { min: 0, max: 65_535 }) ??
    (process.env.PORT === undefined ? 7466 : Number(process.env.PORT));
  const host = args.flags.get('host') ?? '0.0.0.0';
  const webRoot = args.flags.get('web-root');
  const log = createConsoleRelayLogger({ logIps: args.flags.has('log-ips') });
  const registry = new RelayUserRegistry(await loadRelayRegistry(usersPath));
  const enrollToken = RelayEnrollToken.fromEnvironment(process.env.PIWIN_RELAY_ENROLL_TOKEN);

  const server = createRelayServer({
    registry,
    persistRegistry: () => saveRelayRegistry(usersPath, registry.snapshot()),
    ...(enrollToken === undefined ? {} : { enrollToken }),
    ...(webRoot === undefined ? {} : { webRoot: resolve(webRoot) }),
    trustProxy: args.flags.has('trust-proxy'),
    log,
  });
  const stopWatching = watchRelayRegistry({
    path: usersPath,
    registry,
    onReloaded: () => server.reconcileRegistry(),
    log,
  });
  await server.listen(port, host);
  console.log(
    `piwin-gateway: ${registry.list().length} user(s) from ${usersPath}` +
      (enrollToken === undefined ? '' : '; self-enrollment enabled'),
  );

  await new Promise<void>((resolveStop) => {
    const stop = (): void => resolveStop();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  stopWatching();
  await server.close();
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(`piwin-gateway: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  },
);
