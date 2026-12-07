/**
 * Host 托管浏览器实例的常驻状态与空闲挂起（idle suspension）判断类型。
 * 把“什么时候允许回收空闲浏览器进程”的保护规则和画面推流租约拆开管理，确保在用户操作、文件下载或弹窗未处理时不会误关浏览器。
 */

/**
 * 阻止浏览器实例被空闲挂起的保护原因（独立于画面推流租约）：
 * - `visible`：桌面端浏览器面板正处于可见状态
 * - `busy`：正在执行页面跳转或浏览器工具操作
 * - `agent`：Agent 持有浏览器控制锁
 * - `dialog`：页面存在未处理的原生弹窗（如 `alert`/`confirm`）
 * - `download`：存在进行中的文件下载
 * - `interaction`：用户刚操作过页面
 * - `external`：连接的是外部 CDP 浏览器，不由 Host 托管生命周期
 * - `restoring`：正在崩溃恢复或重建实例
 * - `page-state`：页面存在不应丢失的临时状态（如未提交表单）
 */
/** Runtime protection is separate from the picture-delivery lease lifecycle. */
export type BrowserResidencyProtection =
  | 'visible' | 'busy' | 'agent' | 'dialog' | 'download' | 'interaction'
  | 'external' | 'restoring' | 'page-state';

/** 当前浏览器运行时的常驻状态以及是否可被空闲回收的快照。 */
export type BrowserResidencySnapshot = {
  /** 底层 Chromium 进程当前是否常驻在内存中。 */
  resident: boolean;
  /** 最近一次被用户或 Agent 使用的时间戳（毫秒）。 */
  lastUsedAtMs: number;
  /** 当前是否满足空闲挂起条件（正在运行且没有任何保护原因）。 */
  eligible: boolean;
  /** 不可挂起时，记录具体的保护原因（如 `'download'`、`'visible'`）。 */
  protection?: BrowserResidencyProtection;
};

/** 尝试执行空闲挂起后的返回结果。 */
export type BrowserIdleSuspensionResult = {
  /** 是否已成功挂起并释放浏览器常驻实例。 */
  suspended: boolean;
  /** 未挂起时的跳过原因：命中某项保护（如 `'busy'`）、本来就没在运行（`'not-resident'`）或刚使用过尚未达到空闲时间（`'recently-used'`）。 */
  reason?: BrowserResidencyProtection | 'not-resident' | 'recently-used';
};
