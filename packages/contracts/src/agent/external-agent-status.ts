/**
 * @module external-agent-status
 * 外部代理（如 Grok Build）在 Host 侧的可用性探测状态、就绪判断函数与脱敏 MCP 状态（ADR 0082）。
 * 设置页据此展示安装或登录引导，会话创建逻辑据此拒绝未就绪的外部代理。
 */
/**
 * External agent (Grok Build) availability as seen by the Host (ADR 0082).
 * Settings renders this; session creation refuses an agent that is not ready.
 */

/** 外部代理 CLI 版本的适配验证状态：`verified`（已测试验证）或 `unverified`（未验证版本）。 */
export type ExternalAgentSupportStatus = 'verified' | 'unverified';

/**
 * 外部代理可用性探测结果：
 * - `not-installed`：未找到可执行文件，附带已搜索路径列表
 * - `unavailable`：找到可执行文件但握手失败
 * - `unauthenticated` / `ready`：握手成功，附带版本号、默认登录方式、会话默认选项及可选原生 CLI 支持声明
 */
export type ExternalAgentStatus =
  | {
      agentId: string;
      state: 'not-installed';
      /** Paths the Host searched, for the install hint. */
      searched: readonly string[];
      checkedAt: string;
    }
  | {
      agentId: string;
      state: 'unavailable';
      /** Binary found but the handshake failed. */
      binaryPath: string;
      reason: string;
      checkedAt: string;
    }
  | {
      agentId: string;
      state: 'unauthenticated' | 'ready';
      binaryPath: string;
      version: string;
      supportStatus: ExternalAgentSupportStatus;
      /** Auth method the agent will use by default, when reported. */
      defaultAuthMethodId?: string;
      /** Agent-global permission mode read from the agent itself, when reported. */
      permissionMode?: string;
      /** Agent-level defaults for a new session (models, commands, modes). */
      options?: import('./agent-backend-capabilities.js').SessionBackendOptions;
      /**
       * Optional agent-level native CLI advertisement. May appear while
       * `unauthenticated`; callers must still require `state: 'ready'` before use.
       */
      nativeCli?: import('./agent-backend-capabilities.js').SessionBackendOperationSupport;
      checkedAt: string;
    };

/** 判断外部代理是否处于可创建会话的 `ready` 状态。 */
export function isExternalAgentReady(status: ExternalAgentStatus | undefined): boolean {
  return status?.state === 'ready';
}

/**
 * 判断外部代理的原生 CLI 通道是否可用：需同时满足 `state === 'ready'` 且声明了 `nativeCli.supported === true`。
 */
/**
 * Native CLI is usable only when the agent is ready and explicitly advertises
 * support. Absent capability or non-ready states are false.
 */
export function isExternalAgentNativeCliReady(status: ExternalAgentStatus | undefined): boolean {
  return status?.state === 'ready' && status.nativeCli?.supported === true;
}

/** 从外部代理提取的 MCP 服务器运行状态摘要（仅含名称、传输方式、状态与原因，绝不包含环境变量或请求头）。 */
/** Bounded MCP server status projected from the agent; never carries env or headers. */
export type ExternalAgentMcpServerStatus = {
  name: string;
  transport?: string;
  status: string;
  reason?: string;
};
