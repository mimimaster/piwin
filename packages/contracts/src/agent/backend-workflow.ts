/**
 * 外部后端自有后台工作流（Workflow）的只读状态快照（如多阶段调研/多子代理编排任务），独立于 Host Run 和 SessionPlan。
 */
/** Observation of a backend-owned background run; separate from Host Runs and SessionPlans. */
export type BackendWorkflowSnapshot = {
  workflowId: string;
  sessionId: string;
  agentId: string;
  name: string;
  objective: string;
  status: string;
  /** 工作流状态版本号（每次更新递增，如 `1 -> 2 -> 3`），供前端去重或忽略乱序推送。 */
  revision: number;
  currentPhase?: string;
  phases: { title: string; detail?: string; status: 'pending' | 'active' | 'done' }[];
  agents: { id: string; label: string; phase?: string; status: string; tokensUsed?: number }[];
  history: { event: string; detail?: string; at?: string }[];
  elapsedMs?: number;
  message?: string;
  /** 是否已产出完整报告，可供客户端拉取查看。 */
  reportAvailable: boolean;
};

/** 查询某会话下所有后端工作流快照的 IPC 返回数据。 */
export type BackendWorkflowsData = { sessionId: string; workflows: BackendWorkflowSnapshot[] };
/** 拉取指定后端工作流详细报告文本的 IPC 返回数据。 */
export type BackendWorkflowReportData = { sessionId: string; workflowId: string; text: string };

/** 判断后端工作流是否仍在运行或等待中（如 `'running'`、`'waiting'`、`'resuming'` 返回 `true`）。 */
export function isBackendWorkflowActive(status: string): boolean {
  return ['active', 'running', 'pending', 'starting', 'waiting', 'resuming'].includes(status);
}
