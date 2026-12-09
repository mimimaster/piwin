/**
 * Agent 工具在 Host 进程内的注册定义。
 *
 * 包含工具执行上下文、生产权限动作白名单、参数预处理、权限与文件写入声明，以及完整注册项 `HostToolRegistration`。
 * 其中的函数（如 `execute`、`subjectBuilder`）仅在 Host 进程内调用，严禁序列化或暴露给模型；
 * 只有纯数据的 `descriptor` 会传给 SDK/RPC/Pi。
 *
 * Host-local registration contract for one Agent-facing tool.
 */

import type { PermissionRiskKind } from '../host/host.js';
import type { PermissionSubject } from '../config/permission.js';
import type { SessionToolFamily } from '../session/session-capability.js';
import type { ScriptReadonlyInvocation } from './codemode.js';
import type { HostToolDescriptor } from '../host/host-tool.js';
import type { ToolResult } from './tool-result.js';

/**
 * 单次工具调用在 Host 执行器内可见的运行时上下文（如所属 `sessionId`、`runId`、脚本调用来源）。
 * Identity available to a Host executor during one admitted invocation.
 */
export type HostToolExecutionContext = {
  sessionId: string;
  runtimeGenerationId: string;
  runId: string;
  /** Generation-normalized parent tool call, when the backend supplied it. */
  toolCallId?: string;
  toolName: string;
  /** Present only when this call was dispatched from an admitted script. */
  scriptInvocation?: ScriptReadonlyInvocation;
};

/**
 * 生产环境允许注册的工具权限动作白名单（如 `filesystem:read`、`file-write`、`bash`、`browser:click`）。
 * 装配阶段按此列表严格校验；`HostToolPermissionSpec.action` 保持 `string` 类型，方便测试和受信任工具注册。
 *
 * Production permission actions. Compose-time fail-closed uses this list;
 * `HostToolPermissionSpec.action` stays `string` so tests and trusted
 * registrations are not forced through the TypeScript union.
 */
export const HOST_TOOL_PERMISSION_ACTIONS = [
  'filesystem:read',
  'filesystem:list',
  'file-write',
  'bash',
  'network:web_search',
  'network:web_fetch',
  'network:image-gen',
  'network:video-gen',
  'process:start',
  'process:stop',
  'process:list',
  'process:logs',
  'browser:navigate',
  'browser:screenshot',
  'browser:snapshot',
  'browser:click',
  'browser:type',
  'browser:fill-form',
  'browser:scroll',
  'browser:find',
  'browser:back',
  'browser:forward',
  'browser:wait',
  'browser:lock',
  'browser:status',
  'browser:restart',
  'browser:viewport',
  'browser:tabs',
  'browser:dialog',
  'browser:upload',
  'browser:console',
  'browser:network',
  'notes:note_list',
  'notes:note_search',
  'notes:note_read',
  'notes:note_write',
  'notes:note_update',
  'notes:note_delete',
  'knowledge:knowledge_list',
  'knowledge:knowledge_search',
  'knowledge:knowledge_read',
  'flashcards:create',
  'flashcards:batch-create',
  'flashcards:list',
  'flashcards:delete',
  'flashcards:study-read',
  'flashcards:study-write',
  'extensions:install',
  'extensions:list',
  'capabilities:install',
  'capabilities:search',
  'planning:create',
  'planning:update',
  'subagent:run',
  'subagent:playbook',
  'artifact:instructions',
  'toolbox:route',
  'codemode:run',
  'mcp:trusted',
  'device:health-read',
] as const;

/** 生产环境合法工具权限动作的联合类型（取值来自 `HOST_TOOL_PERMISSION_ACTIONS`）。 */
export type HostToolPermissionAction = (typeof HOST_TOOL_PERMISSION_ACTIONS)[number];

const HOST_TOOL_PERMISSION_ACTION_SET: ReadonlySet<string> = new Set(
  HOST_TOOL_PERMISSION_ACTIONS,
);

/** 判断字符串是否在生产权限动作白名单 `HOST_TOOL_PERMISSION_ACTIONS` 中（如 `bash`、`file-write`）。 */
export function isHostToolPermissionAction(
  value: string,
): value is HostToolPermissionAction {
  return HOST_TOOL_PERMISSION_ACTION_SET.has(value);
}

/** 工具参数预处理结果：成功返回规整后的参数对象，失败直接短路返回结构化 {@link ToolResult}（如参数缺失报错）。 */
export type HostToolArgumentPreparation =
  | {
      ok: true;
      arguments: Record<string, unknown>;
    }
  | {
      ok: false;
      result: ToolResult;
    };

/** 工具参数预处理器：在权限校验和执行前校验并规整原始参数（如补全默认值、规范化路径）。 */
export type HostToolArgumentPreparer = (
  rawArguments: Record<string, unknown>,
  context: HostToolExecutionContext,
  signal: AbortSignal,
) => HostToolArgumentPreparation | Promise<HostToolArgumentPreparation>;

/**
 * 工具注册时声明的静态权限配置与运行时主体构造器。
 * `subjectBuilder` 用于从调用参数提取具体审批对象（如文件路径、Shell 命令），仅留在 Host 进程内，不得写入模型描述符或蓝图。
 *
 * Static permission facts declared by a tool registration.
 *
 * `subjectBuilder` derives the concrete runtime subject from tool arguments.
 * It is deliberately a function and therefore Host-local; it must never be
 * copied into a model-visible descriptor or serialized into a Blueprint.
 */
export type HostToolPermissionSpec = {
  action: string;
  risk: PermissionRiskKind;
  rememberable: boolean;
  /** MCP uses explicit local trust; it does not enter the permission engine. */
  admission?: 'permission' | 'trusted';
  /**
   * Explicit read-only declaration. Read-only tools pass the admission gate
   * without a permission subject; the gate must not guess from the tool name.
   * Tools that can mutate state must omit this and provide a subjectBuilder.
   */
  readOnly?: boolean;
  subjectBuilder?: (
    args: Record<string, unknown>,
    context: HostToolExecutionContext,
  ) => PermissionSubject | undefined;
};

/**
 * {@link HostToolPermissionSpec} 的别名，与架构文档中的命名保持一致。
 * Compatibility name used by the architecture documents.
 */
export type ToolPermissionDeclaration = HostToolPermissionSpec;

/**
 * 采用统一 {@link ToolResult} 返回值的 Host 工具执行函数签名。
 * Executor signature used after a tool family completes ToolResult cutover.
 */
export type HostToolExecutor = (
  args: Record<string, unknown>,
  signal: AbortSignal,
  context: HostToolExecutionContext,
) => Promise<ToolResult>;

/**
 * 工具运行时执行限制（如单次执行体的最大耗时 `maxDurationMs`，不含等待用户审批的时间）。
 *
 * Host-local tool surface entry.
 *
 * This type is not JSON-safe and must stay inside the Host process. Only its
 * nested `descriptor` is projected to SDK/RPC/Pi.
 */
export type HostToolExecutionSpec = {
  /** Hard ceiling for runner.execute only. Does not bound approval wait. */
  maxDurationMs?: number;
};

/** Host 工具单次执行允许配置的最大超时上限（30 分钟）。 */
export const MAX_HOST_TOOL_DURATION_MS = 30 * 60 * 1000;

/**
 * 工具的文件写入范围声明，供工作区写锁调度使用：无写入（`none`）、从参数计算精确路径（`exact-paths`，如 `edit_file`）、或不可预测写入（`uncontained`，如 `bash`）。
 * 函数仅留在 Host 进程内，不得复制到 `descriptor` 或序列化进蓝图。
 *
 * Host-local file-effect declaration. Functions stay in-process; never copy
 * onto `descriptor` or serialize into a Blueprint.
 */
export type HostToolFileEffect =
  | { kind: 'none' }
  | {
      kind: 'exact-paths';
      pathsFromArgs: (args: Record<string, unknown>) => string[];
    }
  | { kind: 'uncontained' };

/**
 * 单个 Agent 工具在 Host 内的完整注册项（包含模型描述符、能力族、参数预处理、权限配置、超时与执行函数）。
 * 含进程内函数引用，不可 JSON 序列化，仅存于 Host 内存中。
 */
export type HostToolRegistration = {
  descriptor: HostToolDescriptor;
  family: SessionToolFamily;
  /**
   * Optional argument normalizer. Required for non-trusted, non-readOnly
   * tools at compose time.
   */
  prepareArgs?: HostToolArgumentPreparer;
  permissionSpec: HostToolPermissionSpec;
  executionSpec?: HostToolExecutionSpec;
  execute: HostToolExecutor;
  fileEffect?: HostToolFileEffect;
};
