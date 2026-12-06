/* piwin artifact interact 1.0.0 */
(function () {
'use strict';
if (window.__piwinInteract) return;
window.__piwinInteract = '1.0.0';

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

var LAB_FUNCS = {
  min: function (a) { return a.length ? Math.min.apply(Math, a) : 0; },
  max: function (a) { return a.length ? Math.max.apply(Math, a) : 0; },
  abs: function (a) { return Math.abs(a[0] || 0); },
  round: function (a) { return Math.round(a[0] || 0); },
  floor: function (a) { return Math.floor(a[0] || 0); },
  ceil: function (a) { return Math.ceil(a[0] || 0); },
  sqrt: function (a) { var v = a[0] || 0; return v < 0 ? 0 : Math.sqrt(v); },
  log: function (a) { var v = a[0] || 0; return v <= 0 ? 0 : Math.log(v); },
  exp: function (a) { return Math.exp(Math.max(-60, Math.min(60, a[0] || 0))); },
  sin: function (a) { return Math.sin(a[0] || 0); },
  cos: function (a) { return Math.cos(a[0] || 0); },
  tan: function (a) { return Math.tan(a[0] || 0); },
  clamp: function (a) { return Math.max(a[1] || 0, Math.min(a[2] || 0, a[0] || 0)); }
};

function tokenizeExpr(raw) {
  var src = String(raw == null ? '' : raw).slice(0, 240);
  var out = [], i = 0, n = src.length;
  while (i < n && out.length < 128) {
    var ch = src.charAt(i);
    if (ch <= ' ') { i += 1; continue; }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && src.charAt(i + 1) >= '0' && src.charAt(i + 1) <= '9')) {
      var start = i, dot = false;
      while (i < n) {
        var c = src.charAt(i);
        if (c >= '0' && c <= '9') { i += 1; }
        else if (c === '.' && !dot) { dot = true; i += 1; }
        else break;
      }
      out.push({ t: 'n', v: Number(src.slice(start, i)) });
      continue;
    }
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      var idStart = i;
      while (i < n) {
        var ic = src.charAt(i);
        if ((ic >= 'a' && ic <= 'z') || (ic >= 'A' && ic <= 'Z') || (ic >= '0' && ic <= '9') || ic === '_') i += 1;
        else break;
      }
      out.push({ t: 'i', v: src.slice(idStart, i) });
      continue;
    }
    if ('+-*/^(),'.indexOf(ch) !== -1) { out.push({ t: 'o', v: ch }); i += 1; continue; }
    return null;
  }
  return out;
}

function evalExpr(expr, env) {
  if (typeof expr === 'number') return isFinite(expr) ? expr : 0;
  var key = typeof expr === 'string' ? expr.trim() : '';
  if (!key) return 0;
  if (own(env, key)) return iNum(env[key], 0);
  var toks = tokenizeExpr(key);
  if (!toks || !toks.length) return 0;
  var pos = 0, depth = 0;
  function peek() { return toks[pos] || null; }
  function next() { return toks[pos++] || null; }
  function parseAdd() {
    var left = parseMul();
    while (peek() && peek().t === 'o' && (peek().v === '+' || peek().v === '-')) {
      var op = next().v, right = parseMul();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }
  function parseMul() {
    var left = parsePow();
    while (peek() && peek().t === 'o' && (peek().v === '*' || peek().v === '/')) {
      var op = next().v, right = parsePow();
      left = op === '*' ? left * right : (right === 0 ? 0 : left / right);
    }
    return left;
  }
  function parsePow() {
    var base = parseUnary();
    if (peek() && peek().t === 'o' && peek().v === '^') {
      next();
      var exp = parsePow();
      var p = Math.pow(base, exp);
      return isFinite(p) ? p : 0;
    }
    return base;
  }
  function parseUnary() {
    if (peek() && peek().t === 'o' && (peek().v === '+' || peek().v === '-')) {
      var op = next().v, val = parseUnary();
      return op === '-' ? -val : val;
    }
    return parsePrimary();
  }
  function parsePrimary() {
    if (depth > 24) return 0;
    depth += 1;
    var tok = next(), val = 0;
    if (!tok) { depth -= 1; return 0; }
    if (tok.t === 'n') { val = isFinite(tok.v) ? tok.v : 0; }
    else if (tok.t === 'o' && tok.v === '(') {
      val = parseAdd();
      if (peek() && peek().t === 'o' && peek().v === ')') next();
    } else if (tok.t === 'i') {
      var name = tok.v;
      if (peek() && peek().t === 'o' && peek().v === '(') {
        next();
        var args = [];
        if (!peek() || peek().t !== 'o' || peek().v !== ')') {
          args.push(parseAdd());
          while (peek() && peek().t === 'o' && peek().v === ',') { next(); args.push(parseAdd()); }
        }
        if (peek() && peek().t === 'o' && peek().v === ')') next();
        val = own(LAB_FUNCS, name) ? LAB_FUNCS[name](args) : 0;
      } else if (own(env, name)) { val = iNum(env[name], 0); }
      else if (name === 'pi' || name === 'PI') { val = Math.PI; }
      else if (name === 'e' || name === 'E') { val = Math.E; }
    }
    depth -= 1;
    return isFinite(val) ? val : 0;
  }
  var result = parseAdd();
  return isFinite(result) ? result : 0;
}

function renderLabDots(view, env) {
  var total = Math.max(10, Math.min(400, Math.round(iNum(view.total, 100))));
  var cols = Math.max(5, Math.min(25, Math.round(iNum(view.cols, total >= 250 ? 25 : 20))));
  var segs = iArr(view.segments, 8);
  var counts = [], used = 0;
  for (var s = 0; s < segs.length; s++) {
    var seg = iObj(segs[s]);
    var c = Math.max(0, Math.min(total - used, Math.round(evalExpr(seg.count, env))));
    counts.push({ label: seg.label == null ? '' : String(seg.label), count: c, tone: seg.tone });
    used += c;
  }
  var rest = Math.max(0, total - used);
  var cells = '';
  for (var i = 0; i < counts.length; i++) {
    var tAttr = it(counts[i].tone || 'accent');
    for (var k = 0; k < counts[i].count; k++) cells += '<span class="pi-dot"' + tAttr + '></span>';
  }
  var restTone = it(view.restTone);
  for (var r = 0; r < rest; r++) cells += '<span class="pi-dot pi-dot-rest"' + restTone + '></span>';
  var legend = counts.map(function (item) {
    return '<span><i class="pi-sw"' + it(item.tone || 'accent') + '></i>' + iEsc(item.label) + ' <b>' + item.count + '</b></span>';
  });
  if (rest > 0 && view.restLabel) {
    legend.push('<span><i class="pi-sw pi-sw-rest"' + restTone + '></i>' + iEsc(view.restLabel) + ' <b>' + rest + '</b></span>');
  }
  return '<div class="pi-board">' +
    (view.title ? '<div class="pi-board-hd">' + iEsc(iTemplate(view.title, env)) + '</div>' : '') +
    '<div class="pi-dots" style="grid-template-columns:repeat(' + cols + ',1fr)">' + cells + '</div>' +
    '<div class="pi-legend">' + legend.join('') + '</div></div>';
}

function renderLabBars(view, env) {
  var items = iArr(view.items, 16).map(function (raw) {
    var itSpec = iObj(raw);
    return {
      label: itSpec.label == null ? '' : String(itSpec.label),
      val: evalExpr(itSpec.value, env),
      max: itSpec.max == null ? null : evalExpr(itSpec.max, env),
      unit: itSpec.unit == null ? '' : String(itSpec.unit),
      digits: itSpec.digits,
      tone: itSpec.tone || 'accent'
    };
  });
  var autoMax = 1e-9;
  for (var i = 0; i < items.length; i++) autoMax = Math.max(autoMax, Math.abs(items[i].val));
  var rows = items.map(function (item) {
    var cap = item.max != null && item.max > 0 ? item.max : autoMax;
    var pct = Math.max(0, Math.min(100, (Math.max(0, item.val) / cap) * 100));
    return '<div class="pi-bar-row">' +
      '<div class="pi-bar-top"><span>' + iEsc(item.label) + '</span><b>' + iEsc(iFmt(item.val, item.digits) + item.unit) + '</b></div>' +
      '<div class="pi-bar-track"><div class="pi-bar-fill"' + it(item.tone) + ' style="width:' + iq(pct) + '%"></div></div></div>';
  });
  return '<div class="pi-board"><div class="pi-bars">' + rows.join('') + '</div></div>';
}

function renderLabCurve(view, env) {
  var xSpec = iObj(view.x), ySpec = iObj(view.y);
  var xMin = iNum(xSpec.min, 0), xMax = iNum(xSpec.max, 10);
  if (xMax <= xMin) xMax = xMin + 1;
  var steps = Math.max(12, Math.min(160, Math.round(iNum(xSpec.steps, 64))));
  var seriesSpec = iArr(view.series, 6);
  var sampled = [], yMin = Infinity, yMax = -Infinity;
  for (var s = 0; s < seriesSpec.length; s++) {
    var ser = iObj(seriesSpec[s]), pts = [];
    for (var i = 0; i <= steps; i++) {
      var xv = xMin + ((xMax - xMin) * i) / steps;
      var local = {};
      for (var k in env) if (own(env, k)) local[k] = env[k];
      local.x = xv;
      var yv = evalExpr(ser.expr, local);
      pts.push([xv, yv]);
      if (yv < yMin) yMin = yv;
      if (yv > yMax) yMax = yv;
    }
    sampled.push({ label: ser.label == null ? '' : String(ser.label), tone: ser.tone || 'accent', pts: pts });
  }
  if (ySpec.min != null) yMin = iNum(ySpec.min, yMin);
  if (ySpec.max != null) yMax = iNum(ySpec.max, yMax);
  if (!isFinite(yMin) || !isFinite(yMax) || yMax <= yMin) { yMin = 0; yMax = 1; }
  var W = 400, H = 200, L = 40, R = 14, T = 14, B = 28, pw = W - L - R, ph = H - T - B;
  function sx(x) { return L + ((x - xMin) / (xMax - xMin)) * pw; }
  function sy(y) { return T + ph - ((y - yMin) / (yMax - yMin)) * ph; }
  var unit = ySpec.unit == null ? '' : String(ySpec.unit);
  var body = '';
  for (var g = 0; g <= 3; g++) {
    var gy = T + (ph * g) / 3;
    var gv = yMax - ((yMax - yMin) * g) / 3;
    body += '<line class="pi-grid" x1="' + L + '" y1="' + iq(gy) + '" x2="' + (W - R) + '" y2="' + iq(gy) + '"/>';
    body += '<text class="pi-tick" x="' + (L - 5) + '" y="' + iq(gy + 3.5) + '" text-anchor="end">' + iEsc(iFmt(gv, 1) + unit) + '</text>';
  }
  body += '<line class="pi-axis" x1="' + L + '" y1="' + (T + ph) + '" x2="' + (W - R) + '" y2="' + (T + ph) + '"/>';
  body += '<text class="pi-tick" x="' + L + '" y="' + (H - 8) + '">' + iEsc(iFmt(xMin)) + '</text>';
  body += '<text class="pi-tick" x="' + (W - R) + '" y="' + (H - 8) + '" text-anchor="end">' + iEsc(iFmt(xMax)) + '</text>';
  if (xSpec.label) body += '<text class="pi-tick" x="' + iq(L + pw / 2) + '" y="' + (H - 8) + '" text-anchor="middle">' + iEsc(xSpec.label) + '</text>';
  var legend = [];
  for (var si = 0; si < sampled.length; si++) {
    var d = sampled[si].pts.map(function (p, idx) {
      return (idx === 0 ? 'M' : 'L') + iq(sx(p[0])) + ' ' + iq(sy(p[1]));
    }).join(' ');
    body += '<path class="pi-curve"' + it(sampled[si].tone) + ' d="' + d + '"/>';
    if (sampled[si].label) legend.push('<span><i class="pi-sw"' + it(sampled[si].tone) + '></i>' + iEsc(sampled[si].label) + '</span>');
  }
  var marks = iArr(view.marks, 8);
  for (var m = 0; m < marks.length; m++) {
    var mk = iObj(marks[m]), mx = evalExpr(mk.x, env);
    if (mx >= xMin && mx <= xMax) {
      var px = sx(mx);
      body += '<line class="pi-mark-line"' + it(mk.tone || 'warn') + ' x1="' + iq(px) + '" y1="' + T + '" x2="' + iq(px) + '" y2="' + (T + ph) + '"/>';
      if (mk.label) body += '<text class="pi-mark-lbl"' + it(mk.tone || 'warn') + ' x="' + iq(px + 4) + '" y="' + (T + 11) + '">' + iEsc(iTemplate(mk.label, env)) + '</text>';
    }
  }
  return '<div class="pi-board"><svg class="pi-svg" viewBox="0 0 ' + W + ' ' + H + '">' + body + '</svg>' +
    (legend.length ? '<div class="pi-legend">' + legend.join('') + '</div>' : '') + '</div>';
}

INTERACT.lab = function (figure, spec) {
  var stage = iStageOf(figure);
  var sliders = iArr(spec.sliders, 10).map(function (raw, idx) {
    var s = iObj(raw);
    var min = iNum(s.min, 0), max = iNum(s.max, 100);
    if (max <= min) max = min + 1;
    var val = Math.max(min, Math.min(max, iNum(s.value, min)));
    return {
      id: typeof s.id === 'string' && s.id ? s.id : ('v' + idx),
      label: s.label == null ? ('参数 ' + (idx + 1)) : String(s.label),
      min: min, max: max,
      step: iNum(s.step, (max - min) / 100) || 1,
      value: val,
      unit: s.unit == null ? '' : String(s.unit),
      digits: s.digits
    };
  });
  var presets = iArr(spec.presets, 8);
  var compute = iObj(spec.compute);
  var kpis = iArr(spec.kpis, 6);
  var view = iObj(spec.view);
  var values = {};
  for (var i = 0; i < sliders.length; i++) values[sliders[i].id] = sliders[i].value;

  var presetEl = null;
  if (presets.length) {
    presetEl = document.createElement('div');
    presetEl.className = 'pi-pills';
    stage.appendChild(presetEl);
  }
  var bodyEl = document.createElement('div');
  bodyEl.className = view.kind ? 'pi-lab-grid' : 'pi-lab-stack';
  var viewEl = view.kind ? document.createElement('div') : null;
  var sideEl = document.createElement('div');
  sideEl.className = 'pi-lab-side';
  var kpiEl = document.createElement('div');
  kpiEl.className = 'pi-kpis';
  var ctrlEl = document.createElement('div');
  ctrlEl.className = 'pi-controls';
  if (viewEl) bodyEl.appendChild(viewEl);
  sideEl.appendChild(kpiEl);
  if (sliders.length) sideEl.appendChild(ctrlEl);
  bodyEl.appendChild(sideEl);
  stage.appendChild(bodyEl);

  var inputs = {}, valSpans = {};
  sliders.forEach(function (s) {
    var row = document.createElement('div');
    row.className = 'pi-slider-row';
    var lbl = document.createElement('label');
    lbl.textContent = s.label;
    var input = document.createElement('input');
    input.type = 'range';
    input.min = String(s.min);
    input.max = String(s.max);
    input.step = String(s.step);
    input.value = String(s.value);
    input.setAttribute('aria-label', s.label);
    var out = document.createElement('span');
    out.className = 'pi-slider-val';
    input.addEventListener('input', function () {
      values[s.id] = iNum(input.value, s.value);
      activePreset = -1;
      paint();
    });
    row.appendChild(lbl); row.appendChild(input); row.appendChild(out);
    ctrlEl.appendChild(row);
    inputs[s.id] = input;
    valSpans[s.id] = out;
  });

  var activePreset = presets.length ? 0 : -1;
  var lastEnv = {};

  function computeEnv() {
    var env = {};
    for (var k in values) if (own(values, k)) env[k] = values[k];
    for (var ck in compute) if (own(compute, ck)) env[ck] = evalExpr(compute[ck], env);
    lastEnv = env;
    return env;
  }

  function paint() {
    var env = computeEnv();
    for (var i = 0; i < sliders.length; i++) {
      var s = sliders[i];
      valSpans[s.id].textContent = iFmt(values[s.id], s.digits) + s.unit;
    }
    if (presetEl) {
      presetEl.innerHTML = presets.map(function (p, idx) {
        var label = iObj(p).label == null ? ('预设 ' + (idx + 1)) : String(iObj(p).label);
        return '<button type="button" class="pi-pill' + (idx === activePreset ? ' is-on' : '') + '" data-pi-preset="' + idx + '">' + iEsc(label) + '</button>';
      }).join('');
    }
    kpiEl.innerHTML = kpis.map(function (raw) {
      var k = iObj(raw);
      var v = evalExpr(k.value, env);
      var unit = k.unit == null ? '' : String(k.unit);
      return '<div class="pi-kpi"' + it(k.tone || 'accent') + '>' +
        '<div class="pi-kpi-lbl">' + iEsc(k.label || '') + '</div>' +
        '<div class="pi-kpi-num">' + iEsc(iFmt(v, k.digits) + unit) + '</div>' +
        (k.note ? '<div class="pi-kpi-note">' + iEsc(iTemplate(k.note, env)) + '</div>' : '') +
        '</div>';
    }).join('');
    if (viewEl) {
      if (view.kind === 'dots') viewEl.innerHTML = renderLabDots(view, env);
      else if (view.kind === 'bars') viewEl.innerHTML = renderLabBars(view, env);
      else if (view.kind === 'curve') viewEl.innerHTML = renderLabCurve(view, env);
    }
  }

  if (presetEl) {
    presetEl.addEventListener('click', function (event) {
      var btn = event.target && event.target.closest ? event.target.closest('button[data-pi-preset]') : null;
      if (!btn) return;
      var idx = Number(btn.getAttribute('data-pi-preset'));
      var p = iObj(presets[idx]), pv = iObj(p.values);
      activePreset = idx;
      for (var k in pv) {
        if (own(pv, k) && own(inputs, k)) {
          values[k] = iNum(pv[k], values[k]);
          inputs[k].value = String(values[k]);
        }
      }
      paint();
    });
  }

  paint();
  var askBar = iAskBar(spec.ask, function () { return lastEnv; });
  if (askBar) stage.appendChild(askBar);
};

INTERACT.quiz = function (figure, spec) {
  var stage = iStageOf(figure);
  var options = iArr(spec.options, 12).map(function (raw, idx) {
    var o = iObj(raw);
    return {
      key: o.key == null ? String.fromCharCode(65 + idx) : String(o.key),
      label: o.label == null ? '' : String(o.label),
      correct: o.correct === true,
      feedback: o.feedback == null ? '' : String(o.feedback)
    };
  });
  var hints = iArr(spec.hints, 10).map(function (h) { return String(h == null ? '' : h); });
  var chosen = null;
  var revealed = 0;

  if (spec.question) {
    var q = document.createElement('div');
    q.className = 'pi-quiz-q';
    q.textContent = String(spec.question);
    stage.appendChild(q);
  }

  var optsEl = null, fbEl = null;
  if (options.length) {
    optsEl = document.createElement('div');
    optsEl.className = 'pi-quiz-opts';
    optsEl.innerHTML = options.map(function (o, idx) {
      return '<button type="button" class="pi-quiz-opt" data-pi-opt="' + idx + '">' +
        '<span class="pi-opt-key">' + iEsc(o.key) + '</span>' +
        '<span class="pi-opt-lbl">' + iEsc(o.label) + '</span></button>';
    }).join('');
    fbEl = document.createElement('div');
    fbEl.className = 'pi-quiz-fb';
    fbEl.hidden = true;
    stage.appendChild(optsEl);
    stage.appendChild(fbEl);

    optsEl.addEventListener('click', function (event) {
      var btn = event.target && event.target.closest ? event.target.closest('button[data-pi-opt]') : null;
      if (!btn) return;
      var idx = Number(btn.getAttribute('data-pi-opt'));
      var pick = options[idx];
      if (!pick) return;
      chosen = pick;
      var buttons = optsEl.querySelectorAll('button[data-pi-opt]');
      for (var i = 0; i < buttons.length; i++) {
        var o = options[i];
        buttons[i].classList.remove('is-ok', 'is-risk');
        if (o.correct) buttons[i].classList.add('is-ok');
        else if (i === idx) buttons[i].classList.add('is-risk');
      }
      fbEl.hidden = false;
      fbEl.setAttribute('data-t', pick.correct ? 'ok' : 'risk');
      var prefix = pick.correct ? '答对了：' : ('错因定位（选了 ' + pick.key + '）：');
      fbEl.innerHTML = '<strong>' + iEsc(prefix) + '</strong>' + iEsc(pick.feedback || (pick.correct ? '思路准确。' : '再对照正确选项核对一下关键条件。'));
    });
  }

  if (hints.length) {
    var ladder = document.createElement('div');
    ladder.className = 'pi-hints';
    var head = document.createElement('div');
    head.className = 'pi-hints-hd';
    var title = document.createElement('span');
    title.textContent = '分层提示（按需揭晓）';
    var revBtn = document.createElement('button');
    revBtn.type = 'button';
    revBtn.className = 'pi-mini';
    function updateRevLabel() {
      revBtn.textContent = revealed < hints.length
        ? ('揭晓下一层提示 (' + revealed + '/' + hints.length + ')')
        : ('已全部揭晓 (' + hints.length + '/' + hints.length + ')');
      revBtn.disabled = revealed >= hints.length;
    }
    head.appendChild(title);
    head.appendChild(revBtn);
    ladder.appendChild(head);

    var stepEls = hints.map(function (text, idx) {
      var row = document.createElement('div');
      row.className = 'pi-hint is-locked';
      row.innerHTML = '<b>提示 ' + (idx + 1) + '：</b><span class="pi-hint-txt">' + iEsc(text) + '</span>';
      ladder.appendChild(row);
      return row;
    });
    revBtn.addEventListener('click', function () {
      if (revealed >= stepEls.length) return;
      stepEls[revealed].classList.remove('is-locked');
      revealed += 1;
      updateRevLabel();
    });
    updateRevLabel();
    stage.appendChild(ladder);
  }

  var askBar = iAskBar(spec.ask, function () {
    return {
      choice: chosen ? chosen.key : '',
      choiceLabel: chosen ? chosen.label : '',
      feedback: chosen ? chosen.feedback : ''
    };
  });
  if (askBar) stage.appendChild(askBar);
};

function normXrayLinks(rawLinks, count) {
  var list = iArr(rawLinks, 240), out = [];
  for (var i = 0; i < list.length; i++) {
    var item = list[i], from, to, weight, label = '', tone = 'accent';
    if (Array.isArray(item)) {
      from = Math.round(iNum(item[0], -1));
      to = Math.round(iNum(item[1], -1));
      weight = iNum(item[2], 0);
      label = item[3] == null ? '' : String(item[3]);
      if (typeof item[4] === 'string') tone = item[4];
    } else {
      var o = iObj(item);
      from = Math.round(iNum(o.from, -1));
      to = Math.round(iNum(o.to, -1));
      weight = iNum(o.weight, 0);
      label = o.label == null ? '' : String(o.label);
      if (typeof o.tone === 'string') tone = o.tone;
    }
    if (from < 0 || from >= count || to < 0 || to >= count || weight <= 0) continue;
    out.push({ from: from, to: to, weight: Math.max(0, Math.min(1, weight)), label: label, tone: tone });
  }
  return out;
}

function defaultSelectedToken(links, requested, count) {
  if (typeof requested === 'number' && isFinite(requested)) {
    var r = Math.round(requested);
    if (r >= 0 && r < count) return r;
  }
  return links.length ? links[0].from : 0;
}

INTERACT.xray = function (figure, spec) {
  var stage = iStageOf(figure);
  var rawViews = iArr(spec.views, 8);
  var views = rawViews.length ? rawViews.map(function (raw, idx) {
    var v = iObj(raw);
    return {
      label: v.label == null ? ('视角 ' + (idx + 1)) : String(v.label),
      tokens: iArr(v.tokens != null ? v.tokens : spec.tokens, 32).map(function (t) { return String(t == null ? '' : t); }),
      links: v.links != null ? v.links : spec.links,
      selected: v.selected != null ? v.selected : spec.selected,
      note: v.note != null ? String(v.note) : (spec.note == null ? '' : String(spec.note))
    };
  }) : [{
    label: '',
    tokens: iArr(spec.tokens, 32).map(function (t) { return String(t == null ? '' : t); }),
    links: spec.links,
    selected: spec.selected,
    note: spec.note == null ? '' : String(spec.note)
  }];

  var viewIdx = 0;
  var selected = 0;

  function activeView() { return views[viewIdx] || views[0]; }
  function resetSelection() {
    var v = activeView();
    var links = normXrayLinks(v.links, v.tokens.length);
    selected = defaultSelectedToken(links, v.selected, v.tokens.length);
  }
  resetSelection();

  var pillsEl = null;
  if (views.length > 1) {
    pillsEl = document.createElement('div');
    pillsEl.className = 'pi-pills';
    stage.appendChild(pillsEl);
  }

  var board = document.createElement('div');
  board.className = 'pi-board';
  var arcsHost = document.createElement('div');
  arcsHost.className = 'pi-xray-arcs';
  var rowEl = document.createElement('div');
  rowEl.className = 'pi-xray-row';
  board.appendChild(arcsHost);
  board.appendChild(rowEl);
  stage.appendChild(board);

  var descEl = document.createElement('div');
  descEl.className = 'pi-xray-desc';
  stage.appendChild(descEl);

  function paint() {
    var v = activeView();
    var tokens = v.tokens;
    var links = normXrayLinks(v.links, tokens.length);
    if (selected >= tokens.length) selected = Math.max(0, tokens.length - 1);

    if (pillsEl) {
      pillsEl.innerHTML = views.map(function (item, idx) {
        return '<button type="button" class="pi-pill' + (idx === viewIdx ? ' is-on' : '') + '" data-pi-view="' + idx + '">' + iEsc(item.label) + '</button>';
      }).join('');
    }

    var focused = links.filter(function (l) { return l.from === selected; });
    var dir = 'out';
    if (!focused.length) {
      focused = links.filter(function (l) { return l.to === selected; });
      dir = 'in';
    }
    var byPeer = {};
    for (var f = 0; f < focused.length; f++) {
      var l = focused[f];
      var peer = dir === 'out' ? l.to : l.from;
      if (!own(byPeer, peer) || l.weight > byPeer[peer].weight) byPeer[peer] = l;
    }

    var n = Math.max(1, tokens.length);
    var W = 800, H = 96;
    function xOf(i) { return ((i + 0.5) / n) * W; }
    var sx = xOf(selected);
    var svg = '';
    for (var k = 0; k < focused.length; k++) {
      var link = focused[k];
      var peerIdx = dir === 'out' ? link.to : link.from;
      if (peerIdx === selected) continue;
      var tx = xOf(peerIdx);
      var mid = (sx + tx) / 2;
      var dist = Math.abs(peerIdx - selected);
      var arcH = Math.min(82, 22 + dist * 9.5);
      var cy = 92 - arcH;
      var strokeW = iq(1.4 + link.weight * 4.8);
      var opacity = Math.round((0.28 + link.weight * 0.72) * 100) / 100;
      svg += '<path class="pi-arc"' + it(link.tone) + ' d="M ' + iq(sx) + ' 92 Q ' + iq(mid) + ' ' + iq(cy) + ' ' + iq(tx) + ' 92" stroke-width="' + strokeW + '" stroke-opacity="' + opacity + '"/>';
      var badge = link.label || (link.weight >= 0.12 ? (Math.round(link.weight * 100) + '%') : '');
      if (badge) {
        svg += '<text class="pi-arc-lbl"' + it(link.tone) + ' x="' + iq(mid) + '" y="' + iq(Math.max(13, cy + arcH * 0.44)) + '">' + iEsc(badge) + '</text>';
      }
    }
    arcsHost.innerHTML = '<svg class="pi-svg pi-xray-svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">' + svg + '</svg>';

    rowEl.innerHTML = tokens.map(function (tok, idx) {
      var isSel = idx === selected;
      var rel = own(byPeer, idx) ? byPeer[idx] : null;
      var w = rel ? rel.weight : 0;
      var tint = (!isSel && w > 0) ? (' style="--pi-w:' + Math.round(w * 34) + '%"') : '';
      var tAttr = rel ? it(rel.tone) : '';
      return '<button type="button" class="pi-tok' + (isSel ? ' is-sel' : '') + (w > 0 && !isSel ? ' is-rel' : '') + '"' + tAttr + tint + ' data-pi-tok="' + idx + '">' +
        '<span>' + iEsc(tok) + '</span>' +
        '<i class="pi-tok-bar" style="opacity:' + (w > 0 && !isSel ? 1 : 0) + ';transform:scaleX(' + Math.max(0.15, w) + ')"></i></button>';
    }).join('');

    var peers = focused.filter(function (l) { return (dir === 'out' ? l.to : l.from) !== selected; })
      .sort(function (a, b) { return b.weight - a.weight; });
    if (peers.length) {
      var best = peers[0];
      var bestPeer = dir === 'out' ? best.to : best.from;
      var bestText = best.label || (Math.round(best.weight * 100) + '%');
      descEl.innerHTML = '<span>当前聚焦 <code>' + iEsc(tokens[selected]) + '</code> ' + (dir === 'out' ? '→' : '←') +
        ' 最强关联 <strong>' + iEsc(tokens[bestPeer]) + '</strong>（' + iEsc(bestText) + '）' +
        (v.note ? ' · ' + iEsc(v.note) : '') + '</span>';
    } else {
      descEl.innerHTML = '<span>当前聚焦 <code>' + iEsc(tokens[selected] || '') + '</code>' +
        (v.note ? ' · ' + iEsc(v.note) : '（点击其他元素查看关联弧线）') + '</span>';
    }
  }

  if (pillsEl) {
    pillsEl.addEventListener('click', function (event) {
      var btn = event.target && event.target.closest ? event.target.closest('button[data-pi-view]') : null;
      if (!btn) return;
      viewIdx = Number(btn.getAttribute('data-pi-view'));
      resetSelection();
      paint();
    });
  }
  rowEl.addEventListener('click', function (event) {
    var btn = event.target && event.target.closest ? event.target.closest('button[data-pi-tok]') : null;
    if (!btn) return;
    selected = Number(btn.getAttribute('data-pi-tok'));
    paint();
  });

  paint();
  var askBar = iAskBar(spec.ask, function () {
    var v = activeView();
    return { token: v.tokens[selected] || '', view: v.label || '' };
  });
  if (askBar) stage.appendChild(askBar);
};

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

})();
