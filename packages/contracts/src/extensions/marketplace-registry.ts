/**
 * 扩展集市注册表与静态商店配置定义（CE-HUB，不依赖私有中心服务端）。
 * 包含外部 MCP 注册表卡片（`McpRegistryCard`）、技能商店条目（`SkillStoreEntry`）及离线优先的默认配置。
 */
/** CE-HUB: MCP registry cards + skill store entries (no private central server). */

import type { McpServerConfig } from '../tools/mcp.js';
import type { InstallSource } from '../tools/mcp.js';

/** MCP 注册表来源：`official`（官方）、`smithery`、`glama` 或内置静态清单 `static`。 */
export type McpRegistrySourceId = 'official' | 'smithery' | 'glama' | 'static';

/** 来自 MCP 注册表的单个服务卡片，用于展示与生成安装草稿。 */
export type McpRegistryCard = {
  id: string;
  title: string;
  description: string;
  source: McpRegistrySourceId;
  homepage?: string;
  /** 已知可直接保存启动的完整 MCP 服务器配置草稿。 */
  /** Ready-to-save server config when known. */
  installDraft?: McpServerConfig;
  /** 需用户手动补全字段（如路径、参数或鉴权头）的部分配置草稿。 */
  /** Partial draft requiring user edits. */
  manualDraft?: Partial<McpServerConfig> & { id?: string };
  /** 标记该服务仅支持远程接入且需用户预先提供请求头（如 API Key）。 */
  /** Remote-only server that needs a header (API key) the user must supply first. */
  requiresSse?: boolean;
  /** 服务运行必需但注册表未给出默认值的环境变量名列表。 */
  /** Environment variables the server needs and the registry gives no default for. */
  requiredEnv?: string[];
  /** 当前草稿所锁定的注册表版本号。 */
  /** Registry version the draft pins. */
  version?: string;
  repositoryUrl?: string;
};

/** 静态或 Git 索引技能商店中的单个技能条目定义。 */
export type SkillStoreEntry = {
  id: string;
  name: string;
  description: string;
  source: InstallSource;
};

/** 集市启用的技能与 MCP 注册表来源配置。 */
export type MarketplaceConfig = {
  skillSources?: Array<'static' | 'git-index'>;
  mcpRegistrySources?: McpRegistrySourceId[];
};

/** 返回默认集市配置（仅启用内置 `static` 清单，避免未显式开启时产生外部网络请求）。 */
export function createDefaultMarketplaceConfig(): MarketplaceConfig {
  return {
    skillSources: ['static'],
    mcpRegistrySources: ['static'],
  };
}
