/**
 * 远程写操作的幂等键要求清单。
 * 列出必须由调用方附带幂等键（idempotency key）的远程命令（如提交提问、删除会话、写入笔记、闪卡评分），
 * 防止弱网重连或重试造成重复执行。
 */
import type { HostCommand } from '../ipc/ipc.js';

/** Remote mutations that must carry a caller-owned idempotency key. */
export const REMOTE_IDEMPOTENT_MUTATION_TYPES = [
  'session/prompt',
  'session/queued-turn-submit',
  'session/replace-run',
  'session/abort',
  'session/delete',
  'session/create',
  'agents/cli-open',
  'tui/open',
  'permission/resolve',
  'settings/apply',
  'auth/login',
  'pi-environment/apply',
  'notes/write',
  'notes/update',
  'notes/delete',
  'todo/set',
  'subagent/request-resolution',
  'turn-changes/undo',
  'turn-changes/redo',
  'turn-changes/cancel',
  'turn-changes/recovery-run',
  'turn-changes/export-backup',
  'flashcards/study/start',
  'flashcards/study/claim',
  'flashcards/study/checkpoint',
  'flashcards/study/next',
  'flashcards/study/goto',
  'flashcards/study/rate',
  'flashcards/study/undo',
  'flashcards/study/pause',
  'flashcards/study/resume',
  'flashcards/study/end',
] as const satisfies readonly HostCommand['type'][];

/** 判断某个远程命令类型（如 `session/prompt`、`notes/write`）是否必须携带幂等键。 */
export function remoteCommandRequiresIdempotencyKey(type: HostCommand['type']): boolean {
  return (REMOTE_IDEMPOTENT_MUTATION_TYPES as readonly HostCommand['type'][]).includes(type);
}
