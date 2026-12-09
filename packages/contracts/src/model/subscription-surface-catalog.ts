/**
 * V1 订阅账号在非对话场景（如生图、生视频）下实际可调用的附加模型目录。
 * 对话模型仍来自 Pi 内置目录；本表只收录该订阅方真实可用的非对话接口
 * （如 Codex 生图 `gpt-image-2`、Grok 生视频 `grok-imagine-video`），不包含跨厂商别名或代理模型转储。
 *
 * Extra models a v1 subscription can actually call on non-chat surfaces.
 * Chat rows still come from Pi's provider catalog. This overlay is not a
 * CPA dump: no aliases, no Codex-as-Claude, no other vendor's models.
 */
import type { ModelCapability, ModelConfigEntry } from '../config/config.js';
import {
  isV1SubscriptionProviderId,
  type V1SubscriptionProviderId,
} from './subscription-oauth.js';

/** 单条订阅附加模型声明，描述模型 ID、展示名、支持的非对话能力（如 `image-generation`）及专用 API 路由。 */
export type SubscriptionSurfaceExtra = {
  id: string;
  name: string;
  capabilities: readonly ModelCapability[];
  input?: readonly ('text' | 'image')[];
  routes?: ModelConfigEntry['routes'];
};

const CODEX_IMAGE_ROUTE = {
  'image-generation': { path: '/codex/images/generations', apiStyle: 'openai' as const },
} as const;

const GROK_IMAGE_ROUTE = {
  'image-generation': { path: '/images/generations', apiStyle: 'openai' as const },
} as const;

const GROK_VIDEO_ROUTE = {
  'video-generation': { path: '/videos/generations', apiStyle: 'xgrok-videos' as const },
} as const;

/** 按 V1 订阅 Provider ID 索引的非对话附加模型清单（如 `openai-codex` 生图、`xai` 生图与生视频）。 */
export const SUBSCRIPTION_SURFACE_EXTRAS: {
  readonly [K in V1SubscriptionProviderId]?: readonly SubscriptionSurfaceExtra[];
} = {
  'openai-codex': [
    {
      id: 'gpt-image-2',
      name: 'GPT Image 2',
      capabilities: ['image-generation'],
      routes: CODEX_IMAGE_ROUTE,
    },
    {
      id: 'gpt-image-2.5-sunburst',
      name: 'GPT Image 2.5 Sunburst',
      capabilities: ['image-generation'],
      routes: CODEX_IMAGE_ROUTE,
    },
    {
      id: 'gpt-image-2.5-flare',
      name: 'GPT Image 2.5 Flare',
      capabilities: ['image-generation'],
      routes: CODEX_IMAGE_ROUTE,
    },
  ],
  xai: [
    {
      id: 'grok-imagine-image',
      name: 'Grok Imagine Image',
      capabilities: ['image-generation'],
      routes: GROK_IMAGE_ROUTE,
    },
    {
      id: 'grok-imagine-image-lite',
      name: 'Grok Imagine Image Lite',
      capabilities: ['image-generation'],
      routes: GROK_IMAGE_ROUTE,
    },
    {
      id: 'grok-imagine-image-2.0',
      name: 'Grok Imagine Image 2.0',
      capabilities: ['image-generation'],
      routes: GROK_IMAGE_ROUTE,
    },
    {
      id: 'grok-imagine-video',
      name: 'Grok Imagine Video',
      capabilities: ['video-generation'],
      routes: GROK_VIDEO_ROUTE,
    },
    {
      id: 'grok-imagine-video-1.5',
      name: 'Grok Imagine Video 1.5',
      capabilities: ['video-generation'],
      routes: GROK_VIDEO_ROUTE,
    },
  ],
};

/** 查询指定订阅 Provider 的非对话附加模型列表（如 `'xai'` 返回 Grok 生图/生视频模型）；其余情况返回空数组。 */
export function subscriptionSurfaceExtras(
  providerId: string,
): readonly SubscriptionSurfaceExtra[] {
  if (!isV1SubscriptionProviderId(providerId)) {
    return [];
  }
  return SUBSCRIPTION_SURFACE_EXTRAS[providerId] ?? [];
}
