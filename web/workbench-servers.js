/* Workspace chooser; secrets stay in the native encrypted profile store. */
(() => {
  'use strict';
  const C=window.PokeCodeControls;
  const h=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const rpc=(op,args={})=>window.pokeCodeRpc('servers.'+op,args);
  const symbols={server:'M3 3h14v6H3z M3 11h14v6H3z M6 6h.01 M6 14h.01',plus:'M10 4v12 M4 10h12',more:'M4 10h.01 M10 10h.01 M16 10h.01',check:'m4 10 4 4 8-8',chevron:'m8 5 5 5-5 5',usage:'M4 16V9 M10 16V4 M16 16v-5',settings:'M3 6h14 M3 14h14 M7 3v6 M13 11v6',edit:'m4 13 9-9 3 3-9 9-4 1z M11 6l3 3',remove:'M4 5h12 M7 5V3h6v2 M6 5l1 12h6l1-12'};
  symbols.account='M10 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6 M4 17v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2';
  const glyph=name=>`<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${symbols[name]}"/></svg>`;
  let busy=false,pendingId='',cached=null,generation=0;
  let quotaButton=null,quotaTip=null;
  const quotaPaletteSets={
    claude:[
      {id:'apricot',label:'杏金珊瑚',colors:['#f2c14e','#d97757','#e8a87c','#f0bba5']},
      {id:'sunset',label:'玫瑰日落',colors:['#f2a65a','#d97757','#c96472','#e7a28a']},
      {id:'lavender',label:'薰衣草撞色',colors:['#a78bfa','#d97757','#e8a87c','#8fa8e8']},
      {id:'mint',label:'薄荷海盐',colors:['#82c7b5','#d97757','#e9c46a','#82a8e8']},
      {id:'peach',label:'蜜桃奶油',colors:['#f6c89f','#e88c7a','#f4a9b8','#f7e1b5']},
      {id:'caramel',label:'焦糖琥珀',colors:['#e9b949','#c98046','#a85d3d','#f1d39b']},
      {id:'berry',label:'莓果丝绒',colors:['#e3a1b5','#b85c75','#8e4c68','#f0c6cf']},
      {id:'twilight',label:'暮光玫瑰',colors:['#f0a6a0','#d97757','#a78bfa','#e7c4d8']},
      {id:'celadon',label:'青瓷暖玉',colors:['#83bfb0','#d99a72','#c5a55a','#b7d8ca']},
      {id:'silver',label:'星尘银紫',colors:['#c3b5fd','#d8c3e8','#d99787','#e5e1ec']},
    ],
    antigravity:[
      {id:'classic',label:'原生多彩',colors:['#8ab4f8','#f28b82','#fdd663','#81c995']},
      {id:'aurora',label:'极光蓝紫',colors:['#52e4ed','#7a63ff','#bc62da','#8ab4f8']},
      {id:'glacier',label:'冰川薄荷',colors:['#81c995','#52d1dc','#8ab4f8','#c5e8dc']},
      {id:'neon',label:'霓虹电波',colors:['#42d5ff','#7c5cfc','#f05dcc','#fdd663']},
      {id:'coast',label:'日落海岸',colors:['#58c6c2','#f28b82','#fdd663','#749bff']},
      {id:'candy',label:'星际糖果',colors:['#f6a6d8','#a78bfa','#79c7ff','#f7d774']},
      {id:'forest',label:'森林晨雾',colors:['#81c995','#a8c686','#8ab4f8','#f2e6a7']},
    ],
  };
  const quotaExecutor=()=>window.__pokeCodeExecutor==='antigravity'?'antigravity':'claude';
  const quotaPalettes=()=>quotaPaletteSets[quotaExecutor()];
  const quotaPaletteStorage=()=> 'safecode.quota-palette.'+quotaExecutor();
  let quotaPalette=quotaPalettes()[0].id;
  try{const saved=localStorage.getItem(quotaPaletteStorage());if(quotaPalettes().some(p=>p.id===saved))quotaPalette=saved;}catch{}
  const currentQuotaPalette=()=>quotaPalettes().find(p=>p.id===quotaPalette)||quotaPalettes()[0];
  function applyQuotaPalette(){
    if(!quotaButton)return;
    const palette=currentQuotaPalette();quotaButton.dataset.palette=palette.id;
    quotaButton.classList.toggle('wb-quota-custom',!(quotaExecutor()==='antigravity'&&palette.id==='classic'));
    palette.colors.forEach((color,index)=>quotaButton.style.setProperty('--quota-p'+(index+1),color));
  }
  function syncQuotaPaletteControls(root=document){
    const palette=currentQuotaPalette();
    root.querySelectorAll('[data-quota-palette]').forEach(button=>{
      const selected=button.dataset.quotaPalette===palette.id;
      button.setAttribute('aria-checked',String(selected));button.tabIndex=selected?0:-1;
    });
    root.querySelectorAll('[data-quota-palette-name]').forEach(node=>{
      node.textContent=palette.label;
      node.style.setProperty('--swatch', 'conic-gradient('+palette.colors.join(',')+','+palette.colors[0]+')');
    });
  }
  function selectQuotaPalette(id){
    if(!quotaPalettes().some(p=>p.id===id))return;
    quotaPalette=id;try{localStorage.setItem(quotaPaletteStorage(),id);}catch{}
    applyQuotaPalette();syncQuotaPaletteControls();
  }
  function quotaPaletteControls(){
    const palette=currentQuotaPalette(),label=quotaExecutor()==='antigravity'?'AGY':'Claude';
    return '<details class="wb-quota-appearance"><summary class="wb-quota-palette-heading"><span>圆环配色</span><small data-quota-palette-name>'+h(palette.label)+'</small><span class="wb-workspace-chevron">'+glyph('chevron')+'</span></summary><div class="wb-quota-palette-options" role="radiogroup" aria-label="'+label+' 圆环配色">'+quotaPalettes().map(item=>'<button type="button" role="radio" data-quota-palette="'+item.id+'" aria-label="'+h(item.label)+'" title="'+h(item.label)+'" aria-checked="'+String(item.id===palette.id)+'" tabindex="'+(item.id===palette.id?0:-1)+'"><span aria-hidden="true" style="--swatch-1:'+item.colors[0]+';--swatch-2:'+item.colors[1]+';--swatch-3:'+item.colors[2]+';--swatch-4:'+item.colors[3]+'"></span></button>').join('')+'</div></details>';
  }
  function renderQuota(){
    const bar=document.querySelector('.wb-account-bar'),workbench=window.pokeCodeWorkbench;
    if(!bar||!workbench)return;
    if(!quotaButton){
      const agy=window.__pokeCodeExecutor==='antigravity';
      quotaButton=document.createElement('button');quotaButton.type='button';quotaButton.id='wb-quota-ring';quotaButton.className='wb-quota-ring'+(agy?'':' wb-quota-custom');
      quotaButton.setAttribute('aria-describedby','wb-quota-tip');
      const mark=agy?'<svg class="wb-quota-mark wb-quota-star" viewBox="0 0 24 24" aria-hidden="true"><path style="fill:var(--quota-p1)" d="M12 1C10.4 7.6 7.6 10.4 1 12h11Z"/><path style="fill:var(--quota-p2)" d="M12 1v11h11C16.4 10.4 13.6 7.6 12 1Z"/><path style="fill:var(--quota-p3)" d="M23 12H12v11C13.6 16.4 16.4 13.6 23 12Z"/><path style="fill:var(--quota-p4)" d="M1 12c6.6 1.6 9.4 4.4 11 11V12Z"/></svg><svg class="wb-quota-particles" viewBox="0 0 36 36" aria-hidden="true"><circle cx="12" cy="9.5" r=".55" style="fill:var(--quota-p1)"/><circle cx="9.5" cy="21.5" r=".45" style="fill:var(--quota-p3)"/><circle cx="24.5" cy="25.5" r=".5" style="fill:var(--quota-p2)"/><path style="fill:var(--quota-p4)" d="m25 7.8.45 1.75 1.75.45-1.75.45-.45 1.75-1.75-.45 1.75-.45Z"/><path style="fill:var(--quota-p1)" d="m11 23.8.4 1.6 1.6.4-1.6.4-.4 1.6-.4-1.6-1.6-.4 1.6-.4Z"/></svg>':'<svg class="wb-quota-mark wb-quota-star" viewBox="0 0 24 24" aria-hidden="true"><path style="fill:var(--quota-p1)" d="M12 1C10.4 7.6 7.6 10.4 1 12h11Z"/><path style="fill:var(--quota-p2)" d="M12 1v11h11C16.4 10.4 13.6 7.6 12 1Z"/><path style="fill:var(--quota-p3)" d="M23 12H12v11C13.6 16.4 16.4 13.6 23 12Z"/><path style="fill:var(--quota-p4)" d="M1 12c6.6 1.6 9.4 4.4 11 11V12Z"/></svg><svg class="wb-quota-particles" viewBox="0 0 36 36" aria-hidden="true"><circle cx="12" cy="9.5" r=".55" style="fill:var(--quota-p1)"/><circle cx="9.5" cy="21.5" r=".45" style="fill:var(--quota-p3)"/><circle cx="24.5" cy="25.5" r=".5" style="fill:var(--quota-p2)"/><path style="fill:var(--quota-p4)" d="m25 7.8.45 1.75 1.75.45-1.75.45-.45 1.75-.45-1.75-1.75-.45 1.75-.45Z"/><path style="fill:var(--quota-p1)" d="m11 23.8.4 1.6 1.6.4-1.6.4-.4 1.6-.4-1.6-1.6-.4 1.6-.4Z"/></svg>';
      quotaButton.innerHTML='<svg class="wb-quota-gauge" viewBox="0 0 36 36" aria-hidden="true"><defs><linearGradient id="wb-quota-gradient" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" style="stop-color:var(--quota-p1)"/><stop offset="34%" style="stop-color:var(--quota-p2)"/><stop offset="68%" style="stop-color:var(--quota-p3)"/><stop offset="100%" style="stop-color:var(--quota-p4)"/></linearGradient></defs><circle class="wb-quota-base" cx="18" cy="18" r="14.5"/><circle class="wb-quota-value" cx="18" cy="18" r="14.5" pathLength="100"/><circle class="wb-quota-end" r="1.2"/></svg>'+mark;
      applyQuotaPalette();
      const row=document.createElement('div');row.className='wb-quota-shortcut';row.append(quotaButton);bar.append(row);
      quotaTip=document.createElement('div');quotaTip.id='wb-quota-tip';quotaTip.className='wb-quota-tip';quotaTip.role='tooltip';quotaTip.hidden=true;document.body.append(quotaTip);
      const hide=()=>{quotaTip.hidden=true;};
      const show=()=>{renderQuota();quotaTip.hidden=false;positionQuota();};
      quotaButton.onpointerenter=show;quotaButton.onpointerleave=()=>{if(document.activeElement!==quotaButton)hide();};quotaButton.onfocus=show;quotaButton.onblur=hide;
      quotaButton.onkeydown=e=>{if(e.key==='Escape'){hide();e.stopPropagation();}};
      quotaButton.onclick=()=>{hide();open(document.querySelector('#wb-account'));const usage=document.querySelector('.wb-workspace-usage');if(usage)usage.open=true;};
      window.addEventListener('resize',hide);window.addEventListener('blur',hide);
    }
    const status=workbench.accountStatus(),sample=status.connected?status.subscription:null,agy=window.__pokeCodeExecutor==='antigravity';
    const get=kind=>{
      const windows=sample?.windows||{},direct=windows[kind==='weekly'?'seven_day':'five_hour']?.remaining_percent;
      if(!agy&&Number.isFinite(direct))return Math.max(0,Math.min(100,direct));
      const groups=(sample?.groups||[]).filter(g=>!agy||/gemini/i.test(g.name||''));
      const values=groups.flatMap(g=>g.buckets||[]).filter(b=>b.window===kind).map(b=>b.remaining_percent).filter(Number.isFinite);
      return values.length?Math.max(0,Math.min(100,Math.min(...values))):null;
    };
    const week=get('weekly'),hour=get('5h'),text=(label,value)=>label+' · '+(value===null?'待更新':'剩余 '+Math.round(value)+'%');
    const weekText=text('每周',week),hourText=text('5 小时',hour);
    quotaButton.setAttribute('aria-label',weekText+'；'+hourText);quotaButton.dataset.known=String(week!==null);quotaButton.dataset.low=String(week!==null&&week<=10);
    quotaButton.querySelector('.wb-quota-value').style.strokeDasharray=(week??0)+' 100';
    quotaButton.style.setProperty('--quota-color-amount',String(week===null?0:Math.max(0,Math.min(1,(week-10)/40))));
    const end=quotaButton.querySelector('.wb-quota-end'),angle=(week??0)/100*Math.PI*2;
    end.setAttribute('cx',String(18+14.5*Math.cos(angle)));end.setAttribute('cy',String(18+14.5*Math.sin(angle)));
    quotaTip.replaceChildren(...[weekText,hourText].map(value=>{const line=document.createElement('span');line.textContent=value;return line;}));
    if(!quotaTip.hidden)positionQuota();
  }
  function positionQuota(){
    const box=quotaButton.getBoundingClientRect(),tip=quotaTip.getBoundingClientRect();
    let left=box.right+10;if(left+tip.width>innerWidth-8)left=Math.max(8,box.left-tip.width-10);
    quotaTip.style.left=left+'px';quotaTip.style.top=Math.max(8,Math.min(innerHeight-tip.height-8,box.top+(box.height-tip.height)/2))+'px';
  }
  function warmState(result){
    const list=result.servers,row=list?.servers.find(s=>s.id===list.activeId);
    return {state:result.cachedState,connection:row?{serverId:row.id,serverName:row.name,host:row.host,connected:row.connected,apiRunning:row.modelConnected,apiConfigured:row.modelConfigured,parallel:!!list.parallel,connecting:row.connecting}:undefined};
  }
  async function select(id,{consent=false,allowPending=false}={}){
    if(busy)throw new Error('服务器切换正在进行，请稍候。');busy=true;let began=false,finished=false;
    try{
      const list=await rpc('list');await window.pokeCodeWorkbench.beginServerSwitch({retained:!!list.parallel});began=true;
      const result=await window.pokeCodeConnections.connectPersonal(id,consent,false);
      await window.pokeCodeWorkbench.finishServerSwitch(!!result.switched,result.servers?.activeId,warmState(result));finished=true;
      if(!result.ready&&!allowPending)throw new Error(result.message||'此服务器需要恢复连接。');
      return result;
    }finally{
      busy=false;
      if(began&&!finished){const current=await rpc('list');await window.pokeCodeWorkbench.finishServerSwitch(true,current.activeId);}
    }
  }
  function manage(options={}){C.close();window.pokeCodeWorkbench.openServers(options);}
  function mount(panel,{compact=false,editId=null,add=false}={}){
    panel.innerHTML=`<div class="wb-server-list-heading"><strong>${compact?'工作空间':'管理服务器'}</strong><button class="wb-action" id="wb-add-server" title="添加服务器" aria-label="添加服务器">${glyph('plus')}${compact?'':'<span>添加服务器</span>'}</button></div><div id="wb-saved-servers"></div><p class="wb-account-feedback" id="wb-server-list-feedback" role="status"></p><div id="wb-server-editor"></div>${compact?'<div class="wb-workspace-footer"><button type="button" data-claude-accounts hidden><span class="wb-workspace-link-icon">'+glyph('account')+'</span><span data-executor-account-label>Claude 账号</span><span class="wb-workspace-account-name"></span><span class="wb-workspace-chevron">'+glyph('chevron')+'</span></button><details class="wb-workspace-usage"><summary><span class="wb-workspace-link-icon">'+glyph('usage')+'</span><span>账号用量</span><span class="wb-workspace-chevron">'+glyph('chevron')+'</span></summary><div class="wb-workspace-quotas"></div>'+quotaPaletteControls()+'</details><button data-manage><span class="wb-workspace-link-icon">'+glyph('settings')+'</span><span>管理服务器</span><span class="wb-workspace-chevron">'+glyph('chevron')+'</span></button></div>':''}`;
    let snapshot=cached,working=false,refreshTimer;
    const active=()=>panel.isConnected,feedback=panel.querySelector('#wb-server-list-feedback');
    function lock(value){working=value;busy=value;for(const item of panel.querySelectorAll('button,input'))item.disabled=value;if(!value){rows();for(const row of snapshot?.servers||[]){const remove=panel.querySelector(`[data-server-remove="${row.id}"]`);if(remove)remove.disabled=!!row.current;}const consent=panel.querySelector('#wb-personal-consent');if(consent&&!consent.checked)for(const button of feedback.querySelectorAll('button'))if(button.textContent==='授权并连接')button.disabled=true;}}
    function closeRowMenu(restore=false){
      const menu=panel.querySelector('[data-menu-for]:popover-open');if(!menu)return;
      menu.hidePopover();menu.hidden=true;
      const trigger=panel.querySelector(`[data-server-more="${menu.dataset.menuFor}"]`);trigger?.setAttribute('aria-expanded','false');if(restore)trigger?.focus({preventScroll:true});
    }
    function toggleRowMenu(trigger){
      const menu=panel.querySelector(`[data-menu-for="${trigger.dataset.serverMore}"]`),wasOpen=menu.matches(':popover-open');closeRowMenu();if(wasOpen)return;
      menu.hidden=false;menu.showPopover();trigger.setAttribute('aria-expanded','true');
      const r=trigger.getBoundingClientRect(),box=menu.getBoundingClientRect();
      menu.style.left=Math.max(8,Math.min(innerWidth-box.width-8,r.right-box.width))+'px';
      menu.style.top=Math.max(8,r.bottom+4+box.height<=innerHeight-8?r.bottom+4:r.top-box.height-4)+'px';
      menu.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
    }
    panel.addEventListener('pointerdown',event=>{if(!event.target.closest('[data-menu-for],[data-server-more]'))closeRowMenu();});
    panel.addEventListener('focusout',event=>{const menu=panel.querySelector('[data-menu-for]:popover-open');if(menu&&!menu.contains(event.relatedTarget)&&!event.relatedTarget?.matches('[data-server-more]'))closeRowMenu();});
    panel.addEventListener('scroll',event=>{if(event.target===panel||event.target.id==='wb-saved-servers')closeRowMenu();},true);
    panel.addEventListener('keydown',event=>{if(event.key==='Escape'&&panel.querySelector('[data-menu-for]:popover-open')){event.preventDefault();event.stopPropagation();closeRowMenu(true);}},true);
    function rows(){
      closeRowMenu();const list=panel.querySelector('#wb-saved-servers');
      list.innerHTML=snapshot?.servers.length?snapshot.servers.map(server=>`<div class="wb-workspace-row ${server.current?'current':''}"><button class="wb-workspace-select" data-server-switch="${h(server.id)}" title="${h(server.message|| (server.ready?'模型与本机通道已就绪':server.connected?'SSH已连接，模型待接入':'尚未连接'))}" aria-label="${h(server.name)}${server.current?'，当前服务器':''}" ${server.current?'aria-current="true"':''} ${busy||(!snapshot.parallel&&snapshot.connecting)||snapshot.switching?'disabled':''}><span class="wb-workspace-status"><span class="wb-workspace-dot ${server.connected?'online':''} ${busy&&server.id===pendingId||server.connecting?'connecting':''}" aria-hidden="true"></span></span><span class="wb-workspace-copy"><strong>${h(server.name)}</strong><small>${h(server.username)}@${h(server.host)}${server.port!==22?':'+server.port:''}</small></span><span class="wb-workspace-check" aria-hidden="true">${server.current?glyph('check'):''}</span></button><button class="wb-workspace-more" data-server-more="${h(server.id)}" aria-label="管理 ${h(server.name)}" title="管理服务器" aria-haspopup="menu" aria-expanded="false" ${busy||(!snapshot.parallel&&snapshot.connecting)||snapshot.switching?'disabled':''}>${glyph('more')}</button><div class="wb-workspace-row-menu" data-menu-for="${h(server.id)}" popover="manual" role="menu" hidden><button role="menuitem" data-server-edit="${h(server.id)}">${glyph('edit')}<span>编辑 / 重命名</span></button><button role="menuitem" data-server-disconnect="${h(server.id)}" ${server.connected?'':'disabled'}>${glyph('remove')}<span>断开连接</span></button><button role="menuitem" data-server-remove="${h(server.id)}" ${server.current?'disabled title="请先切换到另一台服务器"':''}>${glyph('remove')}<span>移除</span></button></div></div>`).join(''):'<p class="wb-modal-note">添加服务器以开始工作。</p>';
    }
    async function load(){
      clearTimeout(refreshTimer);if(!active())return;
      const observed=generation;const next=await rpc('list');if(!active()||observed!==generation)return;const changed=JSON.stringify(snapshot?.servers)!==JSON.stringify(next.servers);snapshot=cached=next;
      const focused=panel.querySelector(':focus')?.dataset.serverSwitch;if(changed)rows();if(focused)panel.querySelector(`[data-server-switch="${focused}"]`)?.focus({preventScroll:true});
      if(!working&&!feedback.querySelector('button,input'))feedback.textContent=snapshot.state==='error'?snapshot.message||'连接失败，请重试。':'';
      renderUsage();
      refreshTimer=setTimeout(()=>void load().catch(e=>{if(active())feedback.textContent=e.message;}),snapshot.connecting?700:2500);
    }
    async function switchTo(id,allowUnavailable=false,consent=false){
      if(working||busy)return;let started=false,finished=false;const priorId=snapshot?.activeId;generation++;pendingId=id;lock(true);rows();feedback.textContent=snapshot?.servers.find(s=>s.id===id)?.connected?'正在切换…':'正在连接…';
      try{
        await window.pokeCodeWorkbench.beginServerSwitch({retained:!!snapshot?.parallel});started=true;
        const result=await window.pokeCodeConnections.connectPersonal(id,consent,allowUnavailable);
        generation++;if(result.servers)cached=snapshot=result.servers;
        if(result.ready&&compact)C.close();
        await window.pokeCodeWorkbench.finishServerSwitch(!!result.switched,result.servers?.activeId,warmState(result));finished=true;
        if(!active())return;
        await load();feedback.textContent='';
        if(result.canceled){feedback.textContent='已取消，保留当前服务器。';return;}
        if(result.requiresUnavailableConfirmation){feedback.textContent=result.message;action('仍然切换',()=>switchTo(id,true,consent));return;}
        if(result.requiresLocalConsent){
          feedback.textContent='首次连接此服务器，需要允许它通过专用通道访问本机命令行、文件和开发环境。';
          const label=document.createElement('label'),box=document.createElement('input');box.type='checkbox';box.id='wb-personal-consent';label.append(box,document.createTextNode('允许此服务器访问本机'));feedback.append(label);
          const confirm=action('授权并连接',()=>{if(box.checked)void switchTo(id,allowUnavailable,true);});confirm.disabled=true;box.onchange=()=>confirm.disabled=!box.checked;return;
        }
        if(result.ready&&compact){C.close();return;}
        // Setup belongs on the server page; the compact picker stays focused on switching.
        if(compact&&(result.state==='setup'||result.state==='login'))return;
        feedback.textContent=result.message||(result.ready?'已连接。':'连接未完成。');
        if(result.state==='setup')action('初始化',()=>initialize(id));
        if(result.state==='login')action('完成 Claude 登录',()=>window.pokeCodeWorkbench.showServerSetup(id));
      }catch(e){if(started&&!finished){let current;try{current=await rpc('list');if(active())snapshot=cached=current;}catch{}await window.pokeCodeWorkbench.finishServerSwitch(!current||current.activeId!==priorId,current?.activeId);}if(active()){feedback.textContent=e.message;action('重试',()=>switchTo(id,allowUnavailable,consent));}}
      finally{busy=false;pendingId='';if(active()){lock(false);const box=panel.querySelector('#wb-personal-consent');if(box&&!box.checked){const confirm=[...feedback.querySelectorAll('button')].find(b=>b.textContent==='授权并连接');if(confirm)confirm.disabled=true;}}}
    }
    async function disconnect(id,remove=false,force=false){
      if(working||busy)return;lock(true);feedback.textContent='正在断开此服务器…';
      try{
        const result=await rpc(remove?'remove':'disconnect',{id,force});
        if(!active())return;
        if(result.requiresDisconnectConfirmation){feedback.textContent=result.message;action(remove?'仍然断开并移除':'仍然断开',()=>disconnect(id,remove,true));return;}
        cached=snapshot=result;feedback.textContent=remove?'服务器已移除。':'此服务器已断开，其他连接继续保持。';
        if(id===snapshot.activeId)await window.pokeCodeWorkbench.refresh();
      }catch(e){if(active())feedback.textContent=e.message;}
      finally{busy=false;if(active())lock(false);}
    }
    function action(text,callback){const button=document.createElement('button');button.type='button';button.className='wb-action';button.textContent=text;button.onclick=callback;feedback.append(document.createElement('br'),button);return button;}
    async function initialize(id){
      if(working||busy)return;lock(true);feedback.textContent='正在初始化运行环境，可能需要几分钟…';
      try{const result=await rpc('initialize',{id});if(active()){await load();feedback.textContent=result.message;if(result.state==='login')action('完成 Claude 登录',()=>window.pokeCodeWorkbench.showServerSetup(id));else action('连接',()=>switchTo(id));}}
      catch(e){if(active()){feedback.textContent=e.message;action('重试',()=>initialize(id));}}
      finally{busy=false;if(active())lock(false);}
    }
    function editor(server){
      if(working||busy)return;
      if(compact){manage({editId:server?.id||null,add:!server});return;}
      panel.querySelector('#wb-server-editor').innerHTML=`<form id="wb-server-profile-form" autocomplete="off"><h3>${server?'编辑服务器':'添加服务器'}</h3><label for="wb-profile-name">名称</label><input id="wb-profile-name" value="${h(server?.name)}" maxlength="64" placeholder="例如：开发服务器"><div class="wb-server-address"><div><label for="wb-profile-host">服务器地址</label><input id="wb-profile-host" required value="${h(server?.host)}" ${server?'readonly':''} spellcheck="false"></div><div><label for="wb-profile-port">端口</label><input id="wb-profile-port" type="number" required min="1" max="65535" value="${server?.port||22}" ${server?'readonly':''}></div></div><label for="wb-profile-user">用户名</label><input id="wb-profile-user" required value="${h(server?.username||'root')}" ${server?'readonly':''} autocomplete="username" spellcheck="false"><label for="wb-profile-password">密码</label><input id="wb-profile-password" type="password" ${server?'':'required'} autocomplete="new-password" placeholder="${server?'已保存，留空保留':'输入服务器密码'}"><p class="wb-modal-note">连接信息加密保存在本机。${server?'其他地址、端口或用户请添加新的服务器。':'新服务器可先保存，再部署模型服务。'}</p><div class="wb-modal-buttons"><button type="button" class="wb-action" id="wb-profile-cancel">取消</button><button type="submit" class="wb-action" value="save">保存</button><button type="submit" class="wb-action" value="connect">保存并连接</button></div></form>`;
      const form=panel.querySelector('#wb-server-profile-form');panel.querySelector('#wb-profile-cancel').onclick=()=>form.remove();
      form.onsubmit=async event=>{
        event.preventDefault();if(working||busy)return;lock(true);feedback.textContent='正在保存…';
        const values={id:server?.id||'',name:form.querySelector('#wb-profile-name').value,host:form.querySelector('#wb-profile-host').value,port:+form.querySelector('#wb-profile-port').value,username:form.querySelector('#wb-profile-user').value,password:form.querySelector('#wb-profile-password').value};form.querySelector('#wb-profile-password').value='';
        try{const saved=await rpc('save',values);if(!active())return;form.remove();await load();feedback.textContent='服务器已保存。';if(event.submitter?.value==='connect'){lock(false);await switchTo(saved.id);}}
        catch(e){if(active())feedback.textContent=e.message;}
        finally{values.password='';busy=false;if(active())lock(false);}
      };
      form.querySelector('#wb-profile-name').focus();
    }

    panel.querySelector('#wb-add-server').hidden=window.__pokeCodeExecutor==='antigravity';
    panel.querySelector('#wb-add-server').onclick=()=>editor(null);
    panel.querySelector('[data-manage]')?.addEventListener('click',()=>manage());
    panel.querySelector('[data-claude-accounts]')?.addEventListener('click',()=>window.pokeCodeWorkbench.openAccounts());
    panel.addEventListener('click',event=>{
      const target=event.target.closest('button');if(!target||target.disabled||working||busy)return;
      if(target.dataset.quotaPalette){selectQuotaPalette(target.dataset.quotaPalette);return;}
      if(target.dataset.serverSwitch){const server=snapshot.servers.find(s=>s.id===target.dataset.serverSwitch);if(server?.ready&&server.current&&compact){C.close();return;}void switchTo(target.dataset.serverSwitch);}
      if(target.dataset.serverMore)toggleRowMenu(target);
      else if(target.closest("[data-menu-for]"))closeRowMenu();
      if(target.dataset.serverDisconnect)void disconnect(target.dataset.serverDisconnect);
      if(target.dataset.serverEdit)editor(snapshot.servers.find(s=>s.id===target.dataset.serverEdit));
      if(target.dataset.serverRemove){const id=target.dataset.serverRemove,server=snapshot.servers.find(s=>s.id===id);feedback.textContent=`移除「${server.name}」？这不会删除服务器数据。`;action('确认移除',()=>disconnect(id,true));}
    });
    panel.addEventListener('keydown',event=>{
      const paletteTarget=event.target.closest('[data-quota-palette]');
      if(paletteTarget){
        if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
        const buttons=[...panel.querySelectorAll('[data-quota-palette]:not(:disabled)')],current=buttons.indexOf(paletteTarget);if(current<0)return;
        const direction=['ArrowLeft','ArrowUp'].includes(event.key)?-1:1;
        const index=event.key==='Home'?0:event.key==='End'?buttons.length-1:(current+direction+buttons.length)%buttons.length;
        event.preventDefault();selectQuotaPalette(buttons[index].dataset.quotaPalette);buttons[index].focus();return;
      }
      if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key)||event.target.matches('input,textarea'))return;
      const openMenu=panel.querySelector('[data-menu-for]:popover-open');
      const buttons=[...(openMenu?openMenu.querySelectorAll('button:not(:disabled)'):panel.querySelectorAll('[data-server-switch]:not(:disabled)'))];if(!buttons.length)return;
      const current=buttons.indexOf(document.activeElement),index=event.key==='Home'?0:event.key==='End'?buttons.length-1:(current+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;event.preventDefault();buttons[index].focus();
    });
    const usage=panel.querySelector('.wb-workspace-usage');
    syncQuotaPaletteControls(panel);
    function meter(label,percent,reset,title='',period=''){
      const known=Number.isFinite(percent),value=known?Math.max(0,Math.min(100,percent)):0;
      const reading=known?'剩余 <b>'+h(value)+'%</b>':(quotaExecutor()==='claude'?'待更新':'待回报');
      return `<div class="wb-workspace-quota" data-period="${h(period)}">
        <div class="wb-quota-line"><span>${h(label)}</span><span>${reading}</span></div>
        <div class="wb-quota-track" aria-hidden="true"><div class="wb-quota-fill" style="width:${value}%"></div></div>
        <small class="wb-quota-reset" title="${h(title)}">${h(reset)}</small>
      </div>`;
    }
    function renderUsage(){
      const accountStatus=window.pokeCodeWorkbench.accountStatus(),accountButton=panel.querySelector('[data-claude-accounts]');
      if(accountButton){accountButton.querySelector('[data-executor-account-label]').textContent=accountStatus.label||'Claude 账号';accountButton.hidden=!accountStatus.supported;accountButton.disabled=working||!accountStatus.connected;accountButton.querySelector('.wb-workspace-account-name').textContent=accountStatus.account||'默认账号';}
      if(!usage?.open)return;
      const sample=accountStatus.subscription,windows=sample?.windows||{};
      if(window.__pokeCodeExecutor==='antigravity'){
        const groups=sample?.groups||[];
        usage.querySelector('.wb-workspace-quotas').innerHTML=groups.map(group=>{
          const meters=(group.buckets||[]).map(bucket=>{
            const label=bucket.window==='5h'?'5 小时':bucket.window==='weekly'?'本周':bucket.name;
            const reset=Number.isFinite(bucket.resets_at)&&bucket.resets_at*1000>Date.now()?new Date(bucket.resets_at*1000):null;
            const time=reset?reset.toLocaleDateString([],{month:'short',day:'numeric'})+' '+reset.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})+' 刷新':'刷新时间待回报';
            return meter(label,Number.isFinite(bucket.remaining_percent)?Math.round(bucket.remaining_percent):null,time,'',bucket.window);
          }).join('');
          return `<section class="wb-executor-quota-group"><strong title="${h(group.description||'')}">${h(group.name)}</strong>${meters}</section>`;
        }).join('')+`<p class="wb-quota-note" role="status">${h(sample?.message||(groups.length?'':'正在读取 Antigravity 额度…'))}</p>`;
        return;
      }
      const now=new Date();
      function resetText(ts){
        if(!Number.isFinite(ts)||ts*1000<=now.getTime())return '';
        const date=new Date(ts*1000);if(!Number.isFinite(date.getTime()))return '';
        const clock=date.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
        const tomorrow=new Date(now);tomorrow.setDate(now.getDate()+1);
        const day=date.toDateString()===now.toDateString()?'今天':date.toDateString()===tomorrow.toDateString()?'明天':
          (date.getMonth()+1)+'月'+date.getDate()+'日';
        const minutes=Math.ceil((date-now)/60000);
        const left=minutes>=1440?Math.floor(minutes/1440)+'天'+Math.floor(minutes%1440/60)+'小时':
          minutes>=60?Math.floor(minutes/60)+'小时'+minutes%60+'分钟':minutes+'分钟';
        return day+' '+clock+' 重置 · 约'+left+'后';
      }
      usage.querySelector('.wb-workspace-quotas').innerHTML=[['five_hour','5 小时额度'],['seven_day','7 天额度']].map(([key,label])=>{
        const window=windows[key]||{},known=Number.isFinite(window.remaining_percent),reset=known?resetText(window.resets_at):'';
        const title=reset?'额度窗口重置于 '+new Date(window.resets_at*1000).toLocaleString([],{year:'numeric',month:'long',day:'numeric',hour:'2-digit',minute:'2-digit',timeZoneName:'short'}):'';
        return meter(label,window.remaining_percent,reset||(known?'Claude 未提供本次重置时间':'正在等待 Claude 返回额度'),title,key==='seven_day'?'weekly':'5h');
      }).join('')+'<p class="wb-quota-note">按本机时间自动重置，无需使用重置卡。</p>'+(sample?.message&&sample.state!=='available'?'<p class="wb-quota-note" role="status">'+h(sample.message)+'</p>':'');
    }
    if(usage)usage.ontoggle=renderUsage;
    if(snapshot)rows();
    void load().then(()=>{if(active()){if(add)editor(null);else if(editId)editor(snapshot.servers.find(s=>s.id===editId));}}).catch(e=>{if(active()){feedback.textContent=e.message;action('重试',()=>void load());}});
    return panel;
  }
  function open(anchor){C.menu(anchor,'',node=>mount(node,{compact:true}),{label:'工作空间',width:320,align:'left',className:'wb-workspace-popover',boundary:anchor});}
  window.PokeCodeServers={open,mount,select,renderQuota};
  renderQuota();
})();
