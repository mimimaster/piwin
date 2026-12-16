/**
 * 能力集市（Capability Marketplace）的精选目录与 Host 已安装清单类型定义（见 `marketplace-capability-delivery` §5）。
 *
 * - 目录（Catalog）描述“可以安装哪些能力”（如扩展、技能、MCP 服务、Agent）；
 * - 清单（Inventory）由各领域服务实时汇总，描述“已经安装了什么、当前是否可用”。
 * - 两者不共享状态；每种目录条目都对应一条具体的安装/卸载命令（如 `extensions/install`、`mcp/remove`），不提供泛化的 `marketplace/install`。
 */
/**
 * Capability marketplace: curated catalog entries and the Host inventory
 * projection. The catalog says what *can* be installed; the inventory is
 * computed live from the owning services and says what *is* installed and
 * whether it is usable. The two never share state (spec
 * marketplace-capability-delivery §5).
 */

import type { ExtensionCompatibilityTier } from './extension-compatibility.js';
import type { InstallSource, McpServerConfig } from '../tools/mcp.js';
import type { MarketplacePiPackageSource } from './marketplace-search.js';
import type { AgentPluginSource } from '../agent/agent-plugin.js';
import type { OptionalFeatureModuleId } from '../modules/feature-modules.js';

/** 集市支持的能力大类（如 `extension` 扩展、`skill` 技能、`mcp` 服务、`agent` 代理）；插件包暂未纳入。 */
/** Plugin bundles stay out of the market until the owner re-scopes them (2026-09-14). */
export type MarketplaceCapabilityKind = 'extension' | 'skill' | 'mcp' | 'agent';

/** 所有支持的能力大类只读列表，供输入校验和界面筛选使用。 */
export const MARKETPLACE_CAPABILITY_KINDS: readonly MarketplaceCapabilityKind[] = [
  'extension',
  'skill',
  'mcp',
  'agent',
];

/** 集市能力的功能分类（如 `code-development` 代码开发、`docs-research` 文档调研）。 */
export type MarketplaceCategory =
  | 'code-development'
  | 'design-content'
  | 'docs-research'
  | 'external-service';

/** 所有集市功能分类的只读列表。 */
export const MARKETPLACE_CATEGORIES: readonly MarketplaceCategory[] = [
  'code-development',
  'design-content',
  'docs-research',
  'external-service',
];

/** 集市目录的英文/简体中文双语文案。 */
export type MarketplaceLocalizedText = {
  en: string;
  zhCN: string;
};

/** 目录条目运行前的前置条件（如 `command: "ffmpeg"`、`host-os: "macos"`、`environment: "GITHUB_TOKEN"`）。 */
export type MarketplaceRequirement = {
  kind: 'host-os' | 'command' | 'account' | 'subscription' | 'environment';
  value: string;
  required: boolean;
  description: MarketplaceLocalizedText;
};

/**
 * 目录条目的验证记录，绑定到精确版本。
 * 只有具备完整实测环境信息（piwin/pi 版本、系统、后端、测试时间）时才可标记为 `piwin-tested`，
 * 否则只能标记为 `author-declared` 或 `static-scan`。
 */
/**
 * Evidence is bound to an exact version. `piwin-tested` must carry the full
 * environment tuple; anything less may only claim author/static evidence.
 */
export type MarketplaceVerification =
  | { level: 'author-declared'; notes?: MarketplaceLocalizedText }
  | { level: 'static-scan'; testedVersion: string; notes?: MarketplaceLocalizedText }
  | {
      level: 'piwin-tested';
      testedVersion: string;
      piwinVersion: string;
      piVersion: string;
      hostOs: 'macos' | 'windows' | 'linux';
      backend: 'sdk' | 'rpc';
      testedAt: string;
      notes?: MarketplaceLocalizedText;
    };

/**
 * 目录条目的安装方式：按 `kind` 一一对应到具体安装命令（如 `pi-package` → `marketplace/package-install`，`managed-extension` → `extensions/install`）。
 */
/**
 * How a catalog entry installs. Each variant maps to exactly one existing
 * domain command; there is deliberately no generic `marketplace/install`.
 */
export type MarketplaceInstallDescriptor =
  /** 通过 Pi 的 PackageManager 安装 → `marketplace/package-install`。 */
  /** Pi package through Pi's PackageManager → `marketplace/package-install`. */
  | { kind: 'pi-package'; source: MarketplacePiPackageSource }
  /** 由 Host 托管的不可变扩展修订 → `extensions/install`。 */
  /** Host-managed immutable extension revision → `extensions/install`. */
  | { kind: 'managed-extension'; source: InstallSource; name?: string }
  | { kind: 'skill'; source: InstallSource; name?: string }
  | { kind: 'mcp'; serverId: string; draft: McpServerConfig }
  | { kind: 'agent'; source: AgentPluginSource }
  | { kind: 'official-module'; moduleId: OptionalFeatureModuleId };

/** 目录条目的试用示例（提示词与预期效果），方便用户安装后快速上手。 */
export type MarketplaceExample = {
  title: MarketplaceLocalizedText;
  prompt: MarketplaceLocalizedText;
  expectedResult?: MarketplaceLocalizedText;
};

/** 精选目录中的单个能力条目信息。 */
export type MarketplaceCatalogEntry = {
  /** 稳定标识 `<kind>:<stable-id>`（如 `mcp:github`、`skill:pdf-reader`），不由展示名生成。 */
  /** `<kind>:<stable-id>`; never derived from the display name. */
  entryId: string;
  /**
   * 安装后由对应服务上报的资源 ID（如扩展 ID、技能 ID、MCP serverId）。
   * 包含多个扩展的 Pi 包会以 `<capabilityId>-<entry>` 命名上报，仍归属此标识。
   */
  /**
   * Resource id the owning service reports once installed (extension id,
   * skill id, MCP server id). Pi packages with several extensions report
   * `<capabilityId>-<entry>` ids, which still match this namespace.
   */
  capabilityId: string;
  kind: MarketplaceCapabilityKind;
  category: MarketplaceCategory;
  name: MarketplaceLocalizedText;
  summary: MarketplaceLocalizedText;
  description: MarketplaceLocalizedText;
  /** 精确版本号（如 `1.2.3`）或 Git commit SHA，不允许填 `main` 等浮动分支。 */
  /** Exact version, npm version or git commit — never a moving branch. */
  version: string;
  author: string;
  homepage?: string;
  sourceLabel: string;
  install: MarketplaceInstallDescriptor;
  requirements: MarketplaceRequirement[];
  examples: MarketplaceExample[];
  verification: MarketplaceVerification[];
  featured: boolean;
  /** 条目下架时的撤回原因及可选替代条目 ID。 */
  withdrawn?: { reason: MarketplaceLocalizedText; replacementEntryId?: string };
};

/** 已安装能力在 Host 中的运行状态（如 `available` 可用、`configuration-required` 缺配置、`pending-apply` 待生效、`failed` 失败）。 */
export type MarketplaceAvailability =
  | 'installed'
  | 'configuration-required'
  | 'pending-apply'
  | 'available'
  | 'disabled'
  | 'failed'
  | 'pending-removal';

/**
 * 由 Host 指定的卸载方式（如 `extensions/uninstall`、`mcp/remove`）；客户端直接按此发送命令，不自行猜测能否卸载。
 */
/**
 * Host-decided removal path for one installed item. Clients send the named
 * command; they never infer removability from the source label.
 */
export type MarketplaceRemovalRoute =
  | { command: 'extensions/uninstall' }
  | { command: 'marketplace/package-remove'; packageSource: string }
  | { command: 'skills/uninstall' }
  | { command: 'mcp/remove' }
  | { command: 'agents/uninstall' }
  | { command: 'modules/uninstall'; moduleId: OptionalFeatureModuleId };

/** 已安装清单条目的状态码（如 `mcp-missing-env` 缺环境变量、`incompatible` 不兼容），供前端按语言渲染提示。 */
export type MarketplaceInventoryMessageCode =
  | 'pending-removal'
  | 'incompatible'
  | 'conversation-only'
  | 'apply-failed'
  | 'pending-apply'
  | 'mcp-missing-env'
  | 'mcp-start-failed'
  | 'mcp-idle'
  | 'agent-adapter-installed'
  | 'module-restart-required'
  | 'module-incompatible';

/** Host 实时汇总出的单个已安装能力项。 */
export type MarketplaceInstalledItem = {
  /** 单份清单内唯一的组合键 `<kind>:<capabilityId>`（如 `mcp:github`）。 */
  /** `<kind>:<capabilityId>`; unique inside one inventory. */
  installationKey: string;
  capabilityId: string;
  kind: MarketplaceCapabilityKind;
  name: string;
  description?: string;
  version?: string;
  catalogEntryId?: string;
  availability: MarketplaceAvailability;
  enabled: boolean;
  /** 来源标签（如 `bundled` 内置、`user` 用户安装、`pi-native`、`project`、`mcp-config`）。 */
  /** Owning source label (`bundled`, `user`, `pi-native`, `project`, `mcp-config`, …). */
  source: string;
  /** 给用户看的简短状态说明；完整报错堆栈仅留在诊断日志里。 */
  /** Short user-facing reason; stack traces stay in diagnostics. */
  message?: string;
  /**
   * 对应 `message` 的稳定状态码，便于前端翻译；前端不认识该状态码时回退显示英文 `message`。
   */
  /**
   * Stable code for `message` so clients localize it; `message` stays the
   * English fallback for clients that do not know the code.
   */
  messageCode?: MarketplaceInventoryMessageCode;
  /** 填入提示文案模板的原始参数（如报错摘要、缺失的环境变量名 `GITHUB_TOKEN`）。 */
  /** Raw detail (error text, variable names) that a localized message embeds. */
  messageDetail?: string;
  canToggle: boolean;
  removal?: MarketplaceRemovalRoute;
  /**
   * 由 Host 指定的目录外更新方式：未锁定 commit 的 Git 技能可通过 `skills/update` 拉取仓库最新提交重装。
   */
  /**
   * Host-decided update path outside the catalog: a skill installed from an
   * unpinned git source re-installs from that source's latest commit.
   */
  sourceUpdate?: { command: 'skills/update'; repositoryUrl: string };
  compatibilityTier?: ExtensionCompatibilityTier;
};

/** `marketplace/catalog/list` 命令返回数据。 */
export type MarketplaceCatalogListData = { entries: MarketplaceCatalogEntry[] };
/** `marketplace/catalog/get` 命令返回数据。 */
export type MarketplaceCatalogGetData = { entry: MarketplaceCatalogEntry };

/** `marketplace/installed/list` 命令返回数据，附带清单摘要 `revision` 以便前端跳过无变化的刷新。 */
export type MarketplaceInstalledListData = {
  /** 规范化清单内容的摘要值；清单内容相同时 `revision` 也相同。 */
  /** Stable digest of the normalized inventory; equal inventories → equal revision. */
  revision: string;
  items: MarketplaceInstalledItem[];
};

/** `extensions/uninstall` 命令返回数据。 */
export type ExtensionsUninstallData = {
  extensionId: string;
  /** 若仍有活跃会话在使用该版本，则返回 `pending-removal` 延后清理。 */
  /** `pending-removal` while a live runtime still references the revision. */
  state: 'removed' | 'pending-removal';
};

/** `marketplace/package-remove` 命令返回数据。 */
export type MarketplacePackageRemoveData = { packageSource: string };

/** `mcp/remove` 命令返回数据。 */
export type McpRemoveData = { serverId: string };

/** 单项前置条件的检测结果：`met` 已满足、`missing` 缺失、`unknown` 无法自动检测。 */
export type MarketplaceRequirementStatus = 'met' | 'missing' | 'unknown';

/** 单个 `MarketplaceRequirement` 的实时检测结果。 */
export type MarketplaceRequirementCheck = {
  kind: MarketplaceRequirement['kind'];
  value: string;
  required: boolean;
  /** Host 无法自动检查的条件（如第三方账号登录态、付费订阅）返回 `unknown`。 */
  /** `unknown` when the Host cannot observe it (accounts, subscriptions). */
  status: MarketplaceRequirementStatus;
};

/** `marketplace/requirements/check` 命令返回数据。 */
export type MarketplaceRequirementsCheckData = {
  entryId: string;
  results: MarketplaceRequirementCheck[];
};
