/**
 * @file relay-enroll-token.ts
 * @description
 * “自助注册令牌”（Self-Enrollment Token）的安全实现。
 *
 * 背景：家里新装好的 Host 第一次连接中继时，还没有在 users.json 里注册过。
 * 运维可以在中继服务器上预设一个环境变量 PIWIN_RELAY_ENROLL_TOKEN，
 * Host 首次连接时带上同样的令牌，即可“自助注册”为新用户，免去了手工编辑文件。
 *
 * 安全细节（ADR 0101 §3）：
 * - 令牌长度至少 16 位，太短的直接报错拒绝（避免弱口令）。
 * - 比较时先对两边各做一次 SHA-256 哈希再比对，防止通过“比较耗时”
 *   侧信道猜测令牌内容（timing-safe compare）。
 * - 明文令牌永远不落盘、不打日志，只在内存里保留哈希值。
 */

import { createHash, timingSafeEqual } from 'node:crypto';

const MIN_TOKEN_LENGTH = 16;

/**
 * Self-enrollment secret (`PIWIN_RELAY_ENROLL_TOKEN`, ADR 0101 §3). Comparison
 * hashes both sides first so the timing does not depend on length or prefix.
 * The token is never logged.
 */
export class RelayEnrollToken {
  private readonly digest: Buffer;

  private constructor(token: string) {
    this.digest = sha256(token);
  }

  /** Undefined when unset; throws on a token too short to be a secret. */
  /** 从环境变量创建；未设置返回 undefined，太短则抛错。 */
  public static fromEnvironment(value: string | undefined): RelayEnrollToken | undefined {
    const token = value?.trim();
    if (token === undefined || token.length === 0) {
      return undefined;
    }
    if (token.length < MIN_TOKEN_LENGTH) {
      throw new Error(`PIWIN_RELAY_ENROLL_TOKEN must be at least ${MIN_TOKEN_LENGTH} characters`);
    }
    return new RelayEnrollToken(token);
  }

  /** 用恒定时间比较（timing-safe）校验候选令牌是否匹配。 */
  public matches(candidate: string | undefined): boolean {
    if (candidate === undefined) {
      return false;
    }
    return timingSafeEqual(this.digest, sha256(candidate));
  }
}

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}
