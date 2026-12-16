/**
 * 全局设置（Settings）分域修改、并发版本校验与远程脱敏写入定义。
 *
 * 由 `SettingsService` 与 Desktop/CLI 客户端共用，通过按域替换（`replace-domain`）、
 * 文档级与域级版本校验（允许不同域的并发修改自动合并，如一端改 `skills`、另一端改 `desktop`）、
 * 远程可写白名单与即时安全收紧限制，避免整份配置覆盖冲突或泄露密钥。
 */

import type { AutomationConfig } from './automation.js';
import type { CodeSearchConfig } from '../tools/code-search.js';
import type { CompactionConfig, ProcessConfig, ShellConfig, ThinkingConfig } from './config.js';
import type { DesktopRestoreConfig, ImageGenerationConfig, PiwinConfig } from './config.js';
import type { ExtensionsConfig } from '../extensions/extensions.js';
import type { FlashcardsConfig } from '../knowledge/flashcards.js';
import type { MarketplaceConfig } from '../extensions/marketplace-registry.js';
import type { ModelProviderConfig } from './config.js';
import type { NotesConfig } from '../knowledge/notes.js';
import type { PermissionConfig } from './permission.js';
import type { PromptsConfig } from '../prompts/prompts.js';
import type { SystemPromptsConfig } from '../prompts/system-prompts.js';
import type { KnowledgeConfig } from '../knowledge/knowledge.js';
import type { RemoteConfig } from '../remote/remote.js';
import type {
  SessionConfig,
  SpeechConfig,
  SubagentConfig,
  ExecutionConfig,
  VideoGenerationConfig,
  VisionDelegationConfig,
} from './config.js';
import type { ReplyWriterConfig } from '../prompts/reply-writer.js';
import type { SkillsConfig } from '../extensions/skills.js';
import type { WalkthroughConfig } from '../run/walkthrough.js';
import type { HealthConfig } from '../health/health-summary.js';
import type { WebConfig } from '../tools/web.js';
import type { CodemodeConfig } from '../tools/codemode.js';
import type { McpConfigDocument } from '../tools/mcp.js';
import type { NetworkConfig } from '../remote/network-proxy.js';
import type { FeatureModulesConfig } from '../modules/feature-modules.js';

/**
 * `SettingsService` 管理的持久化设置文档模式版本号（v2）。
 *
 * Persisted settings document version managed by SettingsService.
 */
export const PIWIN_SETTINGS_SCHEMA_VERSION = 2 as const;

/**
 * 所有设置域（Domain）的联合类型，如 `providers`、`skills`、`permissions`、`network`，
 * 每个域对应 `PiwinConfig` 中的一段独立配置（`mcp` 单独存于 `mcp.json`，借用域标识触发运行时失效通知）。
 */
export type SettingsDomain =
  | 'hostMode'
  | 'agentMock'
  | 'providers'
  | 'defaultProviderId'
  | 'defaultModelId'
  | 'thinking'
  | 'desktop'
  | 'media'
  | 'artifact'
  | 'web'
  | 'codeSearch'
  | 'skills'
  | 'extensions'
  | 'prompts'
  | 'systemPrompts'
  | 'compaction'
  | 'shell'
  | 'process'
  | 'session'
  | 'notes'
  | 'flashcards'
  | 'knowledge'
  | 'automation'
  | 'marketplace'
  | 'imageGeneration'
  | 'videoGeneration'
  | 'speech'
  | 'visionDelegation'
  | 'replyWriter'
  | 'permissions'
  | 'walkthrough'
  | 'health'
  | 'subagents'
  | 'execution'
  | 'remote'
  | 'codemode'
  | 'network'
  | 'modules'
  | 'mcp';

/**
 * 设置域到其值类型的编译期映射表，保证按域替换变更（`ReplaceSettingsDomainMutation`）类型安全。
 *
 * Type map used to make domain replacement mutations compile-time checked.
 */
export type SettingsDomainValueMap = {
  hostMode: PiwinConfig['hostMode'];
  agentMock: PiwinConfig['agentMock'] | undefined;
  providers: ModelProviderConfig[];
  defaultProviderId: string | undefined;
  defaultModelId: string | undefined;
  thinking: ThinkingConfig | undefined;
  desktop: DesktopRestoreConfig | undefined;
  media: PiwinConfig['media'];
  artifact: PiwinConfig['artifact'];
  web: WebConfig | undefined;
  codeSearch: CodeSearchConfig | undefined;
  skills: SkillsConfig | undefined;
  extensions: ExtensionsConfig | undefined;
  prompts: PromptsConfig | undefined;
  systemPrompts: SystemPromptsConfig | undefined;
  compaction: CompactionConfig | undefined;
  shell: ShellConfig | undefined;
  process: ProcessConfig | undefined;
  session: SessionConfig | undefined;
  notes: NotesConfig | undefined;
  flashcards: FlashcardsConfig | undefined;
  knowledge: KnowledgeConfig | undefined;
  automation: AutomationConfig | undefined;
  marketplace: MarketplaceConfig | undefined;
  imageGeneration: ImageGenerationConfig | undefined;
  videoGeneration: VideoGenerationConfig | undefined;
  speech: SpeechConfig | undefined;
  visionDelegation: VisionDelegationConfig | undefined;
  replyWriter: ReplyWriterConfig | undefined;
  permissions: PermissionConfig | undefined;
  walkthrough: WalkthroughConfig | undefined;
  health: HealthConfig | undefined;
  subagents: SubagentConfig | undefined;
  execution: ExecutionConfig | undefined;
  remote: RemoteConfig | undefined;
  codemode: CodemodeConfig | undefined;
  network: NetworkConfig | undefined;
  modules: FeatureModulesConfig | undefined;
  mcp: McpConfigDocument | undefined;
};

/** 单个设置域的整域替换变更操作，编译期约束 `domain` 与 `value` 类型一一匹配。 */
export type ReplaceSettingsDomainMutation = {
  [Domain in SettingsDomain]: {
    kind: 'replace-domain';
    domain: Domain;
    value: SettingsDomainValueMap[Domain];
  };
}[SettingsDomain];

/** `settings/apply` 接受的设置变更操作联合类型（当前仅支持按域替换）。 */
export type SettingsMutation = ReplaceSettingsDomainMutation;

/** 完整的设置快照，包含文档级 CAS 版本号、运行时版本号、各域内容哈希及配置正文。 */
export type SettingsSnapshot = {
  schemaVersion: typeof PIWIN_SETTINGS_SCHEMA_VERSION;
  /**
   * 完整持久化设置文档的版本号（用作并发写入的乐观锁 CAS 令牌）。
   *
   * Revision of the complete persisted settings document (CAS token).
   */
  revision: string;
  /**
   * 需要新建 Agent 运行实例才能生效的设置子集版本号。
   *
   * Revision of settings that require a new Agent Runtime generation.
   */
  runtimeRevision: string;
  /**
   * 各设置域的独立内容哈希；当文档版本号已变化但本次修改的域与其他写入不重叠时，用于安全合并（rebase）。
   *
   * Per-domain hashes used to rebase non-overlapping applies.
   */
  domainRevisions: Partial<Record<SettingsDomain, string>>;
  config: PiwinConfig;
};

/** `settings/apply` 请求参数，携带待提交的分域变更与可选的并发校验版本信息。 */
export type ApplySettingsInput = {
  /**
   * 期望的文档级版本号；过渡期调用方可选，新调用方应始终传入以防止并发覆盖。
   *
   * Optional for transitional callers; new callers should always send it.
   */
  expectedRevision?: string;
  mutations: SettingsMutation[];
  /**
   * 本次待改动各域上次读取时的哈希；当文档版本号已变化时，用于判断是否能无冲突合并。
   *
   * Hash of each mutated domain as last read. Required to rebase a stale document revision.
   */
  expectedDomainRevisions?: Partial<Record<SettingsDomain, string>>;
};

/**
 * 允许远程客户端通过 `settings/apply` 写入的设置域白名单。
 *
 * Domains a remote shell may write through `settings/apply`.
 */
export const REMOTE_SETTINGS_APPLY_DOMAINS = [
  'hostMode',
  'agentMock',
  'providers',
  'defaultProviderId',
  'defaultModelId',
  'thinking',
  'media',
  'artifact',
  'web',
  'codeSearch',
  'skills',
  'extensions',
  'prompts',
  'systemPrompts',
  'compaction',
  'shell',
  'process',
  'session',
  'notes',
  'flashcards',
  'knowledge',
  'automation',
  'marketplace',
  'imageGeneration',
  'videoGeneration',
  'speech',
  'visionDelegation',
  'replyWriter',
  'permissions',
  'walkthrough',
  'health',
  'subagents',
  'execution',
  'remote',
  'codemode',
  'network',
  'modules',
  'mcp',
  'desktop',
] as const satisfies readonly SettingsDomain[];

/** 允许远程写入的设置域联合类型。 */
export type RemoteSettingsApplyDomain = (typeof REMOTE_SETTINGS_APPLY_DOMAINS)[number];

/**
 * 仅限设备本地保存的设置域列表（窗口布局由壳层自管；`desktop` 恢复项已改为 Host 共享）。
 *
 * Window layout lives in the shell. `desktop` restore (model, last session) is Host-shared.
 */
export const DEVICE_LOCAL_SETTINGS_DOMAINS = [] as const satisfies readonly SettingsDomain[];

/**
 * 发给远程客户端的脱敏密钥占位符（`[stored-secret]`），用于替换 `apiKeyRef` / `apiKeyEnv`。
 * 客户端据此向用户显示“已配置密钥”而不接触真实值；回写 `settings/apply` 时若原样传回该占位符，
 * Host 必须保留原有真实密钥，不得用占位符覆盖。
 *
 * Remote settings projection for `apiKeyRef` / `apiKeyEnv`. The shell can show
 * that Host already has a key without learning the ref. Apply must keep the
 * real Host value when this placeholder comes back.
 */
export const REDACTED_STORED_SECRET = '[stored-secret]';

/** 判断给定值是否为远程脱敏密钥占位符 `REDACTED_STORED_SECRET`。 */
export function isRedactedStoredSecret(value: unknown): boolean {
  return value === REDACTED_STORED_SECRET;
}

/** 判断指定设置域是否允许由远程客户端通过 `settings/apply` 修改。 */
export function isRemoteSettingsApplyDomain(domain: SettingsDomain): boolean {
  return (REMOTE_SETTINGS_APPLY_DOMAINS as readonly SettingsDomain[]).includes(domain);
}

/** 将一批设置变更拆分为远程允许写入（`allowed`）与禁止写入（`blocked`）两组。 */
export function partitionRemoteSettingsMutations(mutations: SettingsMutation[]): {
  allowed: SettingsMutation[];
  blocked: SettingsMutation[];
} {
  const allowed: SettingsMutation[] = [];
  const blocked: SettingsMutation[] = [];
  for (const mutation of mutations) {
    if (isRemoteSettingsApplyDomain(mutation.domain)) {
      allowed.push(mutation);
    } else {
      blocked.push(mutation);
    }
  }
  return { allowed, blocked };
}

/** 设置变更后的生效时机（如 `immediate` 立即生效、`next-message` 下条消息生效、`new-runtime` 需重建运行时、`host-restart` 需重启 Host）。 */
export type SettingsApplyTiming =
  | 'immediate'
  | 'next-message'
  | 'new-subagent'
  | 'new-runtime'
  | 'service-restart'
  | 'host-restart';

/**
 * 在旧运行实例排空期间需要立即重新检查准入的具体能力。
 * 刻意设计得比 `SettingsDomain` 更精准：例如切换 Web 搜索源时，只要新搜索源仍可用，
 * 就不会直接禁用整个 `web-search` 能力。
 *
 * A capability whose future admission must be re-evaluated immediately while
 * an older runtime generation is draining. This is deliberately narrower than
 * a SettingsDomain: changing a Web source, for example, does not revoke the
 * Web search capability when the replacement source remains available.
 */
export type ImmediateCapabilityRestriction =
  | 'web-search'
  | 'web-fetch'
  | 'browser-network'
  | 'process'
  | 'notes-write'
  | 'flashcards-write'
  | 'delegate'
  | 'permission-policy';

/** 单个发生变更的设置域所产生的影响评估，供客户端提示生效时机与立即收紧的能力限制。 */
export type SettingsDomainImpact = {
  domain: SettingsDomain;
  timing: SettingsApplyTiming;
  /**
   * 为 `true` 表示该域变更需要加载到新的运行实例中才能完整生效。
   *
   * True when the domain must be compiled into a replacement generation.
   */
  runtimeSchemaChanged: boolean;
  /**
   * 在新运行时上线前已立即收紧的具体能力限制列表。
   *
   * Exact capabilities narrowed before the replacement generation is live.
   */
  immediateRestrictions: ImmediateCapabilityRestriction[];
  /**
   * @deprecated 请改用 `immediateRestrictions.length > 0` 推导。
   * Derive from `immediateRestrictions.length > 0`.
   */
  securityTightenedImmediately: boolean;
};

/** `settings/apply` 的返回结果：包含最新设置快照以及每个变更域的影响列表。 */
export type SettingsApplyResult = {
  snapshot: SettingsSnapshot;
  changedDomains: SettingsDomainImpact[];
};

/**
 * 对比两份规范化的 `PiwinConfig` 快照，仅为发生实际变化的域生成 `SettingsMutation` 列表（如只改了 `skills` 就只提交 `skills` 域）。
 * 避免 Desktop/CLI 整份上传配置，同时允许表单继续编辑完整草稿；会跳过 `mcp` 域（`mcp.json` 由 `mcp/save` 单独保存）。
 *
 * Build typed domain mutations from two normalized config snapshots.
 * This keeps Desktop/CLI from sending a whole config document while allowing
 * existing forms to continue producing a complete local draft.
 */
export function buildSettingsDomainMutations(
  previous: PiwinConfig,
  next: PiwinConfig,
): SettingsMutation[] {
  const mutations: SettingsMutation[] = [];
  const domains = Object.keys(settingsDomainValueMap) as SettingsDomain[];
  for (const domain of domains) {
    // MCP is a separate on-disk document (`mcp.json`) managed by the
    // `mcp/save` command; it never flows through the PiwinConfig document.
    // Runtime invalidation for MCP changes is triggered by `mcp/save` via the
    // `mcp` SettingsDomain (repair spec WP4).
    if (domain === 'mcp') {
      continue;
    }
    const previousValue = previous[domain];
    const nextValue = next[domain];
    if (JSON.stringify(previousValue) === JSON.stringify(nextValue)) {
      continue;
    }
    mutations.push({
      kind: 'replace-domain',
      domain,
      value: nextValue as SettingsDomainValueMap[typeof domain],
    } as SettingsMutation);
  }
  return mutations;
}

/** 所有已注册设置域的有序只读列表，与 `SettingsDomain` 保持一一对应。 */
export const SETTINGS_DOMAINS = [
  'hostMode',
  'agentMock',
  'providers',
  'defaultProviderId',
  'defaultModelId',
  'thinking',
  'desktop',
  'media',
  'artifact',
  'web',
  'codeSearch',
  'skills',
  'extensions',
  'prompts',
  'systemPrompts',
  'compaction',
  'shell',
  'process',
  'session',
  'notes',
  'flashcards',
  'knowledge',
  'automation',
  'marketplace',
  'imageGeneration',
  'videoGeneration',
  'speech',
  'visionDelegation',
  'replyWriter',
  'permissions',
  'walkthrough',
  'health',
  'subagents',
  'execution',
  'remote',
  'codemode',
  'network',
  'modules',
  'mcp',
] as const satisfies readonly SettingsDomain[];

const settingsDomainValueMap: Record<SettingsDomain, true> = {
  hostMode: true,
  agentMock: true,
  providers: true,
  defaultProviderId: true,
  defaultModelId: true,
  thinking: true,
  desktop: true,
  media: true,
  artifact: true,
  web: true,
  codeSearch: true,
  skills: true,
  extensions: true,
  prompts: true,
  systemPrompts: true,
  compaction: true,
  shell: true,
  process: true,
  session: true,
  notes: true,
  flashcards: true,
  knowledge: true,
  automation: true,
  marketplace: true,
  imageGeneration: true,
  videoGeneration: true,
  speech: true,
  visionDelegation: true,
  replyWriter: true,
  permissions: true,
  walkthrough: true,
  health: true,
  subagents: true,
  execution: true,
  remote: true,
  codemode: true,
  network: true,
  modules: true,
  mcp: true,
};
