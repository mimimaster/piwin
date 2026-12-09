/**
 * Host 与外部智能体插件进程之间的 stdio 通信协议（`piwin-agent-stdio` v1）。
 * 定义双向 RPC 请求/回调（如 `session/prompt`、`permission/request`）、会话事件推送（`AgentPluginEmission`）、
 * 媒体导入提议和帧结构，避免厂商原生协议细节泄漏到 Host 或客户端。
 */
import type { AgentEvent, PermissionRequestContext, PromptInput } from '../host/host.js';
import type { AgentPromptOutcome } from './agent-prompt-outcome.js';
import type { SessionBackendBinding } from './agent-backend.js';
import type { SessionBackendCapabilities, SessionBackendOptions, BackendPermissionOption } from './agent-backend-capabilities.js';
import type { ExternalAgentStatus, ExternalAgentMcpServerStatus } from './external-agent-status.js';
import type { BackendWorkflowSnapshot } from './backend-workflow.js';
import type { BackendRunIntervention, BackendRunInterventionEvent, BackendRunInterventionEventResult } from '../run/run-intervention.js';
import type { AgentPluginCliLaunchResult } from './agent-plugin-cli-launch.js';
import type { BackendUserInputRequest, BackendUserInputResult } from './backend-user-input.js';
import type { ExtensionUiSurfaceUpdate } from '../extensions/extension-ui.js';

/** 当前 `piwin-agent-stdio` 插件协议版本（1）。 */
export const AGENT_PLUGIN_PROTOCOL_VERSION = 1;
/** 单条插件协议帧的最大字节数（2 MiB）。 */
export const AGENT_PLUGIN_MAX_FRAME_BYTES = 2 * 1024 * 1024;

/** 外部智能体原生会话目录条目（如标题、工作目录、模型）；厂商私有字段不会透传过此边界。 */
/** Native catalog projection; vendor wire fields never cross this boundary. */
export type AgentPluginCatalogEntry = {
  backendSessionId: string;
  title?: string;
  cwd?: string;
  activity?: string;
  isWorktree?: boolean;
  lastChangeUnixMs?: number;
  modelId?: string;
  autoApprove?: boolean;
  originKind?: string;
};

/** 对外部智能体原生会话发起只读观测的查询参数（如 `includeHistory: true`）。 */
export type AgentPluginNativeObservationQuery = {
  backendSessionId: string;
  workingDirectory: string;
  includeHistory?: boolean;
};

/** 纯只读的原生会话观测结果（活跃状态、标题、可选历史回放）：不会打开原生会话，也不抢占写入权。 */
/** Data-only observation: never opens a native agent session or takes its writer. */
export type AgentPluginNativeObservation = {
  backendSessionId: string;
  activity: import('./agent-cli.js').AgentCliActivity;
  title?: string;
  lastChangeUnixMs?: number;
  replayEvents?: AgentPluginAgentEmission[];
};

/** 绑定到具体产品会话和运行实例的作用域（通过 `runtimeGenerationId` 防止旧实例事件串扰）。 */
export type AgentPluginSessionScope = { sessionId: string; runtimeGenerationId: string };
/** 协议帧的作用域：插件全局级（`plugin`）或单会话级（`session`）。 */
export type AgentPluginScope = { kind: 'plugin' } | ({ kind: 'session' } & AgentPluginSessionScope);
/** 打开、加载或恢复外部后端会话的通用参数（工作目录 + 持久化绑定）。 */
export type AgentPluginOpenInput = { cwd: string; binding: SessionBackendBinding };
/** Host 在 `plugin/initialize` 握手时向插件声明的可选能力开关。 */
export type AgentPluginHostCapabilities = {
  /** 为 true 时，允许在 `session/load` 返回前按顺序流式推送历史事件。 */
  /** Accept ordered agent emissions as history while session/load is pending. */
  replayStreaming?: boolean;
  /** 为 true 时，Host 才会调用 `session/cli-launch` 启动原生终端。 */
  /** Host will call `session/cli-launch` only when this is true. */
  nativeCliLaunch?: boolean;
  /** 为 true 时，Host 才会响应插件发起的 `input/request` 用户输入回调。 */
  /** Host answers `input/request` only when this is true. */
  nativeUserInput?: boolean;
};
/** `session/new` / `session/load` / `session/resume` 成功后返回的会话能力、配置与历史事件。 */
export type AgentPluginOpenedSession = {
  backendSessionId: string;
  agentVersion?: string;
  capabilities: SessionBackendCapabilities;
  options: SessionBackendOptions;
  replayEvents: AgentPluginAgentEmission[];
  /** 仅在协商启用流式回放的加载流程中使用：记录已流式推送的事件条数，此时 `replayEvents` 必须为空数组。 */
  /** Negotiated load only: streamed event count; replayEvents must then be empty. */
  streamedReplayEventCount?: number;
};

/** 插件产出的媒体导入提议（如生成的图片/视频）；并非 Host 媒体引用或绝对路径，需由 Host 按声明目录校验后导入。 */
/** A file proposal is not a Host media ref, a grant, or an absolute source path. */
export type AgentPluginMediaProposal = {
  directoryId: string;
  relativePath: string;
  kind: 'image' | 'video';
  importKey: string;
  prompt?: string;
  createdAt?: string;
};
/** 包装标准化 `AgentEvent`（及可选媒体提议）的会话事件项。 */
export type AgentPluginAgentEmission = {
  type: 'agent';
  event: AgentEvent;
  media?: readonly AgentPluginMediaProposal[];
};
/** 插件主动推送给 Host 的会话事件（智能体事件、选项变更、标题、MCP 状态、扩展 UI 或关闭原因）。 */
export type AgentPluginEmission =
  | AgentPluginAgentEmission
  | { type: 'options'; options: SessionBackendOptions }
  | { type: 'title'; title: string }
  | { type: 'mcp-status'; servers: readonly ExternalAgentMcpServerStatus[]; observed: boolean }
  | { type: 'ui-surface'; update: ExtensionUiSurfaceUpdate }
  | { type: 'closed'; reason: string };

/** 插件通过 `permission/request` 请求 Host 弹窗向用户确认的权限内容（动作、详情、可选按钮）。 */
export type AgentPluginPermissionPrompt = {
  action: string;
  detail: string;
  context: PermissionRequestContext;
  options: readonly BackendPermissionOption[];
  runId?: string;
};
/** Host 返回给插件的权限审批结果：选中的 `optionId` 或取消（`cancelled: true`）。 */
export type AgentPluginPermissionDecision = { optionId: string } | { cancelled: true };

/** Host 发往插件的 RPC 请求方法映射（如 `session/prompt`、`catalog/list`）；仅用于驱动后端，不是第二套 Host API。 */
/** Requests operate a backend, not a second Host tools/Run/queue API. */
export type AgentPluginRequestMap = {
  'plugin/initialize': {
    params: {
      agentId: string; pluginRevision: string; hostProtocolVersion: number;
      runtime: { binaryPath?: string };
      hostCapabilities?: AgentPluginHostCapabilities;
    };
    result: { agentId: string; protocolVersion: 1; requestUsage?: boolean; nativeObservation?: boolean };
  };
  'check': { params: { refresh: boolean }; result: ExternalAgentStatus };
  'catalog/list': { params: Record<string, never>; result: AgentPluginCatalogEntry[] };
  'catalog/native-observe': { params: AgentPluginNativeObservationQuery; result: AgentPluginNativeObservation };
  'catalog/usage': {
    params: import('./agent-plugin-request-usage.js').AgentPluginRequestUsageQuery;
    result: import('./agent-plugin-request-usage.js').AgentPluginRequestUsage[];
  };
  'catalog/rename': { params: { backendSessionId: string; title: string }; result: null };
  'catalog/delete': { params: { backendSessionId: string }; result: null };
  'session/new': { params: AgentPluginOpenInput; result: AgentPluginOpenedSession };
  'session/load': { params: AgentPluginOpenInput; result: AgentPluginOpenedSession };
  'session/resume': { params: AgentPluginOpenInput; result: AgentPluginOpenedSession };
  'session/prompt': { params: { input: PromptInput; runId: string }; result: AgentPromptOutcome };
  'session/cancel': { params: Record<string, never>; result: null };
  'session/options': { params: Record<string, never>; result: SessionBackendOptions };
  'session/model': { params: { modelId: string }; result: SessionBackendOptions };
  'session/effort': { params: { effortId: string }; result: SessionBackendOptions };
  'session/mode': { params: { modeId: string }; result: SessionBackendOptions };
  /** Native slash commands travel verbatim in prompt text; this returns discovery only. */
  'session/commands': { params: Record<string, never>; result: SessionBackendOptions['commands'] };
  'session/interject': { params: BackendRunIntervention; result: null };
  'session/interject-cancel': { params: { interventionId: string; expectedRevision: number }; result: boolean };
  'session/mcp-status': { params: Record<string, never>; result: { servers: ExternalAgentMcpServerStatus[]; observed: boolean } };
  'session/workflows': { params: AgentPluginOpenInput; result: BackendWorkflowSnapshot[] };
  'session/workflow-report': { params: AgentPluginOpenInput & { workflowId: string }; result: { workflowId: string; text: string } };
  /**
   * Optional native CLI argv descriptor for a bound session. Call only when
   * `hostCapabilities.nativeCliLaunch` was negotiated. Result carries no
   * executable/cwd/env; Host supplies the verified binary and trusted cwd.
   */
  'session/cli-launch': { params: AgentPluginOpenInput; result: AgentPluginCliLaunchResult };
  'session/release': { params: Record<string, never>; result: null };
  'plugin/dispose': { params: Record<string, never>; result: null };
};

/** 插件发往 Host 的反向回调方法映射（权限审批、运行干预、用户输入），不开放任意 Host 调用。 */
/** Reverse calls bridge existing permission/intervention/input channels, never arbitrary Host calls. */
export type AgentPluginCallbackMap = {
  'permission/request': { params: AgentPluginPermissionPrompt; result: AgentPluginPermissionDecision };
  'intervention/event': { params: BackendRunInterventionEvent; result: BackendRunInterventionEventResult };
  /**
   * 受限的原生用户输入请求回调，仅在握手协商 `hostCapabilities.nativeUserInput` 为 true 时调用；
   * 请求关联与取消由外层帧的 `requestId` 维护。
   */
  /**
   * Bounded native user-input prompt. Call only when `hostCapabilities.nativeUserInput`
   * was negotiated. Pending-request id and cancel stay on the outer frame correlation.
   */
  'input/request': {
    params: { request: BackendUserInputRequest; runId?: string };
    result: BackendUserInputResult;
  };
};
/** 双向协议方法的完整映射（正向请求 + 反向回调）。 */
export type AgentPluginMethodMap = AgentPluginRequestMap & AgentPluginCallbackMap;
/** 所有合法协议方法名（如 `'session/prompt'`、`'permission/request'`）。 */
export type AgentPluginMethod = keyof AgentPluginMethodMap;

/** 运行时协议方法名白名单，用于解析帧时校验方法是否合法。 */
export const AGENT_PLUGIN_METHODS = [
  'plugin/initialize', 'check', 'catalog/list', 'catalog/usage', 'catalog/native-observe', 'catalog/rename', 'catalog/delete',
  'session/new', 'session/load', 'session/resume', 'session/prompt', 'session/cancel',
  'session/options', 'session/model', 'session/effort', 'session/mode', 'session/commands',
  'session/interject', 'session/interject-cancel', 'session/mcp-status',
  'session/workflows', 'session/workflow-report', 'session/cli-launch', 'session/release', 'plugin/dispose',
  'permission/request', 'intervention/event', 'input/request',
] as const satisfies readonly AgentPluginMethod[];

/** 插件协议级错误响应（如 `'unsupported'`、`'unavailable'`、`'migration-required'`）。 */
export type AgentPluginProtocolFailure = {
  code: 'invalid-request' | 'unsupported' | 'unavailable' | 'backend-error' | 'cancelled' | 'migration-required';
  message: string;
};
type AgentPluginCorrelatedFrame = {
  protocolVersion: 1;
  requestId: string;
  scope: AgentPluginScope;
};
/** 强类型的插件协议请求帧。 */
export type AgentPluginRequest<Method extends AgentPluginMethod> = AgentPluginCorrelatedFrame & {
  kind: 'request'; method: Method; params: AgentPluginMethodMap[Method]['params'];
};
/** 强类型的插件协议响应帧（成功带 `result`，失败带 `error`）。 */
export type AgentPluginResponse<Method extends AgentPluginMethod> = AgentPluginCorrelatedFrame & {
  kind: 'response'; method: Method;
} & ({ ok: true; result: AgentPluginMethodMap[Method]['result'] } | { ok: false; error: AgentPluginProtocolFailure });
/** 插件发往 Host 的单向会话事件通知帧。 */
export type AgentPluginNotification = {
  protocolVersion: 1; kind: 'event'; scope: { kind: 'session' } & AgentPluginSessionScope;
  emission: AgentPluginEmission;
};

/**
 * 第一阶段解析后的插件协议帧（仅校验外层信封格式）。
 * 内部数据字段（`params` / `result` / `emission`）在交给对应方法解析器前保持为 `unknown`。
 */
/** Decode envelopes first. Payloads stay unknown until a method-specific decoder accepts them. */
export type AgentPluginFrame =
  | (AgentPluginCorrelatedFrame & { kind: 'request'; method: AgentPluginMethod; params: unknown })
  | (AgentPluginCorrelatedFrame & { kind: 'response'; method: AgentPluginMethod } &
      ({ ok: true; result: unknown } | { ok: false; error: AgentPluginProtocolFailure }))
  | { protocolVersion: 1; kind: 'event'; scope: { kind: 'session' } & AgentPluginSessionScope; emission: unknown };
