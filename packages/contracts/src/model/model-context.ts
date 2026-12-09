/**
 * 模型可见性账本（Model Visibility Ledger, M1）的上下文组装记录类型定义。
 *
 * 用于向客户端推送并记录每轮请求前 Host 组装的上下文条目、估算 token、脱敏状态与来源；
 * 仅反映组装阶段可见的内容，不代表模型一定收到了供应商原始请求体。
 */
/**
 * Model Visibility Ledger (M1): assembly transparency contracts.
 * Does not claim the model observed the provider payload.
 */

/** 上下文账本的观测覆盖等级（如 `assembly-only` 仅组装层、`payload-observed` 已捕获请求体、`canonical-verified` 已规范校验）。 */
export type ModelContextCoverage =
  | 'assembly-only'
  | 'payload-observed'
  | 'canonical-verified'
  | 'capture-missed'
  | 'unsupported'
  | 'redacted'
  | 'unknown';

/** 触发模型请求的来源分类（如 `prompt` 用户提问、`tool-loop` 工具循环、`compaction` 上下文压缩、`subagent` 子代理）。 */
export type ModelRequestClass =
  | 'prompt'
  | 'tool-loop'
  | 'steer'
  | 'run-intervention'
  | 'follow-up'
  | 'pause-resume'
  | 'compaction'
  | 'vision-delegate'
  | 'search-delegate'
  | 'subagent'
  | 'side-chat-sync'
  | 'other';

/** 上下文条目的信任来源（如 `piwin` 内建、`user` 用户输入、`local-file` 本地文件、`mcp` MCP 工具、`external-web` 外部网页）。 */
export type ModelContextTrustOrigin =
  | 'piwin'
  | 'user'
  | 'local-file'
  | 'project'
  | 'external-web'
  | 'mcp'
  | 'tool'
  | 'subagent'
  | 'unknown';

/** 上下文贡献条目的内容类型（如 `user` 用户输入、`active-plan` 当前计划、`skill` 激活的技能、`native-image` 原生图片）。 */
export type ModelContextContributionKind =
  | 'user'
  | 'context-ref'
  | 'side-chat'
  | 'attachment-text'
  | 'web-element'
  | 'vision-description'
  | 'image-path'
  | 'native-image'
  | 'agent-mode'
  | 'orchestration'
  | 'active-plan'
  | 'files-touched'
  | 'product-history'
  | 'runtime-observed'
  /** 显式通过斜杠命令或 @ 提及激活的 Skill 正文（SKILL.md）。 */
  /** Explicit slash/mention Skill activation (SKILL.md body). */
  | 'skill'
  | 'other';

/** 上下文条目的脱敏程度：不脱敏、仅隐藏路径、隐藏正文或完全脱敏。 */
export type ModelContextRedactionState = 'none' | 'path' | 'body' | 'full';

/** 账本内容寻址 Blob 的引用描述符，通过 SHA-256 摘要标识不可变内容体。 */
export type ContentRef = {
  /** 内容体的 SHA-256 摘要，固定带 `sha256:` 前缀（如 `sha256:9f86d0...`）。 */
  digest: `sha256:${string}`;
  /** 内容体的 MIME 媒体类型。 */
  mediaType: string;
  /** 存储压缩编码方式（未压缩或 zstd）。 */
  encoding: 'identity' | 'zstd';
  /** 原始或编码后的字节长度。 */
  byteLength: number;
};

/** Host 内部记录的完整上下文贡献条目，包含注入位置（placement）与可选内容引用。 */
export type ModelContextContribution = {
  /** 条目在当前请求中的唯一标识。 */
  id: string;
  /** 贡献条目的内容类型（如 `user`、`skill`、`attachment-text`）。 */
  kind: ModelContextContributionKind;
  /** 指向账本 Blob 存储的内容引用（脱敏或省略时可为空）。 */
  contentRef?: ContentRef;
  /** Host 估算的该条目占用 token 数。 */
  estimatedTokens?: number;
  /** 该条目在组装最终提示词时的挂载位置。 */
  placement: 'base' | 'prepend' | 'append' | 'attachment';
  /** 该条目的信任来源。 */
  trustOrigin: ModelContextTrustOrigin;
  /** 面向用户展示的简短标签。 */
  label: string;
  /** 可用于跨层定位资源的逻辑引用标识。 */
  resourceRef?: string;
  /** 脱敏后的展示路径（如 `README.md`），绝不包含 Host 绝对路径。 */
  displayPath?: string;
  /** 客户端是否具备直接打开该资源的能力。 */
  canOpenOnClient: boolean;
  /** 该条目的脱敏状态。 */
  redactionState: ModelContextRedactionState;
  /** 截断后的安全预览片段。 */
  preview?: string;
  /** 注入或过滤该条目的原因说明。 */
  reason?: string;
  /** 原始未归一化类型名，便于诊断与向后兼容。 */
  rawKind?: string;
};

/** 通过推送下发给客户端的上下文贡献摘要条目（不含内部 placement 字段）。 */
export type ContextSummaryContribution = {
  /** 条目在当前请求中的唯一标识。 */
  id: string;
  /** 贡献条目的内容类型（如 `user`、`skill`、`attachment-text`）。 */
  kind: ModelContextContributionKind;
  /** 面向用户展示的简短标签。 */
  label: string;
  /** 该条目的信任来源。 */
  trustOrigin: ModelContextTrustOrigin;
  /** 账本显式 Blob 引用使用的内部安全内容标识，不包含宿主机绝对路径。 */
  /** Internal-safe content identity used by the ledger's explicit Blob refs. */
  contentRef?: ContentRef;
  /** Host 估算的该条目占用 token 数。 */
  estimatedTokens?: number;
  /** 逻辑资源引用标识。 */
  resourceRef?: string;
  /** 仅含文件名或安全相对路径的展示路径。 */
  displayPath?: string;
  /** 客户端是否可直接打开该资源。 */
  canOpenOnClient: boolean;
  /** 该条目的脱敏状态。 */
  redactionState: ModelContextRedactionState;
  /** 截断后的安全预览文本。 */
  preview?: string;
  /** 注入或脱敏的原因说明。 */
  reason?: string;
  /** 原始类型名。 */
  rawKind?: string;
};

/**
 * 实时推送给前端的上下文组装摘要事件（`HostPush` 之一）。
 * 绝不包含 Host 绝对路径或供应商原始请求体。
 */
/** Real-time assembly summary. Never includes Host absolute paths or raw payloads. */
export type ContextSummaryPush = {
  type: 'agent/context-summary';
  sessionId: string;
  runId: string;
  requestClass: ModelRequestClass;
  /** 同一 run 内按发送顺序递增的请求序号。 */
  requestOrdinal: number;
  /** 本次推送的覆盖等级（仅限实时组装阶段可产生的三种状态）。 */
  coverage: Extract<ModelContextCoverage, 'assembly-only' | 'capture-missed' | 'redacted'>;
  /** 估算来源标识，当前固定为 Host 侧估算。 */
  estimateSource: 'host-estimate';
  /** 该上下文胶囊归属的产品级用户消息行 ID；Host 自主发起的恢复请求中可能缺失。 */
  /** Product user row this capsule belongs under. Absent for Host-authored resumes. */
  userMessageId?: string;
  /** 所有贡献条目的估算 token 总和。 */
  totalEstimatedTokens?: number;
  /** 运行时实际回报的提示词 token 数（若可用）。 */
  reportedPromptTokens?: number;
  /** `reportedPromptTokens` 或总用量的统计来源。 */
  usageSource?: 'pi-contextUsage' | 'assistant-usage' | 'host-estimate';
  /** 本次请求包含的上下文贡献摘要列表。 */
  contributions: ContextSummaryContribution[];
};

/** 查询单个会话的上下文可见性摘要列表时返回的数据。 */
export type ModelContextSummaryData = {
  sessionId: string;
  /** 会话整体可达到的最高覆盖等级。 */
  coverage: ModelContextCoverage;
  /** 按时间或序号排列的上下文摘要列表。 */
  summaries: ContextSummaryPush[];
};

/** 账本持久化事件流中的事件类型（如 `turn/input`、`request/dispatch`、`replay/checkpoint`）。 */
export type ModelContextEventType =
  | 'generation/open'
  | 'turn/input'
  | 'surface/checkpoint'
  | 'surface/append'
  | 'surface/replace'
  | 'request/header'
  | 'request/dispatch'
  | 'capture/missed'
  | 'replay/checkpoint';

/** 所有合法 `ModelContextCoverage` 取值的只读列表，供运行时类型守卫复用。 */
export const MODEL_CONTEXT_COVERAGES: readonly ModelContextCoverage[] = [
  'assembly-only',
  'payload-observed',
  'canonical-verified',
  'capture-missed',
  'unsupported',
  'redacted',
  'unknown',
];

/** 判断未知值是否为合法的 `ModelContextCoverage`。 */
export function isModelContextCoverage(value: unknown): value is ModelContextCoverage {
  return (
    typeof value === 'string' &&
    (MODEL_CONTEXT_COVERAGES as readonly string[]).includes(value)
  );
}

/**
 * Host 侧统一的粗略 token 估算函数：按 Unicode 码点数除以 4 向上取整，
 * 非空文本至少返回 1，空字符串返回 0。
 */
/** Host-estimate: Unicode code points / 4, minimum 1 for non-empty text. */
export function estimateHostTokens(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  return Math.max(1, Math.ceil([...text].length / 4));
}

/**
 * 将宿主机路径截短为可安全展示给客户端的末段文件名（如 `/Users/alice/app/src/index.ts` → `index.ts`），
 * 兼容 `/` 与 `\` 分隔符，避免在推送或账本摘要中泄漏 Host 目录结构。
 */
export function displayPathFromHostPath(hostPath: string): string {
  const trimmed = hostPath.trim();
  if (trimmed.length === 0) {
    return '';
  }
  const parts = trimmed.split(/[/\\]/).filter((part) => part.length > 0);
  const last = parts[parts.length - 1];
  return last ?? trimmed;
}
