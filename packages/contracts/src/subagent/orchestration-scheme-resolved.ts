/**
 * 编排方案解析结果、思考等级上限截断与子代理汇报格式工具。
 *
 * 定义经过迁移、继承展开与可用性校验后的成员及方案结构，并提供思考等级比较/截断
 * 以及子代理首条消息汇报格式（如 `complete` / `partial` / `blocked`）的包裹与校验函数。
 */
import type { ModelRef, ThinkingLevel } from '../host/host.js';
import type { SubagentIsolationMode } from './subagent.js';
import type {
  OrchestrationMemberBehavior,
  OrchestrationMemberFallback,
  OrchestrationMemberRef,
  OrchestrationScheme,
  OrchestrationWaitPolicy,
} from './orchestration-scheme-types.js';

/** 经过迁移、继承展开与可用性校验后的单条编排成员配置（如 `scout`、`worker`）。 */
/** Resolved roster row after migrate + validation. */
export type ResolvedOrchestrationMember = {
  role: string;
  description: string;
  profileId?: string;
  model?: ModelRef;
  thinkingLevel?: ThinkingLevel;
  isolation?: SubagentIsolationMode;
  fallback: OrchestrationMemberFallback;
  /** 该成员当前是否可启动子代理；为 `false` 时按 `fallback`（如退回主代理 `main`）处理。 */
  available: boolean;
  /** 成员不可用时的原因说明（如引用了未配置模型或不存在的 profile）。 */
  unavailableReason?: string;
  reportContract?: string;
  /** 该成员继承配置所指向的源方案与角色（如 `{ schemeId: 'ultra-code', role: 'scout' }`），供设置页只读展示。 */
  /** Member this row took its recipe from (Settings shows it read-only). */
  inheritedFrom?: OrchestrationMemberRef;
  behavior?: OrchestrationMemberBehavior;
};

/** 完整解析并限制并发上限后的编排方案，供提示词注入与子代理启动使用。 */
export type ResolvedOrchestrationScheme = {
  schemeId: string;
  scheme: OrchestrationScheme;
  /** Explicit session pin; never substitute a different retained executor. */
  sessionExecutorModel?: ModelRef;
  /** 最终生效的默认 profile ID（如 `explorer`），取自默认成员或 v1 兼容字段。 */
  /** Effective default profile (from default member profileId or v1 field). */
  defaultProfileId: string;
  /** 调用方未传 `role` 时使用的默认角色名（如 `scout`、`worker`）。 */
  /** Effective default role for soft-generic / omitted role. */
  defaultRole: string;
  members: ResolvedOrchestrationMember[];
  exposeSpawnMetadata: boolean;
  maxConcurrency: number;
  /** 单批次/活跃单任务的并发数上限（如 8），不是父会话整轮的累计配额。 */
  /** Per-batch / active single-task ceiling; never a cumulative parent-turn quota. */
  maxTasksPerRun: number;
  waitPolicy: OrchestrationWaitPolicy;
  maxSubagentThinkingLevel?: ThinkingLevel;
  systemPreamble: string;
};

const THINKING_RANK: Readonly<Record<ThinkingLevel, number>> = {
  off: 0,
  minimal: 1,
  low: 2,
  medium: 3,
  high: 4,
  xhigh: 5,
  max: 6,
  ultra: 7,
};

/** 比较两个思考等级的开销高低（返回值 < 0 表示 `left` 更低，如 `low` < `high`），用于上限截断。 */
/** Compare thinking levels for clamp (lower rank = less effort). */
export function compareThinkingLevel(left: ThinkingLevel, right: ThinkingLevel): number {
  return THINKING_RANK[left] - THINKING_RANK[right];
}

/**
 * 将请求或成员的思考等级限制在方案上限 `maximum` 以内（如请求 `high`、上限 `medium` 时返回 `medium`）。
 * 若 `value` 未指定则直接采用 `maximum`；若 `maximum` 未指定则原样保留 `value`。
 */
/** Clamp a thinking level so it does not exceed a scheme ceiling. */
export function clampThinkingLevelToMax(
  value: ThinkingLevel | undefined,
  maximum: ThinkingLevel | undefined,
): ThinkingLevel | undefined {
  if (value === undefined) {
    return maximum;
  }
  if (maximum === undefined) {
    return value;
  }
  return compareThinkingLevel(value, maximum) <= 0 ? value : maximum;
}

/** 内置 Ultra Code `scout` 子代理的汇报格式要求：只读取证、零寒暄、首行固定输出状态词（如 `complete` / `partial` / `blocked`）并附带 `file:line` 引用。 */
/** Child seed contract (Codex agents/default.toml analogue). */
export const ULTRA_CODE_SCOUT_REPORT_CONTRACT = `<scout_contract>
You are a one-shot read-only scout. Explore and gather verifiable evidence for the parent agent.

## Constraints
- Read-only: Never edit files, execute mutating commands, or spawn child agents.
- Zero chatter: No conversational preamble, reasoning recap, or whole-file dumping.

## Output Format
Line 1: exactly one of complete | partial | blocked
Body:
- Key findings with exact \`file:line\` citations, symbol signatures, and verbatim quotes.
- Distinguish verified facts from inferences. For negative results, state queried paths/terms.
- If partial/blocked, state explicitly what was covered and the blocker encountered.
</scout_contract>`;

/** 包裹子代理首条消息汇报格式块的前缀标记（`[piwin-report-contract]`）。 */
export const PIWIN_REPORT_CONTRACT_MARKER = '[piwin-report-contract]';

/**
 * 将成员配置的 `reportContract` 包装为注入子代理首条用户消息的格式要求块，
 * 提示子代理最后一条助手消息必须遵守该格式；空内容返回 `undefined`。
 */
/** Wrap a member report contract for the child's first user message. */
export function formatSubagentReportContractBlock(contract: string | undefined): string | undefined {
  const trimmed = contract?.trim();
  if (!trimmed) return undefined;
  return `${PIWIN_REPORT_CONTRACT_MARKER}\n${trimmed}\nYour last assistant message must follow this contract. The parent only reads that message.`;
}

/** 检查子代理回复首行是否以规定的状态词开头（如 `complete`、`partial`、`blocked`、`pass`、`fail`，忽略大小写）。 */
/** True when an assistant message follows a scheme report-contract first line. */
export function isSubagentReportContractMessage(text: string): boolean {
  return /^(complete|partial|blocked|done|escalate|pass|fail)\b/i.test(text.trim());
}
