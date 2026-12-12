import type { PlanExecutionMode, PromptInput } from '@piwin/contracts';

// This is a direct-command shortcut, not a natural-language classifier. In
// particular, a model-generated questionnaire or quote cannot choose a mode.
const INLINE =
  /^(?:inline|in line|行内|当前会话|当前会话执行|当前会话直接执行|在当前会话执行|在当前会话直接执行|我选择当前会话直接执行|请用 inline 执行|切换到当前会话执行|改为当前会话执行|改为 inline|switch to inline|execute inline|use inline)$/;
const SUBAGENT =
  /^(?:subagent|sub agent|subagent-driven|子代理|委派|选择委派方式|使用子代理执行|用子代理执行|请用子代理执行|切换到子代理执行|改为子代理执行|改为 subagent-driven|switch to subagent-driven|use subagents)$/;

export function resolveExplicitPlanExecutionMode(text: string): PlanExecutionMode | undefined {
  // Do not flatten newline-separated questionnaire output into command prose.
  const normalized = text.trim().toLowerCase().replace(/ +/g, ' ').replace(/[。.!！]$/, '');
  if (INLINE.test(normalized)) return 'inline';
  if (SUBAGENT.test(normalized)) return 'subagent-driven';
  return undefined;
}

/** A replayed, edited or resumptive turn is not an independently versioned selection. */
export function resolveUserPlanModeIntent(
  input: Pick<PromptInput, 'source' | 'retryUserMessageId' | 'branchFromMessageId'>,
  text: string,
): PlanExecutionMode | undefined {
  return (input.source === undefined || input.source === 'user') &&
    input.retryUserMessageId === undefined && input.branchFromMessageId === undefined
    ? resolveExplicitPlanExecutionMode(text)
    : undefined;
}
