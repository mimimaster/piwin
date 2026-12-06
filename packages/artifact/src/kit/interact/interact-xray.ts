/**
 * Structure X-Ray renderer (`<figure data-piwin-xray>`): clickable tokens with
 * weighted SVG arcs and optional multi-view pill switcher.
 */
export const ARTIFACT_INTERACT_XRAY = String.raw`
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
`;
