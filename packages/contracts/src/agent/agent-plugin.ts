/**
 * 外部智能体插件清单、安装记录与 Host 管理命令。
 * 涵盖 v1 旧版声明（仅用于迁移识别）、v2 单文件可执行 ESM 适配器清单、媒体输出目录和 Host 生命周期命令。
 */

/** v1 旧版插件声明（如早期 Grok 配置）：仅用于识别旧安装并提示迁移，v2 加载器绝不执行。 */
/** Legacy declaration: readable for migration, never executable by the v2 loader. */
export type LegacyAgentPluginManifest = {
  schemaVersion: 1;
  id: string;
  name: string;
  version: string;
  minHostVersion: '0.0.0';
  protocol: 'acp';
  recipe: 'grok-stdio-v1';
  platforms: readonly ('darwin' | 'win32' | 'linux')[];
  verifiedCliVersions: readonly string[];
  helpUrl: string;
};

/** v2 经审核的单文件 Node ESM 适配器清单（如 `agent.mjs`）；不含安装脚本或外部依赖安装。 */
/** A reviewed single-file Node ESM adapter. No install scripts or dependency resolution. */
export type ExecutableAgentPluginManifest = {
  schemaVersion: 2;
  id: string;
  name: string;
  version: string;
  minHostVersion: string;
  protocol: 'piwin-agent-stdio';
  protocolVersion: 1;
  minHostProtocolVersion: number;
  platforms: readonly ('darwin' | 'win32' | 'linux')[];
  verifiedCliVersions: readonly string[];
  helpUrl: string;
  /** 构建产物对应的固定源码提交哈希（40 位 SHA-1，不能是分支或标签名）。 */
  /** Immutable source commit used to build the artifact (not a branch or tag). */
  sourceRevision: string;
  artifact: {
    format: 'node-esm';
    entrypoint: 'agent.mjs';
    url: string;
    sha256: string;
    byteSize: number;
  };
  /** 允许向用户提供迁移入口的旧版本哈希列表；仅表示可提示迁移，不能静默自动迁移。 */
  /** Compatibility is permission to offer migration, not permission to migrate silently. */
  compatibleRevisions: readonly string[];
  /** 是否允许将之前未记录版本号的旧会话绑定迁移到当前版本。 */
  unversionedBindingCompatible: boolean;
  /** 媒体输出目录白名单：Host 只根据这份已审核声明推导目录，绝不信任子进程发来的任意路径。 */
  /** Host derives roots from this reviewed declaration, never from a process message. */
  outputDirectories: readonly AgentPluginOutputDirectory[];
};

/** 插件可输出图片/视频的受控相对目录声明（如工作目录下的 `outputs/`）。 */
export type AgentPluginOutputDirectory = {
  id: string;
  base: 'working-directory' | 'user-home';
  /** 安全相对路径模板，仅允许替换 `{backendSessionId}` 和 `{encodedWorkingDirectory}` 两个占位符。 */
  /** Safe relative segments. Only `{backendSessionId}` and `{encodedWorkingDirectory}` may be substituted. */
  relativePath: string;
  kind: 'image' | 'video';
};

/** 智能体插件清单（v1 旧版声明或 v2 可执行清单）。 */
export type AgentPluginManifest = LegacyAgentPluginManifest | ExecutableAgentPluginManifest;

/** 智能体插件的安装来源：内置捆绑（`bundled`，如 Grok）或远端注册表校验下载（`registry`）。 */
export type AgentPluginSource =
  | { kind: 'bundled'; agentId: 'grok' }
  | { kind: 'registry'; agentId: string; version: string; url: string; sha256: string };

/** Host 持久化的外部智能体插件安装记录。 */
export type AgentPluginInstallation = {
  agentId: string;
  manifest: AgentPluginManifest;
  /** 绑定完整规范清单（含可执行产物 sha256）的版本摘要；不随外部 CLI 二进制版本变化。 */
  /** Digest binds the canonical complete manifest, including the executable digest; not the CLI. */
  revision: string;
  enabled: boolean;
  source: AgentPluginSource;
  installedAt: string;
  /** 用户自行管理的底层 CLI 程序路径：卸载插件时绝不删除或自动升级该二进制。 */
  /** User-owned dependency: never removed or upgraded during plugin uninstall. */
  runtime: { ownership: 'user'; binaryPath?: string };
};

/** 客户端发往 Host 的插件管理命令（列表、安装、启停、卸载、选择运行时、确认绑定迁移）。 */
export type AgentPluginHostCommand =
  | { id?: string; type: 'agents/list' }
  | { id?: string; type: 'agents/install'; source: AgentPluginSource; confirmMigration?: boolean }
  | { id?: string; type: 'agents/set-enabled'; agentId: string; enabled: boolean }
  | { id?: string; type: 'agents/uninstall'; agentId: string }
  | { id?: string; type: 'agents/select-runtime'; agentId: string; binaryPath: string }
  | {
      id?: string;
      type: 'agents/confirm-binding-migration';
      sessionId: string;
      expectedRevision: string | null;
      targetRevision: string;
    };
