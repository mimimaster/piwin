/**
 * 共享写入槽位（writer-slot）的命名规则与路径判定。
 * 同一项目内的代码写入按项目串行执行，Host 为每个项目维护一个可复用的工作副本（如 `slot-0`），
 * 而不是每个任务新建一份。Host（管池子）与 Desktop（禁止把槽位当作任务私有目录打开）
 * 必须对哪些路径属于槽位保持一致，因此把常量和判定函数统一放在这里。
 *
 * Shared writer-slot identity.
 *
 * Writes are serialized per project, so the Host keeps one reusable checkout
 * per project instead of one per task. That copy is *shared*: it is reset in
 * place between tasks and any task may be using it at any moment. Two places
 * have to agree on which paths are slots — the Host, which owns the pool, and
 * the Desktop, which must not offer to open a slot as if it were a task's own
 * working tree — so the predicate lives here rather than in either side.
 */

/**
 * 当前每个项目默认使用的写入槽位 ID（`slot-0`）；保留数字编号以便后续扩展多槽位。
 * The only slot a project needs today; the namespace allows more later.
 */
export const DEFAULT_WRITER_SLOT_ID = 'slot-0';

const SLOT_NAME_PATTERN = /^slot-[0-9]+$/;
/**
 * 写入槽位分支的匹配前缀（如匹配 `piwin/subagent/slot-0`）。
 * 仅用于前缀判断，不要用来拼接分支名，因为 `slotId` 本身已包含 `slot-`。
 * Match prefix only — a slot's branch is `piwin/subagent/<slotId>` and the
 * `slot-` is already part of the id, so never build a branch from this.
 */
export const WRITER_SLOT_BRANCH_PREFIX = 'piwin/subagent/slot-';

/**
 * 判断目录名（路径最后一段）是否符合写入槽位命名（如 `slot-0`、`slot-1`）。
 * Folder name of a writer slot (the last path segment).
 */
export function isWriterSlotName(name: string): boolean {
  return SLOT_NAME_PATTERN.test(name);
}

/** 判断分支名是否为共享写入槽位分支（如 `piwin/subagent/slot-0` 返回 `true`）。 */
export function isWriterSlotBranch(branch: string | null | undefined): boolean {
  return typeof branch === 'string' && branch.startsWith(WRITER_SLOT_BRANCH_PREFIX);
}

/**
 * 提取 worktree 路径的最后一级目录名（如 `/a/b/slot-0/` → `slot-0`），兼容 `/`、`\` 与末尾斜杠。
 * Last path segment, tolerating either separator and trailing separators.
 */
export function worktreeFolderName(worktreePath: string): string {
  const segments = worktreePath.replace(/[\\/]+$/, '').split(/[\\/]/);
  return segments[segments.length - 1] ?? worktreePath;
}

/**
 * 判断 worktree 路径是否指向共享写入槽位而非任务私有目录。
 * 槽位随时会被 Host 原地重置或重建，前端和调用方不得把它当作任务专属目录打开。
 *
 * True when a worktree path is the shared writer slot rather than a copy that
 * belongs to one task. Callers must not treat a slot as task-private: it can be
 * reset or rebuilt under them at any time.
 */
export function isWriterSlotWorktreePath(worktreePath: string): boolean {
  return isWriterSlotName(worktreeFolderName(worktreePath));
}
