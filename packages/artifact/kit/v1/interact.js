/* piwin artifact interact 1.0.0 */
(function () {
'use strict';
if (window.__piwinInteract) return;
window.__piwinInteract = '1.0.0';

var INTERACT={};
var ITONE={warn:'warn',warning:'warn',accent:'accent',ok:'ok',success:'ok',risk:'risk',danger:'risk',error:'risk',info:'info',muted:'muted',neutral:'muted'};
function own(m,k){return !!m&&Object.prototype.hasOwnProperty.call(m,k);}
function iObj(v){return v&&typeof v==='object'&&!Array.isArray(v)?v:{};}
function iArr(v,n){return Array.isArray(v)?v.slice(0,n||200):[];}
function iNum(v,f){var n=Number(v);return isFinite(n)?n:(f||0);}
function iEsc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return c==='&'?'&amp;':c==='<'?'&lt;':c==='>'?'&gt;':c==='"'?'&quot;':'&#39;';});}
function it(t){t=typeof t==='string'&&ITONE[t.toLowerCase()];return t?' data-t="'+t+'"':'';}
function iq(v){return Math.round(v*10)/10;}
function iFmt(v,d){var n=iNum(v,0);if(Math.abs(n)<1e-9)n=0;if(typeof d==='number'&&isFinite(d))return n.toFixed(Math.max(0,Math.min(6,Math.round(d))));return Math.abs(n-Math.round(n))<1e-9?String(Math.round(n)):String(Math.round(n*100)/100);}
function iTemplate(tpl,ctx){return String(tpl==null?'':tpl).replace(/\{([a-zA-Z0-9_]+)\}/g,function(_,k){if(!own(ctx,k))return '';var v=ctx[k];return typeof v==='number'?iFmt(v):String(v==null?'':v);});}
function iCanAsk(){return !!(window.piwinArtifact&&typeof window.piwinArtifact.postAction==='function');}
function iAsk(t){if(iCanAsk()&&t)window.piwinArtifact.postAction('composer/propose-text',{text:String(t).slice(0,4000)});}
function iAskBar(spec,getCtx){var a=iObj(spec);if(!a.prompt||!iCanAsk())return null;var bar=document.createElement('div');bar.className='pi-foot';var b=document.createElement('button');b.type='button';b.className='pi-ask';b.textContent=a.label?String(a.label):'带着当前状态继续问';b.addEventListener('click',function(){iAsk(iTemplate(a.prompt,getCtx?getCtx():{}));});bar.appendChild(b);return bar;}
function iReadSpec(fig){var s=fig.querySelector('script[type="application/json"]');if(!s)return null;try{return JSON.parse(s.textContent||'null');}catch(e){return null;}}
function iStageOf(fig){var st=document.createElement('div');st.className='pi-stage';var cap=fig.querySelector('figcaption');if(cap&&cap.parentNode===fig)fig.insertBefore(st,cap);else fig.appendChild(st);return st;}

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

function qFmtCode(s){
  s=String(s||'').replace(/^\s*\n|\n\s*$/g,'');
  if(s.indexOf('\n')<0&&s.length>48&&s.indexOf(';')>0){
    var raw=s.replace(/\{\s*/g,'{\n').replace(/;\s*/g,';\n').replace(/\s*\}/g,'\n}').split('\n'),d=0,out=[],i,ln;
    for(i=0;i<raw.length;i++){ln=raw[i].trim();if(!ln)continue;if(ln.charAt(0)==='}'&&d>0)d--;out.push(new Array(d+1).join('  ')+ln);if(ln.charAt(ln.length-1)==='{')d++;}
    return out.join('\n');
  }
  return s;
}
function qHl(esc){
  return esc.replace(/(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(&#39;(?:\\.|[^&\n]|&(?!#39;))*?&#39;|&quot;(?:\\.|[^&\n]|&(?!quot;))*?&quot;)|(&(?:#\d+|[a-z]+);)|\b(const|let|var|function|return|async|await|if|else|for|while|new|class|try|catch|throw|true|false|null|undefined|SELECT|FROM|WHERE|GROUP|BY|HAVING|ORDER|JOIN|ON|AS|AND|OR)\b|\b(\d+(?:\.\d+)?)\b/g,function(m,c,s,e,k){
    return c?'<i class="pi-hl-c">'+m+'</i>':s?'<i class="pi-hl-s">'+m+'</i>':e?m:k?'<i class="pi-hl-k">'+m+'</i>':'<i class="pi-hl-n">'+m+'</i>';
  });
}
function qMarkup(text,code){
  var out='',re=/\x60\x60\x60([a-zA-Z0-9_-]*)[ \t]*\n?([\s\S]*?)\x60\x60\x60/g,last=0,m;
  function inl(s){return iEsc(s).replace(/\x60([^\x60]+)\x60/g,'<code>$1</code>').replace(/\n/g,'<br>');}
  while((m=re.exec(text))){
    var pre=text.slice(last,m.index).trim();
    if(pre)out+='<div class="pi-quiz-q">'+inl(pre)+'</div>';
    out+='<pre class="pi-quiz-code">'+(m[1]?'<span class="pi-code-lang">'+iEsc(m[1])+'</span>':'')+'<code>'+qHl(iEsc(qFmtCode(m[2])))+'</code></pre>';
    last=re.lastIndex;
  }
  var tail=text.slice(last).trim();
  if(tail)out+='<div class="pi-quiz-q">'+inl(tail)+'</div>';
  if(code)out+='<pre class="pi-quiz-code"><code>'+qHl(iEsc(qFmtCode(code)))+'</code></pre>';
  return out;
}
INTERACT.quiz = function (figure, spec) {
  var stage=iStageOf(figure),chosen=null;
  var options=iArr(spec.options,12).map(function(raw,idx){var o=iObj(raw);return{key:o.key==null?String.fromCharCode(65+idx):String(o.key),label:o.label==null?'':String(o.label),correct:o.correct===true,feedback:o.feedback==null?'':String(o.feedback)};});
  var hints=iArr(spec.hints,10).map(function(h){return String(h==null?'':h);});
  if(spec.question||spec.code){var qW=document.createElement('div');qW.className='pi-quiz-head';qW.innerHTML=qMarkup(String(spec.question||''),spec.code);stage.appendChild(qW);}
  if(options.length){
    var optsEl=document.createElement('div'),fbEl=document.createElement('div');
    optsEl.className='pi-quiz-opts';
    optsEl.innerHTML=options.map(function(o,idx){return '<button type="button" class="pi-quiz-opt" data-pi-opt="'+idx+'"><span class="pi-opt-key">'+iEsc(o.key)+'</span><span class="pi-opt-lbl">'+iEsc(o.label)+'</span></button>';}).join('');
    fbEl.className='pi-quiz-fb';fbEl.hidden=true;
    stage.appendChild(optsEl);stage.appendChild(fbEl);
    optsEl.addEventListener('click',function(ev){
      var btn=ev.target&&ev.target.closest?ev.target.closest('button[data-pi-opt]'):null;if(!btn)return;
      var idx=Number(btn.getAttribute('data-pi-opt')),pick=options[idx];if(!pick)return;
      chosen=pick;
      var btns=optsEl.querySelectorAll('button[data-pi-opt]');
      for(var i=0;i<btns.length;i++){btns[i].classList.remove('is-ok','is-risk');if(options[i].correct)btns[i].classList.add('is-ok');else if(i===idx)btns[i].classList.add('is-risk');}
      fbEl.hidden=false;fbEl.setAttribute('data-t',pick.correct?'ok':'risk');
      var pfx=pick.correct?'答对了：':('错因定位（选了 '+pick.key+'）：');
      fbEl.innerHTML='<strong>'+iEsc(pfx)+'</strong>'+iEsc(pick.feedback||(pick.correct?'思路准确。':'再对照正确选项核对一下关键条件。'));
    });
  }
  if(hints.length){
    var ladder=document.createElement('div'),head=document.createElement('div'),title=document.createElement('span'),revBtn=document.createElement('button'),open=[];
    ladder.className='pi-hints';head.className='pi-hints-hd';title.textContent='分层提示（按需揭晓）';revBtn.type='button';revBtn.className='pi-mini';
    head.appendChild(title);head.appendChild(revBtn);ladder.appendChild(head);
    var stepEls=hints.map(function(txt,idx){
      open[idx]=false;
      var row=document.createElement('button');row.type='button';row.className='pi-hint is-locked';
      row.innerHTML='<span class="pi-hint-hd"><b>提示 '+(idx+1)+'</b><span class="pi-hint-cue">点击揭晓</span></span><span class="pi-hint-txt">'+iEsc(txt)+'</span>';
      row.addEventListener('click',function(){unlock(idx);});
      ladder.appendChild(row);return row;
    });
    function sync(){var n=0;for(var i=0;i<open.length;i++)if(open[i])n++;revBtn.textContent=n<hints.length?('揭晓下一层提示 ('+n+'/'+hints.length+')'):('已全部揭晓 ('+n+'/'+hints.length+')');revBtn.disabled=n>=hints.length;}
    function unlock(idx){if(open[idx])return;open[idx]=true;stepEls[idx].classList.remove('is-locked');sync();}
    revBtn.addEventListener('click',function(){for(var i=0;i<open.length;i++)if(!open[i]){unlock(i);return;}});
    sync();stage.appendChild(ladder);
  }
  var askBar=iAskBar(spec.ask,function(){return{choice:chosen?chosen.key:'',choiceLabel:chosen?chosen.label:'',feedback:chosen?chosen.feedback:''};});
  if(askBar)stage.appendChild(askBar);
};

function normXrayLinks(rawLinks,count){
  var list=iArr(rawLinks,240),out=[];
  for(var i=0;i<list.length;i++){
    var r=list[i],o=Array.isArray(r)?{from:r[0],to:r[1],weight:r[2],label:r[3],tone:r[4]}:iObj(r);
    var from=Math.round(iNum(o.from,-1)),to=Math.round(iNum(o.to,-1)),w=iNum(o.weight,0);
    if(from<0||from>=count||to<0||to>=count||w<=0)continue;
    out.push({from:from,to:to,weight:Math.max(0,Math.min(1,w)),label:o.label==null?'':String(o.label),tone:typeof o.tone==='string'?o.tone:'accent'});
  }
  return out;
}
function defaultSelectedToken(links,req,count){
  if(typeof req==='number'&&isFinite(req)){var r=Math.round(req);if(r>=0&&r<count)return r;}
  return links.length?links[0].from:0;
}
INTERACT.xray = function (figure, spec) {
  function mk(c){var d=document.createElement('div');d.className=c;return d;}
  var stage=iStageOf(figure),rawViews=iArr(spec.views,8),multi=rawViews.length>1;
  var views=(rawViews.length?rawViews:[spec]).map(function(raw,idx){
    var v=iObj(raw);
    return{
      label:rawViews.length?(v.label==null?('视角 '+(idx+1)):String(v.label)):'',
      tokens:iArr(v.tokens!=null?v.tokens:spec.tokens,32).map(function(t){return String(t==null?'':t);}),
      links:v.links!=null?v.links:spec.links,
      selected:v.selected!=null?v.selected:spec.selected,
      note:v.note!=null?String(v.note):(spec.note==null?'':String(spec.note))
    };
  });
  var viewIdx=0,selected=0,curLinks=[],curDir='out',curCount=0;
  function activeView(){return views[viewIdx]||views[0];}
  function peerOf(l){return curDir==='out'?l.to:l.from;}
  function resetSel(){var v=activeView();selected=defaultSelectedToken(normXrayLinks(v.links,v.tokens.length),v.selected,v.tokens.length);}
  resetSel();
  var pillsEl=multi?stage.appendChild(mk('pi-pills')):null;
  var board=mk('pi-board pi-xray-board'),canvas=mk('pi-xray-canvas'),arcsHost=mk('pi-xray-arcs'),rowEl=mk('pi-xray-row');
  canvas.appendChild(arcsHost);canvas.appendChild(rowEl);board.appendChild(canvas);stage.appendChild(board);
  var descEl=stage.appendChild(mk('pi-xray-desc'));

  function drawArcs(){
    var btns=rowEl.querySelectorAll?rowEl.querySelectorAll('button[data-pi-tok]'):[],n=Math.max(curCount,btns.length);
    var W=Math.max(canvas.clientWidth||0,rowEl.scrollWidth||0,board.clientWidth?board.clientWidth-28:0,320),xs=[],i;
    for(i=0;i<n;i++){var b=btns[i];xs[i]=(b&&b.offsetWidth)?(b.offsetLeft+b.offsetWidth/2):(((i+0.5)/Math.max(1,n))*W);}
    var list=curLinks.filter(function(l){return peerOf(l)!==selected;}).sort(function(a,b){return Math.abs(peerOf(a)-selected)-Math.abs(peerOf(b)-selected);});
    var placed=[],items=[],maxTop=26;
    for(i=0;i<list.length;i++){
      var ln=list[i],sx=xs[selected],tx=xs[peerOf(ln)];
      if(sx==null||tx==null)continue;
      var mid=(sx+tx)/2,lbl=ln.label||(ln.weight>=0.12?(Math.round(ln.weight*100)+'%'):'');
      var estW=lbl?Math.max(44,lbl.length*11+16):0,hw=estW/2+4,lx=estW?Math.max(hw,Math.min(W-hw,mid)):mid,tier=0,apexH=26;
      for(var tr=0;tr<6;tr++){
        apexH=24+tier*24;
        var clash=false;
        if(estW)for(var p=0;p<placed.length;p++)if(Math.abs(placed[p].h-apexH)<20&&Math.abs(placed[p].x-lx)<(placed[p].w+estW)/2+8){clash=true;break;}
        if(!clash)break;
        tier++;
      }
      if(estW)placed.push({x:lx,w:estW,h:apexH});
      maxTop=Math.max(maxTop,apexH+(lbl?18:6));
      items.push({ln:ln,sx:sx,tx:tx,mid:mid,lx:lx,apexH:apexH,lbl:lbl});
    }
    var H=Math.max(54,Math.ceil(maxTop+12)),baseY=H-6,svg='';
    for(i=0;i<items.length;i++){
      var m=items[i],cy=baseY-m.apexH*2,sw=iq(1.4+m.ln.weight*1.6),op=Math.round((0.42+m.ln.weight*0.58)*100)/100;
      svg+='<path class="pi-arc"'+it(m.ln.tone)+' d="M '+iq(m.sx)+' '+baseY+' Q '+iq(m.mid)+' '+iq(cy)+' '+iq(m.tx)+' '+baseY+'" stroke-width="'+sw+'" stroke-opacity="'+op+'"/>';
      svg+='<circle class="pi-arc-dot"'+it(m.ln.tone)+' cx="'+iq(m.tx)+'" cy="'+baseY+'" r="2.6"/>';
    }
    if(items.length&&xs[selected]!=null)svg+='<circle class="pi-arc-dot pi-arc-src" cx="'+iq(xs[selected])+'" cy="'+baseY+'" r="3"/>';
    for(i=0;i<items.length;i++){
      var lb=items[i];
      if(lb.lbl)svg+='<text class="pi-arc-lbl"'+it(lb.ln.tone)+' x="'+iq(lb.lx)+'" y="'+iq(Math.max(12,baseY-lb.apexH-6))+'">'+iEsc(lb.lbl)+'</text>';
    }
    arcsHost.innerHTML='<svg class="pi-svg pi-xray-svg" width="'+Math.round(W)+'" height="'+H+'" viewBox="0 0 '+Math.round(W)+' '+H+'">'+svg+'</svg>';
  }

  function paint(){
    var v=activeView(),tokens=v.tokens,links=normXrayLinks(v.links,tokens.length);
    if(selected>=tokens.length)selected=Math.max(0,tokens.length-1);
    if(pillsEl)pillsEl.innerHTML=views.map(function(item,idx){return '<button type="button" class="pi-pill'+(idx===viewIdx?' is-on':'')+'" data-pi-view="'+idx+'">'+iEsc(item.label)+'</button>';}).join('');
    var focused=links.filter(function(l){return l.from===selected;}),dir='out';
    if(!focused.length){focused=links.filter(function(l){return l.to===selected;});dir='in';}
    curLinks=focused;curDir=dir;curCount=tokens.length;
    var byPeer={};
    for(var f=0;f<focused.length;f++){var l=focused[f],peer=peerOf(l);if(!own(byPeer,peer)||l.weight>byPeer[peer].weight)byPeer[peer]=l;}
    rowEl.innerHTML=tokens.map(function(tok,idx){
      var isSel=idx===selected,rel=own(byPeer,idx)?byPeer[idx]:null,w=rel?rel.weight:0;
      return '<button type="button" class="pi-tok'+(isSel?' is-sel':'')+(w>0&&!isSel?' is-rel':'')+'"'+(rel?it(rel.tone):'')+((!isSel&&w>0)?(' style="--pi-w:'+Math.round(w*24)+'%"'):'')+' data-pi-tok="'+idx+'"><span>'+iEsc(tok)+'</span><i class="pi-tok-bar" style="opacity:'+(w>0&&!isSel?1:0)+';transform:scaleX('+Math.max(0.18,w)+')"></i></button>';
    }).join('');
    drawArcs();
    if(typeof requestAnimationFrame==='function')requestAnimationFrame(drawArcs);
    var peers=focused.filter(function(l){return peerOf(l)!==selected;}).sort(function(a,b){return b.weight-a.weight;});
    if(peers.length){
      var chips=peers.map(function(p){var pi=peerOf(p);return '<button type="button" class="pi-xray-chip"'+it(p.tone)+' data-pi-jump="'+pi+'"><code>'+iEsc(tokens[pi])+'</code><span>'+iEsc(p.label||(Math.round(p.weight*100)+'%'))+'</span></button>';}).join('');
      descEl.innerHTML='<div class="pi-xray-rel-bar"><span class="pi-xray-focus"><code>'+iEsc(tokens[selected])+'</code> '+(dir==='out'?'→':'←')+'</span>'+chips+'</div>'+(v.note?'<div class="pi-xray-note">'+iEsc(v.note)+'</div>':'');
    }else{
      descEl.innerHTML='<div class="pi-xray-note">当前聚焦 <code>'+iEsc(tokens[selected]||'')+'</code>'+(v.note?' · '+iEsc(v.note):'（点击其他词元查看关联弧线）')+'</div>';
    }
  }
  function onPick(host,attr,fn){if(host)host.addEventListener('click',function(ev){var b=ev.target&&ev.target.closest?ev.target.closest('button['+attr+']'):null;if(b)fn(Number(b.getAttribute(attr)));});}
  onPick(pillsEl,'data-pi-view',function(v){viewIdx=v;resetSel();paint();});
  onPick(rowEl,'data-pi-tok',function(v){selected=v;paint();});
  onPick(descEl,'data-pi-jump',function(v){selected=v;paint();});
  if(typeof ResizeObserver==='function')new ResizeObserver(function(){if(curCount)drawArcs();}).observe(board);
  paint();
  var askBar=iAskBar(spec.ask,function(){var v=activeView();return{token:v.tokens[selected]||'',view:v.label||''};});
  if(askBar)stage.appendChild(askBar);
};

var INTERACT_SELECTOR='figure[data-piwin-lab]:not([data-piwin-interact-ready]),figure[data-piwin-quiz]:not([data-piwin-interact-ready]),figure[data-piwin-xray]:not([data-piwin-interact-ready])';
function kindOfFigure(f){return f.hasAttribute('data-piwin-lab')?'lab':f.hasAttribute('data-piwin-quiz')?'quiz':f.hasAttribute('data-piwin-xray')?'xray':'';}
function hydrateInteract(root){var figs=(root||document).querySelectorAll(INTERACT_SELECTOR);for(var i=0;i<figs.length;i++){var f=figs[i],k=kindOfFigure(f),sp;if(!own(INTERACT,k))continue;sp=iReadSpec(f);if(!sp)continue;f.setAttribute('data-piwin-interact-ready','');INTERACT[k](f,iObj(sp));}}
var interactScheduled=false;
function scheduleInteract(){if(interactScheduled)return;interactScheduled=true;(window.requestAnimationFrame||setTimeout)(function(){interactScheduled=false;hydrateInteract(document);});}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',function(){hydrateInteract(document);});else hydrateInteract(document);
if(typeof MutationObserver==='function')new MutationObserver(scheduleInteract).observe(document.documentElement,{childList:true,subtree:true});

})();
