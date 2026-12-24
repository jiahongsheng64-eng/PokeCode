/* Native-capability selectors and shared lightweight menus. */
(() => {
  const h=value=>window.PokeCodeWorkbenchModel.escape(value);
  const permissions={
    manual:['手动确认','需要批准的操作由你确认'],
    default:['手动确认','需要批准的操作由你确认'],
    acceptEdits:['自动批准编辑','文件编辑自动批准，其他操作仍按规则确认'],
    auto:['智能批准','由 Claude 的自动权限模式判断操作'],
    bypassPermissions:['完全访问','工具操作直接执行，无需逐次确认'],
    dontAsk:['不询问','不弹出确认，未获许可的工具直接拒绝'],
    plan:['仅做计划','先分析和规划，不直接修改文件']
  };
  const effortNames={default:'默认',low:'低',medium:'中',high:'高',xhigh:'超高',max:'最高',ultracode:'Ultracode'};
  const icon=()=>'<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 10 3 3 7-7"/></svg>';
  let active=null;
  function close(){
    if(!active)return;
    const {node,anchor,observer}=active;active=null;
    observer?.disconnect();node.remove();anchor.setAttribute('aria-expanded','false');
  }
  function menu(anchor,html,setup,{label='选项',width=330,align='right',className='',boundary=null,initialFocus=null,point=null}={}){
    if(active?.anchor===anchor){close();return;}
    close();
    const node=document.createElement('div');node.className=`wb-popover ${className}`.trim();
    node.setAttribute('role','dialog');node.setAttribute('aria-label',label);node.innerHTML=html;
    node.style.visibility='hidden';(anchor.closest('dialog[open]')||document.body).append(node);
    const position=()=>{
      if(!anchor.isConnected||(boundary&&!boundary.isConnected)){close();return;}
      const view=window.visualViewport,pad=12,gap=boundary?4:9,leftEdge=view?.offsetLeft||0,topEdge=view?.offsetTop||0;
      const vw=view?.width||innerWidth,vh=view?.height||innerHeight;
      const rect=(boundary||anchor).getBoundingClientRect();
      const w=Math.max(0,Math.min(width,vw-pad*2));node.style.width=w+'px';
      if(point){
        node.style.maxHeight=Math.max(0,vh-pad*2)+'px';
        node.style.left=Math.max(leftEdge+pad,Math.min(point.x,leftEdge+vw-w-pad))+'px';
        node.style.top=Math.max(topEdge+pad,Math.min(point.y,topEdge+vh-node.offsetHeight-pad))+'px';
        node.dataset.placement='cursor';
        return;
      }
      const left=Math.max(leftEdge+pad,Math.min(leftEdge+vw-w-pad,align==='left'?rect.left:rect.right-w));
      const above=rect.top-topEdge-gap-pad,below=topEdge+vh-rect.bottom-gap-pad;
      const upwards=above>=node.scrollHeight||above>=below;
      const available=Math.max(0,upwards?above:below),fallback=available<160;
      node.style.maxHeight=Math.max(0,fallback?vh-pad*2:available)+'px';
      const height=node.offsetHeight;
      node.style.left=left+'px';
      node.style.top=(fallback?topEdge+pad:upwards?rect.top-gap-height:rect.bottom+gap)+'px';
      node.dataset.placement=fallback?'viewport':upwards?'above':'below';
    };
    active={node,anchor,position,keepPosition:!!boundary,observer:null};
    anchor.setAttribute('aria-expanded','true');setup?.(node);position();node.style.visibility='';
    const focus=node.querySelector(initialFocus)||node.querySelector('input,button');
    focus?.focus({preventScroll:true});
    const list=focus?.closest('.wb-model-options,.wb-permission-options');
    if(list){const row=focus.getBoundingClientRect(),box=list.getBoundingClientRect();if(row.bottom>box.bottom)list.scrollTop+=row.bottom-box.bottom;else if(row.top<box.top)list.scrollTop-=box.top-row.top;}
    if(boundary&&typeof ResizeObserver!=='undefined'){
      const observer=new ResizeObserver(()=>{if(active?.node===node)position();});
      observer.observe(boundary);observer.observe(anchor);observer.observe(node);active.observer=observer;
    }
    return node;
  }
  document.addEventListener('pointerdown',e=>{if(active&&!active.node.contains(e.target)&&!active.anchor.contains(e.target))close();});
  document.addEventListener('focusin',e=>{if(active&&!active.node.contains(e.target)&&!active.anchor.contains(e.target))close();});
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&active){if(active.node.querySelector('[data-menu-for]:popover-open,.wb-thread-sub:popover-open'))return;const a=active.anchor;close();a.focus({preventScroll:true});e.preventDefault();e.stopImmediatePropagation();return;}
    if(!active||!e.target.closest('[data-choice-option]')||!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
    const options=[...active.node.querySelectorAll('[data-choice-option]')],current=options.indexOf(e.target.closest('[data-choice-option]'));
    const index=e.key==='Home'?0:e.key==='End'?options.length-1:(current+(e.key==='ArrowDown'?1:-1)+options.length)%options.length;
    options[index]?.focus({preventScroll:true});options[index]?.scrollIntoView({block:'nearest'});e.preventDefault();
  },true);
  window.addEventListener('resize',()=>{if(active?.keepPosition)active.position();else close();});
  window.visualViewport?.addEventListener('resize',()=>active?.position());
  function selectedModel(state){return state.catalog.find(m=>m.id===state.model);}
  function visibilityKey(state){
    const executor=window.__pokeCodeExecutor==='antigravity'?'antigravity':'claude';
    return 'safecode.model-picker.'+executor+'.'+(state.connection?.serverId||state.modelScope||'legacy');
  }
  function visibleModels(state){
    try{
      const ids=JSON.parse(localStorage.getItem(visibilityKey(state))||'null');
      if(Array.isArray(ids)){
        const selected=new Set(ids),rows=state.catalog.filter(m=>selected.has(m.id));
        if(rows.length)return rows;
      }
    }catch{}
    return state.catalog;
  }
  function modelVisibilitySettings(page,state){
    const anchor=page.querySelector('#wb-model-update-status');
    if(!anchor||!state.catalog.length)return;
    const key=visibilityKey(state),selected=new Set(visibleModels(state).map(m=>m.id));
    const box=document.createElement('fieldset');
    box.className='wb-picker-settings';
    box.disabled=state.modelsUpdating||state.switching;
    box.innerHTML='<legend>输入框模型列表</legend><div class="wb-picker-heading"><strong>输入框显示</strong><small aria-live="polite"></small><button type="button">全选</button></div>'+
      '<div class="wb-picker-list">'+state.catalog.map(m=>{
        const label=m.display_name||m.name||m.id;
        return '<label title="'+h(m.id)+'"><input type="checkbox" value="'+h(m.id)+'" '+(selected.has(m.id)?'checked':'')+'><span>'+h(label)+'</span></label>';
      }).join('')+'</div><div class="wb-picker-note" role="status"></div>';
    const entries=[...box.querySelectorAll('input')],all=box.querySelector('button'),note=box.querySelector('.wb-picker-note');
    function reflect(message=''){
      const count=entries.filter(input=>input.checked).length;
      box.querySelector('small').textContent=count+' / '+entries.length;
      all.disabled=count===entries.length;
      note.textContent=message;
    }
    function save(){
      if(key!==visibilityKey(state))return;
      const ids=entries.filter(input=>input.checked).map(input=>input.value);
      try{
        if(ids.length===entries.length)localStorage.removeItem(key);
        else localStorage.setItem(key,JSON.stringify(ids));
        reflect();
      }catch{
        const saved=new Set(visibleModels(state).map(m=>m.id));
        for(const input of entries)input.checked=saved.has(input.value);
        reflect('无法保存选择，请检查本机存储。');
      }
    }
    box.onchange=e=>{
      if(!entries.some(input=>input.checked)){
        e.target.checked=true;
        reflect('请至少保留一个模型。');
        return;
      }
      save();
    };
    all.onclick=()=>{for(const input of entries)input.checked=true;save();};
    reflect();anchor.after(box);
  }
  function levelsFor(model){return ['default',...new Set((Array.isArray(model?.supported_effort_levels)?model.supported_effort_levels:[]).filter(v=>typeof v==='string'&&v&&v!=='default'))];}
  function render(state){
    const model=selectedModel(state),name=model?.display_name||'选择模型',mode=state.capabilities.permission_labels?.[state.permission]||permissions[state.permission]||[state.permission||'权限'];
    const trigger=document.querySelector('#wb-model-trigger');
    if(trigger){
      const effort=state.effort&&state.effort!=='default'?(effortNames[state.effort]||state.effort):'';
      const markup=`<span class="wb-model-name">${h(name)}</span>${effort?`<small class="wb-model-effort">${h(effort)}</small>`:''}`;
      if(trigger._choiceMarkup!==markup){trigger.innerHTML=markup;trigger._choiceMarkup=markup;}
      const levels=levelsFor(model);trigger.classList.toggle('wb-effort-full',levels.length>1&&state.effort===levels.at(-1));
      trigger.title='选择模型与思考强度';trigger.setAttribute('aria-label',`模型：${name}${effort?' · 思考强度：'+effort:''}`);
    }
    const permission=document.querySelector('#wb-permission');
    if(permission){const markup=`<span>${h(mode[0])}</span>`;if(permission._choiceMarkup!==markup){permission.innerHTML=markup;permission._choiceMarkup=markup;}permission.dataset.mode=state.permission;permission.title=mode[1]||'选择权限模式';permission.setAttribute('aria-label','权限：'+mode[0]);}
  }
  function choice({value,name,note,selected,attribute}){
    return `<button type="button" class="wb-model-option wb-choice-option ${selected?'selected':''}" ${attribute}="${h(value)}" title="${h(name)}" data-choice-option aria-pressed="${selected}"><span class="wb-choice-copy"><strong>${h(name)}</strong>${note?`<small>${h(note)}</small>`:''}</span><span class="wb-choice-check">${selected?icon('check'):''}</span></button>`;
  }
  function modelMenu(anchor,state,change){
    if(anchor.disabled)return;
    const supported=()=>levelsFor(selectedModel(state));
    const effortOnly=()=>anchor.dataset.effortOnly==='true';
    let view=selectedModel(state)&&supported().length>1?'effort':'models',lastApplied=state.effort||'default';
    const effectKey='safecode.effort-particles.'+(document.body.classList.contains('wb-antigravity')?'antigravity':'claude');
    let energized=false;try{energized=localStorage.getItem(effectKey)==='true';}catch{}
    const glyph=name=>`<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${{energy:'m11.5 2-8 9h6l-1 7 8-10h-6z',reset:'M4.5 5A7 7 0 1 1 3 12M4.5 2v4.5H9',chevron:'m8 5 5 5-5 5'}[name]}"/></svg>`;
    const body=()=>{
      if(view==='models')return `<header class="wb-choice-heading"><strong>选择模型</strong></header><div class="wb-model-options" role="group" aria-label="可选模型">${visibleModels(state).map(m=>choice({value:m.id,name:m.display_name||m.id,note:'',selected:state.model===m.id,attribute:'data-model-id'})).join('')||'<div class="wb-choice-empty"><strong>还没有模型列表</strong><p>连接服务器后，在设置中更新模型。</p></div>'}</div>`;
      const current=selectedModel(state),levels=supported(),index=Math.max(0,levels.indexOf(state.effort));
      return `<section class="wb-effort-card"><div class="wb-effort-title"><button type="button" class="wb-effort-energy" data-effort-energy aria-label="粒子流光" aria-pressed="${energized}" title="${energized?'关闭':'开启'}粒子流光（仅外观）">${glyph('energy')}</button><output id="wb-effort-output" for="wb-effort-range"></output><button type="button" class="wb-effort-reset" data-effort-reset aria-label="恢复模型默认强度" title="恢复默认">${glyph('reset')}</button></div><button type="button" class="wb-effort-model" data-open-models aria-label="选择模型：${h(current.display_name||current.id)}"><span>${h(current.display_name||current.id)}</span>${glyph('chevron')}</button><div class="wb-effort-slider"><div class="wb-effort-track" aria-hidden="true"><div class="wb-effort-fill"></div><div class="wb-effort-particles">${Array.from({length:12},(_,i)=>`<i style="--spark-x:${7+i*7.7}%;--spark-y:${25+(i*29)%50}%;--spark-delay:${-(i*.41)}s;--spark-duration:${2.6+(i%4)*.55}s;--spark-drift:${3+(i%5)*2}px"></i>`).join('')}</div><div class="wb-effort-stops">${levels.map((v,i)=>`<i data-effort-stop="${i}"></i>`).join('')}</div></div><span class="wb-effort-thumb" aria-hidden="true"></span><input type="range" id="wb-effort-range" min="0" max="${levels.length-1}" step="any" value="${index}" aria-label="模型思考强度"></div></section>`;
    };
    menu(anchor,body(),node=>{
      const valid=()=>{if(active?.node!==node)return false;if(!anchor.isConnected||anchor.disabled){close();return false;}return true;};
      const paint=value=>{
        const range=node.querySelector('#wb-effort-range');if(!range)return;
        const levels=supported(),max=levels.length-1,index=Math.max(0,Math.min(max,Math.round(value)));
        node.style.setProperty('--effort-position',String(Math.max(0,Math.min(max,value))/Math.max(1,max)));
        node.classList.toggle('is-max',max>0&&value>=max-.001);
        node.querySelector('#wb-effort-output').textContent=effortNames[levels[index]]||levels[index];
        range.setAttribute('aria-valuetext',effortNames[levels[index]]||levels[index]);
        node.querySelector('[data-effort-reset]').disabled=index===0;
        for(const stop of node.querySelectorAll('[data-effort-stop]'))stop.classList.toggle('passed',+stop.dataset.effortStop<=index);
      };
      const draw=(next,focus=true)=>{
        view=next;node.innerHTML=body();node.classList.toggle('wb-effort-popover',view==='effort');node.classList.toggle('is-energized',energized);node.classList.remove('is-max','is-adjusting');
        node.setAttribute('aria-label',view==='effort'?'思考强度':'选择模型');
        if(view==='effort'){
          paint(+node.querySelector('#wb-effort-range').value);
          if(effortOnly()){
            const button=node.querySelector('[data-open-models]');
            button.disabled=true;
            button.textContent='下一条消息生效';
          }
        }
        active?.position();
        if(focus){const target=node.querySelector(view==='effort'?'#wb-effort-range':'[data-model-id].selected')||node.querySelector('[data-model-id]');target?.focus({preventScroll:true});if(view==='models')target?.scrollIntoView({block:'nearest'});}
      };
      const commit=value=>{
        if(!valid())return;
        const levels=supported(),index=Math.max(0,Math.min(levels.length-1,Math.round(value))),range=node.querySelector('#wb-effort-range');
        if(!range)return;node.classList.remove('is-adjusting');range.value=String(index);paint(index);
        if(levels[index]!==lastApplied){lastApplied=levels[index];change({effort:levels[index]});}
      };
      node.addEventListener('click',e=>{
        if(!valid())return;
        const energy=e.target.closest('[data-effort-energy]');
        if(energy){energized=!energized;node.classList.toggle('is-energized',energized);energy.setAttribute('aria-pressed',String(energized));energy.title=(energized?'关闭':'开启')+'粒子流光（仅外观）';try{localStorage.setItem(effectKey,String(energized));}catch{}return;}
        if(e.target.closest('[data-open-models]')){if(!effortOnly())draw('models');return;}
        if(e.target.closest('[data-effort-reset]')){commit(0);return;}
        const model=e.target.closest('[data-model-id]');
        if(model){
          if(effortOnly())return;
          if(!visibleModels(state).some(row=>row.id===model.dataset.modelId))return;
          change({model:model.dataset.modelId});lastApplied=state.effort||'default';
          if(supported().length>1)draw('effort');else{close();anchor.focus({preventScroll:true});}
        }
      });
      node.addEventListener('pointerdown',e=>{if(e.target.id==='wb-effort-range')node.classList.add('is-adjusting');});
      node.addEventListener('input',e=>{if(e.target.id==='wb-effort-range')paint(+e.target.value);});
      node.addEventListener('change',e=>{if(e.target.id==='wb-effort-range')commit(+e.target.value);});
      node.addEventListener('pointercancel',()=>{node.classList.remove('is-adjusting');const range=node.querySelector('#wb-effort-range');if(range){range.value=String(Math.max(0,supported().indexOf(state.effort)));paint(+range.value);}});
      node.addEventListener('pointerup',()=>node.classList.remove('is-adjusting'));
      node.addEventListener('keydown',e=>{
        if(e.target.id!=='wb-effort-range')return;
        const max=supported().length-1,index=Math.round(+e.target.value),step={ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1,PageUp:1,PageDown:-1}[e.key];
        if(step!==undefined||e.key==='Home'||e.key==='End'){e.preventDefault();commit(e.key==='Home'?0:e.key==='End'?max:index+step);}
      });
      draw(view,false);
    },{label:'模型与思考强度',width:296,className:'wb-composer-popover wb-model-popover',boundary:anchor,initialFocus:view==='effort'?'#wb-effort-range':'[data-model-id].selected'});
  }
  function permissionMenu(anchor,state,change){
    const available=state.capabilities.permission_modes||[];
    const modes=['bypassPermissions',available.includes('manual')?'manual':'default','plan'].filter(m=>available.includes(m));
    if(!modes.length)modes.push(...available.slice(0,3));
    menu(anchor,`<header class="wb-choice-heading"><strong>权限</strong></header><div class="wb-permission-options" role="group" aria-label="可选权限">${modes.map(value=>{const [name,note]=state.capabilities.permission_labels?.[value]||permissions[value]||[value,''];return choice({value,name,note,selected:state.permission===value,attribute:'data-permission'});}).join('')||'<div class="wb-choice-empty"><strong>连接后即可选择权限</strong><p>这里会显示当前服务器支持的模式。</p></div>'}</div>`,node=>{
      for(const button of node.querySelectorAll('[data-permission]'))button.onclick=()=>{change({permission:button.dataset.permission});close();anchor.focus({preventScroll:true});};
    },{label:'权限模式',width:288,align:'left',className:'wb-composer-popover wb-permission-popover',boundary:anchor,initialFocus:'[data-permission].selected'});
  }
  window.PokeCodeControls={render,menu,close,modelMenu,permissionMenu,modelVisibilitySettings,effortNames};
})();
