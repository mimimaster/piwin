/**
 * 自动化功能的公共数据结构，覆盖定时任务（Cron）、生命周期钩子（Hook）与会话待办列表（Todo）。
 * 定义本地配置文件格式和并发更新校验（revision），供 Host 调度与客户端展示共用。
 */
/** CE-CRON / CE-HOOK / CE-TODO contracts. */

/** 自动化功能的总开关及子功能开关配置。 */
export type AutomationConfig = {
  /** 是否启用自动化总开关。 */
  enabled?: boolean;
  /** 是否启用定时任务调度。 */
  cronEnabled?: boolean;
  /** 是否启用事件钩子（Hooks）。 */
  hooksEnabled?: boolean;
};

/** 定时任务执行的动作类型：`prompt`（发提示词给模型）、`bash`（跑本地命令）、`http`（发 HTTP 请求）。 */
export type CronJobType = 'prompt' | 'bash' | 'http';

/** 单条定时任务的配置与最近一次运行结果（如每天定时跑一次巡检提示词）。 */
export type CronJob = {
  id: string;
  name: string;
  enabled: boolean;
  /** Cron expression or alias like @hourly / @daily / every:1m (test). */
  schedule: string;
  type: CronJobType;
  /** 关联的项目目录路径（如 `'/Users/me/repo'`，主要用于 `prompt` 任务绑定工作区上下文）。 */
  projectPath?: string;
  /** `type === 'prompt'` 时发给 Agent 的提示词内容。 */
  promptText?: string;
  /** `type === 'bash'` 时执行的可执行命令（如 `'pnpm'`、`'sh'`）。 */
  command?: string;
  args?: string[];
  cwd?: string;
  /** `type === 'http'` 时请求的 URL（如 `'https://example.com/hook'`）。 */
  url?: string;
  method?: 'GET' | 'POST';
  createdAt: string;
  updatedAt: string;
  lastRunAt?: string;
  lastStatus?: 'ok' | 'error' | 'skipped';
  lastError?: string;
};

/** 定时任务配置文件的落盘格式（版本号固定为 `1`）。 */
export type CronJobDocument = {
  version: 1;
  jobs: CronJob[];
};

/** 可挂载自动化 Hook 的 Agent 生命周期事件名（如轮次结束 `turn_end`、工具执行完毕 `tool_execution_end`）。 */
export type HookEventName =
  | 'agent_start'
  | 'agent_end'
  | 'turn_start'
  | 'turn_end'
  | 'tool_execution_end';

/** Hook 触发后执行的动作：运行本地 Shell 命令或发送 HTTP 回调。 */
export type HookAction =
  | { type: 'shell'; command: string; args?: string[]; cwd?: string; timeoutMs?: number }
  | { type: 'http'; url: string; method?: 'GET' | 'POST'; headers?: Record<string, string> };

/** 单条生命周期 Hook 规则配置。 */
export type HookDefinition = {
  id: string;
  enabled: boolean;
  event: HookEventName;
  action: HookAction;
  /** 可选的工具名前缀过滤（如 `'mcp_'`），仅在 `tool_execution_end` 等工具事件触发时生效。 */
  toolNamePrefix?: string;
};

/** Hooks 配置文件的落盘格式（版本号固定为 `1`）。 */
export type HooksDocument = {
  version: 1;
  hooks: HookDefinition[];
};

/** 单条会话待办的状态（`pending` 待办、`in_progress` 进行中、`done` 已完成、`cancelled` 已取消）。 */
export type SessionTodoStatus = 'pending' | 'in_progress' | 'done' | 'cancelled';

/** 单条会话待办事项。 */
export type SessionTodoItem = {
  id: string;
  content: string;
  status: SessionTodoStatus;
};

/** 会话绑定的一份待办列表快照。 */
export type SessionTodoList = {
  sessionId: string;
  items: SessionTodoItem[];
  updatedAt: string;
  /** Hash of items; used as the `todo/set` CAS token. */
  revision: string;
};

/** 生成默认全部关闭的自动化配置，避免未手动开启时在后台触发定时任务或 Hook。 */
export function createDefaultAutomationConfig(): AutomationConfig {
  return {
    enabled: false,
    cronEnabled: false,
    hooksEnabled: false,
  };
}
