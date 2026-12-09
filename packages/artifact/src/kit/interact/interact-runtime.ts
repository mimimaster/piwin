/**
 * Interactive artifact kit runtime (ADR 0105): shared helpers, safe bridge
 * ask-chip helper, and MutationObserver boot for `lab`, `quiz`, and `xray`.
 *
 * Plain ES5-ish JS kept as String.raw: no template literals, no eval/Function,
 * no fetch/XHR, no parent/top window references.
 */
export const ARTIFACT_INTERACT_HELPERS = String.raw`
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
`;

export const ARTIFACT_INTERACT_BOOT = String.raw`
var INTERACT_SELECTOR='figure[data-piwin-lab]:not([data-piwin-interact-ready]),figure[data-piwin-quiz]:not([data-piwin-interact-ready]),figure[data-piwin-xray]:not([data-piwin-interact-ready])';
function kindOfFigure(f){return f.hasAttribute('data-piwin-lab')?'lab':f.hasAttribute('data-piwin-quiz')?'quiz':f.hasAttribute('data-piwin-xray')?'xray':'';}
function hydrateInteract(root){var figs=(root||document).querySelectorAll(INTERACT_SELECTOR);for(var i=0;i<figs.length;i++){var f=figs[i],k=kindOfFigure(f),sp;if(!own(INTERACT,k))continue;sp=iReadSpec(f);if(!sp)continue;f.setAttribute('data-piwin-interact-ready','');INTERACT[k](f,iObj(sp));}}
var interactScheduled=false;
function scheduleInteract(){if(interactScheduled)return;interactScheduled=true;(window.requestAnimationFrame||setTimeout)(function(){interactScheduled=false;hydrateInteract(document);});}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',function(){hydrateInteract(document);});else hydrateInteract(document);
if(typeof MutationObserver==='function')new MutationObserver(scheduleInteract).observe(document.documentElement,{childList:true,subtree:true});
`;
