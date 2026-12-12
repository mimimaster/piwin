import type { MediaAttachmentRef } from '../host/host.js';
import type { HealthToolCardSummary } from '../health/apple-health.js';

/**
 * Host 托管工具的统一返回结构，与具体传输协议无关。
 *
 * 主输出 `output` 为纯文本，直接传给 Pi；`details` 存放结构化信息（如 `jobId`、媒体附件、计划卡片、文件改动回执、写锁耗时）；
 * `images` 仅是供下一轮模型直接查看的临时图片（UI 渲染和记录持久化统一走 `details.attachments`，不存 base64）。
 *
 * Stable result contract for Host-owned Agent tools.
 *
 * The result is intentionally transport-neutral. `output` remains text so it
 * can be projected to Pi's text content, while `details` carries structured
 * facts such as a Job or Run identity. Executors must not return a bare
 * string once their tool family has migrated to this contract.
 *
 * `images` are ephemeral model-facing pixels. Adapters project them to Pi
 * `ImageContent`. Product transcript/UI must use `details.attachments` paths,
 * never this base64.
 */

/** 工具结果附带的结构化扩展字段，供前端卡片（如健康摘要、计划展示、文件 diff）与审计日志消费。 */
export type ToolResultDetails = Record<string, unknown> & {
  jobId?: string;
  runId?: string;
  /** Durable media outputs that the product UI may render as attachments. */
  attachments?: MediaAttachmentRef[];
  /** Marks model-visible health summaries so memory/Notes/RAG skip them. */
  sensitivity?: 'health';
  /** Stable detailed reason for a mapped client-tool outcome. */
  reason?: string;
  /** Bounded Health card projection — never a second full series. */
  health?: HealthToolCardSummary;
  /** Versioned SessionPlan snapshot for the message-bound plan display. */
  planDisplay?: import('../run/plan-display.js').PlanDisplayPayload;
  /** Browser write/observe dispatch stage when the result is not a clean success. */
  outcome?: 'not-started' | 'unknown';
  /** Whether Host already attempted a bounded runtime recovery. */
  runtimeRecovery?: import('../browser/browser.js').BrowserRecoveryStatus;
  /** Browser-only: the action to take instead of blindly retrying (spec §6.4). */
  recovery?: import('../browser/browser.js').BrowserRecoveryAction;
  pageStateLost?: boolean;
  nextAction?: string;
  /** Host workspace write gate facts for gated file and shell tools. */
  workspaceWrite?: WorkspaceWriteToolDetails;
  /** What this one file-tool call changed (not the file's diff against HEAD). */
  fileChange?: ToolFileChange;
};

/**
 * 单次 Host 文件工具调用（如 `write_file`、`edit_file`）自身产生的文件变更回执。
 * 卡片展示此结果而非工作区相对 HEAD 的整体 diff，避免混入其他会话或更早轮次对同一文件的修改。
 *
 * One Host file-tool call's own change, from its turn-change receipt. Cards
 * render this instead of the file's working-tree diff, which would also
 * include other sessions' and earlier turns' edits to the same file.
 */
export type ToolFileChange = {
  /** Workspace-relative path. */
  path: string;
  status: 'added' | 'modified' | 'deleted';
  /** Null for binary content. */
  additions: number | null;
  deletions: number | null;
  binary: boolean;
  /** Unified patch, omitted for binary or oversized changes. */
  patch?: string;
};

/**
 * 受控文件/Shell 工具经过工作区写锁时的观测记录（锁类型、排队与执行耗时，以及运行期间其他会话并发修改的文件列表）。
 * How a gated tool met the workspace write gate. Ordinary shell commands take
 * the shared lease and run optimistically; `concurrentChanges` reports what
 * other sessions changed in the workspace while such a command ran.
 */
export type WorkspaceWriteToolDetails = {
  lock: 'exclusive' | 'shared';
  /** Time spent waiting for the gate before the tool body started. */
  queuedMs: number;
  /** Time the tool body ran while holding the lease. */
  executionMs?: number;
  concurrentChanges?: {
    /** Files other sessions wrote through Host file tools (workspace-relative). */
    otherSessionWrites: string[];
    /** Dirty-set changes seen during the run; may include this command's own writes. */
    changedDuringRun: string[];
  };
};

/**
 * 判断工具结果是否包含健康隐私数据（`sensitivity === 'health'` 或 `kind === 'health'`）。
 * 健康类结果仅保留在当前会话记录中，Notes、闪卡、Walkthrough、导出与 RAG 均须跳过。
 *
 * Health tool results stay in the originating session transcript. Secondary
 * ingest (Notes, flashcards, walkthrough evidence, exports, RAG) must skip
 * them unless a later user-initiated destination shows the scope.
 */
export function isHealthSensitiveToolResult(
  source: { sensitivity?: string; kind?: string } | undefined,
): boolean {
  if (source === undefined) {
    return false;
  }
  return source.sensitivity === 'health' || source.kind === 'health';
}

/**
 * 供下一轮模型直接查看的单张图片（纯 base64 字符串，不含 `data:` 前缀）。
 * One raster image the next model turn may see. Raw base64, no data: prefix.
 */
export type ToolResultImage = {
  mimeType: string;
  dataBase64: string;
};

/**
 * 权限被拒时返回给模型的统一消息前缀（如 `Permission denied for bash...`），生成端与展示端共用此常量识别拒绝结果。
 * Leads every message a permission refusal returns to the model. Tool
 * presentation recognises refusals by it, so producer and consumer share it.
 */
export const PERMISSION_DENIED_MESSAGE_PREFIX = 'Permission denied for ';

/**
 * Host、SDK 与 RPC 共用的稳定工具错误码，涵盖权限拒绝（`permission-denied`）、参数错误（`invalid-input`）、子代理、评审闭环、MCP 与浏览器控制等场景。
 * Stable error codes shared by Host, SDK and RPC tool projections.
 */
export type ToolResultErrorCode =
  | 'tool-not-available'
  | 'tool-disabled'
  | 'permission-denied'
  | 'aborted'
  | 'execution-failed'
  | 'invalid-input'
  | 'job-failed'
  | 'subagent-failed'
  | 'subagent-needs-integration'
  | 'subagent-cancelled'
  | 'subagent-unavailable'
  | 'subagent-unavailable-fallback-main'
  | 'subagent-model-unavailable'
  | 'subagent-credentials-unavailable'
  | 'subagent-delegation-disabled'
  | 'review-target-not-found'
  | 'review-target-forbidden'
  | 'review-data-expired'
  | 'review-missing'
  | 'stale-review'
  | 'stale-revision'
  | 'candidate-superseded'
  | 'repair-limit-reached'
  | 'continuation-worktree-missing'
  | 'result-not-approved'
  | 'apply-outcome-unknown'
  | 'already-applied'
  | 'workspace-busy'
  | 'candidate-group-selected'
  | 'mcp-failed'
  | 'browser-user-has-control'
  | 'browser-runtime-gone'
  | 'browser-unavailable'
  | 'browser-stale-target'
  | 'browser-action-failed'
  | 'browser-operation-interrupted'
  | 'browser-agent-has-control';

/**
 * 专供脚本调用方（codemode）使用的结构化数据，不得复制到聊天展示或会话记录的 `details` 中。
 * Explicit structured facts for a script caller. Absent means the script must
 * not invent structure by parsing `output`. Chat projection and transcript
 * details must not copy this field.
 */
export type ToolScriptPayload = {
  structuredContent?: unknown;
  /** Preserved only when the upstream result actually supplied a boolean. */
  isError?: boolean;
};

/** Host 工具的统一返回结果：`ok: true` 时返回 `output` 文本，`ok: false` 时返回错误码 `code` 与说明 `message`。 */
export type ToolResult =
  | {
      ok: true;
      output: string;
      details?: ToolResultDetails;
      images?: ToolResultImage[];
      scriptPayload?: ToolScriptPayload;
    }
  | {
      ok: false;
      code: ToolResultErrorCode;
      message: string;
      details?: ToolResultDetails;
      cancelled?: boolean;
      retryable?: boolean;
      scriptPayload?: ToolScriptPayload;
    };

/**
 * 即时安全禁用（`tool-disabled`）结果必带的详情字段（`domain` 如 `browser` + `runtimeGenerationId`），
 * 调用方可直接读取，无需从错误文案里解析。
 *
 * Stable details carried by every immediate-safety `tool-disabled` result
 * (repair spec WP2). Consumers may rely on `domain` + `runtimeGenerationId`
 * without re-deriving them from the message text.
 */
export type ToolDisabledDetails = {
  domain: string;
  runtimeGenerationId: string;
};

/**
 * 构造统一的即时安全禁用（`tool-disabled`）失败结果，确保 SDK 与 RPC 准入检查返回完全一致的结构。
 * Build the canonical immediate-safety `tool-disabled` result. All Host
 * admission gates (SDK and RPC share the same shape) return this exact shape
 * so the UI and the worker proxy can treat it uniformly.
 */
export function toolDisabledResult(input: {
  message: string;
  domain: string;
  runtimeGenerationId: string;
}): ToolResult {
  return {
    ok: false,
    code: 'tool-disabled',
    message: input.message,
    details: {
      domain: input.domain,
      runtimeGenerationId: input.runtimeGenerationId,
    },
  };
}
