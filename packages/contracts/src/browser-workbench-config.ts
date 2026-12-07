/**
 * Host 浏览器工作台（Chromium）的启动、外部 CDP 连接、画面画质与快速决策器配置。
 * 挂载在 `PiwinConfig.browser` 下，供 `@piwin/host-runtime` 和 `@piwin/browser` 共用。
 */
/** Host browser workbench launch/connect options under `PiwinConfig.browser`. */

/** Host 启动托管 Chromium 或接入外部浏览器工作台的完整配置。 */
export type BrowserWorkbenchConfig = {
  /** 是否以无头模式启动 Chromium（默认 `true`）；设为 `false` 弹出窗口时，生命周期仍由 Host 管理。 */
  /** Default true. Headed Chromium is still Host-owned. */
  headless?: boolean;
  /**
   * 显式指定本地回环 CDP HTTP/WebSocket 地址（如 `'http://127.0.0.1:9222'`）。
   * 配置后 Host 只附着连接，断开时不会关闭该外部浏览器。
   */
  /**
   * Explicit loopback CDP HTTP/WebSocket endpoint (e.g. `http://127.0.0.1:9222`).
   * Host disconnects without closing the external browser.
   */
  cdpEndpoint?: string;
  /**
   * Chromium 用户数据目录（profile）；省略时默认使用 `{PIWIN_ROOT}/browser-profile`。
   * 两个 Host 进程不能共用同一目录（Chromium 会拒绝二次启动），因此本地开发或 E2E 测试的 Host 需单独指定目录。
   */
  /**
   * Chromium user-data dir. Omitted means `{PIWIN_ROOT}/browser-profile`.
   * Two Hosts must not share one profile — Chromium refuses the second launch —
   * so a dev/e2e Host on the same machine points here instead of fighting the
   * installed app for the default profile.
   */
  profileDir?: string;
  /**
   * 指定本机已安装的浏览器通道（如 `'chrome'`、`'msedge'`、`'chromium'`）；省略时使用 Host 自带 Chromium。
   */
  /**
   * Browser channel to use (e.g. 'chrome', 'msedge', 'chromium').
   * If omitted, uses Host-managed Chromium.
   */
  channel?: string;
  /**
   * Host 自动下载并运行的 Chromium 版本：`'chromium'`（完整版，反爬兼容性更好）或 `'headless-shell'`（精简版，约 190MB）。
   */
  /**
   * Chromium download/runtime variant: 'chromium' (full Chromium, anti-bot resilient)
   * or 'headless-shell' (minimal ~190MB).
   */
  variant?: 'chromium' | 'headless-shell';
  /**
   * Host 托管 Chromium 的设备像素比（默认 `2`，Retina/HiDPI 文字更清晰），支持 `1`、`2`、`3`。
   */
  /**
   * Host-owned Chromium raster scale factor. Default 2 (Retina / HiDPI crisp text).
   * Supports 1 (standard DPI), 2 (Retina 2x), 3 (HiDPI 3x).
   */
  deviceScaleFactor?: number;
  /** JPEG 录屏流压缩画质（1–100，默认 `90`）。 */
  /**
   * JPEG screencast quality (1-100). Default 90.
   */
  quality?: number;
  /**
   * 可选自定义 User-Agent；省略时按宿主机系统自动生成常见桌面 Chrome UA（去掉默认的 `HeadlessChrome` 标识）。
   */
  /**
   * Optional custom user-agent string. When omitted, a modern desktop Chrome
   * user-agent is generated based on host platform (replacing HeadlessChrome).
   */
  userAgent?: string;
  /** 透传给 Chromium 启动命令的额外参数（如 `['--disable-gpu']`）。 */
  /**
   * Additional command-line flags to pass to Chromium.
   */
  args?: string[];
  /** 需要从 Playwright 默认启动参数中剔除的项（如 `['--enable-automation']`），或传 `true` 忽略全部默认参数。 */
  /**
   * Default flags to ignore from Playwright's defaults (e.g. ['--enable-automation']).
   */
  ignoreDefaultArgs?: string[] | boolean;
  /**
   * 可选的本地快速决策服务配置（RLCD `/api/run-parallel`）。
   * 配好后 `browser_act` 工具可直接把操作意图解析为页面元素 ref，不必每次都回主模型；未配置时不注册该工具。
   */
  /**
   * Optional local "System One" decision engine (RLCD `/api/run-parallel`).
   * When set, the `browser_act` tool resolves an intent to a snapshot ref
   * without a main-model round trip. Absent = tool not registered.
   */
  fastDecider?: BrowserFastDeciderConfig;
};

/** 本地浏览器快速决策服务（Fast Decider）的连接地址、置信度阈值与超时配置。 */
export type BrowserFastDeciderConfig = {
  /** 本地回环 HTTP 服务地址（如 `'http://127.0.0.1:8000'`）。 */
  /** Loopback http base URL, e.g. `http://127.0.0.1:8000`. */
  url: string;
  /** 最低采纳置信度（默认 `0.7`）；低于该值时交回主模型决策。 */
  /** Below this probability the choice is handed back to the main model. Default 0.7. */
  minConfidence?: number;
  /** 单次决策 HTTP 请求超时毫秒数（默认 `3000`）。 */
  /** Per-decision HTTP timeout. Default 3000. */
  timeoutMs?: number;
};
