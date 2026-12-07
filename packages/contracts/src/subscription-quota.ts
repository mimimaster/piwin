/**
 * 订阅账号配额与限流展示结构。
 * 将各厂商不同的限额模型（如 Codex 的 5 小时/周度窗口与主动重置、Grok 的能力分桶、多模型配额组）
 * 统一整理为窗口、分组与命令/推送格式，供 Host 采集及 Desktop/CLI 渲染。
 *
 * Subscription Account Quota contracts.
 * Normalizes heterogeneous provider rate limit and subscription quota models
 * (Codex 5h/weekly/active resets, Grok capability breakdown, multi-model groups).
 */

/** 配额条的计量方式：已用比例（`used`）、剩余比例（`remaining`）、金额消耗（`currency`）或暂不可用（`disabled`）。 */
export type QuotaWindowType = 'used' | 'remaining' | 'currency' | 'disabled';

/** 配额状态配色（由 Host 按剩余量或告警阈值计算，如 `mint` 充裕、`amber` 偏紧、`coral` 接近耗尽）。 */
export type QuotaColorTone = 'mint' | 'amber' | 'coral' | 'neutral';

/** 单个配额时间窗口或能力维度的展示项（如“5 小时窗口：已用 65%，2 小时后重置”）。 */
export type QuotaWindow = {
  id?: string | undefined;
  label: string;
  type: QuotaWindowType;
  percentage?: number | undefined;
  valueText?: string | undefined;
  resetTimeText?: string | undefined;
  colorTone?: QuotaColorTone | undefined;
  subDetails?: string | undefined;
};

/** 配额分组（如按模型系列或能力大类把多个 {@link QuotaWindow} 归到一起展示）。 */
export type QuotaGroup = {
  id?: string | undefined;
  title?: string | undefined;
  description?: string | undefined;
  windows: QuotaWindow[];
};

/** 单个可用的主动重置（Active Reset）次数槽位（含序号、标签与过期时间文本）。 */
export type ActiveResetSlot = {
  index: number;
  label: string;
  expiresText: string;
};

/** 账号当前可用的主动重置次数与槽位列表（如 Codex 允许手动重置限额窗口的场景）。 */
export type ActiveResetsInfo = {
  count: number;
  slots: ActiveResetSlot[];
  canTriggerReset?: boolean | undefined;
};

/** 按量付费（Pay-As-You-Go / Extra Usage）溢出用量信息（如已消耗金额与账单重置时间）。 */
export type PaygQuotaInfo = {
  enabled: boolean;
  usedText: string;
  resetText?: string | undefined;
};

/** 单个订阅账号整理后的完整配额快照（含套餐名、续费信息、各配额组及按量溢出情况）。 */
export type SubscriptionAccountQuota = {
  providerId: string;
  accountEmailOrId?: string | undefined;
  planType?: string | undefined;
  renewalInfo?: string | undefined;
  activeResets?: ActiveResetsInfo | undefined;
  groups: QuotaGroup[];
  payg?: PaygQuotaInfo | undefined;
  lastUpdated: string;
  error?: string | undefined;
};

/** `auth/quota` 命令参数；传 `forceRefresh: true` 时跳过 Host 缓存直接向远端刷新。 */
export type AuthQuotaInput = {
  providerId: string;
  forceRefresh?: boolean | undefined;
};

/** `auth/quota` 命令返回数据。 */
export type AuthQuotaData = {
  quota: SubscriptionAccountQuota;
};

/** `auth/reset-quota` 命令参数：对支持主动重置的订阅方（如 Codex）触发一次配额重置。 */
export type AuthResetQuotaInput = {
  providerId: string;
};

/** `auth/reset-quota` 命令返回结果及重置后的最新配额快照（如有）。 */
export type AuthResetQuotaData = {
  ok: boolean;
  quota?: SubscriptionAccountQuota | undefined;
  message?: string | undefined;
};

/** 订阅配额查询与主动重置命令。 */
export type AuthQuotaCommand =
  | { id?: string | undefined; type: 'auth/quota'; input: AuthQuotaInput }
  | { id?: string | undefined; type: 'auth/reset-quota'; input: AuthResetQuotaInput };

/** Host 主动推送给客户端的配额更新事件。 */
export type AuthQuotaPush =
  | { type: 'auth/quota-updated'; quota: SubscriptionAccountQuota };
