/**
 * Pure helpers for resolving local filesystem reference paths from drag-and-drop
 * payloads before falling back to copying bytes into `~/.piwin/media/`.
 */

function normalizeSlashes(value: string): string {
  return value.replaceAll('\\', '/');
}

function stripTrailingSlashes(value: string): string {
  return value.length > 1 ? value.replace(/\/+$/u, '') : value;
}

function baseNameOf(path: string): string {
  const normalized = stripTrailingSlashes(normalizeSlashes(path.trim()));
  const slash = normalized.lastIndexOf('/');
  return slash >= 0 ? normalized.slice(slash + 1) : normalized;
}

/** Parse `file://` URIs from a drag-and-drop `text/uri-list` payload into local paths. */
export function parseDroppedFileUriList(uriList: string): string[] {
  if (!uriList) {
    return [];
  }
  const paths: string[] = [];
  for (const rawLine of uriList.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.toLowerCase().startsWith('file://')) {
      continue;
    }
    try {
      const parsed = new URL(line);
      if (parsed.protocol !== 'file:') {
        continue;
      }
      // Reject non-local hostnames (keep empty or localhost).
      if (parsed.hostname && parsed.hostname.toLowerCase() !== 'localhost') {
        continue;
      }
      let decoded = decodeURIComponent(parsed.pathname);
      // Windows file:///C:/foo -> C:/foo
      if (/^\/[A-Za-z]:\//u.test(decoded)) {
        decoded = decoded.slice(1);
      }
      if (decoded.trim().length > 0) {
        paths.push(decoded);
      }
    } catch {
      // Ignore malformed URI entries.
    }
  }
  return paths;
}

/**
 * Extract a local filesystem path for a dropped `File` when the shell/runtime
 * exposes one (`file.path` or a matching `text/uri-list` entry).
 */
export function extractDroppedFilePath(
  file: File,
  uriListPaths: readonly string[] = [],
): string | null {
  const directPath = (file as File & { path?: unknown }).path;
  if (typeof directPath === 'string' && directPath.trim().length > 0) {
    return directPath.trim();
  }
  const targetName = file.name.trim();
  if (!targetName || uriListPaths.length === 0) {
    return null;
  }
  const match = uriListPaths.find((candidate) => baseNameOf(candidate) === targetName);
  return match ?? null;
}

/**
 * Return the project-relative path if `absolutePath` sits inside `projectPath`,
 * otherwise `null`. Used to prefer zero-copy workspace file refs on drop.
 */
export function toWorkspaceRelativePath(
  absolutePath: string,
  projectPath: string | null | undefined,
): string | null {
  const rawProject = projectPath?.trim();
  const rawAbsolute = absolutePath.trim();
  if (!rawProject || !rawAbsolute) {
    return null;
  }
  const normalizedProject = stripTrailingSlashes(normalizeSlashes(rawProject));
  const normalizedAbsolute = stripTrailingSlashes(normalizeSlashes(rawAbsolute));
  if (!normalizedProject || normalizedAbsolute === normalizedProject) {
    return null;
  }
  const prefix = normalizedProject.endsWith('/') ? normalizedProject : `${normalizedProject}/`;
  if (!normalizedAbsolute.startsWith(prefix)) {
    return null;
  }
  const relative = normalizedAbsolute.slice(prefix.length).replace(/^\/+/u, '');
  if (!relative || relative.split('/').some((segment) => segment === '..')) {
    return null;
  }
  return relative;
}
