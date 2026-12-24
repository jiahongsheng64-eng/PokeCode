/* Search, task overview and personal settings use the current authenticated server. */
(() => {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const statusNames = {running:'运行中',queued:'排队中',pending:'排队中',waiting:'等待确认',failed:'失败',interrupted:'已中断',completed:'已完成',unknown:'状态待确认',started:'运行中',in_progress:'运行中',stopping:'正在停止'};
  function create({getState,request,host,showModal,closeModal,modal,openThread,jumpMessage,notify,editMemory,desktop,refresh}) {
    let active='', searchItems=[], searchOffset=0, taskTimer;
    const current = () => (getState().connection.serverId || '')+':'+getState().contextEpoch;
    function preferences(project=false) {
      const state=getState(), id=project?(state.thread?.projectId||state.location.projectId):null;
      const key='safecode.preferences.'+(state.connection.serverId||'offline')+(id?'.'+id:'');
      try{return {key,value:JSON.parse(localStorage.getItem(key)||'{}')};}catch{return {key,value:{}};}
    }
    function showCliProcess(){try{return localStorage.getItem('safecode.show-cli-process')!=='false';}catch{return true;}}
    function effective() {
      const global=preferences().value, project=preferences(true);
      return {...global,...(project.key!==preferences().key?project.value:{})};
    }
    function apply() {
      const prefs=preferences().value;
      document.body.style.setProperty('--wb-type-body',(Number(prefs.font)||15)+'px');
      document.body.style.setProperty('--wb-type-input',Math.max(13,(Number(prefs.font)||15)-1)+'px');
      if(window.chrome?.webview)void request('uiZoom',{value:Number(prefs.zoom)||100}).catch(()=>{});
    }
    function followupSetting(){
      const claude=window.__pokeCodeExecutor!=='antigravity';
      const value=effective().followup||(claude?'steer':'queue');
      const note=claude?(getState().capabilities?.stream_followup?'引导会把文字追加到当前任务，附件或暂不支持的输入自动排队。':'当前服务器暂时只支持排队，后续消息不会中断回复。'):'引导会结束当前生成并优先续聊。';
      const buttons=[['queue','排队'],['steer','引导']].map(([mode,label])=>
        '<button type="button" data-client-setting="followup-'+mode+'" aria-pressed="'+(value===mode)+'">'+label+'</button>').join('');
      return '<div class="wb-settings-row"><div><strong>后续消息处理方式</strong><small>'+note+(effective().send==='ctrl-enter'?'':'Ctrl+Enter 对单条消息使用另一种方式。')+'</small></div><div class="wb-followup-options" role="group" aria-label="后续消息处理方式">'+buttons+'</div></div>';
    }    function settings() {
      const state=getState(),project=state.thread?.projectId||state.location.projectId;
      return `<section class="wb-settings-section"><h2>日常使用</h2>${followupSetting()}<div class="wb-settings-row"><div><strong>显示与发送</strong><small>字号、缩放和发送快捷键</small></div><button class="wb-action" data-client-setting="preferences">设置</button></div><div class="wb-settings-row"><div><strong>项目默认选项</strong><small>新聊天的模型、强度及权限</small></div><button class="wb-action" data-client-setting="project-preferences" ${project?'':'disabled'}>设置</button></div></section><section class="wb-settings-section"><h2>Claude CLI</h2><div class="wb-settings-row"><div><strong>显示 CLI 进程编号</strong><small>对话顶部显示真实进程编号后两位，便于观察复用</small></div><button class="wb-settings-switch" role="switch" aria-checked="${showCliProcess()}" aria-label="显示 CLI 进程编号" data-client-setting="cli-process"><span class="wb-switch-thumb" aria-hidden="true"></span></button></div><div class="wb-settings-row"><div><strong>上下文窗口</strong><small>按模型设置自动压缩窗口，使用 CLI 原生配置</small></div><button class="wb-action" data-client-setting="context-window" ${state.connection?.connected&&!state.switching?'':'disabled'}>设置窗口</button></div>${state.capabilities?.claude_accounts?'<div class="wb-settings-row"><div><strong>Claude账号</strong><small>独立登录，多账号执行，统一会话</small></div><button class="wb-action" data-settings="claude-accounts">管理账号</button></div>':''}<div class="wb-settings-row"><div><strong>全局记忆</strong><small>当前服务器所有项目共用的 CLAUDE.md</small></div><button class="wb-action" data-settings="cli-memory">编辑记忆</button></div><div class="wb-settings-row"><div><strong>账号信息</strong><small>登录账号、套餐和到期时间</small></div><button class="wb-action" data-client-setting="account">查看账号</button></div><div class="wb-settings-row"><div><strong>项目记忆</strong><small>当前项目的 CLAUDE.md</small></div><button class="wb-action" data-client-setting="memory" ${project?'':'disabled'}>编辑记忆</button></div><div class="wb-settings-row"><div><strong>扩展管理</strong><small>用户 Skills、MCP 与 Hooks</small></div><button class="wb-action" data-client-setting="extensions">管理扩展</button></div></section>`;
    }
    async function account() {
      const scope=current();showModal('<h2>Claude 账号</h2><div id="client-account">正在读取…</div><div class="wb-modal-buttons"><button class="wb-action" data-dismiss>关闭</button></div>');
      const node=modal.querySelector('#client-account');
      try{
        const value=await request('cliManage',{mode:'account'});if(scope!==current()||!node.isConnected)return;
        const rows=[['登录状态',value.loggedIn?'已登录':'未登录'],['邮箱',value.email||'未提供'],['套餐',value.planTier||value.subscriptionType||'未提供'],['登录方式',value.authMethod||'未提供'],['授权到期',value.loginExpiresAt?new Date(value.loginExpiresAt).toLocaleString():'未提供']];
        node.innerHTML=rows.map(([key,value])=>`<div class="wb-settings-row"><span>${escape(key)}</span><strong>${escape(value)}</strong></div>`).join('')+'<button class="wb-action" id="client-account-login">打开云端桌面登录</button>';
        node.querySelector('button').onclick=()=>{closeModal();desktop('open');};
      }catch(error){if(node.isConnected)node.textContent=error.message;}
    }
    function preferenceDialog(project=false) {
      const scope=current(),state=getState(),saved=preferences(project),value=saved.value;
      const options=(items,selected)=>items.map(([id,label])=>`<option value="${escape(id)}" ${String(id)===String(selected)?'selected':''}>${escape(label)}</option>`).join('');
      showModal(`<h2>${project?'项目默认选项':'显示与发送'}</h2><form id="client-preferences" class="client-form">${project?`<label>默认模型<select name="model">${options([['','沿用全局选择'],...state.catalog.map(m=>[m.id,m.display_name||m.id])],value.model||'')}</select></label><label>默认强度<select name="effort">${options([['','沿用默认'],['default','默认'],...['low','medium','high','xhigh','max'].map(v=>[v,v])],value.effort||'')}</select></label><label>默认权限<select name="permission">${options([['','沿用默认'],...(state.capabilities.permission_modes||[]).map(v=>[v,v])],value.permission||'')}</select></label>`:`<label>正文字号<select name="font">${options([13,14,15,16,18].map(n=>[n,n+' px']),value.font||15)}</select></label><label>界面缩放<select name="zoom">${options([80,90,100,110,125,150].map(n=>[n,n+'%']),value.zoom||100)}</select></label><label>发送快捷键<select name="send">${options([['enter','Enter 发送，Shift+Enter 换行'],['ctrl-enter','Ctrl+Enter 发送，Enter 换行']],value.send||'enter')}</select></label>`}<p class="wb-modal-note">${project?'用于这个项目的新聊天。':'设置保存在本机，按服务器区分。'}</p><div class="wb-modal-buttons"><button type="button" class="wb-action" data-dismiss>取消</button><button type="submit" class="wb-action primary">保存</button></div></form>`);
      const form=modal.querySelector('form');
      if(project){
        const model=form.elements.model,effort=form.elements.effort;
        function levels(){const row=state.catalog.find(m=>m.id===model.value),allowed=row?.supported_effort_levels||[];for(const option of effort.options)option.disabled=!!option.value&&option.value!=='default'&&!allowed.includes(option.value);if(effort.selectedOptions[0]?.disabled)effort.value='default';}
        model.onchange=levels;levels();
      }
      form.onsubmit=event=>{event.preventDefault();if(scope!==current())return closeModal();try{localStorage.setItem(saved.key,JSON.stringify(Object.fromEntries(new FormData(form))));apply();closeModal();notify('偏好已保存。');}catch{notify('保存失败，请检查本机存储。');}};
    }
    function projectMemory() {
      const state=getState(),project=state.projects.find(p=>p.id===(state.thread?.projectId||state.location.projectId));
      if(!project)return notify('请先选择项目。');
      showModal(`<h2>项目记忆</h2><p class="wb-modal-note">${escape(project.name)} · ${project.target==='local'?'本机':'服务器'}<br>${escape(project.workspace)}</p><div class="client-options"><button class="wb-action" data-memory-file="CLAUDE.md">CLAUDE.md</button><button class="wb-action" data-memory-file=".claude/CLAUDE.md">.claude/CLAUDE.md</button></div><div class="wb-modal-buttons"><button class="wb-action" data-dismiss>关闭</button></div>`);
      for(const button of modal.querySelectorAll('[data-memory-file]'))button.onclick=()=>{const file=button.dataset.memoryFile;closeModal();editMemory({title:'项目记忆 · '+project.name,params:{scope:'project',projectId:project.id,file}});};
    }
    async function contextWindow() {
      const scope=current(),state=getState();
      const controls=window.PokeCodeControls,arrow='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 7 5 5 5-5"/></svg>';
      showModal('<h2>上下文窗口</h2><p class="wb-modal-note">'+escape(state.connection.serverName||'当前服务器')+' · 按模型保存自动压缩窗口，下一轮执行读取，必要时重建 CLI 进程。实际窗口受模型上限约束。</p><form class="client-form" id="client-context-form"><div class="context-field"><label id="context-model-label">模型</label><button type="button" id="context-model-trigger" class="context-select" aria-labelledby="context-model-label context-model-name" aria-haspopup="dialog" aria-expanded="false" disabled><span id="context-model-name">选择模型</span>'+arrow+'</button><input id="client-context-model" type="hidden"></div><label id="context-model-custom-label" hidden>完整模型 ID<input id="context-model-custom" placeholder="例如 claude-sonnet-5-5" maxlength="200" autocomplete="off"></label><div class="context-field"><label id="context-window-label">自动压缩窗口</label><button type="button" id="context-window-trigger" class="context-select" aria-labelledby="context-window-label context-window-name" aria-haspopup="dialog" aria-expanded="false" disabled><span id="context-window-name">自动（CLI 默认）</span>'+arrow+'</button><input id="client-context-window" type="hidden" value="auto"></div><label id="client-context-custom-label" hidden>窗口大小（K Token）<input id="client-context-custom" type="number" min="100" max="20000" step="1" value="500"></label><p id="client-context-status" class="wb-modal-note" role="status" aria-live="polite">正在读取 CLI 配置…</p><div class="wb-modal-buttons"><button type="button" class="wb-action" data-dismiss>取消</button><button type="submit" class="wb-action primary" disabled>保存</button></div></form>');
      const form=modal.querySelector('form'),model=form.querySelector('#client-context-model'),windowSize=form.querySelector('#client-context-window'),custom=form.querySelector('#client-context-custom'),label=form.querySelector('#client-context-custom-label'),status=form.querySelector('[role="status"]'),save=form.querySelector('[type="submit"]'),modelTrigger=form.querySelector('#context-model-trigger'),windowTrigger=form.querySelector('#context-window-trigger'),customModel=form.querySelector('#context-model-custom'),customModelLabel=form.querySelector('#context-model-custom-label');
      const valid=()=>form.isConnected&&scope===current(),presets=[['auto','自动','跟随 CLI 默认策略'],['200000','200K','200,000 Token'],['400000','400K','400,000 Token'],['500000','500K','500,000 Token'],['1000000','1M','1,000,000 Token'],['custom','自定义','设置其他窗口大小']];
      let version,values={},saving=false,models=[];
      function sync(){label.hidden=windowSize.value!=='custom';custom.required=!label.hidden;form.querySelector('#context-window-name').textContent=windowSize.value==='auto'?'自动（CLI 默认）':presets.find(x=>x[0]===windowSize.value)?.[1]||'自定义';}
      function selected(){const value=values[model.value.trim()]??'auto';windowSize.value=presets.some(x=>x[0]===String(value))?String(value):'custom';if(windowSize.value==='custom')custom.value=Number(value)/1000;sync();}
      function chooseModel(id){model.value=id;const row=models.find(x=>x.id===id);form.querySelector('#context-model-name').textContent=row?.name||id||'选择模型';customModelLabel.hidden=!!row;customModel.required=!row;customModel.value=id;selected();}
      function popup(anchor,rows,selectedId,onSelect,label){
        controls.menu(anchor,'<div class="wb-model-options">'+rows.map((row,i)=>'<button type="button" class="wb-model-option wb-choice-option '+(row.id===selectedId?'selected':'')+'" data-choice-option data-context-choice="'+i+'" aria-pressed="'+(row.id===selectedId)+'"><span class="wb-choice-copy"><strong>'+escape(row.name)+'</strong><small>'+escape(row.note||'')+'</small></span><span class="wb-choice-check">'+(row.id===selectedId?'<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 10 3 3 7-7"/></svg>':'')+'</span></button>').join('')+'</div>',node=>{
          for(const button of node.querySelectorAll('[data-context-choice]'))button.onclick=()=>{const row=rows[+button.dataset.contextChoice];controls.close();if(valid()){onSelect(row.id);anchor.focus({preventScroll:true});}};
        },{label,width:Math.min(380,anchor.getBoundingClientRect().width),align:'left',className:'wb-composer-popover wb-context-popover',boundary:anchor,initialFocus:'.selected'});
      }
      modelTrigger.onclick=()=>popup(modelTrigger,[...models,{id:'__custom',name:'自定义模型',note:'填写完整模型 ID'}],model.value,id=>{if(id==='__custom'){customModelLabel.hidden=false;customModel.required=true;model.value='';customModel.value='';form.querySelector('#context-model-name').textContent='自定义模型';customModel.focus();}else chooseModel(id);},'选择模型');
      windowTrigger.onclick=()=>popup(windowTrigger,presets.map(([id,name,note])=>({id,name,note})),windowSize.value,id=>{windowSize.value=id;sync();if(id==='custom')custom.focus();},'自动压缩窗口');
      customModel.oninput=()=>{model.value=customModel.value.trim();};
      try{
        const data=await request('cliManage',{section:'context',mode:'read'});if(!valid())return;version=data.version;values=JSON.parse(data.text);
        const aliases=new Map(),rows=new Map();for(const item of state.catalog||[]){let id=String(item.native_model||item.id||item.value||'');if(!id.startsWith('claude-')){const match=String(item.display_name||item.displayName||item.name||'').match(/\b(opus|sonnet|haiku|fable)\s+(\d+)(?:\.(\d+))?/i);if(match)id='claude-'+match[1].toLowerCase()+'-'+match[2]+(match[3]?'-'+match[3]:'');}if(id.startsWith('claude-')){id=id.replace(/\[1m\]$/i,'').replace(/-\d{8}$/,'');rows.set(id,{id,name:item.display_name||item.displayName||item.name||id,note:id});for(const key of [item.id,...(item.aliases||[])])aliases.set(String(key),id);}}
        for(const id of Object.keys(values))if(!rows.has(id)){const match=id.match(/^claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d+))?$/);rows.set(id,{id,name:match?match[1][0].toUpperCase()+match[1].slice(1)+' '+match[2]+(match[3]?'.'+match[3]:''):id,note:id+' · 已保存'});}models=[...rows.values()];
        const preferred=aliases.get(String(state.model||''))||String(state.model||'');chooseModel(rows.has(preferred)?preferred:models[0]?.id||'');save.disabled=false;modelTrigger.disabled=false;windowTrigger.disabled=false;status.textContent='未单独配置的模型沿用全局设置。项目配置或环境变量可能覆盖此值。';
      }catch(e){if(valid())status.textContent=e.message;}
      const preventClose=event=>{if(saving)event.preventDefault();};modal.addEventListener('cancel',preventClose);modal.addEventListener('close',()=>{controls?.close();modal.removeEventListener('cancel',preventClose);},{once:true});
      form.onsubmit=async event=>{
        event.preventDefault();if(saving||!valid()||!form.reportValidity())return;
        const id=model.value.trim(),value=windowSize.value==='custom'?Number(custom.value)*1000:windowSize.value==='auto'?'auto':Number(windowSize.value);
        if(!id){status.textContent='请选择模型或填写完整模型 ID。';return;}
        if(['opus','sonnet','haiku','default','best','opusplan','fable'].includes(id)){status.textContent='请填写完整模型 ID，例如 claude-opus-5-5。';return;}
        if(value!=='auto'&&(!Number.isSafeInteger(value)||value<100000||value>20000000)){status.textContent='请填写 100–20000 K 的整数。';return;}
        saving=true;form.querySelectorAll('input,select,button').forEach(node=>node.disabled=true);status.textContent='正在保存…';
        try{await request('cliManage',{section:'context',mode:'save',version,text:JSON.stringify({[id]:value})});if(valid()){closeModal();notify('上下文窗口已保存，下一轮执行读取并按需重建进程。');}}
        catch(e){if(valid())status.textContent=e.message+' 请关闭后重新读取，再保存。';}
        finally{saving=false;if(valid())form.querySelectorAll('input,select,button').forEach(node=>node.disabled=false);}
      };
    }
    async function extensions() {
      const scope=current();showModal('<h2>Claude CLI 扩展</h2><p class="wb-modal-note">当前服务器的用户配置。编辑后在新的 CLI 会话中使用。</p><div class="client-options"><button class="wb-action" data-extension="mcp">MCP 配置</button><button class="wb-action" data-extension="hooks">Hooks 配置</button></div><h3>用户 Skills</h3><div id="client-skills">正在读取…</div><form id="client-new-skill" class="client-inline"><input aria-label="新技能名称" placeholder="新技能名称" pattern="[a-zA-Z0-9_-]{1,80}" required maxlength="80"><button class="wb-action">新建技能</button></form><div class="wb-modal-buttons"><button class="wb-action" data-dismiss>关闭</button></div>');
      const container=modal.querySelector('#client-skills');
      const edit=(section,name)=>{closeModal();editMemory({title:section==='skill'?'Skill · '+name:section.toUpperCase()+' 配置',action:'cliManage',params:{section,name},note:section==='hooks'?'可用 disableAllHooks 控制全部 Hooks。保存的命令会由 Claude CLI 按触发条件执行。':section==='mcp'?'编辑 mcpServers 内容，保留文件中的其他配置。':'编辑技能说明与 frontmatter。'});};
      for(const b of modal.querySelectorAll('[data-extension]'))b.onclick=()=>edit(b.dataset.extension);
      modal.querySelector('form').onsubmit=e=>{e.preventDefault();const name=e.target.querySelector('input').value.trim();if(/^[a-zA-Z0-9_-]{1,80}$/.test(name))edit('skill',name);};
      try{
        const data=await request('cliManage',{mode:'list'});if(scope!==current()||!container.isConnected)return;
        container.innerHTML=`<p class="wb-modal-note">MCP 已配置 ${Number(data.mcp?.count)||0} 个服务 · Hooks ${data.hooks?.disabled?'已停用':data.hooks?.count?'已配置 '+data.hooks.count+' 类事件':'未配置'}</p>`+(data.errors||[]).map(e=>`<p class="wb-form-error">${escape(e)}</p>`).join('')+(data.skills.length?data.skills.map((item,i)=>`<button class="client-result" data-skill="${i}"><strong>${escape(item.name)}</strong><small>${escape(item.error||item.description||'SKILL.md')}${item.invocation?' · '+escape(item.invocation):''}</small></button>`).join(''):'<p class="wb-modal-note">尚无用户技能。</p>');
        for(const b of container.querySelectorAll('[data-skill]'))b.onclick=()=>edit('skill',data.skills[+b.dataset.skill].name);
      }catch(error){if(container.isConnected)container.textContent=error.message;}
    }
    function render(view) {
      if(active===view&&host.dataset.clientScope===current())return;
      active=view;host.dataset.clientScope=current();clearInterval(taskTimer);
      if(view==='search')searchPage();else if(view==='tasks')tasksPage();
    }
    function searchPage() {
      const state=getState();host.innerHTML=`<section class="client-page"><h1>搜索对话</h1><form id="client-search-form" class="client-form"><input type="search" name="query" maxlength="200" aria-label="搜索历史消息" placeholder="搜索历史消息…" required><div class="client-options"><select name="project" aria-label="项目"><option value="">全部项目</option>${state.projects.map(p=>`<option value="${escape(p.id)}">${escape(p.name)}</option>`).join('')}</select><label>会话更新日期<input type="date" name="from" aria-label="起始日期"></label><label>至<input type="date" name="to" aria-label="结束日期"></label><button class="wb-action primary">搜索</button></div></form><p id="client-search-status" role="status"></p><div id="client-search-results"></div><button class="wb-action" id="client-search-more" hidden>加载更多</button></section>`;
      const form=host.querySelector('form'),status=host.querySelector('#client-search-status'),results=host.querySelector('#client-search-results'),more=host.querySelector('#client-search-more');
      let requestNumber=0;
      async function search(append=false){
        const query=form.elements.query.value.trim();if(!query)return;
        const ticket=++requestNumber,scope=current();status.textContent='正在搜索…';more.disabled=true;
        const body={action:'search-history',query,offset:append?searchOffset:0};
        if(form.elements.project.value)body.projectId=form.elements.project.value;
        if(form.elements.from.value)body.from=Math.floor(new Date(form.elements.from.value+'T00:00:00').getTime()/1000);
        if(form.elements.to.value)body.to=Math.floor(new Date(form.elements.to.value+'T23:59:59').getTime()/1000);
        try{
          const data=await request('action',body);if(!form.isConnected||ticket!==requestNumber||scope!==current())return;
          searchItems=append?[...searchItems,...data.items]:data.items;searchOffset=data.offset;
          status.textContent=(searchItems.length?`${searchItems.length} 条结果`:'没有匹配的对话')+(data.partial?' · 部分历史仍在同步':'');more.hidden=!data.hasMore;
          results.innerHTML=searchItems.map((item,i)=>`<button class="client-result" data-search-result="${i}"><strong>${escape(item.title)}</strong><small>${escape(item.projectName||'普通聊天')} · ${new Date(item.updated*1000).toLocaleDateString()} · ${item.role==='user'?'你':item.role==='assistant'?'Claude':'会话标题'}</small><span>${escape(item.excerpt)}</span></button>`).join('');
          for(const b of results.querySelectorAll('[data-search-result]'))b.onclick=async()=>{const item=searchItems[+b.dataset.searchResult];await openThread(item.id);if(getState().thread?.id===item.id&&scope===current()&&item.messageIndex!=null)jumpMessage(item.messageIndex,query);};
        }catch(e){if(form.isConnected&&ticket===requestNumber)status.textContent=e.message;}
        finally{if(form.isConnected&&ticket===requestNumber)more.disabled=false;}
      }
      form.onsubmit=e=>{e.preventDefault();void search();};more.onclick=()=>void search(true);form.elements.query.focus();
    }
    function tasksPage() {
      host.innerHTML='<section class="client-page"><div class="client-inline"><h1>任务中心</h1><button class="wb-action" id="client-tasks-refresh">刷新</button></div><div class="client-options"><select id="client-task-filter" aria-label="任务状态"><option value="all">全部</option><option value="active">运行与排队</option><option value="waiting">待确认</option><option value="failed">失败与中断</option></select></div><p id="client-tasks-status" role="status"></p><div id="client-task-list"></div></section>';
      const list=host.querySelector('#client-task-list'),filter=host.querySelector('select'),status=host.querySelector('#client-tasks-status');let items=[],children=[],loading=false;
      function paint(){
        const shown=items.filter(item=>filter.value==='all'||filter.value==='active'&&['running','queued','pending'].includes(item.status)||filter.value==='waiting'&&item.status==='waiting'||filter.value==='failed'&&['failed','interrupted'].includes(item.status));
        list.innerHTML=shown.length?shown.map((item,i)=>`<div class="client-task"><button class="client-result" data-task-open="${i}"><strong>${escape(item.title)}</strong><small>${escape(item.projectName||'普通聊天')} · ${item.status==='pending'&&item.paused?'已暂停':statusNames[item.status]||escape(item.status)}</small>${item.error?`<span>${escape(item.error)}</span>`:''}${children.filter(t=>t.thread===item.thread&&t.run===item.run).map(t=>`<small>${escape(t.title)} · ${statusNames[t.status]||escape(t.status)}</small>`).join('')}</button>${['running','queued','waiting','pending'].includes(item.status)?`<button class="wb-action" data-task-stop="${i}">${item.status==='pending'?'取消排队':'停止'}</button>`:''}</div>`).join(''):'<p class="wb-modal-note">暂无此类任务。</p>';
        for(const b of list.querySelectorAll('[data-task-open]'))b.onclick=()=>openThread(shown[+b.dataset.taskOpen].thread);
        for(const b of list.querySelectorAll('[data-task-stop]'))b.onclick=async()=>{b.disabled=true;const item=shown[+b.dataset.taskStop];try{await request(item.status==='pending'?'queue':'stop',{thread:item.thread,run:item.run,...(item.status==='pending'?{action:'cancel'}:{})});await load();}catch(e){notify(e.message);b.disabled=false;}};
      }
      async function load(){if(loading||!list.isConnected)return;loading=true;const scope=current();try{const data=await request('action',{action:'task-overview'});if(scope!==current()||!list.isConnected)return;items=data.items;children=data.tasks||[];paint();status.textContent='更新于 '+new Date(data.updatedAt).toLocaleTimeString()+(data.truncated?' · 显示最近300项':'')+(data.partial?' · 部分服务器未连接':'');}catch(e){if(list.isConnected)status.textContent=e.message;}finally{loading=false;}}
      filter.onchange=paint;host.querySelector('#client-tasks-refresh').onclick=()=>void load();void load();taskTimer=setInterval(()=>{if(!document.hidden)void load();},5000);
    }
    return {settings,apply,effective,render,showCliProcess,
      hide(){active='';clearInterval(taskTimer);},
      action(name){
        if(name==='followup-queue'||name==='followup-steer'){
          try{
            const saved=preferences();
            localStorage.setItem(saved.key,JSON.stringify({...saved.value,followup:name==='followup-steer'?'steer':'queue'}));
            window.dispatchEvent(new Event('pokecode-followup-display'));
          }catch{notify('无法保存发送设置。');}
          return;
        }
        if(name==='cli-process'){try{localStorage.setItem('safecode.show-cli-process',String(!showCliProcess()));window.dispatchEvent(new Event('pokecode-cli-display'));}catch{notify('无法保存显示设置。');}return;}if(name==='preferences')preferenceDialog();if(name==='project-preferences')preferenceDialog(true);if(name==='account')void account();if(name==='memory')projectMemory();if(name==='extensions')void extensions();if(name==='context-window')void contextWindow();}
    };
  }
  function createActivity({host,button,heading,getState,request,menu,icon}){
    let scope='',enabled=false,onlyPriority=false,refreshing=false,lastRead=0;
    const clean=text=>String(text||'').replace(/```[\s\S]*?```/g,'代码片段').replace(/!\[([^\]]*)\]\([^)]*\)/g,'$1').replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/[#>*_`]/g,'').replace(/\s+/g,' ').trim();
    function sync(){
      const key=getState().connection.serverId||'offline';
      if(key!==scope){scope=key;try{enabled=localStorage.getItem('safecode.activity.'+scope)==='true';}catch{enabled=false;}lastRead=0;}
      button.classList.toggle('active',enabled);button.setAttribute('aria-pressed',String(enabled));button.title=enabled?'切回项目列表':'查看会话动态';
      host.classList.toggle('wb-activity-list',enabled);heading.hidden=enabled;
    }
    function group(date){
      const now=new Date(),d=new Date(date*1000),days=Math.round((new Date(now.getFullYear(),now.getMonth(),now.getDate())-new Date(d.getFullYear(),d.getMonth(),d.getDate()))/86400000);
      if(days<=0)return '今天';if(days===1)return '昨天';if(days<7)return d.toLocaleDateString([],{weekday:'long'});
      return d.toLocaleDateString([],{...(d.getFullYear()===now.getFullYear()?{}:{year:'numeric'}),month:'long'});
    }
    function paint(){
      const state=getState(),watch=new Map((state.watch||[]).map(row=>[row.id,row]));
      const threads=state.threads.slice();
      for(const info of state.watch||[])if(!threads.some(thread=>thread.id===info.id))threads.push({id:info.id,title:info.title,updated:info.updated||info.created,projectId:info.project,projectName:info.projectName});
      const entries=threads.map(thread=>{
        const info=watch.get(thread.id)||{},status=info.activeRuns>0&&['completed','failed','canceled','interrupted'].includes(info.status)?info.queuePaused?'paused':'pending':info.status;
        const priority=['running','queued','pending','waiting'].includes(status)||state.unread.has(thread.id)&&['failed','interrupted'].includes(status);
        const project=state.projects.find(p=>p.id===thread.projectId)?.name||thread.projectName||'';
        return {...thread,updated:info.updated||thread.updated,info,status,priority,project,preview:clean(info.replyPreview||info.error||'')};
      }).sort((a,b)=>b.updated-a.updated);
      const groups=new Map();
      for(const entry of entries){if(onlyPriority&&!entry.priority)continue;const key=entry.priority?'优先事项':group(entry.updated);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(entry);}
      const order=[...groups.keys()].sort((a,b)=>a==='优先事项'?-1:b==='优先事项'?1:0);
      const filter='<button class="wb-icon" data-activity-filter title="筛选会话动态" aria-label="筛选会话动态">'+icon('filters')+'</button>';
      host.innerHTML=order.length?order.map((name,index)=>'<section class="wb-activity-group"><div class="wb-activity-heading"><span>'+escape(name)+'</span>'+(index===0?filter:'')+'</div>'+groups.get(name).map(row=>{
        const running=['running','queued','pending'].includes(row.status),attention=row.status==='waiting';
        const message=row.preview||(running?(row.status==='running'?'正在处理…':'等待处理…'):attention?'等待你的确认':row.status==='paused'?'队列已暂停':'');
        return '<button class="wb-activity-row '+(state.thread?.id===row.id&&state.view==='chat'?'current':'')+'" data-thread="'+escape(row.id)+'" title="'+escape(row.title)+'"><span class="wb-activity-title"><strong>'+escape(row.title)+'</strong><span>'+escape(row.project)+'</span>'+(running?'<i class="wb-activity-spinner" aria-label="'+(row.status==='running'?'运行中':'排队中')+'"></i>':attention?'<i class="wb-activity-attention" aria-label="等待确认"></i>':state.unread.has(row.id)?'<i class="wb-activity-unread" aria-label="未读"></i>':'')+'</span>'+(message?'<span class="wb-activity-preview">'+escape(message)+'</span>':'')+'</button>';
      }).join('')+'</section>').join(''):'<div class="wb-activity-heading"><span>优先事项</span>'+filter+'</div><p class="wb-project-empty">'+(state.loading?'正在连接…':onlyPriority?'当前没有需要处理的会话':'暂无会话')+'</p>';
      const control=host.querySelector('[data-activity-filter]');
      if(control)control.onclick=()=>menu(control,'<button data-mode="all">全部会话</button><button data-mode="priority">仅优先事项</button><button data-mode="tasks">查看任务详情</button>',node=>{for(const item of node.querySelectorAll('[data-mode]'))item.onclick=()=>{window.PokeCodeControls.close();if(item.dataset.mode==='tasks'){window.pokeCodeWorkbench.navigate('tasks');return;}onlyPriority=item.dataset.mode==='priority';paint();};},{label:'会话动态',width:200});
    }
    async function refresh(){
      if(refreshing||!enabled||!getState().online||Date.now()-lastRead<4000)return;
      refreshing=true;const key=scope,epoch=getState().contextEpoch;
      try{const result=await request('watch');if(scope!==key||getState().contextEpoch!==epoch)return;getState().watch=result.threads||[];lastRead=Date.now();if(enabled)paint();}
      catch(e){lastRead=Date.now();}finally{refreshing=false;}
    }
    button.onclick=()=>{sync();enabled=!enabled;try{localStorage.setItem('safecode.activity.'+scope,String(enabled));}catch{}sync();if(enabled){paint();void refresh();}else window.pokeCodeWorkbench.renderNavigation();};
    return {render(){sync();if(!enabled)return false;paint();void refresh();return true;}};
  }
  window.PokeCodeClientFeatures={create,createActivity};
})();
