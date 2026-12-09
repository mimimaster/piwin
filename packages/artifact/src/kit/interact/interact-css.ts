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

:where(.pi-pills) { display: flex; flex-wrap: wrap; gap: 6px; }
:where(.pi-pill) {
  border: 1px solid var(--piwin-artifact-border-strong); background: transparent; color: var(--piwin-artifact-muted);
  font: 500 12px var(--piwin-artifact-font); padding: 4px 12px; border-radius: 999px; cursor: pointer;
}
:where(.pi-pill:hover) { border-color: var(--piwin-artifact-border-strong); background: var(--piwin-artifact-surface-2); color: var(--piwin-artifact-text); }
:where(.pi-pill.is-on) { background: var(--piwin-artifact-text); border-color: var(--piwin-artifact-text); color: var(--piwin-artifact-surface); }
:where(.pi-mini) {
  border: 1px solid var(--piwin-artifact-border-strong); background: var(--piwin-artifact-surface); color: var(--piwin-artifact-text);
  font: 500 12px var(--piwin-artifact-font); padding: 4px 11px; border-radius: 999px; box-shadow: var(--piwin-artifact-shadow-1); cursor: pointer;
}
:where(.pi-mini:hover:not(:disabled)) { background: var(--piwin-artifact-surface-2); border-color: var(--piwin-artifact-text); }
:where(.pi-mini:disabled) { opacity: 0.5; cursor: default; box-shadow: none; }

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

/* Lab: full-width top KPI strip + equal-height chart & sliders below (zero blank void) */
:where(.pi-lab-grid) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; align-items: stretch; }
:where(.pi-lab-stack) { display: grid; gap: 10px; min-width: 0; }
:where(.pi-lab-side) { display: contents; }
:where(.pi-lab-grid > :not(.pi-lab-side)) { order: 2; display: flex; flex-direction: column; min-width: 0; }
:where(.pi-lab-grid > :not(.pi-lab-side) > .pi-board) { flex: 1; display: flex; flex-direction: column; justify-content: center; padding: 14px 22px 14px 14px; }
@media (max-width: 520px) { :where(.pi-lab-grid) { grid-template-columns: minmax(0, 1fr); } }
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

:where(.pi-kpis) { grid-column: 1 / -1; order: 1; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 148px), 1fr)); gap: 10px; }
:where(.pi-kpi) {
  min-width: 0; border: 1px solid var(--piwin-artifact-border); background: var(--piwin-artifact-surface);
  box-shadow: var(--piwin-artifact-shadow-1); border-radius: 10px; padding: 10px 12px;
}
:where(.pi-kpi-lbl) { display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; font-weight: 500; color: var(--piwin-artifact-muted); }
:where(.pi-kpi-lbl)::before { content: ""; width: 6px; height: 6px; border-radius: 999px; background: var(--pi-c, var(--piwin-artifact-accent)); flex: none; }
:where(.pi-kpi-num) { font-size: clamp(18px, 2.6vw, 22px); font-weight: 650; letter-spacing: -0.02em; line-height: 1.2; color: var(--piwin-artifact-text); font-variant-numeric: tabular-nums; white-space: nowrap; margin-top: 4px; }
:where(.pi-kpi-note) { font-size: 11.5px; color: var(--piwin-artifact-muted); margin-top: 3px; }

:where(.pi-controls) {
  order: 3; display: flex; flex-direction: column; justify-content: center; gap: 11px; padding: 13px 15px;
  background: var(--piwin-artifact-surface-2); border: 1px solid var(--piwin-artifact-border); border-radius: var(--piwin-artifact-radius-lg, 12px); min-width: 0;
}
:where(.pi-slider-row) { display: flex; align-items: center; gap: 10px; font-size: 12.5px; min-width: 0; }
:where(.pi-slider-row label) { color: var(--piwin-artifact-muted); min-width: 0; font-weight: 500; white-space: nowrap; }
:where(.pi-slider-row input[type="range"]) {
  flex: 1; width: 100%; min-width: 48px; -webkit-appearance: none; appearance: none; height: 4px; border-radius: 999px;
  background: ${line(14)}; accent-color: var(--piwin-artifact-text); cursor: pointer; outline: none;
}
:where(.pi-slider-row input[type="range"])::-webkit-slider-thumb {
  -webkit-appearance: none; appearance: none; width: 14px; height: 14px; border-radius: 999px;
  background: var(--piwin-artifact-text); border: 2px solid var(--piwin-artifact-surface); box-shadow: var(--piwin-artifact-shadow-1); cursor: pointer;
}
:where(.pi-slider-val) { font: 600 12px var(--piwin-artifact-font-mono); min-width: 44px; text-align: right; font-variant-numeric: tabular-nums; }

/* Quiz */
:where(.pi-quiz-head) { display: grid; gap: 10px; min-width: 0; }
:where(.pi-quiz-q) { font-size: 14.5px; font-weight: 600; line-height: 1.55; color: var(--piwin-artifact-text); }
:where(.pi-quiz-q code) { font: 500 12.5px var(--piwin-artifact-font-mono); padding: 1px 6px; border-radius: 5px; background: var(--piwin-artifact-surface-2); border: 1px solid var(--piwin-artifact-border); }
:where(.pi-quiz-code) {
  position: relative; margin: 0; padding: 13px 16px; border-radius: 10px;
  border: 1px solid var(--piwin-artifact-border); background: var(--piwin-artifact-surface-2);
  font: 500 12.5px/1.65 var(--piwin-artifact-font-mono); color: var(--piwin-artifact-text); overflow-x: auto;
}
:where(.pi-quiz-code code) { font: inherit; }
:where(.pi-hl-k) { font-style: normal; color: var(--piwin-artifact-accent); font-weight: 600; }
:where(.pi-hl-s) { font-style: normal; color: var(--piwin-artifact-ok); }
:where(.pi-hl-n) { font-style: normal; color: var(--piwin-artifact-warn); }
:where(.pi-hl-c) { font-style: italic; color: var(--piwin-artifact-muted); }
:where(.pi-code-lang) {
  position: absolute; top: 8px; right: 10px; font: 600 10px/1 var(--piwin-artifact-font-mono);
  text-transform: uppercase; letter-spacing: 0.04em; color: var(--piwin-artifact-muted);
  padding: 2px 6px; border-radius: 4px; background: var(--piwin-artifact-surface); border: 1px solid var(--piwin-artifact-border);
}
:where(.pi-quiz-opts) { display: grid; grid-template-columns: minmax(0, 1fr); gap: 9px; }
:where(.pi-quiz-opts:has(> :nth-child(2):last-child), .pi-quiz-opts:has(> :nth-child(4):last-child)) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
@media (max-width: 520px) { :where(.pi-quiz-opts) { grid-template-columns: minmax(0, 1fr) !important; } }
:where(.pi-quiz-opt) {
  text-align: left; border: 1px solid var(--piwin-artifact-border-strong); background: var(--piwin-artifact-surface); color: var(--piwin-artifact-text);
  box-shadow: var(--piwin-artifact-shadow-1); border-radius: 10px; padding: 11px 13px; cursor: pointer;
  display: flex; align-items: center; gap: 10px; font: 13px/1.45 var(--piwin-artifact-font); min-width: 0;
}
:where(.pi-quiz-opt:hover) { border-color: var(--piwin-artifact-text); background: var(--piwin-artifact-surface-2); }
:where(.pi-opt-key) {
  width: 24px; height: 24px; border-radius: 6px; flex: none; display: grid; place-items: center;
  background: var(--piwin-artifact-surface-2); border: 1px solid var(--piwin-artifact-border-strong); font: 600 11.5px var(--piwin-artifact-font-mono);
}
:where(.pi-opt-lbl) { min-width: 0; word-break: break-word; }
:where(.pi-quiz-opt.is-ok) { border-color: var(--piwin-artifact-ok); background: ${mix('ok', 11)}; }
:where(.pi-quiz-opt.is-ok .pi-opt-key) { background: var(--piwin-artifact-ok); border-color: var(--piwin-artifact-ok); color: var(--piwin-artifact-on-accent); }
:where(.pi-quiz-opt.is-risk) { border-color: var(--piwin-artifact-risk); background: ${mix('risk', 10)}; }
:where(.pi-quiz-opt.is-risk .pi-opt-key) { background: var(--piwin-artifact-risk); border-color: var(--piwin-artifact-risk); color: var(--piwin-artifact-on-accent); }
:where(.pi-quiz-fb) {
  border-radius: 10px; padding: 11px 13px; font-size: 13px; line-height: 1.55;
  border: 1px solid color-mix(in srgb, var(--pi-c, var(--piwin-artifact-accent)) 40%, transparent);
  background: color-mix(in srgb, var(--pi-c, var(--piwin-artifact-accent)) 9%, var(--piwin-artifact-surface));
}
:where(.pi-hints) { display: grid; gap: 8px; padding-top: 12px; border-top: 1px solid var(--piwin-artifact-border); }
:where(.pi-hints-hd) { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--piwin-artifact-muted); font-weight: 600; }
:where(.pi-hint) {
  width: 100%; text-align: left; display: flex; flex-direction: column; gap: 5px;
  background: var(--piwin-artifact-surface-2); border: 1px solid var(--piwin-artifact-border); border-radius: 9px;
  padding: 9px 12px; font: 12.5px/1.55 var(--piwin-artifact-font); color: var(--piwin-artifact-text); cursor: default;
}
:where(.pi-hint-hd) { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; }
:where(.pi-hint-hd b) { font-weight: 600; color: var(--piwin-artifact-text); }
:where(.pi-hint-cue) { font-size: 11.5px; color: var(--piwin-artifact-muted); }
:where(.pi-hint:not(.is-locked) .pi-hint-cue) { display: none; }
:where(.pi-hint.is-locked) { cursor: pointer; background: var(--piwin-artifact-surface); border-style: dashed; border-color: var(--piwin-artifact-border-strong); }
:where(.pi-hint.is-locked:hover) { background: var(--piwin-artifact-surface-2); border-color: var(--piwin-artifact-text); }
:where(.pi-hint.is-locked .pi-hint-txt) { display: none; }

/* X-Ray */
:where(.pi-xray-board) { overflow-x: auto; scrollbar-width: thin; }
:where(.pi-xray-canvas) { position: relative; width: max-content; min-width: 100%; }
:where(.pi-xray-svg) { display: block; width: auto; height: auto; overflow: visible; }
:where(.pi-arc) { fill: none; stroke: var(--pi-c, var(--piwin-artifact-accent)); stroke-linecap: round; }
:where(.pi-arc-dot) { fill: var(--pi-c, var(--piwin-artifact-accent)); }
:where(.pi-arc-src) { fill: var(--piwin-artifact-text); }
:where(.pi-arc-lbl) {
  fill: var(--pi-c, var(--piwin-artifact-accent)); text-anchor: middle; font: 600 11px var(--piwin-artifact-font);
  paint-order: stroke; stroke: var(--piwin-artifact-surface-2); stroke-width: 5px; stroke-linejoin: round;
}
:where(.pi-xray-row) { display: flex; flex-wrap: nowrap; gap: 4px; margin-top: 2px; }
:where(.pi-tok) {
  flex: 1 0 auto; white-space: nowrap; text-align: center;
  border: 1px solid var(--piwin-artifact-border-strong); background: var(--piwin-artifact-surface); color: var(--piwin-artifact-text);
  box-shadow: var(--piwin-artifact-shadow-1); border-radius: 7px; padding: 6px 7px 9px; font: 500 11px var(--piwin-artifact-font-mono); cursor: pointer; position: relative;
}
:where(.pi-tok:hover) { border-color: var(--piwin-artifact-text); }
:where(.pi-tok.is-sel) { background: var(--piwin-artifact-text); border-color: var(--piwin-artifact-text); color: var(--piwin-artifact-surface); }
:where(.pi-tok.is-rel) {
  background: color-mix(in srgb, var(--pi-c, var(--piwin-artifact-accent)) var(--pi-w, 12%), var(--piwin-artifact-surface));
  border-color: color-mix(in srgb, var(--pi-c, var(--piwin-artifact-accent)) 55%, var(--piwin-artifact-border));
}
:where(.pi-tok-bar) {
  position: absolute; left: 6px; right: 6px; bottom: 3px; height: 2.5px; border-radius: 999px;
  background: var(--pi-c, var(--piwin-artifact-accent)); transform-origin: center;
}
:where(.pi-xray-desc) { display: flex; flex-direction: column; gap: 8px; font-size: 12.5px; color: var(--piwin-artifact-muted); line-height: 1.5; }
:where(.pi-xray-rel-bar) { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
:where(.pi-xray-focus) { display: inline-flex; align-items: center; gap: 5px; font-weight: 600; color: var(--piwin-artifact-text); }
:where(.pi-xray-chip) {
  display: inline-flex; align-items: center; gap: 6px; padding: 3px 9px; border-radius: 999px; cursor: pointer;
  border: 1px solid color-mix(in srgb, var(--pi-c, var(--piwin-artifact-accent)) 35%, var(--piwin-artifact-border));
  background: color-mix(in srgb, var(--pi-c, var(--piwin-artifact-accent)) 8%, var(--piwin-artifact-surface));
  color: var(--piwin-artifact-text); font: 12px var(--piwin-artifact-font);
}
:where(.pi-xray-chip:hover) { border-color: var(--pi-c, var(--piwin-artifact-accent)); }
:where(.pi-xray-chip span) { color: var(--piwin-artifact-muted); font-size: 11.5px; }
:where(.pi-xray-desc code) { font: 500 11.5px var(--piwin-artifact-font-mono); background: var(--piwin-artifact-surface-2); padding: 1px 5px; border-radius: 4px; color: var(--piwin-artifact-text); }
:where(.pi-xray-note) { font-size: 12.5px; color: var(--piwin-artifact-muted); }

/* Follow-up chip */
:where(.pi-foot) { display: flex; justify-content: flex-end; gap: 8px; }
:where(.pi-ask) {
  border: 1px solid var(--piwin-artifact-border-strong); background: var(--piwin-artifact-surface); color: var(--piwin-artifact-text);
  font: 500 12px var(--piwin-artifact-font); padding: 5px 12px; border-radius: 999px; box-shadow: var(--piwin-artifact-shadow-1); cursor: pointer;
}
:where(.pi-ask:hover) { border-color: var(--piwin-artifact-text); background: var(--piwin-artifact-surface-2); }
`;
}
