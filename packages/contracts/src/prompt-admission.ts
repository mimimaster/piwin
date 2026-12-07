/**
 * 前台 Prompt 的准入策略，用于多客户端或远程端在会话可能已有运行中任务时决定如何提交。
 *
 * - `if-idle`：仅在当前无前台任务时接收；
 * - `replace-run`：中止并替换指定的 `runId` 后再接收新消息。
 * 本地 JSONL 通道可省略该字段（单壳场景已由排队或 `session/replace-run` 处理），远程 Host 协议必须显式携带。
 */
/**
 * How a remote or multi-client shell admits a foreground prompt when the
 * session may already have a run in flight.
 *
 * - `if-idle`: only accept when no foreground run is active
 * - `replace-run`: cancel/replace the named run and admit the new prompt
 *
 * Local JSONL may omit `foreground`; queued-turn / `session/replace-run`
 * already cover single-shell interruption. Remote Hosts must send this field.
 */
export type PromptForegroundAdmission =
  | { kind: 'if-idle' }
  | { kind: 'replace-run'; runId: string };
