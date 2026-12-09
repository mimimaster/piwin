/**
 * 交互式学习 Artifact 套件（Interact Kit，ADR 0105）的组件类型和模型参考说明。
 * 定义零 `eval`、零网络请求的声明式教学组件（如参数滑块实验室 `lab`、带纠错反馈的微测验 `quiz`、依赖关系透视图 `xray`），模型只需输出 JSON 即可在 `@piwin/artifact` 沙箱内渲染。
 */
/**
 * Interactive artifact kit (ADR 0105): declarative parameter sandboxes
 * (`data-piwin-lab`), inline micro-quizzes with misconception feedback and
 * progressive hints (`data-piwin-quiz`), and weighted token/segment arc
 * inspectors (`data-piwin-xray`).
 *
 * `@piwin/artifact` must implement every kind listed here (checked by test).
 */

/**
 * 支持的声明式交互学习组件类型：`lab`（参数实验室）、`quiz`（微测验与渐进提示）、`xray`（结构关系透视）。
 * `@piwin/artifact` 必须实现这里的每一种组件（由单元测试校验）。
 */
export const ARTIFACT_INTERACT_KINDS = ['lab', 'quiz', 'xray'] as const;

/** 交互式学习 Artifact 组件类型（`'lab' | 'quiz' | 'xray'`）。 */
export type ArtifactInteractKind = (typeof ARTIFACT_INTERACT_KINDS)[number];

/**
 * 参数实验室（`data-piwin-lab`）支持的图表视图：
 * - `dots`：样本点阵图（最多 400 格，如概率分布演示）
 * - `bars`：实时对比条形图
 * - `curve`：实时二维函数曲线图
 */
export const ARTIFACT_LAB_VIEW_KINDS = ['dots', 'bars', 'curve'] as const;

/** 参数实验室支持的图表视图类型（`'dots' | 'bars' | 'curve'`）。 */
export type ArtifactLabViewKind = (typeof ARTIFACT_LAB_VIEW_KINDS)[number];

/**
 * 生成按需下发给模型的 Interact Kit 字段参考（通过 `artifact_instructions` 返回，不占常驻提示词）。
 * 说明 `data-piwin-lab`、`data-piwin-quiz`、`data-piwin-xray` 的 JSON 字段、安全算术表达式白名单以及 `ask` 追问草稿按钮的用法。
 */
/** Field reference returned by `artifact_instructions` (not resident). */
export function formatArtifactInteractKitReference(): string[] {
  return [
    'Interactive learning widgets (loaded on demand; zero eval/network; put takeaway in `<figcaption>`):',
    '- Concept lab: `<figure data-piwin-lab><script type="application/json">{..}</script><figcaption>takeaway</figcaption></figure>` for sliders + live intuition (probability, finance, physics, ML hyperparams).',
    '  Fields: `presets`: `[{"label","values":{"var":n}}]`; `sliders`: `[{"id","label","min","max","step","value","unit","digits"}]`; `compute`: `{"name":"expr"}` using safe arithmetic (`+ - * / ^ ( )`, `min max abs round floor ceil clamp sqrt log exp sin cos tan`, `pi e`); `kpis`: `[{"label","value":"varOrExpr","unit","digits","tone","note"}]` (`note` supports `{var}`); `view`:',
    '  · `{"kind":"dots","total":400,"cols":25,"segments":[{"label","count":"varOrExpr","tone"}],"restLabel":"其他"}` (population/sample dot grid, max 400 cells);',
    '  · `{"kind":"bars","items":[{"label","value":"varOrExpr","max":100,"unit","digits","tone"}]}` (live comparison bars);',
    '  · `{"kind":"curve","x":{"min":0,"max":10,"label","steps":80},"y":{"min","max","unit"},"series":[{"label","expr":"exprOfXAndVars","tone"}],"marks":[{"x":"varOrExpr","label","tone"}]}` (live 2D function plot).',
    '- Micro-quiz & progressive hints: `<figure data-piwin-quiz><script type="application/json">{..}</script><figcaption>takeaway</figcaption></figure>` for active recall after an explanation.',
    '  Fields: `question` (prompt); `options`: `[{"key":"A","label","correct":true,"feedback":"why right or what misconception led here"}]` (optional — omit for hint-only reveal); `hints`: `["hint 1","hint 2"]` (blurred progressive ladder, revealed one by one).',
    '- Structure X-Ray: `<figure data-piwin-xray><script type="application/json">{..}</script><figcaption>takeaway</figcaption></figure>` for clickable token/segment weighted arcs (attention, coreference, regex/SQL/packet/code dependency).',
    '  Fields: `tokens`: `["The","animal",...]`; `links`: `[[fromIdx,toIdx,weight,"optionalLabel"]]` or `[{"from","to","weight","label","tone"}]` (weight 0..1); `selected` (initial token index); `note`; `views`: optional `[{"label","tokens","links","selected","note"}]` top pill switcher.',
    '- Optional follow-up chip on any of the three: `ask`: `{"label":"带着当前参数继续问","prompt":"...{var}..."}` drafts into the host composer (`composer/propose-text`, never auto-sends). Quiz supports `{choice}`/`{choiceLabel}`; X-Ray supports `{token}`/`{view}`.',
  ];
}
