/**
 * Structure X-Ray renderer (`<figure data-piwin-xray>`): natural-width clickable
 * tokens, DOM-measured non-overlapping tiered SVG arcs, and interactive peer chips.
 */
export const ARTIFACT_INTERACT_XRAY = String.raw`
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
`;
