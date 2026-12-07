/**
 * Skill 文档路径解析与真实目录重映射工具。
 *
 * 打包后的 Host 会把内置 Skill 放在 `.../bundled-assets/skills/<id>/SKILL.md`，
 * 模型读取项目本地 Skill（如 `.agents/skills/my-skill/SKILL.md`）时常误拼接这个内置前缀。
 * 本模块从模型猜测的路径中提取规范化 Skill ID，并按 Skill 目录映射回真实的 `SKILL.md` 路径。
 *
 * Parse a filesystem path the model used to `read` a Skill document.
 *
 * Packaged Hosts list bundled skills under
 * `.../bundled-assets/skills/<id>/SKILL.md`. Models often reuse that prefix
 * for project-local skills that actually live in `.agents/skills` or
 * `.pi/skills`. Callers remap the guessed path via the skill catalog.
 */
import { normalizeResourceId } from './resource.js';

function tryNormalizeResourceId(value: string): string | null {
  try {
    return normalizeResourceId(value);
  } catch {
    return null;
  }
}

/**
 * 从常见的 Skill 文档路径布局中提取并规范化 Skill ID：
 * - `.../skills/<id>/SKILL.md`
 * - `.../skills/<id>.md`
 * - `.../skills/<id>/`
 * - `.../<id>/SKILL.md`
 * 无法匹配或 ID 不合法时返回 `null`。
 *
 * Extract a skill id from common layouts:
 * - `.../skills/<id>/SKILL.md`
 * - `.../skills/<id>.md`
 * - `.../skills/<id>/`
 * - `.../<id>/SKILL.md`
 */
export function extractSkillIdFromDocumentPath(filePath: string): string | null {
  const normalized = filePath.replace(/\\/g, '/').replace(/^file:\/\//i, '');
  const skillMarkdown = normalized.match(/\/skills\/([^/]+)\/SKILL\.md$/i);
  if (skillMarkdown?.[1]) {
    return tryNormalizeResourceId(skillMarkdown[1]);
  }
  const skillDirectory = normalized.match(/\/skills\/([^/]+)\/?$/i);
  if (skillDirectory?.[1] && !skillDirectory[1].includes('.')) {
    return tryNormalizeResourceId(skillDirectory[1]);
  }
  const skillFile = normalized.match(/\/skills\/([^/]+)\.md$/i);
  if (skillFile?.[1]) {
    return tryNormalizeResourceId(skillFile[1]);
  }
  if (/\/SKILL\.md$/i.test(normalized)) {
    const parts = normalized.split('/').filter(Boolean);
    const parent = parts.length >= 2 ? parts[parts.length - 2] : null;
    if (parent && parent !== 'skills') {
      return tryNormalizeResourceId(parent);
    }
  }
  return null;
}

/**
 * 将目录形式的 Skill 路径拼接为 `SKILL.md` 路径；若本身已是 `.md` 文件则原样返回，
 * 同时保留原路径的分隔符风格（`/` 或 Windows `\`）。
 *
 * Join a catalog skill path (directory or markdown file) to SKILL.md.
 */
export function skillMarkdownPathFromCatalogPath(skillPath: string): string {
  const normalized = skillPath.replace(/\\/g, '/').replace(/\/+$/, '');
  if (/\.md$/i.test(normalized)) {
    return skillPath;
  }
  const separator = skillPath.includes('\\') && !skillPath.includes('/') ? '\\' : '/';
  return `${normalized}${separator}SKILL.md`;
}

/** 用于路径重映射的最小 Skill 目录条目结构。 */
export type SkillDocumentCatalogEntry = {
  resourceId?: string;
  id?: string;
  path: string;
};

/**
 * 将模型猜测的读取路径通过 Skill 目录重映射为真实的 `SKILL.md` 路径；
 * 若请求路径不是 Skill 文档或对应 ID 不在目录中，则返回 `null`。
 *
 * Catalog SKILL.md for a guessed read path, or null when this is not a skill
 * document path / the id is not in the catalog.
 */
export function catalogSkillMarkdownPathForRead(input: {
  requestedPath: string;
  skills: readonly SkillDocumentCatalogEntry[];
}): string | null {
  const skillId = extractSkillIdFromDocumentPath(input.requestedPath);
  if (!skillId) {
    return null;
  }
  const matched = input.skills.find((skill) => {
    const rawId = skill.resourceId ?? skill.id;
    if (!rawId) {
      return false;
    }
    return tryNormalizeResourceId(rawId) === skillId;
  });
  if (!matched) {
    return null;
  }
  return skillMarkdownPathFromCatalogPath(matched.path);
}
