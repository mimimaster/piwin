/**
 * 扩展集市实时搜索（Live Marketplace Search）与 Pi 包安装源解析定义。
 *
 * - 统一描述 npm `pi-package`、GitHub `topic:pi-package`、MCP 注册表、精选技能与 skills.sh 社区索引的搜索结果。
 * - 提供搜索结果校验（`isMarketplaceSearchResult`）和粘贴文本解析（`parsePiPackageSourceInput`）。
 */
/**
 * Live marketplace search: npm `pi-package`, GitHub `topic:pi-package`, MCP
 * registries, curated skills and the skills.sh community skill index.
 */
import type { InstallSource, McpServerConfig } from '../tools/mcp.js';

/**
 * 单次 `marketplace/search` 可覆盖的来源分组。
 * 由于 MCP 注册表远程检索延迟远高于其余来源，客户端通常将其拆分为独立请求以避免拖慢首屏。
 */
/**
 * Source groups one `marketplace/search` may cover. The MCP registry's search
 * is far slower than the rest, so clients query it in a separate request.
 */
export type MarketplaceSearchSourceGroup = 'packages' | 'mcp' | 'skills';

/** 全部支持的集市搜索分组（`packages`、`mcp`、`skills`），用于参数校验与遍历。 */
export const MARKETPLACE_SEARCH_SOURCE_GROUPS: readonly MarketplaceSearchSourceGroup[] = [
  'packages',
  'mcp',
  'skills',
];

/** 单条实时搜索命中的具体上游来源标识。 */
export type MarketplaceSearchSource =
  | 'npm-pi-package'
  | 'github'
  | 'mcp-registry'
  | 'skill';

/** 实时生态搜索返回的可安装 Pi 包来源描述（支持 npm 精确版本、Git 仓库与仅限本机 Host 的本地目录）。 */
/** Installable Pi package sources returned by the live ecosystem search. */
export type MarketplacePiPackageSource =
  /** `version` 用于锁定精确 npm 版本（对应 `npm:<name>@<version>`）。 */
  /** `version` pins an exact npm version (`npm:<name>@<version>`). */
  | { kind: 'npm'; packageName: string; version?: string }
  | { kind: 'git'; repositoryUrl: string }
  /** Host 本机文件系统绝对路径；仅本机 Host 连接允许使用。 */
  /** Absolute directory on the Host filesystem; local Host connections only. */
  | { kind: 'local'; path: string };

/** 集市实时搜索的单条命中结果，兼容扩展包、技能与 MCP 服务三类能力。 */
export type MarketplaceSearchHit = {
  entryId: string;
  name: string;
  version: string;
  description: string;
  source: MarketplaceSearchSource;
  installCommand: string;
  npmUrl?: string;
  repositoryUrl?: string;
  homepage?: string;
  publisher?: string;
  monthlyDownloads?: number;
  stars?: number;
  kind?: 'extension' | 'skill' | 'mcp';
  /** 上游报告的最新发版或推送 ISO 时间戳。 */
  /** ISO timestamp of the latest publish / push, when the source reports it. */
  updatedAt?: string;
  /**
   * 仅技能命中携带：`skills/install` 所需的精确 Git 来源，避免客户端凭展示名猜测仓库或子目录。
   */
  /**
   * Skill hits only: the exact source `skills/install` takes, so a client never
   * guesses the repository or subdirectory from the display name.
   */
  skillSource?: Extract<InstallSource, { kind: 'git' }>;
  /** `true` 表示来自精选目录（内置技能、静态 MCP 卡片）；`false` 表示未经审核的社区索引结果。 */
  /** true for curated-catalog hits (skills, static MCP cards); false for unreviewed community results. */
  curated?: boolean;
  /** 社区技能索引上报的安装次数。 */
  /** Install count reported by the community skill index. */
  installs?: number;
  /** 仅 MCP 命中携带：保存配置时使用的默认服务器 ID。 */
  /** MCP hits only: server id to save under. */
  mcpServerId?: string;
  /**
   * 仅 MCP 命中携带：可保存的本地 stdio 配置草稿；若为仅远程端点而无法本地运行则缺省（不可一键安装）。
   */
  /**
   * MCP hits only: the stdio config to save. Absent when the server cannot run
   * locally (remote-only endpoints) — such a hit is not installable.
   */
  mcpDraft?: McpServerConfig;
  /** 仅 MCP 命中携带：服务启动前必须由用户填写的环境变量名列表。 */
  /** MCP hits only: env vars the user must fill in before the server can start. */
  requiredEnv?: string[];
};

/** 一次集市实时搜索的响应体；`remoteError` 非空时表示远程检索失败（`hits` 仍可能返回本地缓存或空数组）。 */
export type MarketplaceSearchResult = {
  query: string;
  hits: MarketplaceSearchHit[];
  /** 远程 npm/上游查询失败时的错误摘要；此时 `hits` 可能为空或仅含部分结果。 */
  /** Present when the live npm query failed. Hits may still be empty. */
  remoteError?: string;
};

/** 单条实时搜索命中的按需只读详情（README、许可证、技能说明等）。 */
/** Read-only details for one live-search hit, fetched on demand. */
export type MarketplacePackageDetailData = {
  entryId: string;
  /** 仅技能命中：从 `SKILL.md` 读取的完整描述（社区索引列表通常不返回）。 */
  /** Skill hits: SKILL.md `description`, which the community index does not return. */
  description?: string;
  /** 原始 README Markdown，属于不可信内容，客户端渲染时必须禁用原始 HTML 与远程媒体加载。 */
  /** Raw README markdown; untrusted — clients render without raw HTML or remote media. */
  readme?: string;
  license?: string;
  updatedAt?: string;
  /** 详情拉取失败时的错误信息；其他字段仍可能部分可用。 */
  /** Present when a source could not be read; other fields may still be set. */
  remoteError?: string;
};

/** `marketplace/package-install` 成功后的返回数据，记录规范化后的包来源字符串。 */
export type MarketplacePiPackageInstallData = {
  source: string;
};

/** 运行时类型守卫：校验未知值是否具备 `MarketplaceSearchResult` 的最小结构（`query` 字符串与 `hits` 数组）。 */
export function isMarketplaceSearchResult(value: unknown): value is MarketplaceSearchResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.query === 'string' && Array.isArray(record.hits);
}

const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const NPM_WITH_VERSION = /^((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
const GITHUB_SHORT = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;

/** `parsePiPackageSourceInput` 的解析结果：成功返回结构化来源与展示名，失败给出原因（`empty` 或 `unrecognized`）。 */
export type ParsedPiPackageSource =
  | { ok: true; source: MarketplacePiPackageSource; label: string }
  | { ok: false; reason: 'empty' | 'unrecognized' };

/**
 * 解析用户粘贴的 Pi 包安装输入（如 `pi install pkg`、`npm:pkg`、`pkg@1.2.3`、GitHub 链接或本机绝对路径），
 * 转为结构化的 `MarketplacePiPackageSource`。客户端解析仅用于预览，Host 端执行安装前会再次校验。
 */
/**
 * Turns what a user pastes (`npm:pkg`, `pkg@1.2.3`, a GitHub URL, an absolute
 * Host path) into a Host install source. The Host validates again.
 */
export function parsePiPackageSourceInput(raw: string): ParsedPiPackageSource {
  const input = raw.trim().replace(/^pi install\s+/, '');
  if (!input) return { ok: false, reason: 'empty' };
  if (input.startsWith('/') || /^[A-Za-z]:[\\/]/.test(input)) {
    return { ok: true, source: { kind: 'local', path: input }, label: input };
  }
  const github = GITHUB_SHORT.exec(input.replace(/^git:/, ''));
  if (github?.[1] && github[2]) {
    const repositoryUrl = `https://github.com/${github[1]}/${github[2]}`;
    return { ok: true, source: { kind: 'git', repositoryUrl }, label: `${github[1]}/${github[2]}` };
  }
  const npm = input.replace(/^npm:/, '');
  const pinned = NPM_WITH_VERSION.exec(npm);
  if (pinned?.[1] && pinned[2]) {
    return { ok: true, source: { kind: 'npm', packageName: pinned[1], version: pinned[2] }, label: npm };
  }
  if (NPM_NAME.test(npm)) {
    return { ok: true, source: { kind: 'npm', packageName: npm }, label: npm };
  }
  return { ok: false, reason: 'unrecognized' };
}
