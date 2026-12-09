/**
 * 会话能力快照与工具清单定义（spec §9–§10）。
 * 定义产品侧功能开关、Host 自定义工具族、子代理权限上限，以及由 Host 解析器生成的不可变
 * {@link SessionCapabilitySnapshot}（冻结本次会话可见的资源、上下文、工具与搜索出口，供适配器直接消费）。
 *
 * Session capability snapshot + tool manifest contracts (spec §9–§10).
 */

import type { ModelRef, ThinkingLevel, SessionScope } from '../host/host.js';
import type { SubagentIsolationMode } from '../subagent/subagent.js';
import type { SubagentCapability } from '../subagent/subagent-profile.js';
import type { ResourceId, ResourcePolicy } from '../extensions/resource.js';
import type { ResourceManifest } from '../extensions/resource-manifest.js';
import type { ContextPolicy, ContextManifest } from '../prompts/context-manifest.js';
import type { HostToolDescriptor } from '../host/host-tool.js';
import type { ResolvedSearchRoute } from '../tools/web.js';

/**
 * 某类工具族向 Agent 暴露的顶层权限档位（spec §7.2）：关闭、仅手动触发、或交由 Agent 自主调用。
 * High-level agent exposure of a tool family (spec §7.2).
 */
export type CapabilityExposure = 'off' | 'manual-only' | 'agent';

/** 笔记子系统的访问级别：关闭、仅手动、Agent 只读、或 Agent 可读写。 */
export type NotesAccess = 'off' | 'manual-only' | 'agent-read' | 'agent-read-write';

/** 闪卡子系统的访问级别：关闭、仅手动复习、Agent 只读、或 Agent 可创建。 */
export type FlashcardsAccess = 'off' | 'manual-review' | 'agent-read' | 'agent-create';

/**
 * Host 自定义工具族列表（如 `filesystem-read`、`shell`、`web-search`、`browser`、`notes-write`）。
 * 能力解析器据此把产品侧开关展开为当前会话实际启用的工具族集合。
 *
 * Host custom tool families. The resolver converts product capability
 * exposure into an exact set of enabled families.
 */
export type SessionToolFamily =
  | 'filesystem-read'
  | 'filesystem-write'
  | 'shell'
  | 'web-search'
  | 'web-fetch'
  | 'mcp'
  | 'process'
  | 'browser'
  | 'planning'
  | 'delegate'
  | 'notes-read'
  | 'notes-write'
  | 'flashcards-read'
  | 'flashcards-write'
  | 'extensions-write'
  | 'artifact'
  | 'toolbox'
  | 'codemode'
  | 'image-generation'
  | 'video-generation'
  | 'device-health';

/**
 * 单个会话编译后的工具策略（spec §9.3），包含 Host 工具描述、Pi 内置工具名、启用 MCP 服务与工具族。
 * Compiled tool policy for one session (spec §9.3).
 */
export type SessionToolPolicy = {
  hostTools: HostToolDescriptor[];
  piBuiltinToolNames: string[];
  enabledMcpServerIds: string[];
  enabledFamilies: SessionToolFamily[];
};

/**
 * 子代理创建时固化的不可变能力上限（spec §9.6）。
 * 能力列表或技能 ID 列表为空数组即表示“全部禁止”，不会回退到父会话权限。
 *
 * Immutable subagent ceiling persisted at child creation (spec §9.6). Empty
 * capability or skill arrays mean none allowed.
 */
export type SubagentCapabilityCeiling = {
  profileId?: string;
  allowedCapabilities: SubagentCapability[];
  allowedSkillIds: ResourceId[];
  workingDirectory: string;
  isolation: SubagentIsolationMode;
  model?: ModelRef;
  thinkingLevel?: ThinkingLevel;
};

/** 决定能力快照内容的上游配置与目录版本号集合（如规则、设置、MCP、资源目录），用于检测快照是否过期。 */
export type CapabilityInputRevisions = {
  rulesRevision: string;
  settingsRevision: string;
  projectRevision: string;
  mcpRevision: string;
  resourceCatalogRevision: string;
  /** 可获取时记录当前生效的 Pi 扩展集合版本号。Exact active Pi Extension revision set, when available. */
  extensionSetRevision?: string;
};

/**
 * 编译后的会话能力快照（spec §10.1），完整冻结传递给 Pi 的全部输入（资源、上下文、工具、信任与搜索路由）。
 * 由 Host 解析器生成，适配器仅消费该快照，避免在运行期各处重复裁决。
 *
 * Compiled snapshot capturing every input that determines what Pi receives
 * (spec §10.1). Created by the Host resolver; adapters consume it.
 */
export type SessionCapabilitySnapshot = {
  version: 1;
  snapshotId: string;
  inputs: CapabilityInputRevisions;
  scope: SessionScope;
  workingDirectory: string;
  /** 会话信任边界：通用会话，或绑定到特定项目路径及是否受信任状态。 */
  trust: { kind: 'general' } | { kind: 'project'; projectPath: string; trusted: boolean };
  resources: ResourcePolicy;
  resourceManifest: ResourceManifest;
  context: ContextPolicy;
  contextManifest: ContextManifest;
  tools: SessionToolPolicy;
  subagentCeiling?: SubagentCapabilityCeiling;
  /**
   * 当前运行时实例已选定的搜索出口（原生搜索 vs 外部搜索，ADR 0043）。
   * 工具注册和适配器组包均以此为准，提示词正文不得重新切换搜索后端。
   * Resolved native-vs-external search outlet for this generation (ADR 0043).
   * Authoritative for tool registration and adapter request shaping; prompt
   * text must not re-decide the backend.
   */
  searchRoute?: ResolvedSearchRoute;
};
