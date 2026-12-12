import { describe, expect, it } from 'vitest';
import { resolveExplicitPlanExecutionMode } from './plan-execution-intent.js';

describe('resolveExplicitPlanExecutionMode', () => {
  it.each(['inline', 'in line', '请用 inline 执行', '我选择当前会话直接执行', '当前会话执行', '改为当前会话执行'])(
    'resolves inline: %s',
    (text) => {
      expect(resolveExplicitPlanExecutionMode(text)).toBe('inline');
    },
  );

  it('does not infer the mode from generated plan prose', () => {
    expect(
      resolveExplicitPlanExecutionMode(
        '请读取计划，按照该计划在当前会话直接执行。不要再次询问执行方式；保持实施工作在当前会话完成。',
      ),
    ).toBeUndefined();
  });

  it.each(['subagent', 'sub agent', '请用子代理执行', '选择委派方式', '使用子代理执行'])(
    'resolves subagent: %s',
    (text) => {
      expect(resolveExplicitPlanExecutionMode(text)).toBe('subagent-driven');
    },
  );

  it.each([
    'inline 还是 subagent',
    '不要 inline',
    'not subagent',
    '讨论 inline 的优缺点',
    'inline execution 是什么意思？',
    '好',
    '可以',
    '行',
    '执行一下',
    '开始吧',
    '就这样',
    '按推荐',
    'go ahead',
    'lgtm',
    '取消计划',
    '先不做这个计划',
    '问卷结果：当前会话执行',
    '我收到的回复是：使用子代理执行',
    'Execution mode: inline',
  ])('leaves non-selection text alone: %s', (text) => {
    expect(resolveExplicitPlanExecutionMode(text)).toBeUndefined();
  });
});
