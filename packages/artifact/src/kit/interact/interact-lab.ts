/**
 * Concept lab renderer (`<figure data-piwin-lab>`): presets, sliders, safe
 * derived formulas, KPI tiles, and reactive views (`dots`, `bars`, `curve`).
 */
export const ARTIFACT_INTERACT_LAB = String.raw`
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
  // Evaluate derived formulas in dependency order even if keys arrive sorted alphabetically.
  var computeOrder = (function (map) {
    var keys = Object.keys(map), has = {}, vis = {}, out = [], i;
    for (i = 0; i < keys.length; i++) has[keys[i]] = 1;
    function dfs(k) {
      if (vis[k]) return;
      vis[k] = 1;
      var ids = String(map[k] == null ? '' : map[k]).match(/[a-zA-Z_]\w*/g) || [];
      for (var j = 0; j < ids.length; j++) if (ids[j] !== k && has[ids[j]]) dfs(ids[j]);
      out.push(k);
    }
    for (i = 0; i < keys.length; i++) dfs(keys[i]);
    return out;
  })(compute);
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

  var activePreset = -1;
  for (var pi = 0; pi < presets.length; pi++) {
    var pv = iObj(iObj(presets[pi]).values), ok = 0, all = 1;
    for (var pk in pv) if (own(pv, pk) && own(values, pk)) { ok = 1; if (Math.abs(values[pk] - iNum(pv[pk], 0)) > 1e-6) { all = 0; break; } }
    if (ok && all) { activePreset = pi; break; }
  }
  var lastEnv = {};

  function computeEnv() {
    var env = {};
    for (var k in values) if (own(values, k)) env[k] = values[k];
    for (var ci = 0; ci < computeOrder.length; ci++) {
      var ck = computeOrder[ci];
      env[ck] = evalExpr(compute[ck], env);
    }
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
`;
