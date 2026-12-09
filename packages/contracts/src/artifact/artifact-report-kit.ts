/**
 * Artifact 书面报告样式套件（Report Kit）的公共类名、色阶和提示词片段。
 * 报告排版与配色由 `@piwin/artifact` 沙箱样式表统一提供，模型只需用 `piwin-report` 包裹常规 HTML（如代码审查、审计报告），不必在正文前输出大段 `<style>` 阻塞首屏流式渲染。
 */
/**
 * Report kit: the host-owned look of a written report inside an Artifact.
 *
 * A report used to arrive with a few kilobytes of model-written CSS in front
 * of its first visible word. Nothing can paint while that CSS streams, every
 * report restyles headings and tables slightly differently, and the reading
 * measure, spacing and contrast drift with the model. The kit moves that
 * styling into the sandbox: the model writes semantic HTML under one root
 * class and the host supplies the typography.
 *
 * This file is the vocabulary both sides agree on. The stylesheet lives in
 * `@piwin/artifact` and must define a rule for every class listed here.
 */

/**
 * Report Kit 文档的根容器类名（`piwin-report`）；其余所有报告样式类名都应放在该容器下使用。
 */
/** Root element of a kit document; every other kit class lives beneath it. */
export const ARTIFACT_REPORT_KIT_ROOT_CLASS = 'piwin-report' as const;

/**
 * Report Kit 预置的全部 CSS 类名（如 `piwin-lede` 结论导语、`piwin-callout` 提示框、`piwin-stat` 指标卡）。
 * `@piwin/artifact` 的报告样式表必须为每一项提供对应样式。
 */
export const ARTIFACT_REPORT_KIT_CLASSES = [
  ARTIFACT_REPORT_KIT_ROOT_CLASS,
  'piwin-meta',
  'piwin-lede',
  'piwin-callout',
  'piwin-badge',
  'piwin-grid',
  'piwin-card',
  'piwin-stat',
  'piwin-kv',
  'piwin-scroll',
  'piwin-muted',
] as const;

/** Report Kit 可用的 CSS 类名（如 `'piwin-callout'`、`'piwin-card'`）。 */
export type ArtifactReportKitClass = (typeof ARTIFACT_REPORT_KIT_CLASSES)[number];

/**
 * 提示框（callout）、徽章（badge）或指标卡（stat）的 `data-tone` 状态配色（如 `ok` 正常、`risk` 风险）；不写时使用中性样式。
 */
/** `data-tone` values a callout or badge may carry. Absent means neutral. */
export const ARTIFACT_REPORT_KIT_TONES = ['ok', 'warn', 'info', 'risk', 'accent'] as const;

/** Report Kit 的 `data-tone` 配色值（`'ok' | 'warn' | 'info' | 'risk' | 'accent'`）。 */
export type ArtifactReportKitTone = (typeof ARTIFACT_REPORT_KIT_TONES)[number];

/**
 * 生成常驻对话提示词中的 Report Kit 使用说明。
 * 为控制常驻提示词 token 预算（CHT-803），只列出根容器用法、可用类名、配色含义以及报告与代码块的书写分工。
 */
/**
 * Model-facing section of the Artifact runtime contract. It rides in the
 * resident conversation prompt, which has a fixed token budget (CHT-803), so
 * it names the vocabulary and nothing else.
 */
export function formatArtifactReportKit(): string[] {
  return [
    '### Report Kit (reports, reviews, audits, findings)',
    `The sandbox already styles reports. Wrap one in \`<main class="${ARTIFACT_REPORT_KIT_ROOT_CLASS}">\` (\`data-width="wide"\` for dense tables) and write plain semantic HTML — \`h1\`–\`h3\`, \`p\`, lists, \`table\`, \`blockquote\`, \`details\` — and it paints as it streams, with no stylesheet to wait for.`,
    'A report cites code as `path:line` in inline `code` and quotes a few lines at most; full code, patches and commands go in a Markdown code fence after the artifact.',
    'Classes: `piwin-meta` (line under `h1`), `piwin-lede` (the conclusion), `piwin-callout`, `piwin-badge`, `piwin-grid` of `piwin-card` / `piwin-stat` (`span` label, `strong` value, `small` note), `piwin-kv` on a `dl`, `piwin-scroll` (wide table), `piwin-muted`.',
    '`data-tone="ok" | "warn" | "info" | "risk" | "accent"` on callout, badge or stat; `risk` marks real problems. The kit is a fast default: write your own `<style>`, layout or inline SVG whenever the content reads better another way. Custom looks, prototypes and games bring their own styles.',
  ];
}
