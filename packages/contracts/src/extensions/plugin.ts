/**
 * 插件系统（Plugin）类型与命名工具：把 Skills、MCP 服务器和所需密钥打包成一个可安装单元。
 *
 * 定义插件清单（`plugin.json`）、远程商店索引、内置插件摘要、已安装记录及安装结果，
 * 并提供带插件前缀的 MCP 服务器 ID（如 `plugin__github__api`）与系统钥匙串引用的编解码函数，确保不同插件互不冲突且卸载可完整清理。
 */
/** Plugin system contracts — declarative composition of skills + MCP + secrets. */

import type { InstallSource, McpServerConfig } from '../tools/mcp.js';

/**
 * 插件清单中声明的 MCP 服务器配置；`env` 值可写 `${SECRET_NAME}` 占位符（如 `${GITHUB_TOKEN}`），运行时从钥匙串读取，不把明文密钥存进清单。
 */
/**
 * MCP server config as declared inside a plugin manifest. Identical to
 * {@link McpServerConfig} but `env` values may contain `${SECRET_NAME}`
 * placeholders that are resolved against the plugin's collected secrets at
 * install time. Raw secret values never appear in the persisted manifest.
 */
export type PluginMcpServerConfig = {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  disabled?: boolean;
  restartOnCrash?: boolean;
};

/**
 * 插件安装时需向用户采集的密钥声明（如 `GITHUB_TOKEN`）；采集后存入系统钥匙串，在 MCP 启动时替换 `${name}`。
 */
/**
 * A secret that a plugin needs at install time. Piwin prompts the user,
 * stores the value in the keychain, and resolves `${name}` placeholders in
 * MCP env at runtime.
 */
export type PluginSecretDecl = {
  /** Env-var-safe name, used in `${name}` placeholders. Must match ^[A-Z0-9_]+$. */
  name: string;
  displayName?: string;
  description?: string;
  required?: boolean;
  /** Default env var to read from if the user does not provide a value. */
  defaultEnv?: string;
};

/**
 * 插件根目录 `plugin.json` 的清单结构，声明技能目录相对路径、MCP 服务器列表及所需密钥。
 */
/**
 * The plugin manifest — `plugin.json` at the plugin root.
 * All paths in `skills` are relative to the plugin directory.
 */
export type PluginManifest = {
  /** Stable id, lowercase kebab, ^[a-z0-9-]+$. */
  id: string;
  /** Semver-ish version string. */
  version: string;
  name: string;
  description?: string;
  /** Relative paths to skill directories (each must contain SKILL.md). */
  skills?: string[];
  /** MCP servers to install, keyed by server id (^[a-zA-Z0-9_-]+$). */
  mcpServers?: Record<string, PluginMcpServerConfig>;
  /** Secrets to collect at install time. */
  secrets?: PluginSecretDecl[];
};

/**
 * 插件安装来源：在本地目录/Git（{@link InstallSource}）基础上，增加远程商店 `registry` 与随 Host 内置分发的 `bundled`（如 Cloudflare、GitHub）。
 */
/**
 * Install source for a plugin. Extends {@link InstallSource} with a
 * `registry` kind that references an entry in a remote plugin registry,
 * and a `bundled` kind for first-party marketplace plugins shipped with
 * the Host (Cloudflare, GitHub, …).
 */
export type PluginInstallSource =
  | InstallSource
  | { kind: 'registry'; registryId: string; ref?: string }
  | { kind: 'bundled'; bundledId: string };

/** 远程插件注册表索引中的单个插件条目。 */
/** A single entry in a remote plugin registry index. */
export type PluginRegistryEntry = {
  id: string;
  name: string;
  description?: string;
  version: string;
  source: InstallSource;
};

/** 远程 `plugins.json` 插件注册表索引文档结构。 */
/** The remote `plugins.json` index document. */
export type PluginRegistryIndex = {
  version: number;
  plugins: PluginRegistryEntry[];
};

/**
 * 随 Host 内置分发的官方插件摘要（如 Cloudflare、GitHub），无论用户是否已安装都会在商店列表中展示。
 */
/**
 * A plugin whose manifest ships with the Host. Present on every data root,
 * including a fresh test host, whether or not the operator has installed it.
 */
export type BundledPluginSummary = {
  id: string;
  name: string;
  version: string;
  description?: string;
  skillCount: number;
  mcpServerCount: number;
  secretCount: number;
  /** Required secret names collected at install. Empty when the plugin has none. */
  secretNames: string[];
};

/**
 * 持久化在 `~/.piwin/plugins/installed.json` 的已安装插件记录，追踪其带来的技能、MCP 与密钥以便卸载时完整清理。
 */
/**
 * Persisted record of an installed plugin. Stored in
 * `~/.piwin/plugins/installed.json`. Tracks everything the plugin owns so
 * uninstall can cleanly reverse the installation.
 */
export type InstalledPlugin = {
  id: string;
  version: string;
  name: string;
  installedAt: string;
  source: PluginInstallSource;
  /** Skill ids installed by this plugin (under ~/.piwin/skills/). */
  skills: string[];
  /** Namespaced MCP server ids (plugin__<id>__<serverId>). */
  mcpServerIds: string[];
  /** Secret names collected for this plugin (keychain refs derived from these). */
  secrets: string[];
  /** Path to the materialized plugin directory under ~/.piwin/plugins/cache/. */
  manifestPath: string;
};

/** 插件安装完成后的返回汇总（含已安装的技能 ID、命名空间 MCP ID 与密钥引用）。 */
/** Result of installing a plugin. */
export type InstallPluginResult = {
  pluginId: string;
  installedSkills: string[];
  mcpServerIds: string[];
  secretRefs: string[];
};

/** 按界面语言返回插件安装来源的展示标签（中文返回“应用内置/本地/Git/商店”，英文返回原始 kind）。 */
/** Display label for how a plugin was installed. */
export function pluginSourceKindLabel(
  kind: PluginInstallSource['kind'],
  locale: 'zh-CN' | 'en',
): string {
  if (locale === 'zh-CN') {
    switch (kind) {
      case 'bundled':
        return '应用内置';
      case 'local':
        return '本地';
      case 'git':
        return 'Git';
      case 'registry':
        return '商店';
    }
  }
  return kind;
}

/** 生成带插件前缀的 MCP 服务器 ID（如 `plugin__github__issues`），避免不同插件定义的同名服务器冲突。 */
/** Namespaced MCP server id: `plugin__<pluginId>__<serverId>`. */
export function pluginMcpServerId(pluginId: string, serverId: string): string {
  return `plugin__${pluginId}__${serverId}`;
}

/** 解析带插件前缀的 MCP 服务器 ID，拆出 `pluginId` 与原始 `serverId`；格式不符返回 `null`。 */
/** Extract the raw server id from a namespaced plugin MCP server id. */
export function parsePluginMcpServerId(namespaced: string): {
  pluginId: string;
  serverId: string;
} | null {
  const match = /^plugin__([a-z0-9-]+)__(.+)$/.exec(namespaced);
  if (!match || match[1] === undefined || match[2] === undefined) return null;
  return { pluginId: match[1], serverId: match[2] };
}

/** 生成插件密钥在系统钥匙串中的引用串（如 `keychain:piwin-plugin-github-GITHUB_TOKEN`）。 */
/** Keychain ref for a plugin secret: `keychain:piwin-plugin-<pluginId>-<secretName>`. */
export function pluginSecretRef(pluginId: string, secretName: string): string {
  return `keychain:piwin-plugin-${pluginId}-${secretName}`;
}
