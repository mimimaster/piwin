import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import {
  canToggleSkill,
  createDefaultSkillsConfig,
  normalizeResourceId,
  parseSkillFrontmatter,
  type SkillSource,
  type SkillSummary,
  type SkillsConfig,
} from '@piwin/contracts';
import { frontmatterHasBundledOrigin, hasBundledSkillMarker } from './bundled-skill-origin.js';
import { readSkillOrigin } from './skill-origin.js';

export type ScanSkillsOptions = {
  piwinRoot: string;
  projectPath?: string;
  skillsConfig?: SkillsConfig;
  bundledRoot?: string;
  bundledRoots?: readonly string[];
};

const SOURCE_RANK: Record<SkillSource, number> = {
  project: 0,
  user: 1,
  bundled: 2,
  mapped: 3,
  'pi-native': 4,
};

export async function scanSkills(options: ScanSkillsOptions): Promise<SkillSummary[]> {
  const config = options.skillsConfig ?? createDefaultSkillsConfig();
  const disabled = new Set(config.disabledIds);
  const excluded = toExcludedSet(config.excludedIds);
  const bundledDirs = [
    ...(options.bundledRoot ? [options.bundledRoot] : []),
    ...(options.bundledRoots ?? []),
  ].filter((dir, index, all) => dir.length > 0 && all.indexOf(dir) === index);
  const bundledCatalog = (
    await Promise.all(bundledDirs.map((dir) => scanSkillRoot(dir, 'bundled')))
  ).flat();
  const bundledIds = new Set(bundledCatalog.map((skill) => skill.id));
  const results: SkillSummary[] = [];
  const roots: Array<{ path: string; source: SkillSource; mappedFrom?: string }> = [];
  roots.push({ path: join(options.piwinRoot, 'skills'), source: 'user' });
  if (options.projectPath) {
    roots.push({ path: join(options.projectPath, '.pi', 'skills'), source: 'project' });
    roots.push({ path: join(options.projectPath, '.agents', 'skills'), source: 'project' });
  }
  for (const extra of config.extraPaths) {
    roots.push({ path: expandHome(extra), source: 'mapped', mappedFrom: extra });
  }
  for (const rootEntry of roots) {
    for (const skill of await scanSkillRoot(rootEntry.path, rootEntry.source, bundledIds)) {
      if (rootEntry.source === 'user' && bundledIds.has(skill.id)) {
        // Leftover copy under ~/.piwin/skills — the product tree is authority.
        continue;
      }
      if (rootEntry.source === 'mapped' && excluded.has(skill.id.toLowerCase())) {
        continue;
      }
      results.push({
        ...skill,
        ...(rootEntry.mappedFrom && skill.source === 'mapped'
          ? { mappedFrom: rootEntry.mappedFrom }
          : {}),
        enabled: !canToggleSkill(skill.source) || !disabled.has(skill.id),
      });
    }
  }
  for (const skill of bundledCatalog) {
    results.push({ ...skill, enabled: true });
  }
  return collapseSkillCatalog(results).sort((left, right) => left.name.localeCompare(right.name));
}

function toExcludedSet(ids: readonly string[] | undefined): Set<string> {
  const excluded = new Set<string>();
  for (const raw of ids ?? []) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    excluded.add(trimmed.toLowerCase());
    try {
      excluded.add(normalizeResourceId(trimmed));
    } catch {
      // Ignore malformed legacy entries.
    }
  }
  return excluded;
}

async function scanSkillRoot(
  rootPath: string,
  source: SkillSource,
  bundledIds: ReadonlySet<string> = new Set(),
): Promise<SkillSummary[]> {
  const absolute = resolve(expandHome(rootPath));
  let entries: string[] = [];
  try {
    entries = await readdir(absolute);
  } catch {
    return [];
  }
  const skills: SkillSummary[] = [];
  for (const entry of entries) {
    const dir = join(absolute, entry);
    let isDir = false;
    try {
      isDir = (await stat(dir)).isDirectory();
    } catch {
      continue;
    }
    if (!isDir) {
      if (entry.endsWith('.md') && source === 'user') {
        const parsed = await parseSkillMarkdown(join(absolute, entry), source, undefined, bundledIds);
        if (parsed) skills.push(parsed);
      }
      continue;
    }
    const parsed = await parseSkillMarkdown(join(dir, 'SKILL.md'), source, dir, bundledIds);
    if (parsed) skills.push(parsed);
  }
  return skills;
}

async function parseSkillMarkdown(
  filePath: string,
  source: SkillSource,
  directoryPath: string | undefined,
  bundledIds: ReadonlySet<string>,
): Promise<SkillSummary | null> {
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch {
    return null;
  }
  const fm = parseSkillFrontmatter(raw);
  const name = (fm.name ?? basename(directoryPath ?? filePath).replace(/\.md$/i, '')).trim();
  if (!name) return null;
  const description = (fm.description ?? '').trim() || '(no description)';
  const id = normalizeResourceId(name);
  const hiddenRaw = (fm.hidden ?? '').trim().toLowerCase();
  const hidden = hiddenRaw === 'true' || hiddenRaw === '1';
  const resolvedSource = await resolveSkillSource(source, fm, directoryPath, bundledIds, id);
  const origin = directoryPath && resolvedSource === 'user' ? await readSkillOrigin(directoryPath) : undefined;
  return {
    id,
    name,
    description,
    source: resolvedSource,
    path: directoryPath ?? filePath,
    enabled: true,
    ...(hidden ? { hidden: true } : {}),
    ...(origin ? { origin } : {}),
  };
}

async function resolveSkillSource(
  rootSource: SkillSource,
  frontmatter: Record<string, string>,
  directoryPath: string | undefined,
  bundledIds: ReadonlySet<string>,
  id: string,
): Promise<SkillSource> {
  if (rootSource !== 'user') return rootSource;
  if (frontmatterHasBundledOrigin(frontmatter)) return 'bundled';
  if (directoryPath && (await hasBundledSkillMarker(directoryPath))) return 'bundled';
  if (bundledIds.has(id)) return 'bundled';
  return 'user';
}

/**
 * One row per skill id. Project wins, then a true user install, then the
 * product tree. Leftover copies under ~/.piwin/skills are dropped before this.
 */
function collapseSkillCatalog(skills: SkillSummary[]): SkillSummary[] {
  const byId = new Map<string, SkillSummary>();
  for (const skill of skills) {
    const current = byId.get(skill.id);
    if (!current || SOURCE_RANK[skill.source] < SOURCE_RANK[current.source]) {
      byId.set(skill.id, skill);
    }
  }
  return [...byId.values()];
}

function expandHome(pathValue: string): string {
  if (pathValue.startsWith('~/')) return join(homedir(), pathValue.slice(2));
  return pathValue;
}
