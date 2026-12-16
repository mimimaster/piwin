/**
 * Declarative ownership catalog for seven official optional modules and native Browser (ADR 0106).
 *
 * Single source of truth used by:
 * - Host command dispatch gating (before any side effects)
 * - Agent tool / toolbox family / bundled skill / bundled extension filtering
 * - Desktop & CLI navigation / route / settings gating
 * - Packaging scripts (`bundle-host.mjs`, `package-desktop.mjs`) for asset & external dep pruning
 */
import { FLASHCARD_STUDY_COMMAND_TYPES } from '../knowledge/flashcard-study-commands.js';
import {
  OFFICIAL_FEATURE_MODULE_IDS,
  type FeatureModuleId,
} from './feature-modules.js';

export type OfficialFeatureModuleDescriptor = {
  id: FeatureModuleId;
  displayName: string;
  displayNameZh: string;
  summary: string;
  summaryZh: string;
  /** Hard dependencies on other official modules. */
  dependencies: readonly FeatureModuleId[];
  /** Direct Host commands owned exclusively by this module. */
  hostCommandTypes: readonly string[];
  /** Agent tool names owned exclusively by this module. */
  agentToolNames: readonly string[];
  /** `piwin_toolbox` families owned exclusively by this module. */
  toolboxFamilies: readonly string[];
  /** Bundled skill IDs (`skills/<id>`) owned exclusively by this module. */
  bundledSkillIds: readonly string[];
  /** Bundled extension IDs (`packages/agent-host/bundled-extensions/<id>`) owned by this module. */
  bundledExtensionIds: readonly string[];
  /** Standalone extension IDs (`packages/agent-host/standalone-extensions/<id>`) owned by this module. */
  standaloneExtensionIds: readonly string[];
  /** Relative paths under `dist-host/bundled-assets/` exclusive to this module. */
  bundledAssetSubpaths: readonly string[];
  /** External npm packages in `dist-host/node_modules/` exclusive to this module. */
  exclusiveExternalDeps: readonly string[];
  /** Desktop subpage/route identifiers owned by this module. */
  desktopRoutes: readonly string[];
  /** Disabling or uninstalling preserves user data on disk. */
  preservesUserData: true;
};

/**
 * Commands that span two official modules and therefore require BOTH modules
 * to be effective before execution (e.g. generating flashcards from a indexed knowledge folder).
 */
export const CROSS_MODULE_HOST_COMMANDS: Readonly<
  Record<string, readonly FeatureModuleId[]>
> = {
  'doccards/generate': ['knowledge', 'study'],
  'doccards/generation-status': ['knowledge', 'study'],
  'doccards/cancel-generation': ['knowledge', 'study'],
  'doccards/list-by-folder': ['knowledge', 'study'],
  'doccards/open-source': ['knowledge', 'study'],
};

/** Declarative catalog keyed by `FeatureModuleId`. */
export const OFFICIAL_FEATURE_MODULE_CATALOG: Readonly<
  Record<FeatureModuleId, OfficialFeatureModuleDescriptor>
> = {
  health: {
    id: 'health',
    displayName: 'Health Summaries',
    displayNameZh: '健康数据',
    summary: 'Stored Apple Health summaries, scheduled digests, and health context tool.',
    summaryZh: 'Apple Health 摘要存储、定时健康简报与健康上下文工具。',
    dependencies: [],
    hostCommandTypes: [
      'health/status',
      'health/delete-summaries',
      'health/run-digest',
    ],
    agentToolNames: ['health_read_context'],
    toolboxFamilies: ['device-health'],
    bundledSkillIds: [],
    bundledExtensionIds: [],
    standaloneExtensionIds: [],
    bundledAssetSubpaths: [],
    exclusiveExternalDeps: [],
    desktopRoutes: [],
    preservesUserData: true,
  },
  study: {
    id: 'study',
    displayName: 'Study & Flashcards',
    displayNameZh: '学习与闪卡',
    summary: 'FSRS flashcards and interactive study rounds. Study Space is a separate marketplace extension.',
    summaryZh: 'FSRS 闪卡复习与学习轮次。学习空间需在扩展市场单独安装。',
    dependencies: [],
    hostCommandTypes: [
      'flashcards/create',
      'flashcards/list',
      'flashcards/draft-from-scope',
      'flashcards/delete',
      'flashcards/decks',
      'flashcards/queue',
      'flashcards/rate',
      'flashcards/export',
      'flashcards/batch-create',
      ...FLASHCARD_STUDY_COMMAND_TYPES,
    ],
    agentToolNames: [
      'flashcard_create',
      'flashcard_batch_create',
      'flashcard_list',
      'flashcard_delete',
      'flashcard_study_read',
      'flashcard_study_write',
      'study_space',
    ],
    toolboxFamilies: ['flashcards-read', 'flashcards-write'],
    bundledSkillIds: ['generate-flashcards'],
    bundledExtensionIds: [],
    standaloneExtensionIds: ['study-space'],
    bundledAssetSubpaths: ['skills/generate-flashcards'],
    exclusiveExternalDeps: [],
    desktopRoutes: ['flashcards'],
    preservesUserData: true,
  },
  knowledge: {
    id: 'knowledge',
    displayName: 'Knowledge Space & Wiki',
    displayNameZh: '知识空间',
    summary: 'Local knowledge bases, notes, DocCards RAG indexing, and LLM Wiki.',
    summaryZh: '本地知识库、笔记、目录检索与 LLM Wiki。',
    dependencies: [],
    hostCommandTypes: [
      'notes/list',
      'notes/read',
      'notes/search',
      'notes/write',
      'notes/update',
      'notes/delete',
      'notes/reindex',
      'notes/eval-run',
      'notes/eval-history',
      'doccards/scan-folder',
      'doccards/index-folder',
      'doccards/retrieve',
      'doccards/rebind-folder',
      'doccards/forget-folder',
      'doccards/index-status',
      'doccards/cancel-index',
      'knowledge/bases/list',
      'knowledge/bases/add',
      'knowledge/bases/rename',
      'knowledge/bases/remove',
      'knowledge/search',
      'knowledge/open-source',
      'session/set-knowledge-bases',
      'knowledge/wiki/overview',
      'knowledge/wiki/concept',
      'knowledge/wiki/distill',
      'knowledge/wiki/distill-draft',
      'knowledge/wiki/write',
      'knowledge/wiki/update',
      'knowledge/test-connection',
      'knowledge/embedding-models/discover',
      'knowledge/collections/list',
      'knowledge/documents/list',
      'knowledge/document/read',
    ],
    agentToolNames: [
      'knowledge_list',
      'knowledge_search',
      'knowledge_read',
      'note_list',
      'note_read',
      'note_write',
      'note_update',
      'note_delete',
    ],
    toolboxFamilies: ['notes-read', 'notes-write'],
    bundledSkillIds: ['llm-wiki'],
    bundledExtensionIds: ['llm-wiki'],
    standaloneExtensionIds: [],
    bundledAssetSubpaths: [
      'skills/llm-wiki',
      'agent-host/bundled-extensions/llm-wiki.ts',
    ],
    exclusiveExternalDeps: [],
    desktopRoutes: ['knowledge'],
    preservesUserData: true,
  },
  creative: {
    id: 'creative',
    displayName: 'Creative Studio',
    displayNameZh: '媒体创作',
    summary: 'Image generation, video generation, and Media Library workspace.',
    summaryZh: 'AI 生图、视频生成与资料库工作区（不影响基础图片粘贴与预览）。',
    dependencies: [],
    hostCommandTypes: [
      'media/list',
      'media/delete',
      'models/image-catalog/search',
      'models/image-test',
    ],
    agentToolNames: ['image_gen', 'video_gen'],
    toolboxFamilies: ['image-generation', 'video-generation'],
    bundledSkillIds: ['imagegen', 'videogen'],
    bundledExtensionIds: [],
    standaloneExtensionIds: [],
    bundledAssetSubpaths: ['skills/imagegen', 'skills/videogen'],
    exclusiveExternalDeps: [],
    desktopRoutes: ['library', 'images', 'videos'],
    preservesUserData: true,
  },
  browser: {
    id: 'browser',
    displayName: 'Embedded Browser',
    displayNameZh: '内置浏览器',
    summary: 'Embedded Chromium workbench, Playwright browser session, and browser tools.',
    summaryZh: '内置 Chromium 浏览器工作台、Playwright 会话与网页操作工具。',
    dependencies: [],
    hostCommandTypes: [
      'browser/start',
      'browser/navigate',
      'browser/pick-at',
      'browser/screenshot',
      'browser/capture',
      'browser/stop',
      'browser/close',
      'browser/restart',
      'browser/reload',
      'browser/input',
      'browser/resize',
      'browser/back',
      'browser/forward',
      'browser/new-tab',
      'browser/select-tab',
      'browser/close-tab',
      'browser/dialog',
    ],
    agentToolNames: [
      'browser_act',
      'browser_navigate',
      'browser_snapshot',
      'browser_click',
      'browser_type',
      'browser_fill_form',
      'browser_scroll',
      'browser_screenshot',
      'browser_find',
      'browser_back',
      'browser_forward',
      'browser_wait',
      'browser_status',
      'browser_restart',
      'browser_reload',
      'browser_press_key',
      'browser_wait_for',
      'browser_viewport',
      'browser_hover',
      'browser_select_option',
      'browser_set_checked',
      'browser_tabs',
      'browser_dialog',
      'browser_upload',
      'browser_console',
      'browser_network',
    ],
    toolboxFamilies: ['browser'],
    bundledSkillIds: [],
    bundledExtensionIds: [],
    standaloneExtensionIds: [],
    bundledAssetSubpaths: [],
    exclusiveExternalDeps: ['playwright-core', '@medv/finder'],
    desktopRoutes: ['browser'],
    preservesUserData: true,
  },
  personalization: {
    id: 'personalization',
    displayName: 'Personalization Packs',
    displayNameZh: '附加个性化',
    summary: 'Desktop pets and installable theme packs (base appearance stays in Core).',
    summaryZh: '桌面宠物与扩展主题包（基础明暗外观保留在核心）。',
    dependencies: [],
    hostCommandTypes: [
      'pet/list',
      'pet/get-active',
      'pet/set-active',
      'pet/scan-local',
      'pet/install-local',
      'pet/install-local-batch',
      'pet/store-query',
      'pet/install-registry',
      'pet/cancel',
      'pet/delete',
      'theme/install-local',
    ],
    agentToolNames: [],
    toolboxFamilies: [],
    bundledSkillIds: [],
    bundledExtensionIds: [],
    standaloneExtensionIds: [],
    bundledAssetSubpaths: ['pet/bundled', 'theme/bundled'],
    exclusiveExternalDeps: [],
    desktopRoutes: [],
    preservesUserData: true,
  },
  automation: {
    id: 'automation',
    displayName: 'Scheduled Automation',
    displayNameZh: '定时自动化',
    summary: 'Cron schedules, event hooks, and session todo automation.',
    summaryZh: '定时任务（Cron）、事件钩子与会话待办自动化。',
    dependencies: [],
    hostCommandTypes: [
      'cron/list',
      'cron/upsert',
      'cron/delete',
      'cron/run',
      'hooks/list',
      'hooks/set',
      'todo/get',
      'todo/set',
    ],
    agentToolNames: [],
    toolboxFamilies: [],
    bundledSkillIds: [],
    bundledExtensionIds: [],
    standaloneExtensionIds: [],
    bundledAssetSubpaths: [],
    exclusiveExternalDeps: [],
    desktopRoutes: ['automation'],
    preservesUserData: true,
  },
  'agent-backends': {
    id: 'agent-backends',
    displayName: 'External Agent CLIs',
    displayNameZh: '第三方 Agent CLI',
    summary: 'External coding agent CLI discovery, ACP/PTY bindings, and backend switching.',
    summaryZh: '外部 Agent CLI 发现、ACP/PTY 绑定与会话后端切换（Pi SDK/RPC 保留在核心）。',
    dependencies: [],
    hostCommandTypes: [
      'agents/cli-open',
      'agents/cli-sync',
      'agents/cli-snapshot',
      'agents/cli-status',
      'agents/status',
      'agents/mcp-status',
      'agents/sessions-sync',
      'agents/workflows',
      'agents/workflow-report',
      'session/backend-get',
      'session/backend-set',
    ],
    agentToolNames: [],
    toolboxFamilies: [],
    bundledSkillIds: [],
    bundledExtensionIds: [],
    standaloneExtensionIds: [],
    bundledAssetSubpaths: [],
    exclusiveExternalDeps: [],
    desktopRoutes: [],
    preservesUserData: true,
  },
};

const COMMAND_TO_MODULES = new Map<string, readonly FeatureModuleId[]>();
const TOOL_TO_MODULE = new Map<string, FeatureModuleId>();
const TOOLBOX_FAMILY_TO_MODULE = new Map<string, FeatureModuleId>();
const BUNDLED_SKILL_TO_MODULE = new Map<string, FeatureModuleId>();
const BUNDLED_EXTENSION_TO_MODULE = new Map<string, FeatureModuleId>();
const STANDALONE_EXTENSION_TO_MODULE = new Map<string, FeatureModuleId>();
const DESKTOP_ROUTE_TO_MODULE = new Map<string, FeatureModuleId>();

for (const id of OFFICIAL_FEATURE_MODULE_IDS) {
  const descriptor = OFFICIAL_FEATURE_MODULE_CATALOG[id];
  for (const commandType of descriptor.hostCommandTypes) {
    COMMAND_TO_MODULES.set(commandType, [id]);
  }
  for (const toolName of descriptor.agentToolNames) {
    TOOL_TO_MODULE.set(toolName, id);
  }
  for (const family of descriptor.toolboxFamilies) {
    TOOLBOX_FAMILY_TO_MODULE.set(family, id);
  }
  for (const skillId of descriptor.bundledSkillIds) {
    BUNDLED_SKILL_TO_MODULE.set(skillId, id);
  }
  for (const extId of descriptor.bundledExtensionIds) {
    BUNDLED_EXTENSION_TO_MODULE.set(extId, id);
  }
  for (const extId of descriptor.standaloneExtensionIds) {
    STANDALONE_EXTENSION_TO_MODULE.set(extId, id);
  }
  for (const route of descriptor.desktopRoutes) {
    DESKTOP_ROUTE_TO_MODULE.set(route, id);
  }
}

for (const [commandType, moduleIds] of Object.entries(CROSS_MODULE_HOST_COMMANDS)) {
  COMMAND_TO_MODULES.set(commandType, moduleIds);
}

/** Return the descriptor for an official optional module. */
export function getFeatureModuleDescriptor(
  id: FeatureModuleId,
): OfficialFeatureModuleDescriptor {
  return OFFICIAL_FEATURE_MODULE_CATALOG[id];
}

/**
 * Return the official module(s) required to run a given `HostCommand['type']`.
 * Empty array means the command belongs to Core and is always allowed.
 */
export function getRequiredFeatureModulesForCommand(
  commandType: string,
): readonly FeatureModuleId[] {
  return COMMAND_TO_MODULES.get(commandType) ?? [];
}

/** Return the owning optional module for an Agent tool name, or `undefined` if Core. */
export function getFeatureModuleForTool(toolName: string): FeatureModuleId | undefined {
  return TOOL_TO_MODULE.get(toolName);
}

/** Return the owning optional module for a toolbox family, or `undefined` if Core. */
export function getFeatureModuleForToolboxFamily(
  family: string,
): FeatureModuleId | undefined {
  return TOOLBOX_FAMILY_TO_MODULE.get(family);
}

/** Return the owning optional module for a bundled skill ID, or `undefined` if Core. */
export function getFeatureModuleForBundledSkill(
  skillId: string,
): FeatureModuleId | undefined {
  return BUNDLED_SKILL_TO_MODULE.get(skillId);
}

/** Return the owning optional module for a bundled extension ID, or `undefined` if Core. */
export function getFeatureModuleForBundledExtension(
  extensionId: string,
): FeatureModuleId | undefined {
  return BUNDLED_EXTENSION_TO_MODULE.get(extensionId);
}

/** Return the owning optional module for a standalone extension ID, or `undefined` if Core. */
export function getFeatureModuleForStandaloneExtension(
  extensionId: string,
): FeatureModuleId | undefined {
  return STANDALONE_EXTENSION_TO_MODULE.get(extensionId);
}

/** Return the owning optional module for a Desktop subpage/route, or `undefined` if Core. */
export function getFeatureModuleForDesktopRoute(
  route: string,
): FeatureModuleId | undefined {
  return DESKTOP_ROUTE_TO_MODULE.get(route);
}
