/**
 * 交互式伪终端（PTY）会话的类型定义，进程由 Host 统一管理。
 * 包含终端摘要、打开参数（工作目录须在已信任项目内，如 `/Users/me/repo`）和流式输出分片。
 */
/** CE-PTY: interactive terminal sessions (host-owned). */

/** 单个由 Host 托管的 PTY 终端会话摘要（包含工作目录与 `open`/`closed`/`error` 状态）。 */
export type PtySessionSummary = {
  id: string;
  projectPath: string;
  cwd: string;
  createdAt: string;
  status: 'open' | 'closed' | 'error';
  errorMessage?: string;
};

/** 打开新 PTY 终端会话的参数；`cwd` 必须位于已信任项目目录内（缺省为 `projectPath`），可指定行列数与 shell（如 `/bin/zsh`）。 */
export type PtyOpenInput = {
  projectPath: string;
  /** Absolute cwd; must resolve under trusted project. Default = projectPath. */
  cwd?: string;
  cols?: number;
  rows?: number;
  shell?: string;
};

/** Host 推送给客户端的单次 PTY 原始终端输出片段（含 ANSI 转义序列）。 */
export type PtyOutputChunk = {
  ptyId: string;
  data: string;
  at: string;
};
