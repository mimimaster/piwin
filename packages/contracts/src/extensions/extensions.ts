/**
 * @module extensions
 * Pi 扩展注册表、不可变版本存储、会话运行时绑定、热部署阶段与配置类型。
 * Host 仅按配置数据列举扩展，绝不直接执行扩展代码；真正加载仅发生在创建会话时（由 Pi 资源加载器或后端解析器完成）。
 */
/** Pi Extension registry contracts (product shell; Pi loads at session create). */
import type { ExtensionCompatibility } from './extension-compatibility.js';
import type { ExtensionSessionBackendDeclaration } from './extension-session-backend.js';

/** 受管扩展的版本状态：`installed`（正常可用）或 `quarantined`（因故障或安全原因已隔离）。 */
export type ExtensionRevisionState = 'installed' | 'quarantined';

/** 单个运行时当前加载的完整扩展集合内容指纹（用于比对两代运行时加载的扩展是否一致）。 */
/** Content identity of the exact extension set loaded by a Runtime. */
export type ExtensionSetRevision = string;

/** 允许被某个 Host Runtime 实例加载的单个扩展精确版本引用（含扩展 ID、内容哈希与入口路径）。 */
/** Exact code identity that a Host Runtime generation is allowed to load. */
export type ExtensionRevisionRef = {
  extensionId: string;
  contentRevision: string;
  /** Exact file or directory path passed to the Pi resource loader. */
  entryPath: string;
};

/** 存储在 `~/.piwin/extensions/revisions` 下的单个不可变受管扩展版本记录。 */
/** One immutable revision stored under ~/.piwin/extensions/revisions. */
export type ManagedExtensionRevision = ExtensionRevisionRef & {
  packageRoot: string;
  state: ExtensionRevisionState;
  installedAt: string;
  version?: string;
  sourceLocator?: string;
  integrity?: string;
};

/** 单个受管扩展的持久化配置与版本历史（含开关状态、当前选中版本、最近可用版本与全部已装版本）。 */
/** Persisted user intent and revision history for one managed extension. */
export type InstalledExtensionRecord = {
  id: string;
  name: string;
  description: string;
  configuredEnabled: boolean;
  selectedRevision?: string;
  lastKnownGoodRevision?: string;
  revisions: ManagedExtensionRevision[];
  /**
   * `pending-removal` keeps the record (and its revisions) until no live
   * runtime references them; absent means `installed`.
   */
  installationState?: 'installed' | 'pending-removal';
};

/** 记录某会话的特定运行时实例实际绑定的扩展集合指纹与各扩展版本清单。 */
export type ExtensionRuntimeBinding = {
  sessionId: string;
  generationId: string;
  extensionSetRevision: ExtensionSetRevision;
  extensions: ExtensionRevisionRef[];
};

/** 扩展热部署与运行时替换的各个阶段（如 `queued` 排队中、`waiting-current-run` 等待当前轮次结束、`active` 已生效、`rolled-back` 已回滚）。 */
export type ExtensionDeploymentPhase =
  | 'queued'
  | 'validating'
  | 'waiting-current-run'
  | 'compiling'
  | 'creating-runtime'
  | 'publishing'
  | 'active'
  | 'failed'
  | 'rolled-back'
  | 'restart-required'
  | 'superseded';

/** 单次扩展变更部署任务的状态记录（含生效时机如立即/当前轮次结束后、目标注册表版本与当前阶段）。 */
export type ExtensionDeploymentRecord = {
  deploymentId: string;
  sessionId: string;
  targetRegistryRevision: string;
  targetExtensionSetRevision?: ExtensionSetRevision;
  expectedSettingsRevision?: string;
  when: 'now' | 'after-current-run' | 'new-sessions-only';
  phase: ExtensionDeploymentPhase;
  generationId?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
};

/** Host 原子持久化保存的扩展注册表根文档（`version: 1`）。 */
/** Atomic registry document owned by the Host. */
export type ExtensionRegistryDocument = {
  version: 1;
  revision: string;
  extensions: Record<string, InstalledExtensionRecord>;
};

/** 扩展来源：`bundled` 内置、`user` 用户目录、`project` 项目目录、`mapped` 映射路径、`pi-native`（`~/.pi` 原生包）。 */
export type ExtensionSource = 'bundled' | 'user' | 'project' | 'mapped' | 'pi-native';

/**
 * 供扩展列表与开关 UI 展示的只读摘要（含静态扫描出的钩子、四级兼容性报告与可选会话后端声明）。
 * Host 列举扩展时绝不执行其代码。
 */
/**
 * Metadata for list/enable UI. Host never executes the module for listing —
 * only Pi DefaultResourceLoader loads extensions when creating a session.
 */
export type ExtensionSummary = {
  id: string;
  name: string;
  description: string;
  source: ExtensionSource;
  /** Absolute path to the extension entry (.ts or directory with index.ts). */
  path: string;
  enabled: boolean;
  /** True when this entry is managed by the immutable revision store. */
  managed?: boolean;
  /** Exact content identity when the entry is managed or content-addressed. */
  contentRevision?: string;
  /** Display version from package metadata, when available. */
  version?: string;
  /** User intent, separated from effective/current Runtime state. */
  configuredEnabled?: boolean;
  /** Registry revision currently selected for this extension. */
  selectedRevision?: string;
  /** Pi `pi.on(event)` names detected from source without executing the module. */
  hookEvents?: string[];
  /** Detailed 4-tier static Agent-vs-TUI compatibility report. */
  compatibility?: ExtensionCompatibility;
  /**
   * npm/git spec this bundled copy vendors (`piwin.bundledFrom` in package.json).
   * Catalog merge hides the Pi-native package with the same identity so OAuth /
   * Settings do not list the product copy and `~/.pi` copy as two extensions.
   */
  bundledFrom?: string;
  /**
   * Present when the revision declares a `sessionBackend` in `piwin.json`.
   *
   * A backend extension contributes a complete session backend instead of Pi
   * tools or hooks. It is never a Pi module, so it is never handed to Pi's
   * resource loader; the Host resolves its adapter from the enabled revision.
   */
  sessionBackend?: ExtensionSessionBackendDeclaration;
  /**
   * Raw Pi user-settings package source this entry was loaded from
   * (`npm:pi-lens@4.2.1`, `git:github.com/o/r`). Present only for user-global
   * Pi packages; it is the only identity `marketplace/package-remove` accepts.
   */
  piPackageSource?: string;
};

/** 产品级扩展配置（含额外加载路径、禁用扩展 ID 列表，以及是否允许 Agent 在对话中搜索并安装扩展）。 */
export type ExtensionsConfig = {
  /** Extra extension entry paths (file or directory). */
  extraPaths: string[];
  /** Disabled extension ids (basename without .ts). */
  disabledIds: string[];
  /**
   * Expose `extension_install` / `extension_list` and the curated catalog
   * tools `capability_search` / `capability_install` to the Agent, so a
   * request in the conversation ("install extension X", "find a skill for Y")
   * can find and install it. Every install still passes through a per-call
   * permission prompt. Default true; set false to turn off agent installs.
   */
  agentInstall?: boolean;
};
