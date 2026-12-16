import { looksLikeFilesystemWorkspacePath } from '../workspace/workspace-open.js';

/**
 * Logical plan path used by the transcript and the document rail.
 * The durable file is `~/.piwin/sessions/<id>/plan.json`; this path is not
 * a workspace file and must never be opened with project/read-file.
 */
export function sessionPlanDisplayPath(sessionId: string): string {
  return `plans/${sessionId}.md`;
}

export function parseSessionPlanDisplayPath(path: string): string | null {
  const normalized = path
    .replace(/\\/g, '/')
    .replace(/^file:\/\//i, '')
    .trim()
    .replace(/^\.\//, '');
  const match = /^plans\/([^/]+)\.md$/.exec(normalized);
  if (!match || !match[1]) {
    return null;
  }
  const sessionId = match[1];
  if (sessionId === '.' || sessionId === '..' || sessionId.includes('..') || sessionId.includes('\0')) {
    return null;
  }
  return sessionId;
}

export function isSessionPlanDisplayPath(path: string, sessionId: string): boolean {
  return parseSessionPlanDisplayPath(path) === sessionId;
}

export type ResolveSessionPlanDiskPathOptions = {
  piwinRoot?: string | null | undefined;
  activeSessionId?: string | null | undefined;
  /**
   * When true, resolve any `plans/<id>.md` segment to `<piwinRoot>/sessions/<id>/plan.json`.
   * Keep false for eager path resolution so real workspace files like `plans/001-roadmap.md`
   * still resolve inside the project root first.
   */
  allowAnySessionId?: boolean | undefined;
};

export function resolveSessionPlanDiskPath(
  path: string,
  options: ResolveSessionPlanDiskPathOptions,
): string | null {
  const root = options.piwinRoot?.trim();
  if (!root || !looksLikeFilesystemWorkspacePath(root)) {
    return null;
  }
  const sessionId = parseSessionPlanDisplayPath(path);
  if (!sessionId) {
    return null;
  }
  if (!options.allowAnySessionId && sessionId !== options.activeSessionId) {
    return null;
  }
  const normalizedRoot = root.replace(/[\\/]+$/, '');
  return `${normalizedRoot}/sessions/${sessionId}/plan.json`.replace(/\\/g, '/');
}
