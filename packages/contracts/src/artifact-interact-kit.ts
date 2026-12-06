/**
 * Interactive artifact kit (ADR 0105): declarative parameter sandboxes
 * (`data-piwin-lab`), inline micro-quizzes with misconception feedback and
 * progressive hints (`data-piwin-quiz`), and weighted token/segment arc
 * inspectors (`data-piwin-xray`).
 *
 * `@piwin/artifact` must implement every kind listed here (checked by test).
 */

export const ARTIFACT_INTERACT_KINDS = ['lab', 'quiz', 'xray'] as const;

export type ArtifactInteractKind = (typeof ARTIFACT_INTERACT_KINDS)[number];

export const ARTIFACT_LAB_VIEW_KINDS = ['dots', 'bars', 'curve'] as const;

export type ArtifactLabViewKind = (typeof ARTIFACT_LAB_VIEW_KINDS)[number];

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
