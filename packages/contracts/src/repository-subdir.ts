/**
 * Git 来源安装器（skills、extensions、plugins）共用的仓库相对子目录校验工具。
 * 用纯字符串规则确保子目录只能指向克隆仓库内部（如 `packages/my-skill`），不允许越界到外部目录。
 *
 * Repository-relative subdirectory rule shared by every git-sourced installer
 * (skills, extensions, plugins). Pure string logic so one audited rule backs
 * all of them: a subdir may only name a folder inside the cloned repository.
 */

/** 当 git 来源指定的子目录试图越界或格式非法时抛出的错误。 */
export class RepositorySubdirError extends Error {
  override readonly name = 'RepositorySubdirError';
  constructor(readonly subdir: string) {
    super('git source subdir must remain inside the cloned repository');
  }
}

/**
 * 将可选的仓库子目录规范化为 POSIX 相对路径（如 `packages/foo`；空串 `''` 表示仓库根目录）。
 * 直接拒绝绝对路径（如 `/etc`）、Windows 盘符（如 `C:\`）、NUL 字节及任何 `..` 段，防止逃逸出克隆目录。
 *
 * Normalize an optional subdir to `a/b` form (`''` = repository root).
 * Rejects absolute paths, drive letters, NUL and any `..` segment rather than
 * resolving them, so no input can name a location outside the clone.
 */
export function normalizeRepositorySubdir(subdir: string | undefined): string {
  if (subdir === undefined) return '';
  if (
    subdir.includes('\0') ||
    /^[\\/]/.test(subdir) ||
    /^[A-Za-z]:/.test(subdir)
  ) {
    throw new RepositorySubdirError(subdir);
  }
  const segments = subdir.split(/[\\/]+/).filter((segment) => segment !== '' && segment !== '.');
  if (segments.includes('..')) {
    throw new RepositorySubdirError(subdir);
  }
  return segments.join('/');
}
