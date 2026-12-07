/**
 * 远程客户端使用的无路径会话列表范围（如 `general` 通用会话、`project` 指定项目、`all-authorized` 所有已授权范围）。
 * 不暴露 Host 本地绝对路径，项目维度仅传 `projectId`；
 * 本地桌面端与 CLI 在 `session/list.scope` 上仍继续使用包含路径的 `SessionScope`。
 *
 * Path-free session list scope for remote clients.
 * Never carries Host absolute paths — use opaque projectId for project scope.
 *
 * Local/CLI continues to use path-owning `SessionScope` on `session/list.scope`.
 */
export type SessionListScopeRef =
  | { kind: 'general' }
  | { kind: 'project'; projectId: string }
  | { kind: 'all-authorized' };
