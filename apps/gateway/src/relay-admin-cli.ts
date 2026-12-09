/**
 * @file relay-admin-cli.ts
 * @description
 * 中继的运维管理命令行（`piwin-gateway user …` / `piwin-gateway host …`）。
 *
 * 它的原理非常简单：直接读写 users.json 文件。正在运行的中继进程
 * 会通过 relay-registry-watch.ts 感知到文件变化并在几秒内热加载，
 * 所以不需要任何“管理 API”或重启操作。
 *
 * 常用命令：
 *   piwin-gateway user add 'piwin-user:v1:…'   添加用户（粘贴 Host 生成的注册串）
 *   piwin-gateway user list                    列出所有用户
 *   piwin-gateway user disable|enable|remove   停用/启用/删除用户
 *   piwin-gateway host deny|allow              封禁/解封某台 Host
 */

import { isRemoteId } from '@piwin/contracts';
import { parseRelayEnrollmentLine } from '@piwin/host-transport';
import { readIntegerFlag, type ParsedRelayArgs } from './relay-cli-args.js';
import { loadRelayRegistry, saveRelayRegistry } from './relay-registry-store.js';
import { RelayUserRegistry, type RelayUserLimits } from './relay-user-registry.js';

export const RELAY_ADMIN_USAGE = `Usage:
  piwin-gateway user add '<piwin-user:v1:…>' [--max-hosts N] [--max-peers N]
  piwin-gateway user list
  piwin-gateway user disable|enable|remove <userId>
  piwin-gateway host deny|allow <hostId>

All commands take --users <path> (default ./users.json or $PIWIN_RELAY_USERS).
A running relay picks changes up within a few seconds.`;

/**
 * `user …` / `host …` admin commands. They edit users.json; the running relay
 * reloads it (see relay-registry-watch.ts). Returns the process exit code.
 */

/**
 * 解析命令行并发执行管理命令；返回值作为进程退出码。
 * @param args           parseRelayArgs 的结果（位置参数：scope、action、target）
 * @param input.usersPath 操作哪个 users.json（默认 ./users.json）
 * @param input.out      输出回调（测试时可注入，运行时是 console.log）
 */
export async function runRelayAdminCommand(
  args: ParsedRelayArgs,
  input: { usersPath: string; out: (line: string) => void },
): Promise<number> {
  const [scope, action, target] = args.positionals;
  const registry = new RelayUserRegistry(await loadRelayRegistry(input.usersPath));
  const save = () => saveRelayRegistry(input.usersPath, registry.snapshot());

  if (scope === 'user' && action === 'list') {
    const users = registry.list();
    if (users.length === 0) {
      input.out('No relay users.');
    }
    for (const user of users) {
      const limits = user.limits ? ` limits=${JSON.stringify(user.limits)}` : '';
      input.out(
        `${user.userId}  ${user.disabled ? 'disabled' : 'enabled '}  ${user.name}${limits}`,
      );
    }
    return 0;
  }

  if (scope === 'user' && action === 'add') {
    const user = target === undefined ? undefined : parseRelayEnrollmentLine(target);
    if (user === undefined) {
      input.out('Not a relay enrollment line (expected piwin-user:v1:<key>:<name>).');
      return 1;
    }
    const limits: Partial<RelayUserLimits> = {};
    const maxHosts = readIntegerFlag(args.flags, 'max-hosts', { min: 1, max: 1_000 });
    const maxPeers = readIntegerFlag(args.flags, 'max-peers', { min: 1, max: 1_000 });
    if (maxHosts !== undefined) limits.maxHosts = maxHosts;
    if (maxPeers !== undefined) limits.maxPeersPerHost = maxPeers;
    const result = registry.addUser(user, Object.keys(limits).length > 0 ? limits : undefined);
    if (result === 'exists') {
      input.out(`User ${user.userId} is already registered.`);
      return 0;
    }
    await save();
    input.out(`Added ${user.name} (${user.userId}).`);
    return 0;
  }

  if (scope === 'user' && (action === 'disable' || action === 'enable' || action === 'remove')) {
    if (!isRemoteId(target)) {
      input.out('Expected a user id.');
      return 1;
    }
    const changed =
      action === 'remove'
        ? registry.removeUser(target)
        : registry.setDisabled(target, action === 'disable');
    if (!changed) {
      input.out(`No user ${target}.`);
      return 1;
    }
    await save();
    input.out(`User ${target} ${action === 'remove' ? 'removed' : `${action}d`}.`);
    return 0;
  }

  if (scope === 'host' && (action === 'deny' || action === 'allow')) {
    if (!isRemoteId(target)) {
      input.out('Expected a host id.');
      return 1;
    }
    registry.setHostDenied(target, action === 'deny');
    await save();
    input.out(`Host ${target} ${action === 'deny' ? 'denied' : 'allowed'}.`);
    return 0;
  }

  input.out(RELAY_ADMIN_USAGE);
  return 1;
}
