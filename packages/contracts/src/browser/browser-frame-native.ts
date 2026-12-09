/**
 * 本地 Desktop 原生拉取式浏览器画面帧的传输类型定义。
 * 为避免高频 JPEG 帧走 JSON/IPC 造成卡顿，UI 先打开原生流拿到本地资源基址，收到轻量就绪通知后再按 `deliveryId` 拉取二进制画面包，并回报接收结果。
 */

/** 本地 Desktop 原生浏览器帧传输协议的版本号（当前为 `1`）。 */
/** Local Desktop pull transport for bounded browser-frame delivery. */
export const BROWSER_FRAME_NATIVE_STREAM_VERSION = 1 as const;

/**
 * UI 打开原生帧流后的握手返回结果。
 * 调用顺序：UI 必须先开流拿到 `streamId`，再去请求 Host 启动浏览器画面租约（picture lease）。
 */
/** The UI opens a stream before asking the Host to start its picture lease. */
export type BrowserFrameNativeStreamOpenResult = {
  /** 协议版本号，固定为 {@link BROWSER_FRAME_NATIVE_STREAM_VERSION}（`1`）。 */
  version: typeof BROWSER_FRAME_NATIVE_STREAM_VERSION;
  /** 本次原生帧流的唯一 ID。 */
  streamId: string;
  /** 前端拼接 `deliveryId` 拉取二进制帧数据的本地协议基址（如 `'piwin-frame://localhost/stream-1'`）。 */
  resourceUrlBase: string;
  /** 单帧数据包允许的最大字节数上限。 */
  maxPacketBytes: number;
};

/**
 * 新画面帧已就绪的轻量通知；事件本身不含图片字节，前端拿到 `deliveryId` 后再去原生资源路由拉取。
 */
/** A small event; image bytes are fetched from the native resource route. */
export type BrowserFrameNativeResourceReady = {
  /** 所属原生帧流标识。 */
  streamId: string;
  /** 递增的投递序号（如 `1, 2, 3...`），用于拼接拉取路径并去重保序。 */
  deliveryId: number;
};

/**
 * 前端拉取完单帧后回报的接收状态：
 * - `received`：已成功拉取并显示
 * - `failed`：拉取或解码失败并暂停当前流，需要重新申请新租约才能恢复
 */
/** `failed` pauses the stream; reopening it is an explicit new lease. */
export type BrowserFrameNativeDeliveryStatus = 'received' | 'failed';
