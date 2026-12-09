/**
 * Agent 可控浏览器工作台的跨端公共类型和常量（ADR 0020 / ADR 0057）。
 * 覆盖无障碍快照树、元素拾取附件、人机控制权切换、输入转发、视口同步、二进制画面帧封包、状态推送和工具失败恢复指引，供 Host、Desktop 与 CLI 共用。
 */
/** Agent-controllable browser session contracts (ADR 0020 §4). */
import type { MediaAttachmentRef } from '../host/host.js';

/** 页面无障碍快照（Accessibility Tree）中的单个节点，供 Agent 定位与操作交互元素。 */
export type BrowserSnapshotNode = {
  /** ARIA 角色（如 `'button'`、`'link'`、`'textbox'`）。 */
  role: string;
  /** 节点可访问名称。 */
  name?: string;
  /** 快照内稳定引用编号（如 `'e12'`），供 `browser_act` 等工具精准操作该元素。 */
  ref?: string;
  /** 标题或树节点的层级深度。 */
  level?: number;
  /** 复选框/开关类节点的勾选状态。 */
  checked?: boolean;
  /** 子节点列表。 */
  children: BrowserSnapshotNode[];
};

/** 用户在浏览器面板中拾取单个网页元素后的即时定位结果（含视口边界框）。 */
export type WebElementPickResult = {
  url: string;
  selector: string;
  ref?: string;
  text: string;
  html?: string;
  /** 元素在 CSS 视口坐标系中的边界矩形。 */
  boundingRect: { x: number; y: number; width: number; height: number };
  screenshotPath?: string;
};

/** 附着到对话提示词中的网页元素引用对象。 */
export type WebElementAttachmentRef = {
  id: string;
  kind: 'web-element';
  url: string;
  selector: string;
  ref?: string;
  text: string;
  html?: string;
  screenshotPath?: string;
};

/** 对话输入可附带的附件类型：本地媒体文件引用，或用户在浏览器中拾取的网页元素引用。 */
export type PromptAttachment = MediaAttachmentRef | WebElementAttachmentRef;

/** 当前谁在操作共享 Chromium 工作台（ADR 0057）：`idle` 空闲、`user` 人工接管、`agent` Agent 控制。 */
/** Who currently drives the shared Chromium workbench (ADR 0057). */
export type BrowserController = 'idle' | 'user' | 'agent';

/**
 * 从 Desktop 面板转发给 Host 页面的鼠标、键盘和文本输入事件。
 * 坐标统一使用 CSS 视口像素（与 `browser/frame` 的 `width`/`height` 同一坐标系）。
 */
/**
 * Pointer / key events forwarded from the desktop panel onto the Host page.
 * Coordinates are CSS viewport px (same space as `browser/frame` width/height).
 */
export type BrowserInputEvent =
  | {
      type: 'mouse';
      action: 'down' | 'up' | 'move' | 'wheel';
      x: number;
      y: number;
      button?: 'left' | 'middle' | 'right';
      clickCount?: number;
      deltaX?: number;
      deltaY?: number;
    }
  | { type: 'key'; action: 'down' | 'up'; key: string }
  | { type: 'insertText'; text: string };

/** 稳定错误码：当前由人工用户持有浏览器控制权，拒绝 Agent 操作。 */
/** Stable tool / session error when the human holds the workbench. */
export const BROWSER_USER_HAS_CONTROL = 'browser-user-has-control';

/** 稳定错误码：底层浏览器运行时进程已退出或断开。 */
export const BROWSER_RUNTIME_GONE = 'browser-runtime-gone';
/** 稳定错误码：当前环境浏览器能力不可用（未安装或启动失败）。 */
export const BROWSER_UNAVAILABLE = 'browser-unavailable';
/** 稳定错误码：命令携带的页面身份（generation/pageId/documentRevision）已过期。 */
export const BROWSER_STALE_TARGET = 'browser-stale-target';
/** 稳定错误码：浏览器页面动作执行失败（如元素不可交互或超时）。 */
export const BROWSER_ACTION_FAILED = 'browser-action-failed';
/** 稳定错误码：非当前视口主导窗口发起了 `follow` 模式下的尺寸变更请求。 */
/** A follow resize from a window that does not currently drive the viewport. */
export const BROWSER_VIEWPORT_OWNED = 'browser-viewport-owned';
/** 稳定错误码：进行中的浏览器操作被取消或被控制权切换打断。 */
export const BROWSER_OPERATION_INTERRUPTED = 'browser-operation-interrupted';
/** 稳定错误码：当前由 Agent 持有浏览器控制锁。 */
export const BROWSER_AGENT_HAS_CONTROL = 'browser-agent-has-control';

/** 浏览器工作台运行时的生命周期状态（如 `'stopped'` 未启动、`'ready'` 就绪、`'recovering'` 崩溃恢复中）。 */
export type BrowserLifecycle =
  | 'stopped'
  | 'starting'
  | 'installing'
  | 'ready'
  | 'recovering'
  | 'failed'
  | 'disposed';

/** 画面镜像推流模式：`off` 关闭、`streaming` 正常录屏推流、`degraded` 降级截屏模式。 */
export type BrowserMirrorMode = 'off' | 'streaming' | 'degraded';

/** 浏览器视口尺寸策略：固定尺寸、跟随主导面板、移动端预设或自定义尺寸。 */
export type BrowserViewportMode = 'fixed' | 'follow' | 'mobile' | 'custom';

/** 浏览器默认 CSS 视口宽度（px）。 */
export const BROWSER_DEFAULT_VIEWPORT_WIDTH = 1280;
/** 浏览器默认 CSS 视口高度（px）。 */
export const BROWSER_DEFAULT_VIEWPORT_HEIGHT = 800;

/** 标签页类型：普通页面（`page`）或弹出窗口（`popup`）。 */
export type BrowserPageKind = 'page' | 'popup';

/** 浏览器单个打开标签页的摘要信息。 */
export type BrowserTabInfo = {
  pageId: string;
  url: string;
  title: string;
  kind: BrowserPageKind;
  /** 是否为当前激活标签页。 */
  active: boolean;
};

/** 页面当前阻塞的原生 JavaScript 弹窗（alert/confirm/prompt/beforeunload）状态。 */
export type BrowserDialogInfo = {
  pageId: string;
  type: string;
  message: string;
  defaultValue?: string;
  /** 弹窗等待人工或 Agent 处理是否已超时。 */
  timedOut: boolean;
};

/** 最近一次调整 Host 浏览器 CSS 视口的发起方。 */
export type BrowserViewportSetBy = 'agent' | 'user' | 'host';

/** 浏览器当前视口配置及多窗口镜像时的主导租约归属。 */
export type BrowserViewportConfig = {
  mode: BrowserViewportMode;
  width: number;
  height: number;
  /** 最近修改 Host CSS 视口的发起方；旧版推送端可能省略。 */
  /** Who last changed the Host CSS viewport. Omitted by older emitters. */
  setBy?: BrowserViewportSetBy;
  /**
   * 仅 `follow` 模式有效：当前驱动视口尺寸的镜像租约 ID。
   * 多窗口同时镜像同一 Host 浏览器时，仅最近聚焦的单个租约驱动尺寸，其余窗口按比例缩放展示；租约释放时清空。
   */
  /**
   * `follow` only: the mirror lease whose panel the viewport tracks. With
   * several windows mirroring one Host browser, exactly one drives the size —
   * the one the user last focused — and the others show that page scaled.
   * Cleared when that lease is released.
   */
  followLeaseId?: string;
};

/**
 * Desktop/Host 命令指向的页面身份三元组（`generation` + `pageId` + `documentRevision`）。
 * 若与当前活跃页面不一致，Host 直接返回 `browser-stale-target` 而不执行操作，避免点错已跳转的新页面。
 */
/**
 * Identity of the page a Desktop/Host command targets (spec §5.1). A mismatch
 * against the live page returns `browser-stale-target` without dispatching.
 */
export type BrowserTargetIdentity = {
  generation: number;
  pageId: string;
  documentRevision: number;
};

/** `browser/capture` 截图响应：仅返回 Host 媒体引用 ID，绝不在响应体内内联 base64。 */
/** `browser/capture` result: Host media id, never base64 in the response. */
export type BrowserCaptureResponse = {
  attachment: MediaAttachmentRef;
  target: BrowserTargetIdentity;
  width: number;
  height: number;
};

/**
 * 实时画面帧的数据形式：本地 sidecar 可直接发 `inline` data URL，远端 Host 转为 `binary` 走独立二进制通道；通道不可用或客户端过旧时返回 `unavailable`。
 */
/**
 * Live frame payload (spec §4.1.2). Local sidecar emits `inline`; a remote Host
 * converts it to `binary` before projection and carries the JPEG out of band.
 */
export type BrowserFramePayload =
  | { kind: 'inline'; dataUrl: string }
  | { kind: 'binary' }
  | { kind: 'unavailable'; reason: 'client-update-required' | 'frame-channel-unavailable' };

/** 浏览器画面帧的生产来源：`screencast`（CDP 连续录屏）或 `screenshot-fallback`（定时截图降级）。 */
export const BROWSER_FRAME_PRODUCERS = ['screencast', 'screenshot-fallback'] as const;
/** 浏览器画面帧的生产来源（`'screencast' | 'screenshot-fallback'`）。 */
export type BrowserFrameProducer = (typeof BROWSER_FRAME_PRODUCERS)[number];

/**
 * 二进制浏览器帧封包魔数（ASCII `'PBF1'`）。
 * 封包格式为自描述结构（魔数 + 版本 + 头部长度 + UTF-8 JSON 头 + 原始 JPEG），便于解码端安全拒收畸形帧而不断链。
 */
/**
 * Binary browser-frame envelope (spec §4.1.2): magic + version, header length,
 * UTF-8 JSON header, raw JPEG. Version 1 keeps the header self-describing so a
 * decoder can reject a mismatched or malformed frame without closing the link.
 */
export const BROWSER_FRAME_BINARY_MAGIC = 0x50_42_46_31; // 'PBF1'
/** 二进制浏览器帧封包协议版本号。 */
export const BROWSER_FRAME_BINARY_VERSION = 1;
/** 二进制浏览器帧默认图像 MIME 类型。 */
export const BROWSER_FRAME_BINARY_MIME = 'image/jpeg';
/** 二进制帧前缀固定字节长度（魔数 + 版本/头长等头部定长字段，共 8 字节）。 */
export const BROWSER_FRAME_HEADER_MAGIC_BYTES = 8;
/** 二进制帧 UTF-8 JSON 头部最大允许字节数（4 KiB）。 */
export const BROWSER_FRAME_MAX_HEADER_BYTES = 4 * 1024;
/** 二进制帧独立接收字节上限（12 MiB），与通用 JSON 线协议上限解耦。 */
/** Independent receive ceiling — never the generic JSON wire limit (spec §4.1.2). */
export const MAX_BROWSER_FRAME_BINARY_BYTES = 12 * 1024 * 1024;
/** 单帧解码允许的最大像素数上限（1600 万像素），防御超大分辨率图像导致内存尖峰。 */
/** Bounded decode ceiling for a received frame. */
export const MAX_BROWSER_FRAME_DECODE_PIXELS = 16_000_000;
/** 收到帧元数据后等待对应二进制图片数据的超时时间（2 秒）。 */
/** Metadata arrived but its payload did not (spec §4.1.2). */
export const BROWSER_FRAME_PAYLOAD_TIMEOUT_MS = 2_000;
/** 原生资源路由返回错误原因时使用的 HTTP 响应头名，用于驱动面板展示重试占位而非裂图。 */
/** Why the panel shows a retry placeholder instead of a broken image. */
export const BROWSER_FRAME_ERROR_HEADER = 'piwin-browser-frame-error';

/** 帧展示元信息；在原生拉取模式下直接随二进制帧头携带，避免额外事件配对。 */
/** Native pull packets carry presentation data without a separate event pairing. */
export type BrowserFramePresentation = {
  ts: number;
  sourceDpr: number;
  quality: number;
  producer: BrowserFrameProducer;
};

/** 二进制浏览器帧封包中的 UTF-8 JSON 元数据头部结构。 */
export type BrowserFrameBinaryHeader = {
  /** 拥有该画面的会话 ID；仅遗留客户端可能省略。 */
  /** Conversation owning these pixels. Omitted only by legacy clients. */
  sessionId?: string;
  version: number;
  frameId: string;
  generation: number;
  pageId: string;
  documentRevision: number;
  /** CSS 视口逻辑宽度（px），与输入转发及元素拾取共坐标系。 */
  /** CSS viewport px — the coordinate space of input and pick. */
  width: number;
  height: number;
  /** 实际 JPEG 位图物理像素尺寸，解码像素预算按此校验。 */
  /** Real JPEG bitmap px; the decode budget is checked against these. */
  encodedWidth: number;
  encodedHeight: number;
  byteLength: number;
  mime: string;
  /** 旧版远端流可选；原生拉取投递模式下必填。 */
  /** Optional on the legacy remote stream; required by native pull delivery. */
  presentation?: BrowserFramePresentation;
};

/**
 * Host 推送的 `browser/frame` 事件。
 * 显式区分 CSS 视口尺寸（`width`/`height`）与真实 JPEG 位图尺寸（`encodedWidth`/`encodedHeight`），避免前端反推 DPR 出错。
 */
/**
 * `browser/frame` push. `width`/`height` are the CSS viewport; `encodedWidth`/
 * `encodedHeight` are the real JPEG bitmap, so density is never inferred from
 * the requested capture size.
 */
export type BrowserFramePush = {
  sessionId?: string;
  type: 'browser/frame';
  ts: number;
  frameId: string;
  width: number;
  height: number;
  encodedWidth: number;
  encodedHeight: number;
  sourceDpr: number;
  quality: number;
  producer: BrowserFrameProducer;
  byteLength: number;
  generation: number;
  pageId: string;
  documentRevision: number;
  payload: BrowserFramePayload;
};

/** 浏览器运行时最近一次失败的结构化错误摘要。 */
export type BrowserRuntimeFailure = {
  code: string;
  reason?: string;
};

/**
 * Host 规范化后的浏览器运行时健康与连接快照（控制权归属由独立的 `browser/controller` 事件维护）。
 */
/**
 * Host-normalized browser runtime snapshot (completeness plan §4.1).
 * Control ownership stays on `browser/controller`; this is connection health.
 */
export type BrowserRuntimeState = {
  lifecycle: BrowserLifecycle;
  mirror: BrowserMirrorMode;
  generation: number;
  viewport: BrowserViewportConfig;
  recoveryCount: number;
  pageId?: string;
  documentRevision?: number;
  controllerRevision?: number;
  lastFailure?: BrowserRuntimeFailure;
};

/** 浏览器工具在中断或异常时的执行结果确定性：`not-started` 未产生副作用，`unknown` 状态未知需复查。 */
export type BrowserToolOutcome = 'not-started' | 'unknown';
/** 浏览器运行时自动恢复尝试的状态结果。 */
export type BrowserRecoveryStatus = 'none' | 'recovered' | 'failed';

/**
 * Host 推送的 `browser/state` 状态变更事件；保留 `url`/`title` 兼容既有面板，生命周期字段可选以兼容旧版服务端。
 */
/**
 * `browser/state` payload. `url`/`title` remain for existing panels.
 * Lifecycle fields are optional so older emitters stay valid.
 */
export type BrowserStatePush = {
  sessionId?: string;
  type: 'browser/state';
  /** Reopened after runtime loss/suspension; arbitrary in-page state was not restored. */
  pageStateLost?: boolean;
  ts: number;
  url?: string;
  title?: string;
  lifecycle?: BrowserLifecycle;
  mirror?: BrowserMirrorMode;
  generation?: number;
  pageId?: string;
  documentRevision?: number;
  controllerRevision?: number;
  viewport?: BrowserViewportConfig;
  recoveryCount?: number;
  tabs?: BrowserTabInfo[];
  pendingDialog?: BrowserDialogInfo | null;
};

/** Host 推送的 `browser/controller` 控制权变更事件，同步当前由用户还是 Agent 持有工作台控制权。 */
export type BrowserControllerPush = {
  sessionId?: string;
  type: 'browser/controller';
  owner: BrowserController;
  ts: number;
  /** 当某个 Run 已请求 Agent 控制锁且尚未释放时为 `true`。 */
  /** True while a run acquired agent control and has not released it. */
  agentWantsLock?: boolean;
  reason?: string;
};

/** 浏览器工具失败后返回给模型的恢复建议（spec §6.4，如 `'snapshot-and-retarget'` 重新快照再定位）。 */
/** Stable guidance for the model after a browser tool failure (spec §6.4). */
export type BrowserRecoveryAction =
  | 'wait-for-user-handoff'
  | 'wait-for-agent-or-take-over'
  | 'snapshot-and-retarget'
  | 'snapshot-or-dismiss-overlay'
  | 'retry-once-after-recovery'
  | 'report-browser-unavailable'
  | 'inspect-current-state';

/** 根据当前生命周期和控制权算出的下一步行动建议（spec §5.2，如 `'wait-for-recovery'` 等待恢复）。 */
/** Model-facing next step derived from lifecycle + control ownership (spec §5.2). */
export type BrowserToolNextAction =
  | 'continue'
  | 'read-only-or-wait-for-user'
  | 'wait-for-recovery'
  | 'restart'
  | 'navigate-or-observe-will-start';

/** 附着在浏览器工具成功返回结果上的轻量级页面身份快照（spec §6.3）。 */
/** Lightweight page identity attached to browser tool successes (spec §6.3). */
export type BrowserToolPageState = {
  url: string;
  title?: string;
  generation: number;
  pageId?: string;
  documentRevision?: number;
  pendingDialog: boolean;
};

/**
 * 截图证据状态，准确向模型汇报截图像素是否真正送达：
 * - `delivered`：原生图片已直接送达多模态模型
 * - `delegated`：已委派视觉模型生成文本描述
 * - `unavailable`：图片未能送达及失败原因
 */
/** Whether the model actually received pixels for a screenshot (spec §7). */
export type BrowserScreenshotEvidence =
  | { status: 'delivered'; mediaId: string }
  | { status: 'delegated'; mediaId: string; description: string; model: string }
  | { status: 'unavailable'; mediaId?: string; reason: string };

/** `browser_scroll` 工具默认单次滚动距离（CSS px）。 */
/** `browser_scroll` amount bounds in CSS px (spec §6.3). */
export const BROWSER_SCROLL_DEFAULT_AMOUNT_PX = 400;
/** `browser_scroll` 工具允许的最大单次滚动距离（CSS px）。 */
export const BROWSER_SCROLL_MAX_AMOUNT_PX = 2000;

/** 拾取网页元素时允许注入模型的纯文本最大字节数（2 KiB）。 */
/** Model-facing byte caps for picked web-element payloads. */
export const MAX_WEB_ELEMENT_TEXT_BYTES = 2 * 1024; // ~2 KB
/** 拾取网页元素时允许注入模型的 HTML 片段最大字节数（8 KiB）。 */
export const MAX_WEB_ELEMENT_HTML_BYTES = 8 * 1024; // ~8 KB
/** 工作台输入法（IME）或粘贴触发 `insertText` 事件的单次字节上限（8 KiB）。 */
/** Workbench IME / paste insertText budget (Desktop + Host dispatch). */
export const MAX_BROWSER_INSERT_TEXT_BYTES = 8 * 1024;

const TRUNCATION_MARKER = '…';

/** Truncate to a UTF-8 byte budget without splitting a multi-byte character. */
function truncateToBytes(value: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  if (encoder.encode(value).byteLength <= maxBytes) {
    return value;
  }
  let low = 0;
  let high = value.length;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (encoder.encode(value.slice(0, mid)).byteLength <= maxBytes) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return `${value.slice(0, low)}${TRUNCATION_MARKER}`;
}

/**
 * 将用户拾取的网页元素转成纯文本模型可读的注入片段（绝不内联 base64）。
 * 对 `text` 和可选 `html` 按 UTF-8 字节上限安全截断（不会把多字节中文字符截断成乱码），存在截图时附带文件路径。
 */
/**
 * Renders a picked web element for a text-only model (no base64 dump).
 * The `html:` and `screenshot path:` lines are optional, present only when set.
 */
export function formatTextModelWebElementInjection(ref: WebElementAttachmentRef): string {
  const parts = [
    '[attached web element]',
    `url: ${ref.url}`,
    `selector: ${ref.selector}`,
    `text: ${truncateToBytes(ref.text, MAX_WEB_ELEMENT_TEXT_BYTES)}`,
  ];
  if (ref.html !== undefined) {
    parts.push(`html: ${truncateToBytes(ref.html, MAX_WEB_ELEMENT_HTML_BYTES)}`);
  }
  if (ref.screenshotPath !== undefined) {
    parts.push(`screenshot path: ${ref.screenshotPath}`);
  }
  return parts.join('\n');
}
