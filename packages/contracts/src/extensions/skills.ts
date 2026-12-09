/**
 * Skill 注册表、来源分类、显式激活提示词包装及文档预览数据结构。
 *
 * 涵盖 Skill 来源与操作权限（如仅用户安装可卸载、内置不可关闭）、
 * Git 安装来源记录（`.piwin-origin.json`）、模型侧显式 Skill 激活文本的包装与解析，
 * 以及跨端安全的文档引用（`DocumentTargetRef`）和 `skills/read` 返回结果。
 *
 * Skill registry contracts
 */

/**
 * Skill 的来源分类（仅表示所在位置，不代表权限高低）：
 * - `bundled`：产品内置 Skill，位于应用目录而非 `~/.piwin/skills`；
 * - `user`：用户手动安装的 Skill；
 * - `project`：项目本地 Skill（如 `.agents/skills`）；
 * - `mapped`：通过 `extraPaths` 映射的外部目录 Skill（如 `~/.cursor/skills`）；
 * - `pi-native`：Pi 原生发现的 Skill。
 *
 * Where a skill comes from — not a privilege level.
 * `bundled` is first-party and lives in the product tree (repo `skills/` or
 * the packaged `$PIWIN_BUNDLED_ASSETS_ROOT/skills` copy). It is not copied
 * into `~/.piwin/skills`. `user` is only something the operator installed.
 */
export type SkillSource = 'bundled' | 'user' | 'project' | 'mapped' | 'pi-native';

/** UI 与列表展示 Skill 分组时的固定来源排序。 */
export const SKILL_SOURCE_DISPLAY_ORDER: readonly SkillSource[] = [
  'bundled',
  'user',
  'project',
  'mapped',
  'pi-native',
];

/** Skill 来源标签支持的界面语言代码。 */
export type SkillSourceLocale = 'zh-CN' | 'en';

/** 返回指定 Skill 来源在给定语言下的可读展示标签。 */
export function resourceSourceLabel(source: SkillSource, locale: SkillSourceLocale): string {
  if (locale === 'zh-CN') {
    switch (source) {
      case 'bundled':
        return '应用内置';
      case 'user':
        return '我安装的';
      case 'project':
        return '项目';
      case 'mapped':
        return '映射';
      case 'pi-native':
        return 'Pi';
    }
  }
  switch (source) {
    case 'bundled':
      return 'bundled';
    case 'user':
      return 'Installed';
    case 'project':
      return 'Project';
    case 'mapped':
      return 'Mapped';
    case 'pi-native':
      return 'Pi';
  }
}

/** `resourceSourceLabel` 的别名，供 Skill 界面直接调用。 */
export const skillSourceLabel = resourceSourceLabel;

/**
 * 判断该来源的 Skill 是否允许从磁盘卸载（仅允许卸载用户自行安装的 `user` Skill）。
 *
 * Only operator-installed skills may be removed from disk.
 */
export function canUninstallSkill(source: SkillSource): boolean {
  return source === 'user';
}

/**
 * 判断该来源的 Skill 是否允许开关启停（`bundled` 内置 Skill 恒常开启，仅非内置可切换）。
 *
 * Bundled skills stay on; only non-bundled skills may be toggled.
 */
export function canToggleSkill(source: SkillSource): boolean {
  return source !== 'bundled';
}

/** 按 `SKILL_SOURCE_DISPLAY_ORDER` 对 Skill 列表分组，并自动过滤掉空分组。 */
export function groupSkillsBySource<T extends { source: SkillSource }>(
  skills: readonly T[],
): Array<{ source: SkillSource; skills: T[] }> {
  const buckets = new Map<SkillSource, T[]>();
  for (const source of SKILL_SOURCE_DISPLAY_ORDER) {
    buckets.set(source, []);
  }
  for (const skill of skills) {
    const bucket = buckets.get(skill.source);
    if (bucket) {
      bucket.push(skill);
    }
  }
  return SKILL_SOURCE_DISPLAY_ORDER
    .map((source) => ({ source, skills: buckets.get(source) ?? [] }))
    .filter((group) => group.skills.length > 0);
}

/**
 * 通过 Git 安装的 Skill 来源记录，安装时写入 `SKILL.md` 同级目录的 `SKILL_ORIGIN_FILE`，
 * 以便后续检查更新或判断版本锁定状态。
 *
 * Where a git-installed skill came from, written next to its SKILL.md at
 * install time (`SKILL_ORIGIN_FILE`) so it can be updated later.
 */
export type SkillInstallOrigin = {
  kind: 'git';
  url: string;
  subdir?: string;
  /**
   * 请求安装的 Git 引用；40 位十六进制提交哈希表示已锁定版本（如精选目录固定版本）。
   *
   * Requested ref; a 40-hex commit means the install is pinned (curated).
   */
  ref?: string;
  /**
   * 实际检出并安装的提交哈希。
   *
   * Commit actually installed.
   */
  commit?: string;
  installedAt: string;
};

/** 存放 Git 安装来源元数据的同级文件名常量。 */
export const SKILL_ORIGIN_FILE = '.piwin-origin.json';

/**
 * 判断 `origin` 是否锁定到精确的 40 位提交哈希（锁定状态下仅允许由目录清单驱动升级）。
 *
 * True when `origin` pins an exact commit, so only the catalog may move it.
 */
export function isPinnedSkillOrigin(origin: SkillInstallOrigin): boolean {
  return origin.ref !== undefined && /^[0-9a-f]{40}$/.test(origin.ref);
}

/** Skill 列表与详情展示用的核心摘要信息。 */
export type SkillSummary = {
  id: string;
  name: string;
  description: string;
  source: SkillSource;
  path: string;
  /**
   * 当 `source === 'mapped'` 时，记录其命中的 `extraPaths` 配置项。
   *
   * Configured extraPaths entry when source === 'mapped'.
   */
  mappedFrom?: string;
  enabled: boolean;
  hidden?: boolean;
  /**
   * 由 piwin 从 Git 安装的 Skill 所附带的来源元数据。
   *
   * Present for skills installed from git by piwin.
   */
  origin?: SkillInstallOrigin;
};
/** `PiwinConfig.skills` 域配置结构，管理额外扫描目录、禁用列表与映射排除列表。 */
export type SkillsConfig = {
  /**
   * 额外扫描的 Skill 目录路径列表（支持绝对路径或 `~` 前缀）。
   *
   * Extra skill directories to scan (absolute or ~)
   */
  extraPaths: string[];
  /**
   * 已禁用的 Skill ID 列表。
   *
   * Disabled skill ids
   */
  disabledIds: string[];
  /**
   * 从发现与界面中彻底隐藏的映射 Skill ID 列表。
   *
   * Mapped skill ids excluded from discovery and UI.
   */
  excludedIds?: string[];
};

/** `formatSkillPrompt` 的可选参数，控制是否内联注入完整 `SKILL.md` 指令正文。 */
export type FormatSkillPromptOptions = {
  /**
   * 显式激活（slash 命令或提及）时的完整 `SKILL.md` 正文。
   * 传入后 Host 会按 Agent Skills 渐进披露规范注入 Tier-2 完整指令，而非仅提示名称元数据。
   *
   * Full SKILL.md instructions for an explicit activation (slash / mention).
   * When set, the Host injects Tier-2 skill body per Agent Skills progressive
   * disclosure — not metadata-only "follow this skill" text.
   */
  skillBody?: string;
};

/**
 * 为显式选中的已安装 Skill 构造标准化的模型侧提示词包装格式（含 `[piwin-skill:<name>]` 头）。
 *
 * Canonical model-facing wrapper for an explicitly selected installed Skill.
 */
export function formatSkillPrompt(
  skillName: string,
  skillId: string,
  request: string,
  options?: FormatSkillPromptOptions,
): string {
  const userRequest = request.trim() || '(no additional user request)';
  const skillBody = options?.skillBody?.trim();
  if (skillBody) {
    return [
      `[piwin-skill:${skillName}]`,
      `Follow the installed skill "${skillName}" (id: ${skillId}).`,
      '',
      '## Skill instructions',
      skillBody,
      '',
      '## User request',
      userRequest,
    ].join('\n');
  }
  return [
    `[piwin-skill:${skillName}]`,
    `Follow the installed skill "${skillName}" (id: ${skillId}). Apply its workflow to the user request below.`,
    '---',
    userRequest,
  ].join('\n');
}

/**
 * 从 `formatSkillPrompt` 生成的包装文本中还原原始用户请求片段；
 * 若 `text` 不符合 `[piwin-skill:...]` 包装格式则返回 `null`。
 *
 * Recover the user request portion from a `formatSkillPrompt` wrapper.
 * Returns null when `text` is not a recognized skill wrapper.
 */
export function extractSkillUserRequest(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('[piwin-skill:')) {
    return null;
  }
  const richMarker = '\n## User request\n';
  const richIndex = trimmed.indexOf(richMarker);
  if (richIndex !== -1) {
    return trimmed.slice(richIndex + richMarker.length).trim() || '(no additional user request)';
  }
  const thinMarker = '\n---\n';
  const thinIndex = trimmed.indexOf(thinMarker);
  if (thinIndex !== -1) {
    return trimmed.slice(thinIndex + thinMarker.length).trim() || '(no additional user request)';
  }
  return null;
}

/**
 * Product slash names that are never an installed Skill. Used to recover
 * explicit skill intent from stored `/name` text when `PromptInput.skillId`
 * was omitted (edit/resend / older rows).
 */
const NON_SKILL_SLASH_NAMES: ReadonlySet<string> = new Set([
  'compact',
  'summarize',
  'compress',
  'ultra-code',
  'fusion',
  'scheme',
  'knowledge',
  'doccards',
  'flashcards',
  'cards',
  'notes',
  'wiki',
  'agent',
  'goal',
]);

/** 从显式 Skill 编码文本中解析出的 Skill ID 与去除前缀后的用户请求。 */
export type ExplicitSkillIntent = {
  skillId: string;
  userRequest: string;
};

/**
 * 从明确格式中提取显式 Skill 意图：支持 `[piwin-skill:<id>]` 包装头或行首 `/skill` 指令
 * （如 `/code-review 检查这段代码`，同时自动排除 `/compact`、`/goal` 等内置斜杠命令）。不会从模型输出中猜测。
 *
 * Read explicit skill intent from harness encodings — the Host wrapper or a
 * leading `/skill` token. This is not inference from model output.
 */
export function readExplicitSkillIntent(text: string): ExplicitSkillIntent | null {
  const trimmed = text.trim();
  const wrapper = /^\[piwin-skill:([^\]]+)\]/.exec(trimmed);
  const wrapperId = wrapper?.[1]?.trim();
  if (wrapperId) {
    const extracted = extractSkillUserRequest(trimmed);
    const userRequest =
      extracted === null || extracted === '(no additional user request)' ? '' : extracted;
    return { skillId: wrapperId, userRequest };
  }
  if (!trimmed.startsWith('/')) {
    return null;
  }
  const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(trimmed);
  const name = match?.[1]?.toLowerCase();
  if (!name || NON_SKILL_SLASH_NAMES.has(name)) {
    return null;
  }
  return { skillId: name, userRequest: (match?.[2] ?? '').trim() };
}

/**
 * 剥离 `SKILL.md` 开头的 YAML Frontmatter 元数据块，使注入模型的激活内容仅保留指令正文。
 *
 * Strip YAML frontmatter so model-facing activation carries instructions only.
 */
export function stripSkillMarkdownFrontmatter(markdown: string): string {
  const match = markdown.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  if (!match) {
    return markdown.trim();
  }
  return markdown.slice(match[0].length).trim();
}

/**
 * 常见第三方工具 Skill 目录预设，方便用户一键映射到 `config.skills.extraPaths`。
 *
 * Well-known third-party skill roots users can map into config.skills.extraPaths.
 */
export type WellKnownSkillPathPreset = {
  id: string;
  label: string;
  /**
   * 带 `~` 缩写的用户主目录路径，由 Host 在读取时展开。
   *
   * Path with ~ for home; host expands.
   */
  path: string;
};

/** 内置的常见第三方 Skill 目录预设列表（Cursor、Claude、Codex、Agents）。 */
export const WELL_KNOWN_SKILL_PATH_PRESETS: WellKnownSkillPathPreset[] = [
  { id: 'cursor', label: 'Cursor skills', path: '~/.cursor/skills' },
  { id: 'claude', label: 'Claude skills', path: '~/.claude/skills' },
  { id: 'codex', label: 'Codex skills', path: '~/.codex/skills' },
  { id: 'agents', label: 'Agents skills (user)', path: '~/.agents/skills' },
];

/**
 * 工具卡片与文档预览使用的逻辑文档引用（如 `project-file` 项目文件、`skill` 技能文档、`media` 会话媒体），
 * 用逻辑标识替代 Host 绝对路径；`local-file` 仅限本地客户端使用，发往远程端时会被拒绝。
 *
 * Logical document target for tool cards / Doc Preview (resource identity).
 */
export type DocumentTargetRef =
  | {
      kind: 'project-file';
      relativePath: string;
      displayRef: string;
    }
  | {
      kind: 'skill';
      skillId: string;
      displayRef: string;
      effectiveSource?: SkillSource;
    }
  | {
      /** Session media vault asset — logical id only, never a host path. */
      kind: 'media';
      sessionId: string;
      assetId: string;
      displayRef: string;
    }
  | {
      /** Config-root text under `~/.piwin/**` — relative path only, never a host path. */
      kind: 'trusted-config';
      relativePath: string;
      displayRef: string;
    }
  | {
      /**
       * Host-absolute file resolved by the Host for a local shell (ADR 0052 §6).
       * The Host keeps the path; a remote projection refuses this variant, so it
       * never carries host filesystem layout across a network boundary.
       */
      kind: 'local-file';
      absolutePath: string;
      displayRef: string;
    };

/**
 * `skills/read` 预览失败的原因码（如 `not-found` 不存在、`binary` 二进制不可预览、`too-large` 超出大小限制），
 * UI 直接据此映射提示文案，不解析自由错误文本。
 *
 * Stable failure reasons for skills/read (UI maps to copy; do not parse free text).
 */
export type SkillPreviewFailureReason =
  | 'not-found'
  | 'outside-catalog'
  | 'not-a-file'
  | 'binary'
  | 'too-large'
  | 'skill-unresolved'
  | 'snapshot-unavailable'
  | 'invalid-request';

/** `skills/read` 返回的细分资源来源标识（区分内置安装、用户安装、项目、映射、Pi 原生与未知）。 */
export type SkillResourceOrigin =
  | 'bundled-installed'
  | 'user-installed'
  | 'project'
  | 'mapped'
  | 'pi-native'
  | 'unknown';

/** `skills/read` 命令的响应联合类型：成功返回正文与元信息，失败返回结构化原因与可选建议。 */
export type SkillsReadData =
  | {
      status: 'ready';
      skillId: string;
      name: string;
      effectiveSource: SkillSource;
      origin: SkillResourceOrigin;
      displayRef: string;
      content: string;
      byteSize: number;
      truncated: boolean;
      provenance: 'current-resource';
    }
  | {
      status: 'unavailable';
      reason: SkillPreviewFailureReason;
      skillId?: string;
      displayRef: string;
      suggestion?: string;
    };
