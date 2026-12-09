/**
 * Artifact 内置组件套件（Component Kit）的类名词表与模型提示词格式化。
 * 定义由沙箱按主题变量渲染的 CSS 类名（如 `piwin-hero`、`piwin-steps`）与状态属性，让常见布局在流式输出时即可稳定绘制；
 * 本文件只声明跨包共用的词表，具体 CSS 样式在 `@piwin/artifact` 中实现并需覆盖此处的全部类名。
 */
/**
 * Component kit: host-styled building blocks beyond boxes and diagrams.
 *
 * Each one is a class on semantic markup (`ol`, `ul`, `progress`, `table`,
 * `header`, `section`), styled by the sandbox with theme tokens only. They are
 * optional: the model may always write its own CSS. They exist because a
 * host-drawn component paints as it streams and cannot slip the way freehand
 * layout does, so the common shapes are worth having ready.
 *
 * This file is the vocabulary both sides agree on. The stylesheet lives in
 * `@piwin/artifact` and must define a rule for every class listed here.
 */

/** 沙箱样式表必须实现的内置组件 CSS 类名白名单（如 `'piwin-hero'` 顶部摘要、`'piwin-steps'` 步骤条）。 */
export const ARTIFACT_COMPONENT_KIT_CLASSES = [
  'piwin-hero',
  'piwin-steps',
  'piwin-checklist',
  'piwin-progress',
  'piwin-compare',
  'piwin-matrix',
] as const;

/** Artifact 内置组件类名类型。 */
export type ArtifactComponentKitClass = (typeof ARTIFACT_COMPONENT_KIT_CLASSES)[number];

/** 步骤条（`piwin-steps`）与清单（`piwin-checklist`）条目可使用的 `data-state` 状态（`'done'`、`'current'`、`'blocked'`；缺省表示未开始）。 */
/** `data-state` values a step or checklist item may carry. Absent means not started. */
export const ARTIFACT_COMPONENT_KIT_STATES = ['done', 'current', 'blocked'] as const;

/** 生成写入常驻提示词的一行精简组件概览（列出可用类名并提示查看 `artifact_instructions`）。 */
/** Model-facing line of the Artifact runtime contract (resident prompt). */
export function formatArtifactComponentKit(): string {
  return '- Component built-ins (optional, host-styled): `header.piwin-hero`, `ol.piwin-steps`, `ul.piwin-checklist`, `label.piwin-progress`, `section.piwin-compare`, `table.piwin-matrix`; `artifact_instructions` has the markup.';
}

/** 生成按需通过 `artifact_instructions` 返回的内置组件 HTML 示例行（如 Hero、Steps、Progress、Matrix，不占常驻提示词）。 */
/** Worked examples returned by `artifact_instructions` (not resident). */
export function formatArtifactComponentKitReference(): string[] {
  return [
    'Components (CSS only, they stream as written; usable in any artifact):',
    '- Hero: `<header class="piwin-hero"><p class="piwin-meta">Review · 10-13</p><h1>Title</h1><p>One-sentence conclusion.</p></header>`. One per artifact, at the top.',
    '- Steps: `<ol class="piwin-steps"><li data-state="done"><b>Parse</b><small>fence → descriptor</small></li><li data-state="current"><b>Render</b></li><li><b>Verify</b></li></ol>`. Numbered by the host; `data-state="done" | "current" | "blocked"`, absent = not started.',
    '- Checklist: `<ul class="piwin-checklist"><li data-state="done">Typecheck</li><li data-state="blocked">E2E</li><li>Release notes</li></ul>`. Same states as steps.',
    '- Progress: `<label class="piwin-progress"><span>Migration</span><b>72%</b><progress value="72" max="100"></progress></label>`; `data-tone` on the label colors the bar.',
    '- Compare: `<section class="piwin-compare"><article data-pick><h3>Option A</h3><p>Why.</p></article><article><h3>Option B</h3><p>Why.</p></article></section>`. `data-pick` marks the recommended option.',
    '- Matrix: `<table class="piwin-matrix"><thead><tr><th></th><th>CLI</th><th>Desktop</th></tr></thead><tbody><tr><th>Charts</th><td data-tone="ok">Yes</td><td data-tone="warn">Partial</td></tr></tbody></table>`. A toned cell is filled, so status reads as a heat map.',
    '- Trend: `<small data-trend="up" data-tone="ok">+12%</small>` (`up | down | flat`) puts an arrow before a delta, for example inside `piwin-stat`.',
  ];
}
