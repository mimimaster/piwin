/**
 * Safe recursive-descent arithmetic expression evaluator for `data-piwin-lab`.
 * Zero `eval`, zero `Function`, bounded token count & recursion depth.
 */
export const ARTIFACT_INTERACT_EXPR = String.raw`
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
`;
