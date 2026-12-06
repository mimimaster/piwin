/**
 * Interactive artifact kit runtime (ADR 0105): shared helpers, safe bridge
 * ask-chip helper, and MutationObserver boot for `lab`, `quiz`, and `xray`.
 *
 * Plain ES5-ish JS kept as String.raw: no template literals, no eval/Function,
 * no fetch/XHR, no parent/top window references.
 */
export const ARTIFACT_INTERACT_HELPERS = String.raw`
var INTERACT = {};
var ITONE = { warn: 1, accent: 1, ok: 1, risk: 1, info: 1, muted: 1 };
function own(map, key) { return !!map && Object.prototype.hasOwnProperty.call(map, key); }
function iObj(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
function iArr(value, max) { return Array.isArray(value) ? value.slice(0, max || 200) : []; }
function iNum(value, fallback) { var n = Number(value); return isFinite(n) ? n : (fallback || 0); }
function iEsc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
    return c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;';
  });
}
function it(tone) { return typeof tone === 'string' && ITONE[tone] ? ' data-t="' + tone + '"' : ''; }
function iq(value) { return Math.round(value * 10) / 10; }
function iFmt(value, digits) {
  var n = iNum(value, 0);
  if (typeof digits === 'number' && isFinite(digits)) {
    var d = Math.max(0, Math.min(6, Math.round(digits)));
    return n.toFixed(d);
  }
  if (Math.abs(n - Math.round(n)) < 1e-9) return String(Math.round(n));
  return String(Math.round(n * 100) / 100);
}
function iTemplate(tpl, ctx) {
  return String(tpl == null ? '' : tpl).replace(/\{([a-zA-Z0-9_]+)\}/g, function (_, k) {
    if (!own(ctx, k)) return '';
    var v = ctx[k];
    return typeof v === 'number' ? iFmt(v) : String(v == null ? '' : v);
  });
}
function iCanAsk() {
  return !!(window.piwinArtifact && typeof window.piwinArtifact.postAction === 'function');
}
function iAsk(text) {
  if (!iCanAsk() || !text) return;
  window.piwinArtifact.postAction('composer/propose-text', { text: String(text).slice(0, 4000) });
}
function iAskBar(askSpec, getCtx) {
  var ask = iObj(askSpec);
  if (!ask.prompt || !iCanAsk()) return null;
  var bar = document.createElement('div');
  bar.className = 'pi-foot';
  var btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pi-ask';
  btn.textContent = ask.label ? String(ask.label) : '带着当前状态继续问';
  btn.addEventListener('click', function () {
    iAsk(iTemplate(ask.prompt, getCtx ? getCtx() : {}));
  });
  bar.appendChild(btn);
  return bar;
}
function iReadSpec(figure) {
  var script = figure.querySelector('script[type="application/json"]');
  if (!script) return null;
  try { return JSON.parse(script.textContent || 'null'); } catch (error) { return null; }
}
function iStageOf(figure) {
  var stage = document.createElement('div');
  stage.className = 'pi-stage';
  var caption = figure.querySelector('figcaption');
  if (caption && caption.parentNode === figure) figure.insertBefore(stage, caption);
  else figure.appendChild(stage);
  return stage;
}
`;

export const ARTIFACT_INTERACT_BOOT = String.raw`
var INTERACT_SELECTOR = 'figure[data-piwin-lab]:not([data-piwin-interact-ready]),' +
  'figure[data-piwin-quiz]:not([data-piwin-interact-ready]),' +
  'figure[data-piwin-xray]:not([data-piwin-interact-ready])';

function kindOfFigure(figure) {
  if (figure.hasAttribute('data-piwin-lab')) return 'lab';
  if (figure.hasAttribute('data-piwin-quiz')) return 'quiz';
  if (figure.hasAttribute('data-piwin-xray')) return 'xray';
  return '';
}

function hydrateInteract(root) {
  var figures = (root || document).querySelectorAll(INTERACT_SELECTOR);
  for (var i = 0; i < figures.length; i++) {
    var fig = figures[i];
    var kind = kindOfFigure(fig);
    if (!own(INTERACT, kind)) continue;
    var spec = iReadSpec(fig);
    if (!spec) continue;
    fig.setAttribute('data-piwin-interact-ready', '');
    INTERACT[kind](fig, iObj(spec));
  }
}

var interactScheduled = false;
function scheduleInteract() {
  if (interactScheduled) return;
  interactScheduled = true;
  (window.requestAnimationFrame || setTimeout)(function () {
    interactScheduled = false;
    hydrateInteract(document);
  });
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', function () { hydrateInteract(document); });
} else {
  hydrateInteract(document);
}
if (typeof MutationObserver === 'function') {
  new MutationObserver(scheduleInteract).observe(document.documentElement, { childList: true, subtree: true });
}
`;
