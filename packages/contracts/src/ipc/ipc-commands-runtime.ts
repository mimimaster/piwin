/**
 * @module ipc-commands-runtime
 * Host 运行时与全局管理类的 IPC 命令定义。
 * 涵盖客户端向 Host 发起的探活、状态与资源查询、推送回放（ADR 0027）、全局配置与设置写入、
 * 权限规则与审批、模型目录与连通性测试、视觉委派、密钥存取、搜索测试及 Token 用量统计（如 `host/ping`、`settings/apply`、`permission/resolve`）。
 */

import type { ModelProviderConfig } from '../config/config.js';
import type { PermissionDecision, PermissionRememberScope } from '../host/host.js';
import type { PermissionRulesFile } from '../config/permission.js';
import type { ApplySettingsInput } from '../config/settings.js';
import type { SearchRoutePreviewInput, WebSearchTestInput } from '../tools/web.js';

/**
 * Host 运行时管理命令集合。
 * 包含探活与状态查询、断线事件回放、配置/权限/密钥管理、模型发现与测试、搜索路由与日志、权限审批及用量统计。
 */
export type HostRuntimeCommand =
  | { id?: string; type: 'host/ping' }
  | { id?: string; type: 'host/status' }
  | { id?: string; type: 'host/create-entry'; input: import('../host/host-entry.js').HostCreateEntryInput }
  | { id?: string; type: 'host/list-dir'; path?: string; includeHidden?: boolean }
  | {
      id?: string;
      /** ADR 0040 §8: query-only aggregate residency/resource metrics. */
      type: 'host/runtime-resources';
    }
  | {
      id?: string;
      /**
       * Bounded Host-wide live runs + pending-permission flags.
       * Opaque session/run ids only — never Host filesystem paths.
       */
      type: 'activity/summary';
      maxItems?: number;
    }
  | {
      id?: string;
      /**
       * ADR 0027: replay buffered pushes from `sinceSeq` (exclusive) to the
       * calling sink. Only valid when the sink is sequenced and the host
       * advertised `pushSequencing`. The host re-emits pushes with their
       * original `seq`/`eventId`, then a terminal `{ type: 'host/replay-done', sinceSeq }`.
       */
      type: 'host/replay';
      sinceSeq: number;
    }
  | { id?: string; type: 'config/get' }
  | { id?: string; type: 'settings/get' }
  | { id?: string; type: 'settings/apply'; input: ApplySettingsInput }
  | { id?: string; type: 'permissions/get-rules'; layer: 'user' }
  | {
      id?: string;
      type: 'permissions/set-rules';
      layer: 'user';
      rules: PermissionRulesFile;
      expectedRevision?: string;
    }
  | {
      id?: string;
      type: 'models/discover';
      provider: ModelProviderConfig;
      /** One-shot secret for this request only — never persisted by host. */
      apiKey?: string;
    }
  | {
      id?: string;
      type: 'models/catalog/search';
      input?: import('../model/model-catalog.js').ModelCatalogSearchRequest;
    }
  | { id?: string; type: 'models/catalog/status' }
  | { id?: string; type: 'models/catalog/sync' }
  | { id?: string; type: 'models/configured' }
  | {
      id?: string;
      type: 'models/image-catalog/search';
    }
  | {
      id?: string;
      type: 'models/test';
      provider: ModelProviderConfig;
      modelId: string;
      /** One-shot secret for this request only — never persisted by host. */
      apiKey?: string;
    }
  | {
      id?: string;
      type: 'models/image-test';
      provider: ModelProviderConfig;
      modelId: string;
      /** Optional test prompt. Host uses a deterministic smoke prompt when omitted. */
      prompt?: string;
      /** One-shot secret for this request only — never persisted by host. */
      apiKey?: string;
    }
  | {
      id?: string;
      type: 'vision/delegate';
      input: import('../prompts/vision-delegation.js').VisionDelegateInput;
    }
  | { id?: string; type: 'vision/cache/clear' }
  | {
      id?: string;
      type: 'secrets/set';
      providerId: string;
      secret: string;
    }
  | {
      id?: string;
      type: 'secrets/get';
      providerId: string;
    }
  | {
      id?: string;
      type: 'web/test-search-source';
      input: WebSearchTestInput;
    }
  | {
      id?: string;
      type: 'code-search/test-windsurf';
      apiKey?: string;
      apiKeyRef?: string;
      apiKeyEnv?: string;
    }
  | {
      id?: string;
      type: 'web/search-route-preview';
      input: SearchRoutePreviewInput;
    }
  /** Cross-session `web_search` call log, newest first. */
  | {
      id?: string;
      type: 'web/search-log-list';
      /** Page size. Default 50, max 200. */
      limit?: number;
      /** Zero-based row offset for paging. Default 0. */
      offset?: number;
      status?: import('../tools/web.js').WebSearchLogStatusFilter;
    }
  | { id?: string; type: 'web/search-log-clear' }
  | {
      id?: string;
      type: 'permission/resolve';
      requestId: string;
      decision: PermissionDecision;
      /** When decision is allow, optionally remember for this project (network tools). */
      rememberScope?: PermissionRememberScope;
    }
  | { id?: string; type: 'permission/pending-list' }
  /** CE-OBS: token usage rollup (global / project / session). */
  | {
      id?: string;
      type: 'usage/get-rollup';
      /** Exact model id across configured Keys; omitted includes all models. */
      modelId?: string;
      /** When set, restrict to one project (else projectPath below). */
      scope?: import('../host/host.js').SessionScope;
      /** Legacy project path filter (project scope shorthand). */
      projectPath?: string;
      /** Optional ISO datetime window [from, to]. */
      window?: { from?: string; to?: string };
      /** Max number of per-session rows in the breakdown. Default 20. */
      topSessions?: number;
    }
  /** CE-OBS: rolling log of recent model calls (default last 60 minutes). */
  | {
      id?: string;
      type: 'usage/list-recent';
      /** Exact model id across configured Keys; omitted includes all models. */
      modelId?: string;
      /** When set, restrict to one project (else projectPath below). */
      scope?: import('../host/host.js').SessionScope;
      /** Legacy project path filter (project scope shorthand). */
      projectPath?: string;
      /** Rolling window length in minutes. Default 60, max 1440. */
      windowMinutes?: number;
      /** Page size, newest first. Default 200, max 1000. */
      limit?: number;
      /** Zero-based row offset inside the window, for paging. Default 0. */
      offset?: number;
    };
