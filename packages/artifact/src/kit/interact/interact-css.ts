/**
 * Zero-specificity CSS for the interactive artifact kit (ADR 0105).
 * Every color comes strictly from `--piwin-artifact-*` theme tokens.
 */
export function buildArtifactInteractCss(): string {
  const line = (s: number) => `color-mix(in srgb, var(--piwin-artifact-text) ${s}%, transparent)`;
  const mix = (token: string, s: number) => `color-mix(in srgb, var(--piwin-artifact-${token}) ${s}%, transparent)`;
  return `
:where(figure[data-piwin-lab], figure[data-piwin-quiz], figure[data-piwin-xray]) { margin: 0 0 14px; min-width: 0; }
:where([data-piwin-lab] > script, [data-piwin-quiz] > script, [data-piwin-xray] > script) { display: none; }
:where([data-piwin-lab] figcaption, [data-piwin-quiz] figcaption, [data-piwin-xray] figcaption) { margin-top: 8px; color: var(--piwin-artifact-muted); font-size: 12px; line-height: 1.5; }
:where(figure[data-piwin-lab]:not([data-piwin-interact-ready]):not(:has(> script)), figure[data-piwin-quiz]:not([data-piwin-interact-ready]):not(:has(> script)), figure[data-piwin-xray]:not([data-piwin-interact-ready]):not(:has(> script)))::before {
  content: ""; display: block; height: 150px; border-radius: 12px; background: ${line(4)};
}
:where(.pi-stage) { display: grid; gap: 12px; min-width: 0; }
:where(.pi-stage [data-t="accent"]) { --pi-c: var(--piwin-artifact-accent); }
:where(.pi-stage [data-t="ok"]) { --pi-c: var(--piwin-artifact-ok); }
:where(.pi-stage [data-t="warn"]) { --pi-c: var(--piwin-artifact-warn); }
:where(.pi-stage [data-t="risk"]) { --pi-c: var(--piwin-artifact-risk); }
:where(.pi-stage [data-t="info"]) { --pi-c: var(--piwin-artifact-info); }
:where(.pi-stage [data-t="muted"]) { --pi-c: var(--piwin-artifact-muted); }

:where(.pi-pills) { display: flex; flex-wrap: wrap; gap: 8px; }
:where(.pi-pill) {
  border: 1px solid var(--piwin-artifact-border); background: var(--piwin-artifact-surface); color: var(--piwin-artifact-text);
  font: 500 12.5px var(--piwin-artifact-font); padding: 5px 12px; border-radius: 999px; cursor: pointer;
}
:where(.pi-pill:hover) { border-color: var(--piwin-artifact-border-strong); background: var(--piwin-artifact-surface-2); }
:where(.pi-pill.is-on) { background: var(--piwin-artifact-accent); border-color: var(--piwin-artifact-accent); color: var(--piwin-artifact-on-accent); }
:where(.pi-mini) {
  border: 1px solid var(--piwin-artifact-border); background: var(--piwin-artifact-surface); color: var(--piwin-artifact-text);
  font: 500 12px var(--piwin-artifact-font); padding: 4px 10px; border-radius: 7px; cursor: pointer;
}
:where(.pi-mini:hover:not(:disabled)) { background: var(--piwin-artifact-surface-2); border-color: var(--piwin-artifact-border-strong); }
:where(.pi-mini:disabled) { opacity: 0.55; cursor: default; }

:where(.pi-board) {
  border: 1px solid var(--piwin-artifact-border); background: var(--piwin-artifact-surface-2);
  border-radius: var(--piwin-artifact-radius-lg, 12px); padding: 12px; min-width: 0;
}
:where(.pi-board-hd) { font-size: 12px; color: var(--piwin-artifact-muted); margin-bottom: 8px; }
:where(.pi-legend) { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 10px; font-size: 12px; color: var(--piwin-artifact-muted); }
:where(.pi-legend span) { display: inline-flex; align-items: center; gap: 5px; }
:where(.pi-legend b) { color: var(--piwin-artifact-text); font-weight: 600; font-variant-numeric: tabular-nums; }
:where(.pi-sw) { width: 9px; height: 9px; border-radius: 2.5px; display: inline-block; flex: none; background: var(--pi-c, var(--piwin-artifact-accent)); }
:where(.pi-sw-rest) { background: ${line(16)}; }

/* Lab */
:where(.pi-lab-grid) { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 270px), 1fr)); gap: 14px; align-items: start; }
:where(.pi-lab-stack, .pi-lab-side) { display: grid; gap: 10px; min-width: 0; }
:where(.pi-dots) { display: grid; gap: 3px; }
:where(.pi-dot) { aspect-ratio: 1 / 1; border-radius: 2px; background: var(--pi-c, var(--piwin-artifact-accent)); }
:where(.pi-dot-rest) { background: ${line(14)}; }
:where(.pi-bars) { display: grid; gap: 10px; }
:where(.pi-bar-top) { display: flex; justify-content: space-between; gap: 8px; font-size: 12.5px; margin-bottom: 4px; }
:where(.pi-bar-top b) { font-family: var(--piwin-artifact-font-mono); font-variant-numeric: tabular-nums; }
:where(.pi-bar-track) { height: 8px; border-radius: 999px; background: ${line(10)}; overflow: hidden; }
:where(.pi-bar-fill) { height: 100%; border-radius: 999px; background: var(--pi-c, var(--piwin-artifact-accent)); transition: width 0.12s ease; }

:where(.pi-svg) { display: block; width: 100%; height: auto; overflow: visible; }
:where(.pi-grid) { stroke: ${line(10)}; stroke-width: 1; }
:where(.pi-axis) { stroke: ${line(28)}; stroke-width: 1; }
:where(.pi-tick) { fill: var(--piwin-artifact-muted); font: 11px var(--piwin-artifact-font-mono); font-variant-numeric: tabular-nums; }
:where(.pi-curve) { fill: none; stroke: var(--pi-c, var(--piwin-artifact-accent)); stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
:where(.pi-mark-line) { stroke: var(--pi-c, var(--piwin-artifact-warn)); stroke-width: 1.4; stroke-dasharray: 4 3; }
:where(.pi-mark-lbl) { fill: var(--pi-c, var(--piwin-artifact-warn)); font: 600 11px var(--piwin-artifact-font); }

:where(.pi-kpis) { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); gap: 8px; }
:where(.pi-kpi) {
  border: 1px solid color-mix(in srgb, var(--pi-c, var(--piwin-artifact-accent)) 28%, var(--piwin-artifact-border));
  background: color-mix(in srgb, var(--pi-c, var(--piwin-artifact-accent)) 9%, var(--piwin-artifact-surface));
  border-radius: 10px; padding: 10px 12px;
}
:where(.pi-kpi-lbl) { font-size: 12px; color: var(--piwin-artifact-muted); }
:where(.pi-kpi-num) { font-size: 24px; font-weight: 700; line-height: 1.2; color: var(--pi-c, var(--piwin-artifact-accent)); font-variant-numeric: tabular-nums; margin-top: 2px; }
:where(.pi-kpi-note) { font-size: 12px; color: var(--piwin-artifact-text); margin-top: 4px; }

:where(.pi-controls) { display: grid; gap: 8px; padding: 10px 12px; background: var(--piwin-artifact-surface-2); border-radius: 10px; }
:where(.pi-slider-row) { display: flex; align-items: center; gap: 10px; font-size: 12.5px; }
:where(.pi-slider-row label) { color: var(--piwin-artifact-muted); min-width: 78px; font-weight: 500; }
:where(.pi-slider-row input[type="range"]) { flex: 1; min-width: 0; accent-color: var(--piwin-artifact-accent); cursor: pointer; }
:where(.pi-slider-val) { font: 600 12px var(--piwin-artifact-font-mono); min-width: 54px; text-align: right; font-variant-numeric: tabular-nums; }

/* Quiz */
:where(.pi-quiz-q) { font-size: 14.5px; font-weight: 600; line-height: 1.5; color: var(--piwin-artifact-text); }
:where(.pi-quiz-opts) { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 8px; }
:where(.pi-quiz-opt) {
  text-align: left; border: 1px solid var(--piwin-artifact-border); background: var(--piwin-artifact-surface); color: var(--piwin-artifact-text);
  border-radius: 10px; padding: 10px 12px; cursor: pointer; display: flex; align-items: center; gap: 10px; font: 13.5px/1.45 var(--piwin-artifact-font);
}
:where(.pi-quiz-opt:hover) { border-color: var(--piwin-artifact-border-strong); background: var(--piwin-artifact-surface-2); }
:where(.pi-opt-key) {
  width: 24px; height: 24px; border-radius: 6px; flex: none; display: grid; place-items: center;
  background: var(--piwin-artifact-surface-2); border: 1px solid var(--piwin-artifact-border); font: 600 12px var(--piwin-artifact-font-mono);
}
:where(.pi-quiz-opt.is-ok) { border-color: var(--piwin-artifact-ok); background: ${mix('ok', 12)}; }
:where(.pi-quiz-opt.is-ok .pi-opt-key) { background: var(--piwin-artifact-ok); border-color: var(--piwin-artifact-ok); color: var(--piwin-artifact-on-accent); }
:where(.pi-quiz-opt.is-risk) { border-color: var(--piwin-artifact-risk); background: ${mix('risk', 12)}; }
:where(.pi-quiz-opt.is-risk .pi-opt-key) { background: var(--piwin-artifact-risk); border-color: var(--piwin-artifact-risk); color: var(--piwin-artifact-on-accent); }
:where(.pi-quiz-fb) {
  border-radius: 10px; padding: 10px 12px; font-size: 13px; line-height: 1.55;
  border: 1px solid color-mix(in srgb, var(--pi-c, var(--piwin-artifact-accent)) 35%, transparent);
  background: color-mix(in srgb, var(--pi-c, var(--piwin-artifact-accent)) 11%, var(--piwin-artifact-surface));
}
:where(.pi-hints) { display: grid; gap: 8px; padding-top: 10px; border-top: 1px solid var(--piwin-artifact-border); }
:where(.pi-hints-hd) { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--piwin-artifact-muted); font-weight: 600; }
:where(.pi-hint) { background: var(--piwin-artifact-surface-2); border-radius: 8px; padding: 8px 11px; font-size: 13px; line-height: 1.5; }
:where(.pi-hint.is-locked .pi-hint-txt) { filter: blur(4px); user-select: none; opacity: 0.55; }

/* X-Ray */
:where(.pi-xray-svg) { height: 92px; }
:where(.pi-arc) { fill: none; stroke: var(--pi-c, var(--piwin-artifact-accent)); stroke-linecap: round; }
:where(.pi-arc-lbl) { fill: var(--pi-c, var(--piwin-artifact-accent)); text-anchor: middle; font: 650 11px var(--piwin-artifact-font-mono); }
:where(.pi-xray-row) { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
:where(.pi-tok) {
  flex: 1 1 auto; text-align: center; border: 1px solid var(--piwin-artifact-border); background: var(--piwin-artifact-surface); color: var(--piwin-artifact-text);
  border-radius: 8px; padding: 7px 8px; font: 500 13px var(--piwin-artifact-font-mono); cursor: pointer; position: relative;
}
:where(.pi-tok:hover) { border-color: var(--piwin-artifact-accent); }
:where(.pi-tok.is-sel) { background: var(--piwin-artifact-accent); border-color: var(--piwin-artifact-accent); color: var(--piwin-artifact-on-accent); }
:where(.pi-tok.is-rel) {
  background: color-mix(in srgb, var(--pi-c, var(--piwin-artifact-accent)) var(--pi-w, 16%), var(--piwin-artifact-surface));
  border-color: color-mix(in srgb, var(--pi-c, var(--piwin-artifact-accent)) 65%, var(--piwin-artifact-border));
}
:where(.pi-tok-bar) {
  position: absolute; left: 4px; right: 4px; bottom: 3px; height: 3px; border-radius: 2px;
  background: var(--pi-c, var(--piwin-artifact-accent)); transform-origin: center;
}
:where(.pi-xray-desc) { font-size: 13px; color: var(--piwin-artifact-text); line-height: 1.5; }
:where(.pi-xray-desc code) { font: 12px var(--piwin-artifact-font-mono); background: var(--piwin-artifact-surface-2); padding: 1px 5px; border-radius: 4px; }

/* Follow-up chip */
:where(.pi-foot) { display: flex; justify-content: flex-end; gap: 8px; }
:where(.pi-ask) {
  border: 1px solid var(--piwin-artifact-border); background: var(--piwin-artifact-surface-2); color: var(--piwin-artifact-text);
  font: 500 12px var(--piwin-artifact-font); padding: 5px 11px; border-radius: 8px; cursor: pointer;
}
:where(.pi-ask:hover) { border-color: var(--piwin-artifact-accent); color: var(--piwin-artifact-accent); background: var(--piwin-artifact-surface); }
`;
}
