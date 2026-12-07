/**
 * Artifact 流程与关系图样式套件（Diagram Kit）的公共类名和提示词定义。
 * 模型只需输出带这些类名的普通 HTML（如 `ol.piwin-flow` 流程图、`table.piwin-lanes` 泳道图），无需手写 `<style>` 或 SVG 坐标，由 `@piwin/artifact` 统一渲染；旧版客户端也能退化为可读列表或表格。
 */
/**
 * Diagram kit: host-styled shapes for information that has order, actors,
 * time or hierarchy.
 *
 * The report kit only offered boxes (`piwin-card`, `piwin-stat`), so every
 * process, handoff and timeline came back as a grid of cards. These classes
 * give the model a form per information shape without a `<style>` block and
 * without hand-placed SVG coordinates. They are optional: the contract tells
 * the model it may equally write its own CSS or inline SVG. Each one sits on semantic markup
 * (`ol`, `table`, nested `ul`), so a shell that predates the stylesheet still
 * shows a readable list or table.
 *
 * This file is the vocabulary both sides agree on. The stylesheet lives in
 * `@piwin/artifact` and must define a rule for every class listed here.
 */

/**
 * Diagram Kit 预置的全部 CSS 类名（如 `piwin-flow` 流程、`piwin-lanes` 泳道、`piwin-timeline` 时间线、`piwin-tree` 树形）。
 * `@piwin/artifact` 的样式表必须为每一项提供对应规则。
 */
export const ARTIFACT_DIAGRAM_KIT_CLASSES = [
  'piwin-flow',
  'piwin-lanes',
  'piwin-timeline',
  'piwin-tree',
] as const;

/** Diagram Kit 可用的预置 CSS 类名（如 `'piwin-flow'`、`'piwin-tree'`）。 */
export type ArtifactDiagramKitClass = (typeof ARTIFACT_DIAGRAM_KIT_CLASSES)[number];

/**
 * 生成常驻对话提示词里的 Diagram Kit 简要说明（单行）。
 * 为节省常驻提示词 token 预算（CHT-803），这里只列出可用图形类名（如 `ol.piwin-flow`），具体 HTML 写法通过 `artifact_instructions` 按需获取。
 */
/**
 * Model-facing line of the Artifact runtime contract. It rides in the
 * resident conversation prompt (fixed token budget, CHT-803), so it names the
 * shapes and nothing else; markup examples live in the on-demand reference.
 */
export function formatArtifactDiagramKit(): string {
  return '- Diagram built-ins (optional, host-styled): `ol.piwin-flow` (steps joined by arrows), `table.piwin-lanes` (swimlane with `data-to` handoffs), `ol.piwin-timeline`, `ul.piwin-tree`; `artifact_instructions` has the markup. Inline `<svg viewBox>` in theme vars covers every other relation.';
}

/**
 * 生成按需下发给模型的 Diagram Kit 完整示例（通过 `artifact_instructions` 返回，不占常驻提示词）。
 * 包含流程、泳道、时间线、树形结构以及通用内联 SVG 的写法示例（如带 `data-to` 交接标记的泳道表）。
 */
/** Worked examples returned by `artifact_instructions` (not resident). */
export function formatArtifactDiagramKitReference(): string[] {
  return [
    'Diagrams (CSS only, they stream as written; usable in any artifact, inside or outside `piwin-report`):',
    '- Flow: `<ol class="piwin-flow"><li><b>Parse</b><small>fence → descriptor</small></li><li data-kind="decision">Trusted?</li><li data-tone="ok">Render</li></ol>`. Arrows join the steps. More than five steps or long text: add `data-dir="down"`.',
    '- Swimlane: `<table class="piwin-lanes"><thead><tr><th></th><th>Request</th><th>Review</th></tr></thead><tbody><tr><th>Client</th><td><p data-to="Host">Submit</p></td><td></td></tr><tr><th>Host</th><td></td><td><p data-tone="warn">Ask permission</p></td></tr></tbody></table>`. `thead` names the phases (the host numbers them and draws the order), each `tbody tr` is one actor, each step is a short `p` in its phase cell; leave a cell empty when that actor does nothing there. `data-to="<actor>"` on a step marks a handoff and prints "→ actor" under it: mark every step whose result another actor picks up. More than five phases, or steps longer than a short phrase: transpose it with `data-dir="down"` — actors in `thead`, one `tbody tr` per phase with the phase name in its `th`. Wide lanes belong on Canvas.',
    '- Timeline: `<ol class="piwin-timeline"><li data-tone="ok"><time>10-12</time><b>Shipped v14</b><small>Detail.</small></li></ol>`. Without `time` it doubles as a status-dot step list.',
    '- Tree: `<ul class="piwin-tree"><li>apps<ul><li>desktop</li><li>cli</li></ul></li></ul>`.',
    '- Anything else (architecture, graphs, state machines, arrows across lanes): inline `<svg viewBox="0 0 W H" style="width:100%;height:auto">`, strokes and fills from `var(--piwin-artifact-*)`, labels as real `<text>`.',
  ];
}
