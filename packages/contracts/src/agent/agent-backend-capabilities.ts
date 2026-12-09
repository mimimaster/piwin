/**
 * 单个会话所接入后端（如 Pi、Grok）的能力与可选配置（ADR 0082）。
 * 前端据此控制功能开关（如禁用图片上传、隐藏分叉按钮），Host 据此拦截不支持的操作。
 */
/**
 * Per-session backend capabilities and backend-provided option lists
 * (ADR 0082). Clients gate UI on these; the Host rejects unsupported
 * operations regardless of what a client sends.
 */

/** 所有会话级操作（如 `export` 导出、`fork` 分叉、`compact` 压缩），每个后端需逐项声明是否支持。 */
export const SESSION_BACKEND_OPERATIONS = [
  'prompt',
  'cancel',
  'queue',
  'intervene',
  'setModel',
  'setEffort',
  'setMode',
  'slashCommands',
  'fileReferences',
  'images',
  'rename',
  'delete',
  'archive',
  'pin',
  'export',
  'fork',
  'rewind',
  'duplicate',
  'pause',
  'compact',
  'conversationTree',
  'coldStorage',
  'hostSubagents',
  'hostTools',
] as const;

/** 单个会话级操作名（如 `'prompt'`、`'images'`、`'fork'`）。 */
export type SessionBackendOperation = (typeof SESSION_BACKEND_OPERATIONS)[number];

/** 某项操作的支持结果；不支持时必须给出简短的提示原因。 */
export type SessionBackendOperationSupport =
  | { supported: true }
  | {
      supported: false;
      /** 展示给用户的不可用原因（如 `"Grok does not accept images"`）。 */
      /** Short user-facing reason, e.g. "Grok does not accept images". */
      reason: string;
    };

/** 单个会话所绑定后端的完整能力表。 */
export type SessionBackendCapabilities = {
  /** 后端标识（如 `'pi'`、`'grok'` 或外部插件 ID）。 */
  agentId: string;
  /** 各项会话操作的支持状态映射。 */
  operations: Record<SessionBackendOperation, SessionBackendOperationSupport>;
  /**
   * 该后端是否提供原生交互式 CLI 入口（缺省表示不支持，如 Grok CLI 终端）。
   * 刻意不放入 `SESSION_BACKEND_OPERATIONS`，以保持旧版测试数据兼容；
   * Pi 内置 TUI 与此独立，不能通过该字段隐含表示。
   */
  /**
   * Optional native interactive CLI surface for this backend session.
   * Absent means unsupported. Not a `SESSION_BACKEND_OPERATIONS` entry so legacy
   * full-Record fixtures keep compiling. Pi's embedded TUI is separate and must
   * not be implied by this field.
   */
  nativeCli?: SessionBackendOperationSupport;
};

/** 后端提供的通用下拉选项（用于模型、推理强度、模式等选择器，如 `{ id: 'high', label: 'High' }`）。 */
/** One entry of a backend-provided select list (model, effort, mode). */
export type BackendOption = {
  id: string;
  label: string;
  description?: string;
};

/** 后端提供的模型选项，额外包含上下文窗口大小与可选推理强度。 */
export type BackendModelOption = BackendOption & {
  /** 模型上下文窗口大小（单位：token，如 `128000`）。 */
  contextTokens?: number;
  /** 该模型支持的推理强度 ID 列表（如 `['low', 'medium', 'high']`）；缺省表示不支持调整。 */
  /** Effort ids this model accepts; absent means the model has no effort control. */
  efforts?: readonly string[];
};

/** 后端为当前会话提供的斜杠命令（如 `/compact`、`/clear`）。 */
/** Slash command reported by the backend for this session. */
export type BackendSlashCommand = {
  name: string;
  description?: string;
  /** 显示在命令名后的参数提示（如 `"[file]"`）。 */
  /** Argument hint shown after the command name. */
  inputHint?: string;
};

/** 后端下发给输入框（Composer）渲染的当前会话配置（模型、模式、斜杠命令等）。 */
/** Backend-owned session settings the composer renders. */
export type SessionBackendOptions = {
  agentId: string;
  models: readonly BackendModelOption[];
  currentModelId?: string;
  currentEffortId?: string;
  modes: readonly BackendOption[];
  currentModeId?: string;
  /** 后端已确认 `currentModeId` 生效时为 true；切换尚未确认前为 false。 */
  /** True once the backend confirmed `currentModeId`; false while a switch is unconfirmed. */
  modeConfirmed: boolean;
  /** 后端是否处于自动审批模式（如 always-approve / yolo，工具调用不再弹窗询问）。 */
  /** Backend runs tools without asking (e.g. Grok always-approve / yolo). */
  autoApprove?: boolean;
  commands: readonly BackendSlashCommand[];
};

/**
 * 后端原生提供的权限选项类型（单次/永久允许或拒绝）。
 * piwin 只原样回传对应的 `optionId`，不会将其保存为 piwin 自身的持久化权限规则。
 */
/**
 * Permission choices offered by the backend itself. piwin passes the option
 * id back verbatim; it never maps these onto piwin remembered rules.
 */
export type BackendPermissionOptionKind =
  | 'allow_once'
  | 'allow_always'
  | 'reject_once'
  | 'reject_always';

/** 后端权限弹窗中的单个按钮项。 */
export type BackendPermissionOption = {
  /** 回传给后端的选项 ID。 */
  optionId: string;
  /** 展示给用户的按钮文字（如 `"Allow once"`）。 */
  label: string;
  /** 该选项对应的允许/拒绝类型（如 `'allow_once'`、`'reject_always'`）。 */
  kind: BackendPermissionOptionKind;
};

const BACKEND_PERMISSION_OPTION_KINDS: ReadonlySet<string> = new Set([
  'allow_once',
  'allow_always',
  'reject_once',
  'reject_always',
]);

/** 检查未知值是否为合法的后端权限选项类型（如 `'allow_once'`）。 */
export function isBackendPermissionOptionKind(
  value: unknown,
): value is BackendPermissionOptionKind {
  return typeof value === 'string' && BACKEND_PERMISSION_OPTION_KINDS.has(value);
}

/** 判断权限选项是否属于“允许”类（`allow_once` 或 `allow_always`）。 */
export function isAllowPermissionOptionKind(kind: BackendPermissionOptionKind): boolean {
  return kind === 'allow_once' || kind === 'allow_always';
}

const PI_SUPPORTED: SessionBackendOperationSupport = { supported: true };

/** 生成 Pi 会话的默认能力表：支持全部标准会话操作，具体功能仍由各自特性开关控制。 */
/** Pi sessions support every operation; per-feature gates stay where they are today. */
export function createPiSessionCapabilities(): SessionBackendCapabilities {
  const operations = {} as Record<SessionBackendOperation, SessionBackendOperationSupport>;
  for (const operation of SESSION_BACKEND_OPERATIONS) {
    operations[operation] = PI_SUPPORTED;
  }
  return { agentId: 'pi', operations };
}

/** 检查后端是否支持指定操作（如 `'images'`）；未传入能力表时默认视为支持（兼容 Pi 会话）。 */
export function isSessionOperationSupported(
  capabilities: SessionBackendCapabilities | undefined,
  operation: SessionBackendOperation,
): boolean {
  if (capabilities === undefined) {
    return true;
  }
  return capabilities.operations[operation].supported;
}

/** 获取指定操作不可用时的提示原因；若支持或未传入能力表，返回 `undefined`。 */
/** Reason text for an unsupported operation, or undefined when supported. */
export function sessionOperationUnsupportedReason(
  capabilities: SessionBackendCapabilities | undefined,
  operation: SessionBackendOperation,
): string | undefined {
  if (capabilities === undefined) {
    return undefined;
  }
  const support = capabilities.operations[operation];
  return support.supported ? undefined : support.reason;
}

/** 判断后端是否明确支持原生交互式 CLI；未声明时一律返回 false，不会默认为 Pi 开启。 */
/** Absent `nativeCli` is unsupported; never invent Pi native-CLI support. */
export function isNativeCliSupported(
  capabilities: SessionBackendCapabilities | undefined,
): boolean {
  return capabilities?.nativeCli?.supported === true;
}

/** 返回原生 CLI 不可用的提示原因；未声明时返回默认文案，支持时返回 `undefined`。 */
/** Reason when native CLI is absent or explicitly unsupported. */
export function nativeCliUnsupportedReason(
  capabilities: SessionBackendCapabilities | undefined,
): string | undefined {
  const support = capabilities?.nativeCli;
  if (support === undefined) {
    return 'Native CLI is not available for this backend.';
  }
  return support.supported ? undefined : support.reason;
}
