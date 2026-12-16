import { describe, expect, it } from 'vitest';
import { createSessionListScopeState } from '../session/session-list-scope';
import { activeProjectEnclosingFoldKeys } from './sidebar-reveal-plan';
import { buildSidebarTreeRows, type SidebarTreeRowsInput } from './sidebar-tree-rows';

function baseInput(overrides: Partial<SidebarTreeRowsInput>): SidebarTreeRowsInput {
  return {
    recentProjects: [],
    projectSessionsByPath: {},
    generalSessions: [],
    sessionSearch: '',
    sessionListOrder: 'updated',
    projectsSectionExpanded: true,
    conversationsSectionExpanded: true,
    collapsedProjects: {},
    sessionListScopes: createSessionListScopeState(),
    ...overrides,
  };
}

describe('activeProjectEnclosingFoldKeys', () => {
  function folderVisible(input: SidebarTreeRowsInput, path: string): boolean {
    return buildSidebarTreeRows(input).some(
      (row) => row.kind === 'project-folder' && row.projectPath === path,
    );
  }

  it('names the folded parent that hides a nested active project', () => {
    const input = baseInput({
      recentProjects: [
        { path: '/ios/ctf', createdAt: '2026-10-14T12:43:00Z' },
        { path: '/ios', createdAt: '2026-10-14T10:46:00Z' },
      ],
      collapsedProjects: { '/ios': true },
      activeProjectPath: '/ios/ctf',
    });
    expect(folderVisible(input, '/ios/ctf')).toBe(false);
    expect(activeProjectEnclosingFoldKeys(input)).toEqual(['/ios']);
    expect(folderVisible({ ...input, collapsedProjects: {} }, '/ios/ctf')).toBe(true);
  });

  it('never names the active folder itself', () => {
    const input = baseInput({
      recentProjects: [{ path: '/app' }],
      collapsedProjects: { '/app': true },
      activeProjectPath: '/app',
    });
    expect(activeProjectEnclosingFoldKeys(input)).toEqual([]);
  });

  it('returns null until the active project is listed', () => {
    const input = baseInput({ recentProjects: [{ path: '/ios' }], activeProjectPath: '/ios/ctf' });
    expect(activeProjectEnclosingFoldKeys(input)).toBeNull();
    expect(activeProjectEnclosingFoldKeys(baseInput({}))).toBeNull();
  });
});
