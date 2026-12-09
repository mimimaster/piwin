/**
 * Micro-quiz & progressive hint ladder renderer (`<figure data-piwin-quiz>`).
 */
export const ARTIFACT_INTERACT_QUIZ = String.raw`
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
`;
