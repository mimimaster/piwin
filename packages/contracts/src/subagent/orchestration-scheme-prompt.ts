/**
 * 编排方案提示词注入与去重提醒格式化工具。
 *
 * 将已解析的 `ResolvedOrchestrationScheme` 渲染为模型可见的完整前言+花名册（如 `[piwin-scheme:auto]`）
 * 或单行持续生效提醒（如 `[piwin-scheme:auto active]`），并用内容指纹避免同一会话内重复注入占用上下文。
 */
import type { ResolvedOrchestrationScheme } from './orchestration-scheme-resolved.js';

/**
 * 将已解析方案的成员花名册渲染为模型可读的 `[piwin-scheme-roster]` 文本块。
 * 根据 `exposeSpawnMetadata` 控制是否暴露具体 `providerId/modelId`，并标注隔离模式、思考上限与不可用原因。
 */
/** Format roster block for model-facing injection. */
export function formatOrchestrationSchemeRoster(resolved: ResolvedOrchestrationScheme): string {
  const lines = resolved.members.map((member) => {
    const bits: string[] = [];
    if (resolved.exposeSpawnMetadata && member.model) {
      bits.push(`model: ${member.model.providerId}/${member.model.modelId}`);
    } else if (member.model) {
      bits.push('model: profile-resolved');
    } else {
      bits.push('model: inherit');
    }
    if (member.isolation) bits.push(member.isolation);
    if (member.thinkingLevel) bits.push(`thinking≤${member.thinkingLevel}`);
    else if (resolved.maxSubagentThinkingLevel) {
      bits.push(`thinking≤${resolved.maxSubagentThinkingLevel}`);
    }
    if (!member.available) {
      bits.push(`UNAVAILABLE: ${member.unavailableReason ?? 'unknown'}`);
    }
    return `- ${member.role}: ${member.description} (${bits.join('; ')})`;
  });
  return [
    '[piwin-scheme-roster]',
    ...lines,
    'When delegating, call piwin_subagent_run, piwin_subagent_start, piwin_subagent_wait, or piwin_subagent_cancel with role set to one of the roster roles.',
  ].join('\n');
}

/** 将方案标识、系统纪律前言与角色花名册拼装为完整的模型注入前言块（由 `preparePrompt` 注入）。 */
/** Format model-facing scheme preamble block (preparePrompt injects this). */
export function formatOrchestrationSchemePreamble(resolved: ResolvedOrchestrationScheme): string {
  return `[piwin-scheme:${resolved.schemeId}]\n${resolved.systemPreamble}\n\n${formatOrchestrationSchemeRoster(resolved)}`;
}

/**
 * 生成单行持续生效提醒（如 `[piwin-scheme:auto active] ...`）：
 * 当完整前言已在对话历史中时，后续轮次只注入这一行以告知方案仍处于开启状态，节省 token。
 */
/**
 * One-line marker used once the full preamble already sits in model history.
 * The full block stays authoritative; this only tells the model it is still on.
 */
export function formatOrchestrationSchemeReminder(resolved: ResolvedOrchestrationScheme): string {
  return `[piwin-scheme:${resolved.schemeId} active] The orchestration discipline and roster given earlier in this conversation still apply.`;
}

/**
 * 计算完整前言与花名册的内容指纹（直接复用完整渲染文本）。
 * 只要纪律文本、成员列表、模型配置或可用性任一发生变化，指纹即不同，从而触发重新全量注入。
 */
/**
 * Identity of what a full injection delivered. Equal keys mean the model
 * already saw this exact preamble + roster, so the next send may use the
 * reminder instead. Any change to discipline, members, or models differs.
 */
export function orchestrationSchemeInjectionKey(resolved: ResolvedOrchestrationScheme): string {
  return formatOrchestrationSchemePreamble(resolved);
}

/** 编排方案注入形态：`full` 为完整前言+花名册，`reminder` 为单行激活提醒。 */
export type OrchestrationSchemeInjectionForm = 'full' | 'reminder';

/**
 * 决定本轮提示词使用完整注入（`full`）还是单行提醒（`reminder`）：
 * 仅当会话上次已投递的内容指纹 `deliveredKey` 与当前方案完全一致时用 `reminder`，否则全量注入。
 */
/**
 * Full block the first time a session sees this exact scheme content (or
 * after compaction dropped it); reminder when the delivered key still matches.
 */
export function chooseOrchestrationSchemeInjectionForm(
  resolved: ResolvedOrchestrationScheme,
  deliveredKey: string | undefined,
): OrchestrationSchemeInjectionForm {
  return deliveredKey === orchestrationSchemeInjectionKey(resolved) ? 'reminder' : 'full';
}

/** 将编排方案前言块（或单行提醒）前置拼接到发往模型的用户输入正文之前，中间以 `---` 分隔。 */
/** Inject scheme preamble + roster (or the reminder) ahead of model-facing user text. */
export function mergeOrchestrationSchemeIntoPrompt(
  resolved: ResolvedOrchestrationScheme,
  userFacingText: string,
  form: OrchestrationSchemeInjectionForm = 'full',
): string {
  const block =
    form === 'reminder'
      ? formatOrchestrationSchemeReminder(resolved)
      : formatOrchestrationSchemePreamble(resolved);
  const body = userFacingText.trim();
  if (!body) return `${block}\n\n---\n`;
  return `${block}\n\n---\n${body}`;
}
