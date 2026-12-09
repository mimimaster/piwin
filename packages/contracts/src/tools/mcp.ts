/**
 * MCP（Model Context Protocol）服务器配置、工具暴露策略、元数据缓存与运行状态定义。
 *
 * - 兼容 Cursor/Claude 风格的 `mcpServers` 配置，同时支持本地 `stdio`（如 `npx -y @modelcontextprotocol/server-github`）与远程 `http`/`sse`；
 * - 定义工具元数据缓存（`McpMetadataDocument`）与网关优先暴露策略（`McpExposurePolicy`），
 *   让 Host 无需先启动外部进程即可声明直连工具，且不把明文环境变量写入缓存；
 * - 提供脱敏端点描述函数（`describeMcpServerEndpoint`、`describeMcpServerLaunch`），防止 URL 中的凭据或查询参数泄露到界面。
 */
/** MCP config — Cursor/Claude compatible shape */

type McpServerCommonConfig = {
  disabled?: boolean;
  /**
   * 为 `true` 时，本地进程意外崩溃（stdio）或远程连接断开后自动重启**一次**；
   * 默认 `false`，不会无限循环重启。
   */
  /**
   * When true, lifecycle manager restarts the server **once** after an unexpected crash
   * (stdio) or a dropped connection (remote). Default false (safe); never loops forever.
   */
  restartOnCrash?: boolean;
  /**
   * 为 `true` 时允许在普通对话（无项目会话）中暴露该服务工具；
   * 默认 `false`，避免重型编码类 MCP 服务干扰日常聊天。
   */
  /**
   * When true, this server's tools may also be exposed in Conversation chat
   * (general/no-project sessions). Default false so coding/heavy MCP servers
   * stay scoped to Agent (project) sessions unless explicitly opted in.
   */
  allowInConversation?: boolean;
};

/** 通过 stdin/stdout 通信的本地 MCP 服务配置（如 `command: "npx"`, `args: ["-y", "@modelcontextprotocol/server-github"]`）。 */
/** A local server the Host spawns and talks to over stdin/stdout. */
export type McpStdioServerConfig = McpServerCommonConfig & {
  type?: 'stdio';
  command: string;
  args?: string[];
  env?: Record<string, string>;
  url?: never;
};

/**
 * 通过 HTTP 接入的远程 MCP 服务配置（如 `url: "https://mcp.example.com/mcp"`）。
 * - `http` 为 Streamable HTTP，`sse` 为旧版 HTTP+SSE；省略 `type` 时优先尝试 Streamable HTTP，失败再回退 SSE。
 * - `headers` 值支持展开 Host 环境变量（如 `"Authorization": "Bearer ${API_KEY}"`），避免在 `mcp.json` 中存明文令牌。
 */
/**
 * A server the Host reaches over HTTP. `http` is Streamable HTTP, `sse` the
 * legacy HTTP+SSE transport; without `type` the Host tries Streamable HTTP and
 * falls back to SSE. Header values expand `${VAR}` from the Host environment,
 * so tokens can stay out of mcp.json.
 */
export type McpRemoteServerConfig = McpServerCommonConfig & {
  type?: 'http' | 'sse';
  url: string;
  headers?: Record<string, string>;
  command?: never;
};

/** MCP 服务器配置：本地 `stdio` 或远程 `http`/`sse`。 */
export type McpServerConfig = McpStdioServerConfig | McpRemoteServerConfig;

/** MCP 传输方式：`stdio`、`http` 或 `sse`。 */
export type McpServerTransportKind = 'stdio' | 'http' | 'sse';

/** 判断 MCP 配置是否为远程 HTTP/SSE 服务（存在字符串 `url` 即为远程）。 */
export function isRemoteMcpServerConfig(
  config: McpServerConfig,
): config is McpRemoteServerConfig {
  return typeof config.url === 'string';
}

/** 推导配置使用的传输方式；未指定 `type` 的远程配置统一归为 `http`（自动协商）。 */
/** Transport the config asks for; `http` also covers the untyped auto mode. */
export function mcpServerTransportKind(config: McpServerConfig): McpServerTransportKind {
  if (!isRemoteMcpServerConfig(config)) return 'stdio';
  return config.type === 'sse' ? 'sse' : 'http';
}

/**
 * 生成适合在状态列表显示的脱敏端点：
 * - 本地 stdio 服务返回命令名（如 `npx`）；
 * - 远程服务去掉 URL 中的用户名、密码、查询串与片段（如 `https://user:pass@host/mcp?token=abc` → `https://host/mcp`）。
 */
/**
 * What to show for a server in status lists: the command for stdio, the URL
 * for remote servers with credentials and the query string removed (both
 * commonly carry tokens).
 */
export function describeMcpServerEndpoint(config: McpServerConfig): string {
  if (!isRemoteMcpServerConfig(config)) return config.command;
  try {
    const parsed = new URL(config.url);
    parsed.username = '';
    parsed.password = '';
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return config.url.split(/[?#]/, 1)[0] ?? config.url;
  }
}

/** 生成单行启动描述：stdio 服务拼出 `command args…`（如 `npx -y @org/mcp`），远程服务复用脱敏 URL。 */
/** One-line launch description: `command args…` for stdio, the redacted URL for remote. */
export function describeMcpServerLaunch(config: McpServerConfig): string {
  if (isRemoteMcpServerConfig(config)) return describeMcpServerEndpoint(config);
  return [config.command, ...(config.args ?? [])].join(' ').trim();
}

/** 持久化的 `mcp.json` 根结构，包含服务器配置表及可选的固定直连工具列表。 */
export type McpConfigDocument = {
  mcpServers: Record<string, McpServerConfig>;
  /** 以 `${serverId}.${toolName}` 形式（如 `github.create_issue`）固定直连暴露给 Agent 的工具列表。 */
  /** Exact `${serverId}.${toolName}` selectors exposed as direct tools. */
  pinnedSelectors?: string[];
};

/** 单个 MCP 工具的摘要信息，用于模型工具声明与界面展示。 */
export type McpToolSummary = {
  serverId: string;
  name: string;
  /** 暴露给 Agent 的带命名空间工具名，格式为 `mcp__<server>__<tool>`（如 `mcp__github__create_issue`）。 */
  /** Prefixed tool name exposed to the agent: mcp__<server>__<tool> */
  exposedName: string;
  description: string;
  /** 来自上游 `tools/list` 的可选入参 JSON Schema。 */
  /** Optional JSON Schema from tools/list when available. */
  inputSchema?: Record<string, unknown>;
  /** 仅当上游显式声明 `annotations.readOnlyHint === true` 时为 `true`。 */
  /** True only when upstream `annotations.readOnlyHint` was explicitly true. */
  readOnlyHint?: boolean;
};

/** 稳定的工具选择器，格式为 `${serverId}.${toolName}`（如 `github.create_issue`）。 */
/** Stable tool selector: `${serverId}.${toolName}`. */
export type McpToolSelector = string;

/** 工具进入 Pi 会话的暴露方式：直接注册为工具（`direct`）或经由网关按需调用（`gateway`）。 */
/** How a tool is exposed into a Pi session. */
export type McpExposure = 'direct' | 'gateway';

/**
 * 缓存的 MCP 工具元数据，用于在无需先启动服务进程的情况下构建直连工具声明。
 * `metadataFingerprint` 仅对服务定义计算摘要，原始环境变量值不会写入此缓存。
 */
/**
 * Cached MCP tool metadata used to build direct tools without a live transport.
 * Fingerprint is a digest of the server definition; raw environment values
 * are never persisted in this metadata document.
 */
export type McpToolMetadata = {
  serverId: string;
  toolName: string;
  selector: McpToolSelector;
  description: string;
  inputSchema: Record<string, unknown>;
  metadataFingerprint: string;
  fetchedAt: string;
  /** 仅当上游显式声明 `annotations.readOnlyHint === true` 时为 `true`。 */
  /** True only when upstream `annotations.readOnlyHint` was explicitly true. */
  readOnlyHint?: boolean;
};

/** 持久化的 MCP 工具元数据缓存（v1），按 `serverId` 保存对应指纹的工具快照。 */
/** Persisted product document for MCP tool metadata cache. */
export type McpMetadataDocument = {
  version: 1;
  /** `serverId` 到该服务当前定义指纹下工具列表及过期标记的映射。 */
  /** serverId -> tools for that server's current fingerprint. */
  servers: Record<
    string,
    {
      metadataFingerprint: string;
      tools: McpToolMetadata[];
      updatedAt: string;
      stale?: boolean;
    }
  >;
};

/** 网关优先模式下的直连工具暴露策略，用于限制直连工具数量与 Schema 体积以控制上下文占用。 */
/** Direct-tool exposure policy for the gateway-first MCP surface. */
export type McpExposurePolicy = {
  mode: 'gateway' | 'pinned';
  maxDirectTools: number;
  maxDirectSchemaBytes: number;
  pinnedSelectors: string[];
};

/** 创建默认 MCP 工具暴露策略（网关模式、最多 48 个直连工具、Schema 总大小上限 48,000 字节）。 */
export function createDefaultMcpExposurePolicy(): McpExposurePolicy {
  return {
    mode: 'gateway',
    maxDirectTools: 48,
    maxDirectSchemaBytes: 48_000,
    pinnedSelectors: [],
  };
}

/** 由 Host 维护的 MCP 服务运行状态（如 `running` 运行中、`stopped` 已停止、`error` 异常）。 */
/** Host-owned MCP process lifecycle status. */
export type McpServerRuntimeStatus =
  | 'stopped'
  | 'starting'
  | 'stopping'
  | 'running'
  | 'error'
  | 'disabled';

/** 单个 MCP 服务的运行健康快照，用于状态面板与故障排查。 */
export type McpServerHealth = {
  serverId: string;
  status: McpServerRuntimeStatus;
  /** 用于展示的端点信息：stdio 为命令名，远程服务为脱敏 URL。 */
  /** Display endpoint: the command for stdio, a redacted URL for remote servers. */
  command: string;
  transport?: McpServerTransportKind;
  disabled: boolean;
  toolCount: number;
  lastError?: string;
  startedAt?: string;
  pid?: number;
  /** 失败退避冷却截止时间（ISO 时间戳），冷却期内避免频繁重连。 */
  /** Failure cooldown deadline, serialized as an ISO timestamp. */
  unhealthyUntil?: string;
};

/** 应用 MCP 配置变更后的结果报告，列出受影响的服务 ID、暴露策略是否变化及非致命警告。 */
export type McpConfigApplyReport = {
  changedServerIds: string[];
  exposureChanged: boolean;
  warnings: string[];
};

/** 通用安装来源（本地路径如 `/path/to/ext`，或 Git 仓库含可选 `ref` 分支/提交与 `subdir` 子目录），供扩展、技能与集市复用。 */
export type InstallSource =
  | { kind: 'local'; path: string }
  | { kind: 'git'; url: string; ref?: string; subdir?: string };
