/**
 * Curated catalog entries for Piwin's 7 optional official core modules (ADR 0106).
 * Derived from `OFFICIAL_FEATURE_MODULE_CATALOG` so module IDs and display metadata
 * stay in sync with `@piwin/contracts`.
 */
import type {
  MarketplaceCatalogEntry,
  MarketplaceCategory,
  MarketplaceExample,
  MarketplaceLocalizedText,
  OptionalFeatureModuleId,
} from '@piwin/contracts';
import { getFeatureModuleDescriptor } from '@piwin/contracts';

/** Display priority order for the 7 core modules in the Marketplace. */
export const OFFICIAL_MODULE_ORDER: readonly OptionalFeatureModuleId[] = [
  'knowledge',
  'study',
  'creative',
  'automation',
  'personalization',
  'health',
  'agent-backends',
];

const MODULE_META: Record<
  OptionalFeatureModuleId,
  {
    category: MarketplaceCategory;
    description: MarketplaceLocalizedText;
    example: MarketplaceExample;
  }
> = {
  knowledge: {
    category: 'docs-research',
    description: {
      en: 'Unlocks Knowledge Space, sidebar Notes, DocCards RAG indexing, and LLM Wiki. Local knowledge bases and notes are preserved if disabled or uninstalled.',
      zhCN: '解锁知识空间、右侧栏「笔记」、目录 RAG 检索与 LLM Wiki。停用或卸载均保留本地知识库与笔记数据。',
    },
    example: {
      title: { en: 'Search your knowledge base', zhCN: '检索本地知识库' },
      prompt: {
        en: 'Search my indexed notes and wiki for architecture decisions.',
        zhCN: '在我的笔记与知识库中检索架构决策相关内容。',
      },
    },
  },
  study: {
    category: 'docs-research',
    description: {
      en: 'Unlocks FSRS spaced-repetition flashcards, study rounds, and the sidebar Flashcards pane. Local decks and review history are preserved when disabled.',
      zhCN: '解锁 FSRS 间隔重复闪卡、学习轮次与右侧栏「闪卡」面板。停用或卸载均保留本地卡组与复习记录。',
    },
    example: {
      title: { en: 'Create study flashcards', zhCN: '生成复习闪卡' },
      prompt: {
        en: 'Draft 5 FSRS flashcards summarizing the key points from this session.',
        zhCN: '根据本次对话的核心要点生成 5 张 FSRS 复习闪卡。',
      },
    },
  },
  creative: {
    category: 'design-content',
    description: {
      en: 'Unlocks AI image/video generation tools and the Media Library workspace. Basic image paste and preview stay in Core; existing media files are preserved.',
      zhCN: '解锁 AI 生图、视频生成工具与资料库工作区（基础图片粘贴与预览保留在核心）。停用或卸载均保留已有媒体文件。',
    },
    example: {
      title: { en: 'Generate a cover image', zhCN: '生成配图' },
      prompt: {
        en: 'Generate a clean minimalist illustration for our release notes.',
        zhCN: '为我们的发布说明生成一张简洁极简风格的插画。',
      },
    },
  },
  automation: {
    category: 'code-development',
    description: {
      en: 'Unlocks scheduled Cron tasks, event hooks, and session todo automation. Existing schedules and hook configs stay intact on disk if disabled.',
      zhCN: '解锁定时任务（Cron）、事件钩子与会话待办自动化。停用或卸载均保留本地任务与钩子配置。',
    },
    example: {
      title: { en: 'Set up a recurring check', zhCN: '配置定时任务' },
      prompt: {
        en: 'List my current cron schedules and event hooks.',
        zhCN: '查看我当前配置的定时任务（Cron）与事件钩子。',
      },
    },
  },
  personalization: {
    category: 'design-content',
    description: {
      en: 'Unlocks desktop pets and installable theme packs while base light/dark appearance remains in Core. Installed pets and themes are preserved on disk.',
      zhCN: '解锁桌面宠物与扩展主题包（基础明暗外观保留在核心）。停用或卸载均保留已安装的桌宠与主题数据。',
    },
    example: {
      title: { en: 'Check desktop pets', zhCN: '查看桌面宠物' },
      prompt: {
        en: 'Open Settings → General to pick an active desktop pet or install a theme pack.',
        zhCN: '打开「设置 → 通用与外观」选择桌面宠物或安装扩展主题包。',
      },
    },
  },
  health: {
    category: 'external-service',
    description: {
      en: 'Unlocks stored Apple Health summaries, scheduled digests, and the health context tool. Paired device data and stored summaries remain on disk.',
      zhCN: '解锁 Apple Health 摘要存储、定时健康简报与健康上下文工具。停用或卸载均保留本地摘要与配对数据。',
    },
    example: {
      title: { en: 'Review recent health summary', zhCN: '查看近期健康摘要' },
      prompt: {
        en: 'Summarize my recent stored health metrics and sleep trends.',
        zhCN: '总结我最近存储的健康指标与睡眠趋势。',
      },
    },
  },
  'agent-backends': {
    category: 'code-development',
    description: {
      en: 'Unlocks external coding agent CLI discovery, ACP/PTY bindings, and session backend switching while Pi SDK/RPC remains in Core.',
      zhCN: '解锁外部 Agent CLI 发现、ACP/PTY 绑定与会话后端切换（Pi SDK/RPC 保留在核心）。',
    },
    example: {
      title: { en: 'Check external agent CLIs', zhCN: '检查外部 Agent CLI' },
      prompt: {
        en: 'Check which external coding agent CLIs are available on this Host.',
        zhCN: '检查当前 Host 上有哪些可用的外部编程 Agent CLI。',
      },
    },
  },
};

export const OFFICIAL_MODULE_CATALOG: readonly MarketplaceCatalogEntry[] = OFFICIAL_MODULE_ORDER.map(
  (moduleId) => {
    const descriptor = getFeatureModuleDescriptor(moduleId);
    const meta = MODULE_META[moduleId];
    return {
      entryId: `extension:piwin-module-${moduleId}`,
      capabilityId: `piwin-module-${moduleId}`,
      kind: 'extension',
      category: meta.category,
      name: { en: descriptor.displayName, zhCN: descriptor.displayNameZh },
      summary: { en: descriptor.summary, zhCN: descriptor.summaryZh },
      description: meta.description,
      version: '1.0.0',
      author: 'piwin',
      homepage: 'https://github.com/mimimaster/piwin/releases',
      sourceLabel: 'piwin-official',
      install: { kind: 'official-module', moduleId },
      requirements: [],
      examples: [meta.example],
      verification: [
        {
          level: 'author-declared',
          notes: { en: 'Official piwin core module', zhCN: 'Piwin 官方核心模块' },
        },
      ],
      featured: true,
    };
  },
);
