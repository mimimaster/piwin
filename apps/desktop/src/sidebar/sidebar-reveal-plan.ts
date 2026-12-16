/**
 * Computes which enclosing project folders must unfold so a newly opened
 * active project becomes visible in the sidebar tree.
 *
 * An explicit user fold always wins over the passive reveal fallback (see
 * `resolveSidebarProjectCollapsed`), so a folded ancestor hides the project.
 */
import { sidebarFolderCollapseKey } from './sidebar-fold-latch';
import {
  buildSidebarTreeRows,
  sidebarTreeRowDepth,
  type SidebarTreeRow,
  type SidebarTreeRowsInput,
} from './sidebar-tree-rows';

/** The tree with every fold open, so a row's ancestors show whatever the user folded. */
function buildUnfoldedRows(input: SidebarTreeRowsInput): SidebarTreeRow[] {
  return buildSidebarTreeRows({
    ...input,
    pinnedSectionExpanded: true,
    projectsSectionExpanded: true,
    conversationsSectionExpanded: true,
    collapsedProjects: {},
    unavailableGroupCollapsed: false,
  });
}

/** Walks up from `targetIndex` collecting the folder collapse keys that enclose that row. */
function collectEnclosingFoldKeys(
  rows: readonly SidebarTreeRow[],
  targetIndex: number,
  input: SidebarTreeRowsInput,
): string[] {
  const target = rows[targetIndex];
  let depth = target === undefined ? 0 : sidebarTreeRowDepth(target);
  const unfoldKeys: string[] = [];
  for (let index = targetIndex - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row === undefined) {
      continue;
    }
    if (row.kind === 'section-header') {
      break;
    }
    if (depth === 0) {
      continue;
    }
    if (
      row.kind !== 'project-folder' &&
      row.kind !== 'no-repo-folder' &&
      row.kind !== 'unavailable-group'
    ) {
      continue;
    }
    if (row.depth >= depth) {
      continue;
    }
    depth = row.depth;
    if (row.kind !== 'unavailable-group') {
      unfoldKeys.push(sidebarFolderCollapseKey(row, input));
    }
  }
  return unfoldKeys;
}

/**
 * `collapsedProjects` keys of the folders that contain the active project's
 * own folder (a project remembered inside another remembered path is listed
 * under it). The active folder itself is excluded: folding it is the user's
 * call, but a fold on an ancestor would hide the active project entirely.
 * Null while the active project has no folder in the tree yet (just opened,
 * project list not refreshed).
 */
export function activeProjectEnclosingFoldKeys(input: SidebarTreeRowsInput): string[] | null {
  const activePath = input.activeProjectPath;
  if (!activePath) {
    return null;
  }
  const rows = buildUnfoldedRows(input);
  const targetIndex = rows.findIndex(
    (row) =>
      row.kind === 'project-folder' &&
      (row.projectPath === activePath || (row.aliasPaths ?? []).includes(activePath)),
  );
  if (targetIndex < 0) {
    return null;
  }
  return collectEnclosingFoldKeys(rows, targetIndex, input);
}
