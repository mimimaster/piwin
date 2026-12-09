/**
 * @module extension-ui
 * Pi 扩展交互对话框与界面状态更新的类型定义（ADR 0080）。
 * 覆盖 `confirm` / `select` / `input` 阻塞式对话框请求响应，以及非阻塞的通知、状态栏、小组件与运行中文案推送。
 */
/** Wire-neutral types for Pi extension dialogs and surface updates (ADR 0080). */

/** 扩展可发起的阻塞式对话框类型（确认框 `confirm`、下拉选择 `select`、文本输入 `input`）。 */
export type ExtensionUiKind = 'confirm' | 'select' | 'input';

/** 扩展向桌面端或 CLI 发起的单次对话框请求数据（含标题、提示文案、可选项或输入框占位符）。 */
export type ExtensionUiRequest = {
  requestId: string;
  kind: ExtensionUiKind;
  title: string;
  message?: string;
  options?: string[];
  placeholder?: string;
};

/** 前端回传给扩展的对话框应答结果（与 {@link ExtensionUiKind} 一一对应，如确认布尔值或选中项）。 */
export type ExtensionUiResponse =
  | { kind: 'confirm'; confirmed: boolean }
  | { kind: 'select'; value?: string; cancelled?: boolean }
  | { kind: 'input'; value?: string; cancelled?: boolean };

/** Host 处理完扩展对话框应答后返回给客户端的确认回执。 */
/** Transport-neutral acknowledgement returned by the Host IPC resolver. */
export type ExtensionUiResolveData = {
  requestId: string;
  ok: boolean;
};

/** 扩展通知消息的级别（`info` 提示、`warning` 警告、`error` 错误）。 */
export type ExtensionUiNoticeLevel = 'info' | 'warning' | 'error';

/** Pi `setWidget` 小组件相对输入框的显示位置（`aboveEditor` 上方或 `belowEditor` 下方）。 */
/** Pi `setWidget` placement relative to the composer. */
export type ExtensionUiWidgetPlacement = 'aboveEditor' | 'belowEditor';

/**
 * 扩展发出的非阻塞界面更新指令（ADR 0080，如弹窗通知、更新状态栏文字或运行中提示）。
 * `text`、`lines` 或 `message` 为 `undefined` 时清除对应键位的内容。
 */
/**
 * Fire-and-forget Pi surface calls (ADR 0080). `undefined` text/lines clear
 * the keyed item, mirroring Pi's `setStatus(key, undefined)`.
 */
export type ExtensionUiSurfaceUpdate =
  | { kind: 'notify'; message: string; level: ExtensionUiNoticeLevel }
  | { kind: 'status'; key: string; text?: string }
  | { kind: 'widget'; key: string; lines?: string[]; placement: ExtensionUiWidgetPlacement }
  | { kind: 'working-message'; message?: string };

/** 扩展注册的单条状态栏文字（按键名 `key` 更新或清除）。 */
export type ExtensionUiStatusItem = { key: string; text: string };

/** 扩展注册的单个多行文本小组件及其在输入框上方/下方的位置。 */
export type ExtensionUiWidgetItem = {
  key: string;
  lines: string[];
  placement: ExtensionUiWidgetPlacement;
};

/** Host 维护的单会话扩展界面状态快照（含全部状态栏项、小组件与运行中提示），变更时整包推送给订阅端。 */
/** Host-owned surface state of one product session; pushed whole on change. */
export type ExtensionUiSurfaceSnapshot = {
  sessionId: string;
  statuses: ExtensionUiStatusItem[];
  widgets: ExtensionUiWidgetItem[];
  workingMessage?: string;
};

/** 代理后端进程内用于发起扩展对话框请求与推送界面状态更新的端口接口。 */
/** In-process port used by an agent backend to request extension UI. */
export interface ExtensionUiPort {
  request(input: ExtensionUiRequest, signal: AbortSignal): Promise<ExtensionUiResponse>;
  /** Surface updates (status, widget, notice). Never blocks the extension. */
  publish?(update: ExtensionUiSurfaceUpdate): void;
}
