/**
 * 会话与后端（如 Pi、Grok）的持久化绑定信息（ADR 0082）。
 * 未绑定记录默认归属 Pi；外部智能体（如通过 ACP 接入的 Grok Build）通过该记录关联，
 * 外部智能体自身的会话 ID 不会用作 piwin 的产品会话 ID。
 */
/**
 * Session backend identity (ADR 0082).
 *
 * A session without a binding is a Pi session. Other backends are external
 * coding agents driven over a protocol adapter (Grok Build over ACP). The
 * binding is durable product state; the backend session id is the agent's own
 * native id and is never reused as the product session id.
 */

/** 内置已知的会话后端 ID 列表（`pi`、`grok`）。 */
export const AGENT_BACKEND_IDS = ['pi', 'grok'] as const;

/** 内置已知的会话后端 ID 类型。 */
export type AgentBackendId = (typeof AGENT_BACKEND_IDS)[number];

const AGENT_BACKEND_ID_SET: ReadonlySet<string> = new Set(AGENT_BACKEND_IDS);

/** 检查未知值是否为内置后端 ID（`'pi'` 或 `'grok'`）。 */
export function isAgentBackendId(value: unknown): value is AgentBackendId {
  return typeof value === 'string' && AGENT_BACKEND_ID_SET.has(value);
}

/** 产品会话与外部智能体会话之间的持久化绑定记录。 */
/** Durable binding between a product session and an external agent session. */
export type SessionBackendBinding = {
  /**
   * 后端标识（如 `'pi'`、`'grok'`）。未知字符串会原样保留，
   * 避免新版 Host 写入的记录被旧版误判为 Pi。
   */
  /**
   * Known ids are `AgentBackendId`; an unknown string is preserved verbatim so
   * a record written by a newer Host is never silently reinterpreted as Pi.
   */
  agentId: string;
  /** 外部智能体在 `session/new` 后返回的原生会话 ID。 */
  /** Native session id reported by the agent after `session/new`. */
  backendSessionId?: string;
  /** 上次使用该绑定时记录的智能体版本号（如 `'1.2.0'`）。 */
  /** Agent version observed when the binding was last used. */
  agentVersion?: string;
  /** 插件适配器的固定版本标识；重装不同版本时需走迁移流程。 */
  /** Immutable adapter revision; reinstalling a different revision requires migration. */
  pluginRevision?: string;
  /** 已同步到本地对话记录中的智能体侧最后更新时间（Unix 毫秒时间戳）。 */
  /** Agent-side last change (epoch ms) already reflected in the transcript projection. */
  syncedChangeUnixMs?: number;
  /** 用户上次选择的模型、推理强度和模式；恢复会话时自动重新应用。 */
  /** Last model / effort / mode the user chose; re-applied after resume. */
  modelId?: string;
  effortId?: string;
  modeId?: string;
};

/** 获取会话实际使用的后端 ID；无绑定记录时默认返回 `'pi'`。 */
/** Effective backend id for a record; absent binding means Pi. */
export function resolveSessionAgentId(binding: SessionBackendBinding | undefined): string {
  return binding?.agentId ?? 'pi';
}

/** 判断绑定是否指向外部后端（即 `agentId` 不是 `'pi'`，如 `'grok'`）。 */
export function isExternalBackendBinding(binding: SessionBackendBinding | undefined): boolean {
  return binding !== undefined && binding.agentId !== 'pi';
}

/** 解析不可信的持久化绑定对象；缺少非空 `agentId` 或结构损坏时返回 `undefined`，无效的可选字段直接忽略。 */
/** Parse an untrusted persisted binding; returns undefined for malformed input. */
export function parseSessionBackendBinding(value: unknown): SessionBackendBinding | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const agentId = record.agentId;
  if (typeof agentId !== 'string' || agentId.trim() === '') {
    return undefined;
  }
  const binding: SessionBackendBinding = { agentId };
  if (typeof record.backendSessionId === 'string' && record.backendSessionId !== '') {
    binding.backendSessionId = record.backendSessionId;
  }
  if (typeof record.agentVersion === 'string' && record.agentVersion !== '') {
    binding.agentVersion = record.agentVersion;
  }
  if (
    typeof record.syncedChangeUnixMs === 'number' &&
    Number.isFinite(record.syncedChangeUnixMs) &&
    record.syncedChangeUnixMs >= 0
  ) {
    binding.syncedChangeUnixMs = record.syncedChangeUnixMs;
  }
  for (const key of ['modelId', 'effortId', 'modeId', 'pluginRevision'] as const) {
    const value = record[key];
    if (typeof value === 'string' && value !== '') {
      binding[key] = value;
    }
  }
  return binding;
}
