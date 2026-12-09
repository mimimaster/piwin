/**
 * 内置 `code_search` 代码检索工具（对齐 Devin Fast Context）的配置类型、默认值补全与凭证引用解析。
 * 供 Host 工具注册、检索子循环和设置面板共用；仅做纯配置解析，不直接读取密钥或执行命令。
 */
/**
 * Built-in `code_search` config (Devin Fast Context-aligned).
 *
 * `code_search` is a first-class Host tool alongside `grep`/`read`/`bash`, not
 * a subsystem: it is registered per session under `PiwinConfig.codeSearch`.
 *
 * Contract evidence: docs/research/2026-09-19-devin-code-search-verified.md
 * Implementation plan: docs/plans/2026-09-19-builtin-code-search.md
 */
import type { ModelRef } from '../host/host.js';

/**
 * 代码检索子代理的推理后端（本地 `/codebase` 下的 `rg`/`readfile` 等只读命令执行完全相同，仅规划下一轮搜索的一方不同）：
 * - `model`：使用已配置的 piwin 对话模型
 * - `windsurf`：使用 Windsurf/Devin 云端检索后端
 */
/**
 * Reasoning backend for the search subagent loop. Local command execution
 * (`rg`/`readfile`/… under the `/codebase` sandbox) is identical either way;
 * only who plans the next round changes.
 */
export type CodeSearchBackend = 'model' | 'windsurf';

/** 单次 `code_search` 调用默认最多执行的检索推理轮数（3 轮）。 */
/** Search rounds the subagent may run. */
export const DEFAULT_CODE_SEARCH_MAX_TURNS = 3;

/** 单轮检索默认最多执行的只读命令数（如 `rg`、`readfile`，默认 8 条）。 */
/** Restricted commands allowed in one round. */
export const DEFAULT_CODE_SEARCH_MAX_COMMANDS = 8;

/** 检索最终回答默认最多返回的相关文件数（10 个）。 */
/** Files the subagent may return in its final answer. */
export const DEFAULT_CODE_SEARCH_MAX_RESULTS = 10;

/** 仓库目录树（repo-map）的默认最大展开深度；`0` 表示自动决定。 */
/** Repo-map tree depth; `0` means auto. */
export const DEFAULT_CODE_SEARCH_TREE_DEPTH = 3;

/** 单条只读检索命令输出的默认最大行数（超过则截断）。 */
/** Per-command output cap (lines). */
export const DEFAULT_CODE_SEARCH_RESULT_MAX_LINES = 50;

/** 检索输出每行的默认最大字符数（超过则截断）。 */
/** Per-line character cap. */
export const DEFAULT_CODE_SEARCH_LINE_MAX_CHARS = 250;

/** 单轮推理补全请求的默认超时时间（30 秒）。 */
/** Timeout for one completion round (ms). */
export const DEFAULT_CODE_SEARCH_TIMEOUT_MS = 30_000;

/** 默认是否在结果中附带 `<file path=… total_lines=N>` 代码片段正文（而不仅返回文件路径列表）。 */
/**
 * Snippets are on by default: Devin's verified tool result frames files as
 * `<file path=… total_lines=N>` with `LINE|TEXT` bodies, not path lists.
 */
export const DEFAULT_CODE_SEARCH_INCLUDE_SNIPPETS = true;

/** 默认推理后端：优先复用已配置的 piwin 对话模型，无需额外云端账号。 */
/** Default backend: an already-configured piwin model, no cloud account needed. */
export const DEFAULT_CODE_SEARCH_BACKEND: CodeSearchBackend = 'model';

/**
 * 检索时默认跳过的目录和构建产物模式（如 `node_modules`、`dist`、`*.min.*`）。
 * `rg --glob !…` 和仓库目录树共用此列表，确保排除范围一致。
 */
/**
 * Noise paths the search subagent never walks. Shared by `rg --glob !…` and
 * the repo-map tree so both exclude the same set.
 */
export const DEFAULT_CODE_SEARCH_EXCLUDE_PATHS: readonly string[] = [
  'node_modules',
  'vendor',
  '.venv',
  'venv',
  '.git',
  '.svn',
  '.hg',
  'dist',
  'build',
  'out',
  'target',
  '.next',
  '.nuxt',
  '.output',
  '__pycache__',
  '.cache',
  '.pytest_cache',
  '*.min.*',
  'coverage',
  '.idea',
  '.vscode',
];

/** 保存在 `PiwinConfig.codeSearch` 中的配置结构；仅 `enabled` 必填，其余缺省由 {@link resolveCodeSearchConfig} 补齐。 */
/**
 * Persisted shape under `PiwinConfig.codeSearch`. Only `enabled` is always
 * written; everything else is optional and filled by
 * {@link resolveCodeSearchConfig}.
 */
export type CodeSearchConfig = {
  /** When false the tool and its pre-flight guidance never reach a session. */
  enabled: boolean;
  /** Default {@link DEFAULT_CODE_SEARCH_BACKEND}. */
  backend?: CodeSearchBackend;
  /** `backend: 'model'` — configured chat model used for the search loop. */
  model?: ModelRef;
  /**
   * `backend: 'windsurf'` — secret ref holding the Windsurf/Devin token.
   * Preferred over {@link apiKeyEnv}: raw secrets never enter config files.
   *
   * Accepted forms (type stays `string`):
   * - `keychain:<service>` — existing Host keychain lookup
   * - `oauth:<providerId>` — Host resolves from `~/.piwin/pi-agent/auth.json`
   *   (see {@link OAUTH_SECRET_REF_PREFIX}). Host-runtime may auto-fill
   *   `oauth:devin` later; this field is still required here.
   */
  apiKeyRef?: string;
  /** `backend: 'windsurf'` — env var name fallback for the token. */
  apiKeyEnv?: string;
  /** Default {@link DEFAULT_CODE_SEARCH_MAX_TURNS}. */
  maxTurns?: number;
  /** Default {@link DEFAULT_CODE_SEARCH_MAX_COMMANDS}. */
  maxCommands?: number;
  /** Default {@link DEFAULT_CODE_SEARCH_MAX_RESULTS}. */
  maxResults?: number;
  /** Default {@link DEFAULT_CODE_SEARCH_TREE_DEPTH}. */
  treeDepth?: number;
  /** Default {@link DEFAULT_CODE_SEARCH_INCLUDE_SNIPPETS}. */
  includeSnippets?: boolean;
  /** Default {@link DEFAULT_CODE_SEARCH_EXCLUDE_PATHS}. */
  excludePaths?: string[];
  /** Default {@link DEFAULT_CODE_SEARCH_RESULT_MAX_LINES}. */
  resultMaxLines?: number;
  /** Default {@link DEFAULT_CODE_SEARCH_LINE_MAX_CHARS}. */
  lineMaxChars?: number;
  /** Default {@link DEFAULT_CODE_SEARCH_TIMEOUT_MS}. */
  timeoutMs?: number;
};

/** 补全默认值后的完整配置，供检索执行器与子循环直接使用；模型与云端凭证按所选后端保持可选。 */
/**
 * Defaulted view the executor and loop consume. Selected model / cloud
 * credentials stay optional because they depend on the active backend.
 */
export type ResolvedCodeSearchConfig = {
  enabled: boolean;
  backend: CodeSearchBackend;
  model?: ModelRef;
  apiKeyRef?: string;
  apiKeyEnv?: string;
  maxTurns: number;
  maxCommands: number;
  maxResults: number;
  treeDepth: number;
  includeSnippets: boolean;
  excludePaths: string[];
  resultMaxLines: number;
  lineMaxChars: number;
  timeoutMs: number;
};

/** 返回填好全部默认值的 `CodeSearchConfig`（默认 `enabled: false`）。 */
/** Fully-populated defaults; matches `createDefaultWebConfig` style. */
export function createDefaultCodeSearchConfig(): CodeSearchConfig {
  return {
    enabled: false,
    backend: DEFAULT_CODE_SEARCH_BACKEND,
    maxTurns: DEFAULT_CODE_SEARCH_MAX_TURNS,
    maxCommands: DEFAULT_CODE_SEARCH_MAX_COMMANDS,
    maxResults: DEFAULT_CODE_SEARCH_MAX_RESULTS,
    treeDepth: DEFAULT_CODE_SEARCH_TREE_DEPTH,
    includeSnippets: DEFAULT_CODE_SEARCH_INCLUDE_SNIPPETS,
    excludePaths: [...DEFAULT_CODE_SEARCH_EXCLUDE_PATHS],
    resultMaxLines: DEFAULT_CODE_SEARCH_RESULT_MAX_LINES,
    lineMaxChars: DEFAULT_CODE_SEARCH_LINE_MAX_CHARS,
    timeoutMs: DEFAULT_CODE_SEARCH_TIMEOUT_MS,
  };
}

/**
 * 用默认值补全持久化配置，返回 {@link ResolvedCodeSearchConfig}（纯函数，不抛异常）。
 * 会复制 `excludePaths` 避免改动默认列表；若配置中显式写了空数组 `[]`，则按“不排除任何路径”保留。
 */
/**
 * Fill defaults over a persisted (partial) config. Pure; never throws.
 *
 * `excludePaths` is copied so callers cannot mutate the shared default list.
 * A stored empty array is honored as "exclude nothing" rather than being
 * replaced by the defaults.
 */
export function resolveCodeSearchConfig(
  config?: CodeSearchConfig | undefined,
): ResolvedCodeSearchConfig {
  const defaults = createDefaultCodeSearchConfig();
  const resolved: ResolvedCodeSearchConfig = {
    enabled: config?.enabled ?? defaults.enabled,
    backend: config?.backend ?? DEFAULT_CODE_SEARCH_BACKEND,
    maxTurns: config?.maxTurns ?? DEFAULT_CODE_SEARCH_MAX_TURNS,
    maxCommands: config?.maxCommands ?? DEFAULT_CODE_SEARCH_MAX_COMMANDS,
    maxResults: config?.maxResults ?? DEFAULT_CODE_SEARCH_MAX_RESULTS,
    treeDepth: config?.treeDepth ?? DEFAULT_CODE_SEARCH_TREE_DEPTH,
    includeSnippets: config?.includeSnippets ?? DEFAULT_CODE_SEARCH_INCLUDE_SNIPPETS,
    excludePaths: [...(config?.excludePaths ?? DEFAULT_CODE_SEARCH_EXCLUDE_PATHS)],
    resultMaxLines: config?.resultMaxLines ?? DEFAULT_CODE_SEARCH_RESULT_MAX_LINES,
    lineMaxChars: config?.lineMaxChars ?? DEFAULT_CODE_SEARCH_LINE_MAX_CHARS,
    timeoutMs: config?.timeoutMs ?? DEFAULT_CODE_SEARCH_TIMEOUT_MS,
  };
  if (config?.model) {
    resolved.model = config.model;
  }
  if (config?.apiKeyRef) {
    resolved.apiKeyRef = config.apiKeyRef;
  }
  if (config?.apiKeyEnv) {
    resolved.apiKeyEnv = config.apiKeyEnv;
  }
  return resolved;
}

/** 指向 Pi `auth.json` 中 OAuth 凭证的 `apiKeyRef` 前缀（如 `oauth:devin`），用于与 `keychain:<service>` 区分。 */
/**
 * Prefix for `apiKeyRef` values resolved from Pi `auth.json`, e.g. `oauth:devin`.
 * Distinct from `keychain:<service>`. Host-runtime resolves the token; contracts
 * only parse the ref.
 */
export const OAUTH_SECRET_REF_PREFIX = 'oauth:' as const;

/** 判断密钥引用是否为合法的 `oauth:<providerId>` 格式（如 `oauth:devin`，前缀后至少有 1 个字符）。 */
export function isOauthSecretRef(ref: string): boolean {
  return ref.startsWith(OAUTH_SECRET_REF_PREFIX) && ref.length > OAUTH_SECRET_REF_PREFIX.length;
}

/** 从 `oauth:<providerId>` 引用中提取 `providerId`（如 `oauth:devin` → `'devin'`）；格式不符时返回 `undefined`。 */
/** Provider id after `oauth:`, or `undefined` when the ref is not that form. */
export function oauthSecretRefProviderId(ref: string): string | undefined {
  if (!isOauthSecretRef(ref)) {
    return undefined;
  }
  const providerId = ref.slice(OAUTH_SECRET_REF_PREFIX.length);
  return providerId.length > 0 ? providerId : undefined;
}

/**
 * 检查所选检索后端是否已配齐必需项：`windsurf` 需填写 `apiKeyRef` 或 `apiKeyEnv`，`model` 需选定 `model`。
 * 供设置页展示就绪状态和工具注册前检查使用，避免配置不全直到调用时才报错。
 */
/**
 * Whether the configured backend has everything it needs to run. Used by
 * Settings and the tool registration path so a half-configured feature
 * reports itself instead of failing at call time.
 *
 * Windsurf is ready only when `apiKeyRef` or `apiKeyEnv` is set. An
 * `oauth:devin` ref counts once present; empty refs stay not-ready even if a
 * later Host layer can resolve the Devin OAuth account.
 */
export function isCodeSearchBackendReady(config: ResolvedCodeSearchConfig): boolean {
  if (config.backend === 'windsurf') {
    return Boolean(config.apiKeyRef || config.apiKeyEnv);
  }
  return Boolean(config.model);
}
