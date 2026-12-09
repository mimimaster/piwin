/**
 * piwin Live 实时语音通话的 Host/客户端公共类型（ADR 0065）。
 *
 * 涵盖传输方式、通话阶段、设置项定义、发起设备（Owner）专属连接材料，以及状态/事件推送结构；
 * 广播给所有客户端的公共状态中严禁携带上游 URL、JWT、SDP 或鉴权令牌。
 */
/**
 * piwin Live — public Host/Desktop types (ADR 0065 + 2026-08-29 provider adapter).
 * No upstream URLs, JWT, SDP, tokens, or raw vendor event shapes on status/push.
 */

/** 实时语音底层传输方式：`webrtc-sdp`（WebRTC 协商）或 `pcm-websocket`（PCM 音频 WebSocket 流）。 */
export type LiveMediaKind = 'webrtc-sdp' | 'pcm-websocket';

/** 支持的实时语音媒体驱动（如 `codex-webrtc-v1`、`gemini-live-v1beta`、`openai-realtime-ws-v1`）。 */
export type LiveMediaDriverId = 'codex-webrtc-v1' | 'gemini-live-v1beta' | 'openai-realtime-ws-v1';

/** 所有受支持的实时语音媒体驱动 ID 列表。 */
export const LIVE_MEDIA_DRIVER_IDS = [
  'codex-webrtc-v1',
  'gemini-live-v1beta',
  'openai-realtime-ws-v1',
] as const;

export type LiveProviderId = string;

/** 实时语音通话阶段：`starting` 启动中、`active` 通话中、`reconnecting` 重连中、`ending` 挂断中、`ended` 已结束、`failed` 失败。 */
export type LiveCallPhase = 'starting' | 'active' | 'reconnecting' | 'ending' | 'ended' | 'failed';

/** 实时通话中的瞬时交互状态（如 `listening` 倾听中、`user-speaking` 用户说话中、`agent-working` 智能体执行任务中）。 */
export type LiveCallActivity =
  | 'listening'
  | 'user-speaking'
  | 'assistant-speaking'
  | 'muted'
  | 'agent-working'
  | 'waiting-for-permission';

/** 实时语音通话失败或被拒时的统一错误码（如 `live-microphone-denied` 麦克风被拒、`live-call-busy` 已有通话进行中）。 */
export type LiveCallErrorCode =
  | 'live-disabled'
  | 'live-provider-auth'
  | 'live-provider-unavailable'
  | 'live-microphone-denied'
  | 'live-media-unsupported'
  | 'live-call-busy'
  | 'live-session-unavailable'
  | 'live-provider-access-denied'
  | 'live-provider-rejected'
  | 'live-start-throttled'
  | 'live-protocol-failed'
  | 'live-owner-disconnected'
  | 'live-delegation-duplicate'
  | 'live-delegation-rejected'
  | 'live-conflict'
  | 'live-not-owner';

export const LIVE_CALL_ERROR_CODES = [
  'live-disabled',
  'live-provider-auth',
  'live-provider-unavailable',
  'live-microphone-denied',
  'live-media-unsupported',
  'live-call-busy',
  'live-session-unavailable',
  'live-provider-access-denied',
  'live-provider-rejected',
  'live-start-throttled',
  'live-protocol-failed',
  'live-owner-disconnected',
  'live-delegation-duplicate',
  'live-delegation-rejected',
  'live-conflict',
  'live-not-owner',
] as const satisfies readonly LiveCallErrorCode[];

/** 发起实时通话前缺失的前置条件（如 `provider-auth` 未登录/缺密钥、`microphone` 无麦克风权限）。 */
export type LiveReadyMissing =
  | 'provider-auth'
  | 'microphone'
  | 'media-unsupported'
  | 'session'
  | 'call-busy'
  | 'provider-unavailable'
  | 'invalid-settings';

export type LiveProviderAuthView =
  | { kind: 'subscription-oauth'; providerId: string; ready: boolean }
  | { kind: 'api-key'; providerId: string; keyConfigured: boolean };

export type LiveSettingOption = { value: string; label: string };

export type LiveSettingField = {
  key: string;
  control: 'select';
  label: string;
  description?: string;
  required: boolean;
  defaultValue: string;
  options: LiveSettingOption[];
};

/** 单个实时语音服务商的信息，包含传输驱动、当前鉴权状态和可配置表单项。 */
export type LiveProviderDescriptor = {
  providerId: LiveProviderId;
  title: string;
  mediaKind: LiveMediaKind;
  mediaDriverId: LiveMediaDriverId;
  auth: LiveProviderAuthView;
  settings: LiveSettingField[];
};

/** 返回给客户端的实时语音设置视图，附带并发版本号 `revision` 防旧提交覆盖。 */
export type LiveSettingsView = {
  revision: number;
  selectedProviderId: LiveProviderId;
  providers: LiveProviderDescriptor[];
};

export type LiveApplySettingsInput = {
  expectedRevision: number;
  providerId: string;
  values: Readonly<Record<string, string>>;
};

export type LiveSetProviderKeyInput = {
  providerId: string;
  operation: 'set' | 'clear';
  key?: string;
};

export type LiveStatusInput = {
  sessionId?: string;
  capabilities: {
    microphone: boolean;
    mediaDriverIds: LiveMediaDriverId[];
  };
};

/** 广播给所有客户端的脱敏通话状态（不含密钥、SDP 或上游地址）。 */
export type LiveCallView = {
  callId: string;
  revision: number;
  phase: LiveCallPhase;
  activity?: LiveCallActivity;
  boundSessionId: string;
  boundSessionLabel: string;
  ownerDeviceId: string;
  providerId: string;
  mediaDriverId: LiveMediaDriverId;
  voiceModelId: string;
  startedAt: string;
  endedAt?: string;
  errorCode?: LiveCallErrorCode;
};

export type LiveStatusData = {
  ready: boolean;
  selectedProviderId: string;
  settingsRevision: number;
  mediaKind?: LiveMediaKind;
  mediaDriverId?: LiveMediaDriverId;
  missing: LiveReadyMissing[];
  call: LiveCallView | null;
};

export type LiveClientBootstrapInput =
  | { mediaDriverId: 'codex-webrtc-v1'; offerSdp: string }
  | { mediaDriverId: 'gemini-live-v1beta' }
  | { mediaDriverId: 'openai-realtime-ws-v1' };

export type LiveStartInput = {
  sessionId: string;
  providerId: string;
  settingsRevision: number;
  idempotencyKey: string;
  bootstrap: LiveClientBootstrapInput;
};

export type LiveRebindInput = {
  sessionId: string;
  callId: string;
  expectedRevision?: number;
};

export type LiveGeminiThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

/** 仅下发给通话发起设备（Owner）的媒体连接引导材料（如 WebRTC `answerSdp`、临时 token），观察者设备不可见。 */
export type LiveOwnerBootstrap =
  | { mediaDriverId: 'codex-webrtc-v1'; answerSdp: string }
  | {
      mediaDriverId: 'gemini-live-v1beta';
      endpoint: string;
      ephemeralToken: string;
      inputSampleRateHz: 16_000;
      outputSampleRateHz: 24_000;
      modelId: string;
      voice: string;
      thinkingLevel: LiveGeminiThinkingLevel;
    }
  | {
      mediaDriverId: 'openai-realtime-ws-v1';
      /** `wss://…/v1/realtime?model=…` — Host-derived from the model provider baseUrl. */
      endpoint: string;
      /**
       * Short-lived connect material for the current owner shell (Desktop or
       * authenticated paired Mobile). Gateways without
       * `/realtime/client_secrets` may pass the provider API key; observers
       * never receive this bootstrap.
       */
      bearerToken: string;
      inputSampleRateHz: 24_000;
      outputSampleRateHz: 24_000;
      modelId: string;
      voice: string;
      /**
       * Rendered bound-session continuity summary. Owner bootstrap only;
       * observers never receive this field.
       */
      startupContext?: string;
    };

export type LiveStartData = {
  call: LiveCallView;
  bootstrap: LiveOwnerBootstrap;
};

export type LiveMediaStateInput = {
  callId: string;
  expectedRevision: number;
  state: 'active' | 'reconnecting' | 'failed';
};

export type LiveSetMutedInput = {
  callId: string;
  expectedRevision: number;
  muted: boolean;
};

export type LiveEndInput = {
  callId?: string;
  expectedRevision?: number;
  reason: 'user' | 'error' | 'settings' | 'logout' | 'host';
};

/** Owner 设备上报给 Host 的实时事件（如语音委派任务 `delegation`、说话状态变化 `activity`、媒体断连 `media-closed`）。 */
export type LiveOwnerEvent =
  | { type: 'delegation'; providerDelegationId: string; instruction: string }
  | { type: 'activity'; activity: 'listening' | 'user-speaking' | 'assistant-speaking' }
  | { type: 'media-active' }
  | { type: 'media-reconnecting' }
  | { type: 'media-failed'; mappedCode?: LiveCallErrorCode }
  | { type: 'media-closed' };

export type LiveReportEventInput = {
  callId: string;
  expectedRevision: number;
  event: LiveOwnerEvent;
};

export type LiveUpdatedPush = {
  type: 'voice/live-updated';
  call: LiveCallView | null;
};

export type LiveContextAppendChannel = 'speakable' | 'commentary';
export type LiveContextAppendTarget = 'session' | 'delegation';

/** Host 推送给 Owner 设备的控制指令（如释放麦克风 `release-media`、弹窗报错 `show-error`、确认委派 `ack-delegation`）。 */
export type LiveOwnerActionPush = {
  type: 'voice/live-owner-action';
  callId: string;
  action: 'release-media' | 'show-error' | 'ack-delegation' | 'append-context';
  errorCode?: LiveCallErrorCode;
  providerDelegationId?: string;
  ok?: boolean;
  runId?: string;
  messageId?: string;
  queueId?: string;
  content?: string;
  channel?: LiveContextAppendChannel;
  target?: LiveContextAppendTarget;
};

/** 实时语音委派指令文本的字节上限（8 KiB）。 */
export const LIVE_DELEGATION_INSTRUCTION_MAX_BYTES = 8_192;
/** WebRTC SDP Offer 文本的字节上限（256 KiB）。 */
export const LIVE_SDP_OFFER_MAX_BYTES = 256 * 1024;

/** 判断值是否为受支持的实时语音驱动 ID（如 `gemini-live-v1beta`）。 */
export function isLiveMediaDriverId(value: unknown): value is LiveMediaDriverId {
  return (
    value === 'codex-webrtc-v1' ||
    value === 'gemini-live-v1beta' ||
    value === 'openai-realtime-ws-v1'
  );
}

/** 判断值是否为已知的实时语音错误码（如 `live-call-busy`）。 */
export function isLiveCallErrorCode(value: unknown): value is LiveCallErrorCode {
  return typeof value === 'string' && (LIVE_CALL_ERROR_CODES as readonly string[]).includes(value);
}

/** 判断来自 Owner 设备的事件对象是否符合 `LiveOwnerEvent` 结构。 */
export function isLiveOwnerEvent(value: unknown): value is LiveOwnerEvent {
  if (!value || typeof value !== 'object') return false;
  const record = value as { type?: unknown };
  if (record.type === 'delegation') {
    const event = value as { providerDelegationId?: unknown; instruction?: unknown };
    return typeof event.providerDelegationId === 'string' && typeof event.instruction === 'string';
  }
  if (record.type === 'activity') {
    const activity = (value as { activity?: unknown }).activity;
    return (
      activity === 'listening' || activity === 'user-speaking' || activity === 'assistant-speaking'
    );
  }
  if (record.type === 'media-failed') return true;
  return (
    record.type === 'media-active' ||
    record.type === 'media-reconnecting' ||
    record.type === 'media-closed'
  );
}

/** 校验服务商设置表单定义本身是否合法（无重复键、无重复选项、默认值在选项列表中）。 */
export function validateLiveSettingFields(
  fields: readonly LiveSettingField[],
): { ok: true } | { ok: false; message: string } {
  const keys = new Set<string>();
  for (const field of fields) {
    if (field.control !== 'select')
      return { ok: false, message: `unsupported control ${field.control}` };
    if (keys.has(field.key)) return { ok: false, message: `duplicate field ${field.key}` };
    keys.add(field.key);
    const values = new Set<string>();
    for (const option of field.options) {
      if (values.has(option.value))
        return { ok: false, message: `duplicate option ${field.key}.${option.value}` };
      values.add(option.value);
    }
    if (!values.has(field.defaultValue)) {
      return { ok: false, message: `default ${field.defaultValue} missing from ${field.key}` };
    }
  }
  return { ok: true };
}

/** 校验并规整客户端提交的实时语音设置值，拒绝未知字段或不在选项列表内的值。 */
export function validateLiveApplyValues(
  fields: readonly LiveSettingField[],
  values: Readonly<Record<string, string>>,
):
  | { ok: true; normalized: Record<string, string> }
  | { ok: false; field?: string; message: string } {
  const allowed = new Map(fields.map((field) => [field.key, field]));
  for (const key of Object.keys(values)) {
    if (!allowed.has(key)) return { ok: false, field: key, message: `unknown field ${key}` };
  }
  const normalized: Record<string, string> = {};
  for (const field of fields) {
    const raw = values[field.key] ?? (field.required ? undefined : field.defaultValue);
    if (raw === undefined) return { ok: false, field: field.key, message: `missing ${field.key}` };
    if (!field.options.some((option) => option.value === raw)) {
      return { ok: false, field: field.key, message: `invalid ${field.key}` };
    }
    normalized[field.key] = raw;
  }
  return { ok: true, normalized };
}
