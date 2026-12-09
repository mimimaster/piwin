/**
 * @file relay-log.ts
 * @description
 * 中继网关的日志器：把各种运行事件（Host 上线/掉线、客户端加入/离开、
 * 限流触发、注册表重载等）打印成一行行人类可读的文本。
 *
 * 隐私设计：
 * - 用户/Host 的 id 只打印前 6 位短前缀，避免完整 id 泄露到日志里。
 * - 客户端 IP 默认打码（ip=redacted），只有运维显式传 --log-ips 才记录。
 * - 因为是“盲转发”，这里根本没有明文内容可以打 —— 也不允许有。
 */

export type RelayLogEvent =
  | { kind: 'listening'; url: string }
  | { kind: 'host-ready'; userId: string; hostId: string; replaced: boolean }
  | { kind: 'host-rejected'; userId: string; hostId: string; code: number; detail: string }
  | { kind: 'host-closed'; userId: string; hostId: string; code: number }
  | { kind: 'user-enrolled'; userId: string }
  | { kind: 'peer-joined'; userId: string; hostId: string; peer: number; peers: number }
  | { kind: 'peer-left'; userId: string; hostId: string; peer: number; code: number }
  | { kind: 'peer-rejected'; code: number }
  | { kind: 'rate-limited'; ip: string }
  | { kind: 'registry-reloaded'; users: number }
  | { kind: 'registry-error'; detail: string };

export type RelayLogger = (event: RelayLogEvent) => void;

const ID_PREFIX_LENGTH = 6;

/**
 * 创建一个输出到控制台（stdout）的行式日志器。
 * @param options.logIps 是否记录真实 IP（默认打码）
 * @param options.write  输出函数，默认 console.log（测试时可注入捕获输出）
 */
export function createConsoleRelayLogger(options: {
  logIps: boolean;
  write?: (line: string) => void;
}): RelayLogger {
  const write = options.write ?? ((line: string) => console.log(line));
  return (event) => {
    const fields: string[] = [];
    for (const [key, value] of Object.entries(event)) {
      if (key === 'kind') continue;
      if (key === 'ip' && !options.logIps) {
        fields.push('ip=redacted');
        continue;
      }
      const shown = key === 'userId' || key === 'hostId' ? shortId(String(value)) : String(value);
      fields.push(`${key}=${shown}`);
    }
    write([new Date().toISOString(), event.kind, ...fields].join(' '));
  };
}

/** 截取 id 的前 6 位作为日志短前缀。 */
export function shortId(id: string): string {
  return id.slice(0, ID_PREFIX_LENGTH);
}
