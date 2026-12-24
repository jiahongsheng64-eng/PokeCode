/* Native PokeCode chat workbench. No provider credentials enter this module. */
(() => {
  const M = window.PokeCodeWorkbenchModel&&{...window.PokeCodeWorkbenchModel,project:window.PokeCodeOutputModel?.project||window.PokeCodeWorkbenchModel.project};
  const C = window.PokeCodeControls;
  if (!M || window.__pokeCodePlatform==='macos' || window.__pokeCodeAcceptance || new URLSearchParams(location.search).has('legacy')) return;
  const $ = selector => document.querySelector(selector);
  const h = M.escape;
  const EXECUTOR=window.__pokeCodeExecutor==='antigravity'?'antigravity':'claude',EXECUTOR_NAME=EXECUTOR==='claude'?'Claude Code':'Antigravity';
  const paths = {
    home:'M3 8.5 10 3l7 5.5v7a1.5 1.5 0 0 1-1.5 1.5H12v-5H8v5H4.5A1.5 1.5 0 0 1 3 15.5Z',
    panel:'M5 3.5h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM7 3.5v13', panelRight:'M5 3.5h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Zm8 0v13', plus:'M10 3v14 M3 10h14',
    chat:'M3 4h14v10H8l-5 3z', desktop:'M5 3h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM10 14v3M6 17h8',
    folder:'M4 4h4l2 2h6a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM2 8h16', folderPlus:'M2 5h6l2 2h8v10H2z M10 9v6 M7 12h6', tools:'M4 4h4v4H4z M12 4h4v4h-4z M4 12h4v4H4z M12 12h4v4h-4z',
    settings:'M8 3h4l1 3 3 1 1 4-3 2-1 4H8l-1-3-3-1-1-4 3-2z M10 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
    activity:'M3 5h14 M6 10h8 M8 15h4',filters:'M3 5h14 M3 15h14 M7 3v4 M13 13v4',
    edit:'m4 13 9-9 3 3-9 9-4 1z M11 6l3 3', more:'M4 10h.01 M10 10h.01 M16 10h.01', close:'M5 5l10 10 M15 5L5 15',
    arrow:'M10 16V4 M5 9l5-5 5 5', chevron:'M7 4l6 6-6 6', terminal:'M4 6l4 4-4 4 M10 14h6',
    check:'M4 10l4 4 8-8', clock:'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14 M10 6v4l3 2',
    file:'M5 2h7l4 4v12H5z M12 2v5h4', diff:'M4 3h12v14H4z M7 7h6 M7 13h6 M10 10v6',
    attach:'M7 10l5-5a3 3 0 0 1 4 4l-7 7a4 4 0 0 1-6-6l7-7 M6 12l6-6',
    plan:'M5 3h10v14H5z M8 7h4 M8 10h4 M8 13h3', refresh:'M16 7a7 7 0 1 0 0 7 M16 3v5h-5',
    shield:'M10 2l7 3v5c0 4-7 8-7 8s-7-4-7-8V5z M7 10l2 2 4-4', network:'M8 3h4v4H8z M3 13h4v4H3z M13 13h4v4h-4z M10 7v3 M5 10h10 M5 10v3 M15 10v3',
    sun:'M10 6a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M10 1v2 M10 17v2 M1 10h2 M17 10h2 M3 3l2 2 M15 15l2 2 M3 17l2-2 M15 5l2-2',
    moon:'M16.5 11.7A7 7 0 0 1 8.3 3.5 7 7 0 1 0 16.5 11.7Z'
  };
  Object.assign(paths,{back:'M12 4l-6 6 6 6',hidden:'M2 10s3-6 8-6 8 6 8 6-3 6-8 6-8-6-8-6 M10 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6',image:'M3 3h14v14H3z M3 13l4-4 4 4 2-2 4 4 M12 6h.01',search:'M9 3a6 6 0 1 0 0 12 6 6 0 0 0 0-12 M13 13l4 4',expand:'M7 3H3v4 M13 3h4v4 M17 13v4h-4 M7 17H3v-4'});
  const icon = name => name==='more'?'<svg viewBox="0 0 20 20" aria-hidden="true"><g fill="currentColor" stroke="none"><circle cx="4" cy="10" r="1.25"/><circle cx="10" cy="10" r="1.25"/><circle cx="16" cy="10" r="1.25"/></g></svg>':name==='settings'?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/></svg>':`<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${paths[name] || paths.tools}"/></svg>`;
  const state = {view:'chat',projects:[],metadataRevision:0,threads:[],thread:null,events:[],cursor:0,catalog:[],connection:{},device:null,
    subscription:null,context:null,run:null,error:'',online:false,loading:true,polling:false,details:null,
    modelScope:'',modelSource:'',modelSavedAt:0,modelRevision:0,modelsUpdating:false,modelsFeedback:'',modelsError:false,
    queue:[],queuePaused:false,queueReason:'',queueExpanded:true,pendingQuestions:null,answering:new Set(),sending:false,drafts:new Map(),unconfirmed:new Map(),creationId:null,
    location:{projectId:null,target:'local',workspace:''},model:'',effort:'default',permission:EXECUTOR==='antigravity'?'':'bypassPermissions',capabilities:{permission_modes:[],cli_version:''},attachments:[],expanded:new Set(),answers:new Map(),epoch:0,lastPoll:0,refreshing:false,switching:false,contextEpoch:0};
  document.body.classList.add('wb-enabled');
  delete document.documentElement.dataset.wbBoot;
  if (localStorage.getItem('safecode.theme') === 'light') document.body.classList.add('wb-light');
  const shell = document.createElement('section');
  shell.id = 'wb-shell'; shell.className = 'wb-shell'; shell.setAttribute('aria-label','聊天工作台');
  shell.innerHTML = `
    <aside class="wb-sidebar" aria-label="主导航">
      <button type="button" class="wb-icon wb-home-shortcut" id="wb-home-shortcut" aria-label="返回欢迎页" aria-controls="wb-projects" aria-expanded="false" title="首页 · 悬停查看会话">${icon('home')}</button>
      <div class="wb-brand-row"><button type="button" class="wb-brand-home" id="wb-home" title="返回首页" aria-label="${EXECUTOR_NAME}，返回首页"><strong>${EXECUTOR_NAME}</strong></button><button type="button" class="wb-icon wb-mode-switch" id="wb-mode-switch" aria-label="多开应用" title="多开应用 · 同时打开 Claude Code 与 Antigravity"><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="2"/><path d="M7 16v1h10V7h-1M6 8h4M8 6v4"/></svg></button><div class="wb-brand-actions"><button class="wb-icon" id="wb-activity-toggle" title="查看会话动态" aria-label="会话动态" aria-pressed="false">${icon('activity')}</button><button class="wb-icon" data-view="search" title="搜索对话 · Ctrl+Shift+F" aria-label="搜索对话">${icon('search')}</button></div><button class="wb-icon" id="wb-collapse" title="收起侧栏" aria-label="收起侧栏">${icon('panel')}</button></div>
      <button class="wb-nav active" data-view="chat">${icon('plus')}<span>新聊天</span></button>
      <button class="wb-nav" data-view="desktops">${icon('desktop')}<span>服务器</span></button>
      <div class="wb-project-title"><span>项目与会话</span><button class="wb-icon" id="wb-find" title="搜索项目与会话 · Ctrl + K" aria-label="搜索项目与会话">${icon('chat')}</button><button class="wb-icon" id="wb-add-thread-group" title="新建会话分组" aria-label="新建会话分组" disabled>${icon('folderPlus')}</button><button class="wb-icon" id="wb-add-project" title="新建项目" aria-label="新建项目">${icon('plus')}</button></div>
      <input class="wb-search" id="wb-search" placeholder="搜索项目与会话" aria-label="搜索项目与会话" hidden>
      <div class="wb-projects" id="wb-projects"><p class="wb-empty-side">连接后，你的会话会显示在这里。</p></div>
      <div class="wb-sidebar-bottom wb-account-bar"><button class="wb-account" id="wb-account" title="服务器与账号" aria-haspopup="dialog" aria-expanded="false"><span class="wb-account-avatar"><img src="../assets/icons/claude-welcome.svg" alt="" width="26" height="26"><span id="wb-account-state" class="offline" role="status" aria-label="未连接"></span></span><span class="wb-account-copy"><span id="wb-account-name">连接工作空间</span></span><svg class="wb-account-chevron" viewBox="0 0 20 20" aria-hidden="true"><path d="m6 8 4 4 4-4"/></svg></button><button type="button" class="wb-icon wb-theme-toggle" id="wb-theme-toggle" data-theme-toggle aria-label="切换为浅色" title="切换为浅色">${icon('sun')}</button><button class="wb-icon wb-account-settings" data-view="settings" title="设置" aria-label="设置">${icon('settings')}</button></div>
    </aside>
    <div class="wb-sidebar-splitter" id="wb-sidebar-splitter" role="separator" aria-label="调整侧栏宽度，双击恢复默认" aria-orientation="vertical" aria-valuemin="180" aria-valuemax="360" tabindex="0"></div>
    <section class="wb-main">
      <header class="wb-topbar"><div class="wb-breadcrumb"><small id="wb-project-label" hidden></small><span id="wb-crumb-separator" hidden>/</span><strong id="wb-title">新聊天</strong></div><span id="wb-cli-process" hidden><span id="wb-cli-number"></span><button type="button" id="wb-cli-pin" aria-label="保持 CLI 常驻" aria-pressed="false" title="保持 CLI 常驻"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m7 3 6 0-1 5 3 3v2H5v-2l3-3-1-5ZM10 13v5"/></svg></button></span></header>
      <div class="wb-chat-scroll" id="wb-chat-scroll"><div class="wb-transcript" id="wb-transcript"></div></div>
      <div class="wb-composer-wrap" id="wb-composer-wrap"><div class="wb-composer-inner"><section class="wb-queue" id="wb-queue" hidden></section><div class="wb-context-row"><span class="wb-run-label" id="wb-run-label"></span></div>
      <div class="wb-composer"><div class="wb-attachments" id="wb-attachments" hidden></div><textarea id="wb-input" class="wb-input" rows="2" placeholder="与 Claude 一起工作…" aria-label="聊天内容"></textarea><div class="wb-composer-tools">
      <button class="wb-icon" id="wb-attach" title="添加附件 · 最多5个，总计14 MiB" aria-label="添加附件">${icon('plus')}</button><button class="wb-permission-trigger" id="wb-permission" aria-haspopup="dialog" aria-expanded="false" title="权限模式">完全访问</button><button class="wb-chip wb-target-trigger" id="wb-location" title="选择执行位置和项目目录">${icon('folder')}<span>本机</span></button><span class="wb-composer-spacer"></span><span class="wb-composer-execution"><span class="wb-context-anchor"><button id="wb-context" class="wb-context-ring" aria-label="上下文数据待更新" aria-describedby="wb-context-tooltip"><svg viewBox="0 0 20 20" aria-hidden="true"><circle class="wb-context-track" cx="10" cy="10" r="7.2"/><circle id="wb-context-progress" cx="10" cy="10" r="7.2" pathLength="100" stroke-dasharray="0 100"/></svg></button><span id="wb-context-tooltip" class="wb-context-tooltip" role="tooltip"></span></span><select id="wb-model" hidden aria-hidden="true"><option value="">模型</option></select><button class="wb-model-trigger" id="wb-model-trigger" aria-haspopup="dialog" aria-expanded="false" title="选择模型与思考强度">选择模型</button><button class="wb-stop" id="wb-stop" title="停止当前任务，保留待处理消息" aria-label="停止当前任务" hidden><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="5" y="5" width="10" height="10" rx="1.5"/></svg></button><button class="wb-icon wb-send-options" id="wb-send-options" title="选择发送方式" aria-label="选择发送方式" aria-haspopup="menu" hidden>${icon('chevron')}</button><button class="wb-send" id="wb-send" title="发送消息" aria-label="发送消息">${icon('arrow')}</button></span></div></div><div class="wb-inline-error" id="wb-error" role="alert" hidden></div></div></div>
      <section class="wb-page" id="wb-page" hidden></section>
    </section>
    <div class="wb-splitter" id="wb-splitter" role="separator" aria-label="调整详情宽度" aria-orientation="vertical" hidden></div>
    <aside class="wb-details" id="wb-details" aria-label="右侧工作区" hidden><header class="wb-details-head wb-side-head"><div class="wb-side-tabs" id="wb-side-tabs" role="tablist" aria-label="右侧标签页"></div><button class="wb-side-new" id="wb-new-detail-tab" title="新标签页" aria-label="新标签页">${icon('plus')}</button></header><div class="wb-details-body" id="wb-details-body"></div></aside>`;
  const app = $('#window');
  const titlebar = app.querySelector('.titlebar');
  const windowMenus=document.createElement('nav');windowMenus.className='wb-window-menus';windowMenus.setAttribute('aria-label','应用菜单');windowMenus.innerHTML=['文件','编辑','视图','帮助'].map((name,i)=>`<button data-window-menu="${i}" aria-haspopup="dialog" aria-expanded="false">${name}</button>`).join('');titlebar.prepend(windowMenus);windowMenus.prepend(shell.querySelector('#wb-collapse'));
  titlebar.after(shell);
  const workspaceControls=document.createElement('div');workspaceControls.className='wb-workspace-controls';workspaceControls.innerHTML=`<button class="wb-icon" id="wb-background" title="后台任务" aria-label="后台任务" aria-controls="wb-details" aria-expanded="false" hidden><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 6l8-4 8 4-8 4zM2 10l8 4 8-4M2 14l8 4 8-4"/></svg><span hidden></span></button><button class="wb-icon" id="wb-expand-details" title="放大右侧面板" aria-label="放大右侧面板" aria-expanded="false" disabled>${icon('expand')}</button><button class="wb-icon" id="wb-toggle-details" title="展开右侧面板" aria-label="展开右侧面板" aria-controls="wb-details" aria-expanded="false">${icon('panelRight')}</button>`;app.append(workspaceControls);
  // Keep existing native bindings alive while management pages borrow controls.
  const parkedControls=document.createElement('div');
  parkedControls.hidden=true;
  document.body.append(parkedControls);
  for(const id of ['login-screen','api-screen','workspace-screen']){
    const screen=$('#'+id);
    if(screen)parkedControls.append(screen);
  }
  const modal = document.createElement('dialog'); modal.id = 'wb-modal'; modal.className = 'wb-modal'; document.body.append(modal);
  const preview = new URLSearchParams(location.search).has('preview');
  const headerProject=$('#wb-project-label'),projectNameTip=document.createElement('div');
  projectNameTip.id='wb-project-name-tooltip';projectNameTip.className='wb-project-name-tooltip';projectNameTip.popover='manual';
  projectNameTip.setAttribute('role','tooltip');document.body.append(projectNameTip);
  headerProject.tabIndex=0;headerProject.setAttribute('aria-describedby',projectNameTip.id);
  function hideProjectName(){if(projectNameTip.matches(':popover-open'))projectNameTip.hidePopover();}
  function showProjectName(){
    if(headerProject.hidden||!headerProject.dataset.name)return;
    projectNameTip.textContent=headerProject.dataset.name;
    projectNameTip.showPopover();
    const anchor=headerProject.getBoundingClientRect(),box=projectNameTip.getBoundingClientRect();
    projectNameTip.style.left=Math.max(8,Math.min(innerWidth-box.width-8,anchor.left))+'px';
    projectNameTip.style.top=Math.max(8,Math.min(innerHeight-box.height-8,anchor.bottom+7))+'px';
  }
  headerProject.onmouseenter=showProjectName;headerProject.onfocus=showProjectName;
  headerProject.onmouseleave=hideProjectName;headerProject.onblur=hideProjectName;
  headerProject.onkeydown=event=>{if(event.key==='Escape'){hideProjectName();event.stopPropagation();}};
  window.addEventListener('resize',hideProjectName);
  document.addEventListener('pointerdown',hideProjectName);  async function rpc(op, args={}) {
    if (!window.pokeCodeRpc) throw new Error('请在 PokeCode 桌面客户端连接工作空间后使用此功能。');
    return window.pokeCodeRpc(op, args);
  }
  const api = (action,args={}) => rpc('workbench.'+action,{...args,_executor:EXECUTOR,...(action==='events'&&args.thread===state.thread?.id&&state.historyEpoch?{historyEpoch:state.historyEpoch}:{}),...(action!=='connection'&&state.connection.serverId?{_server:state.connection.serverId}:{})});
  const usagePage=window.PokeCodeUsage?.create({request:args=>api('usage',args),getScope:()=>({key:(state.connection.serverId||'')+':'+(state.modelScope||'')+':'+!!state.online,name:state.connection.serverName,connected:state.online&&!state.switching}),onBack:()=>{state.usageSettings=false;renderPage();}});
  const attachmentInput=window.PokeCodeAttachments.create({input:$('#wb-input'),zone:$('#wb-input').closest('.wb-composer'),container:$('#wb-attachments'),
    getItems:()=>state.attachments,setItems:items=>state.attachments=items,scope:()=>`${state.connection.serverId||''}:${state.contextEpoch}:${state.epoch}:${state.thread?.id||'new'}`,
    canAdd:()=>!state.switching&&!state.workflowBusy&&!state.sending,request:action=>api(action),changed:()=>{state.loadedSubmissionDraft=null;saveDraft();renderComposer();},notify:message=>toast(message),icon});
  const projectIcons=window.PokeCodeProjectIcons.create({scope:()=>state.connection.serverId||'',changed:()=>{renderThreads();renderHeader();},notify:message=>toast(message)});
  const claudeAccounts=window.PokeCodeAccounts?.create({request:body=>api('accounts',body),scope:()=>state.connection.serverId||'',showModal,modal,notify:toast,changed:()=>renderComposer(),getThread:()=>state.thread,isBusy:()=>busy()||state.sending||state.switching||!!state.queue.length||!!state.pendingQuestions?.length});
  const serverDrafts=new Map(),serverViews=new Map();
  const {activeHistoryStatus,settledHistoryStatus}=window.PokeCodeSync;
  const queueController=window.PokeCodeQueue.create({state,historyKey,historyScope,activeHistoryStatus,
    settledHistoryStatus,error,$,h,icon,executor:EXECUTOR});
  const {submissionRequests,stopRequests,outbox,pendingOnServer,mergeLocalThreads,submissionVisible,
    overlayReceipts,syncSubmissionView,confirmSubmission,canGuide,guideNote,renderQueue}=queueController;
  let sidePane=null,syncingSidePane=false;
  state.runMetadata={};state.unread=new Set();state.watchStates=new Map();state.outputPreferences={notifications:true,sound:true,soundSupported:false};
  function fileScope(){
    if(state.switching||state.view!=='chat')return null;
    const location=state.thread||state.location,project=state.projects.find(p=>p.id===location.projectId);
    if(!location.workspace||(!state.thread&&!location.projectId))return null;
    return {key:`${state.contextEpoch}:${location.projectId?'project:'+location.projectId:'thread:'+state.thread.id}`,
      params:location.projectId?{projectId:location.projectId}:{thread:state.thread.id},target:location.target,workspace:location.workspace,
      name:project?.name||state.thread?.projectName||M.basename(location.workspace)};
  }
  const filePreview=window.PokeCodeFilePreview?.create({host:$('#wb-details-body'),request:body=>api('files',body),getScope:fileScope,icon,
    copy:text=>rpc('copy',{text}),notify:toast,download:(path,name)=>downloadOutputFile(path,name),preview:previewOutput,navigate:({path,action})=>sidePane?.open(action==='list'?'files':'file',{path}),onLocation:value=>sidePane?.location(value)});
  sidePane=window.PokeCodeWorkbenchPane?.create({strip:$('#wb-side-tabs'),host:$('#wb-details-body'),getScope:fileScope,icon,notify:toast,onOpen:()=>{if(!syncingSidePane)setDetails(true);},onSelect:selectSideTab,onChanged:()=>workspaceSession?.schedule()});
  const output=window.PokeCodeWorkbenchOutput?.create({host:$('#wb-transcript'),scroller:$('#wb-chat-scroll'),getState:()=>state,
    request:(action,args)=>api(action,args),action:outputAction,copy:text=>rpc('copy',{text}),
    save:saveOutput,openFile:(path,line)=>sidePane?.open('file',{path,line,chatLink:true}),showOutput:block=>details('tools',block),notify:toast,icon});
  const backgroundTasks=window.PokeCodeWorkbenchPane.createTasks({
    button:$('#wb-background'),host:$('#wb-details-body'),state,notify:toast,
    stop:stopOutputTask,detail:block=>details('tools',block),
    toggle:()=>animateWorkspace(()=>{
      if(state.details==='background'&&shell.classList.contains('has-details')){
        state.details=null;setDetails(false);
      }else sidePane.open('background',{title:'后台任务'});
    })
  });
  const archivePage=window.PokeCodeArchive?.create({host:$('#wb-page'),request:body=>api('action',body),scope:()=>historyScope()||state.connection.serverId+':'+state.contextEpoch,serverName:()=>state.connection.serverName,back:()=>{state.archiveSettings=false;renderPage();},restored:()=>{state.metadataRevision++;return refresh(true);},notify:toast});
  let workspaceScope='',workspaceRestoring=false,workspaceRead=null,workspaceInteraction=0,workspaceReading=null;
  const readingPositions=new Map();let pendingThread=null,pendingReading=null;
  function rememberReading(){
    if(!state.thread||state.view!=='chat'||state.historyCacheRead||state.hydrating&&!state.restoredContent||pendingReading)return;
    const position=output?.readingPosition();if(!position)return;
    workspaceReading=position;readingPositions.delete(state.thread.id);readingPositions.set(state.thread.id,position);
    while(readingPositions.size>200)readingPositions.delete(readingPositions.keys().next().value);
  }
  function cancelReadingRestore(){pendingReading=null;}
  for(const event of ['wheel','pointerdown','keydown'])$('#wb-chat-scroll').addEventListener(event,cancelReadingRestore,{passive:true});
  for(const event of ['pointerdown','keydown','click'])shell.addEventListener(event,event=>{if(event.target.closest('.o-jump,.conversation-rail,.conversation-scrollbar'))cancelReadingRestore();},{capture:true});
  const workspaceSession=window.PokeCodeWorkspaceSession?.create({
    scope:()=>!workspaceRestoring&&workspaceScope===historyScope()?workspaceScope:null,
    capture:captureWorkspace,notify:toast
  });
  function captureWorkspace(){
    if(state.switching||!workspaceScope)return null;
    if(!state.sending)saveDraft(false);
    rememberReading();
    return {
      thread:state.thread?.id||null,location:{...state.location},
      drafts:[...state.drafts],unconfirmed:[...state.unconfirmed],
      pane:sidePane?.snapshot(),reading:state.thread?(pendingReading||readingPositions.get(state.thread.id)||{following:true}):null,positions:[...readingPositions],
      details:detailsWanted,expanded:shell.classList.contains('details-expanded'),
      detailWidth:shell.style.getPropertyValue('--wb-detail-width'),sidebarChoice
    };
  }
  async function restoreWorkspace(){
    const scope=historyScope();
    if(!scope||scope===workspaceScope||workspaceRead)return;
    workspaceRestoring=true;
    const epoch=state.contextEpoch,interaction=workspaceInteraction;
    workspaceRead=(async()=>{
      try{
        let saved=await workspaceSession?.read(scope);
        if(epoch!==state.contextEpoch||scope!==historyScope())return;
        workspaceScope=scope;
        if(!saved)return;
        state.drafts=new Map(Array.isArray(saved.drafts)?saved.drafts:[]);
        state.unconfirmed=new Map(Array.isArray(saved.unconfirmed)?saved.unconfirmed:[]);state.threads=mergeLocalThreads(state.threads);
        for(const pair of (Array.isArray(saved.positions)?saved.positions:[]).slice(-200))if(Array.isArray(pair)&&typeof pair[0]==='string'&&pair[1]&&typeof pair[1]==='object'&&!readingPositions.has(pair[0]))readingPositions.set(pair[0],pair[1]);
        if(saved.thread&&saved.reading&&!readingPositions.has(saved.thread))readingPositions.set(saved.thread,saved.reading);
        if(interaction!==workspaceInteraction||state.view!=='chat'||state.thread||$('#wb-input').value||state.attachments.length)return;
        if(saved.thread){
          const thread=state.threads.find(t=>t.id===saved.thread&&!t.archived);
          if(thread)await openThread(thread.id);
          else { loadDraft('new');toast('上次会话暂不可用，已保留它的未发送草稿。'); }
        }else{
          const project=state.projects.find(p=>p.id===saved.location?.projectId);
          if(project)state.location={projectId:project.id,target:project.target,workspace:project.workspace};
          loadDraft('new');render();
        }
        if(epoch!==state.contextEpoch||scope!==historyScope())return;
        if(saved.thread&&state.thread?.id!==saved.thread)return;
        sidebarChoice=typeof saved.sidebarChoice==='boolean'?saved.sidebarChoice:null;
        const width=parseFloat(saved.detailWidth);
        if(Number.isFinite(width))shell.style.setProperty('--wb-detail-width',Math.max(260,Math.min(700,width))+'px');
        if(saved.pane)sidePane?.restore(saved.pane);
        setDetails(saved.details===true);
        if(saved.details&&saved.expanded)expandDetails(true);
        fitWorkspace();
        if(saved.reading&&interaction===workspaceInteraction){const position=saved.reading.following!==false?{following:true,limit:100}:saved.reading;workspaceReading=position;output?.restoreReading(position);}
        renderComposer();
      }catch(e){toast('上次工作现场读取失败，可继续使用当前会话。');}
      finally{workspaceRead=null;workspaceRestoring=false;}
    })();
    await workspaceRead;
  }
  shell.addEventListener('pointerdown',()=>workspaceInteraction++,{capture:true});
  shell.addEventListener('input',()=>workspaceInteraction++,{capture:true});
  shell.addEventListener('click',()=>workspaceSession?.schedule());
  $('#wb-chat-scroll').addEventListener('scroll',()=>workspaceSession?.schedule(),{passive:true});
  window.addEventListener('pagehide',()=>{void workspaceSession?.save();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)void workspaceSession?.save();else if(state.online&&!state.polling)void poll();renderComposer();});
  const clientFeatures=window.PokeCodeClientFeatures?.create({
    getState:()=>state,request:api,host:$('#wb-page'),showModal,closeModal,modal,
    openThread:async id=>{await openThread(id);const started=Date.now();while(state.hydrating&&state.thread?.id===id&&Date.now()-started<30000){await new Promise(r=>setTimeout(r,120));await poll();}},
    jumpMessage:(index,query)=>{if(!output?.jumpMessage(index))toast('已打开会话，可用 Ctrl+F 查找“'+query+'”。');},
    notify:toast,editMemory:options=>EXECUTOR==='antigravity'?agyTools.files(options?.params?.scope||'global'):editCliMemory(options),desktop:desktopAction,refresh
  });
  const activityView=window.PokeCodeClientFeatures?.createActivity({host:$('#wb-projects'),button:$('#wb-activity-toggle'),heading:shell.querySelector('.wb-project-title'),getState:()=>state,request:api,menu:C.menu,icon});
  function slashCommands(){
    const hasThread=!!state.thread,hasProject=!!(state.thread||state.location).workspace;
    const idle=!busy()&&!state.sending&&!state.workflowBusy&&!state.switching;
    const item=(name,label,description,glyph,disabled='',aliases=[])=>({name,label,description,icon:icon(glyph),disabled:EXECUTOR==='antigravity'&&(name==='compact'&&!state.capabilities.native_compact||name==='branch'&&!state.capabilities.native_fork)?'当前原生接口尚未提供此操作；可在 AGY 功能页查看支持范围':disabled,aliases});
    return [
      item('model','模型','选择模型或使用 /model 模型名','tools'),
      item('effort','思考强度',C?.effortNames?.[state.effort]||state.effort,'settings'),
      item('permissions','权限','选择工具权限模式','shield'),
      item('plan','计划模式','切换为仅分析和规划','plan',state.capabilities.permission_modes?.includes('plan')?'':'当前服务未提供计划模式'),
      item('context','上下文',state.context?.total?'查看当前上下文占用':'开始会话后读取上下文','clock'),
      item('usage','账号额度','查看5小时、本周额度和刷新时间','clock','',['cost']),
      item('stats','用量统计','查看Token消耗和缓存命中率','tools'),
      item('memory','记忆',EXECUTOR==='antigravity'?'编辑全局或项目的 AGENTS.md / GEMINI.md':'编辑全局或当前项目的 CLAUDE.md','file'),
      item('mcp','MCP','打开当前服务器的MCP配置','network',state.connection.connected?'':'请先连接服务器'),
      item('skills','Skills','查看和编辑用户技能','tools',state.connection.connected?'':'请先连接服务器'),
      item('hooks','Hooks','编辑当前服务器的Hooks配置','settings',state.connection.connected?'':'请先连接服务器'),
      item('config','设置','外观、发送快捷键与默认选项','settings','',['settings']),
      item('status','连接状态','检测SSH、模型与本机通道','network'),
      item('tasks','任务','查看运行、排队和待确认任务','plan'),
      item('resume','切换会话','打开最近会话','chat'),
      item('branch','创建分支','从当前会话创建分支并打开','chat',!hasThread?'请先打开一个会话':!idle?'请先结束当前任务':'',EXECUTOR==='antigravity'?['fork']:[]),
      item('rename','重命名','修改当前会话名称','file',hasThread?'':'请先打开一个会话'),
      item('export','导出','将当前会话保存为Markdown','file',hasThread?'':'请先打开一个会话'),
      item('copy','复制回复','复制最后一条完整回复','file',hasThread?'':'请先打开一个会话'),
      item('diff','文件改动','查看当前项目的Git差异','diff',hasProject?'':'请先选择项目'),
      item('clear','新聊天','在当前项目开始新的会话','plus',idle?'':'请先结束当前任务',['new','reset']),
      item('compact','压缩上下文','压缩当前会话','tools',EXECUTOR==='antigravity'?!hasThread?'请先打开一个会话':!idle?'请先结束当前任务':'':'手动压缩尚未接入，当前由执行端自动压缩'),
      item('help','命令帮助','查看当前客户端支持的命令','chat'),
      ...(EXECUTOR==='antigravity'?[
        item('rules','规则','管理全局和项目规则文件','file'),item('agents','代理','管理原生自定义 Agents','tools'),
        item('workflows','工作流','创建和编辑原生工作流','plan'),item('plugin','插件','安装、启停、校验和卸载原生插件','tools','',['plugins']),
        item('login','登录账号','在客户端完成云端 Google 授权流程','shield'),item('native-history','原生会话','导入并继续服务器上的原生对话','chat'),
        item('maintenance','AGY 维护','版本、更新、磁盘整理与远程控制','settings'),item('credits','AI 积分','配置额度用尽后的原生积分策略','clock'),item('features','AGY 功能','查看原生功能和客户端入口','tools')
      ]:[])
    ];
  }
  async function executeSlash(name,args){
    const input=$('#wb-input');
    if(['model','effort','permissions','plan'].includes(name)&&(state.sending||(busy()&&!(name==='effort'&&EXECUTOR==='claude'))||state.pendingQuestions?.length||state.switching))throw new Error('请等待当前任务结束后再修改模型或权限。');
    if(!['model','effort','permissions','rename'].includes(name)&&args)throw new Error('/'+name+' 当前不接受参数。');
    if(EXECUTOR==='antigravity'){
      if(name==='config')return agyTools.settings();
      if(name==='memory')return agyTools.files();
      if(name==='rules'||name==='skills'||name==='agents'||name==='workflows')return agyTools.files('global',name);
      if(name==='mcp')return agyTools.mcp();
      if(name==='hooks')return agyTools.editFile('global','config/hooks.json');
      if(name==='plugin')return agyTools.plugins();
      if(name==='login')return agyTools.account();
      if(name==='native-history')return agyTools.sessions();
      if(name==='branch')return agyTools.branch();
      if(name==='compact')return agyTools.compact();
      if(name==='maintenance')return agyTools.maintenance();
      if(name==='credits')return agyTools.settings('models');
      if(name==='features')return agyTools.support();
      if(name==='permissions'&&args==='rules')return agyTools.settings('execution');
    }
    if(name==='model'){
      if(!args)return $('#wb-model-trigger').click();
      const model=state.catalog.find(m=>[m.id,m.display_name,...(m.aliases||[])].some(v=>String(v).toLowerCase()===args.toLowerCase()));
      if(!model)throw new Error('没有找到这个模型，请用 /model 选择。');changeOptions({model:model.id});return;
    }
    if(name==='effort'){
      if(!args)return $('#wb-model-trigger').click();
      const level=args.toLowerCase(),model=state.catalog.find(m=>m.id===state.model);
      if(level!=='default'&&!model?.supported_effort_levels?.includes(level))throw new Error('当前模型不支持这个强度。');changeOptions({effort:level});return;
    }
    if(name==='permissions'){
      if(!args)return $('#wb-permission').click();
      if(!state.capabilities.permission_modes?.includes(args))throw new Error('当前服务不支持这个权限模式。');changeOptions({permission:args});return;
    }
    if(name==='plan'){changeOptions({permission:'plan'});toast('已切换为计划模式。');return;}
    if(name==='context'){$('#wb-context').parentElement.classList.add('show-context');$('#wb-context').focus();return;}
    if(name==='usage'){window.PokeCodeServers.open($('#wb-account'));const usage=document.querySelector('.wb-workspace-usage');if(usage)usage.open=true;return;}
    if(name==='stats'){navigate('settings');state.usageSettings=true;renderPage();return;}
    if(name==='memory'){
      showModal('<h2>记忆文件</h2><div class="client-options"><button class="wb-action" id="slash-memory-global">全局记忆</button><button class="wb-action" id="slash-memory-project">项目记忆</button></div><div class="wb-modal-buttons"><button class="wb-action" data-dismiss>关闭</button></div>');
      $('#slash-memory-global').onclick=()=>{closeModal();void editCliMemory();};$('#slash-memory-project').onclick=()=>{closeModal();clientFeatures.action('memory');};return;
    }
    if(name==='mcp'||name==='hooks')return editCliMemory({title:name.toUpperCase()+' 配置',action:'cliManage',params:{section:name}});
    if(name==='skills'){clientFeatures.action('extensions');return;}
    if(name==='config'){state.usageSettings=false;state.serverSettings=null;navigate('settings');renderPage();return;}
    if(name==='status')return connectionDiagnostics();
    if(name==='tasks'){navigate('tasks');return;}
    if(name==='resume'){
      showModal('<h2>最近会话</h2><div class="slash-recent">'+state.threads.slice(0,30).map(t=>'<button class="client-result" data-slash-thread="'+h(t.id)+'"><strong>'+h(t.title)+'</strong><small>'+h(t.projectName||'')+'</small></button>').join('')+'</div><div class="wb-modal-buttons"><button class="wb-action" data-dismiss>关闭</button></div>');
      for(const b of modal.querySelectorAll('[data-slash-thread]'))b.onclick=()=>{const id=b.dataset.slashThread;closeModal();void openThread(id);};return;
    }
    if(name==='branch')return forkOutput('branch');
    if(name==='rename'){
      if(!args)return threadMenu(state.thread.id);
      const id=state.thread.id,epoch=state.epoch;await api('update',{thread:id,title:args});if(epoch!==state.epoch||state.thread?.id!==id)return;state.thread.title=args;await refresh();renderHeader();return;
    }
    if(name==='export')return exportOutput(false);
    if(name==='copy'){
      const reply=M.project(state.events,state.run,state.runMetadata).findLast(b=>b.kind==='delta'&&b.final&&b.text);
      if(!reply)throw new Error('当前还没有完整回复。');await rpc('copy',{text:reply.text});toast('已复制回复。');return;
    }
    if(name==='diff')return details('diff');
    if(name==='clear'){resetChat();return;}
    if(name==='help')showModal('<h2>斜杠命令</h2><div class="slash-recent">'+slashCommands().map(c=>'<div class="wb-settings-row"><strong>/'+h(c.name)+'</strong><small>'+h(c.disabled||c.description)+'</small></div>').join('')+'</div><div class="wb-modal-buttons"><button class="wb-action" data-dismiss>关闭</button></div>');
  }
  const slash=window.PokeCodeSlash?.create({input:$('#wb-input'),anchor:$('#wb-input').closest('.wb-composer'),commands:slashCommands,execute:executeSlash,scope:()=>state.contextEpoch+':'+(state.thread?.id||'new'),notify:toast});
  Object.assign(paths,{download:'M10 3v10 M6 9l4 4 4-4 M3 14v3h14v-3',branch:'M6 6v8 M6 10h4a4 4 0 0 0 4-4 M6 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4 M6 14a2 2 0 1 0 0 4 2 2 0 0 0 0-4 M14 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4'});
  const chatMenu=document.createElement('button');chatMenu.id='o-chat-menu';chatMenu.className='wb-icon';chatMenu.setAttribute('aria-label','对话操作');chatMenu.setAttribute('aria-haspopup','dialog');chatMenu.setAttribute('aria-expanded','false');chatMenu.title='对话操作';chatMenu.innerHTML=icon('more');chatMenu.hidden=true;$('#wb-title').closest('header').append(chatMenu);
  const chatMenuItem=(action,symbol,label,shortcut='')=>`<button type="button" class="wb-chat-action" data-choice-option data-chat-action="${action}">${icon(symbol)}<span>${label}</span>${shortcut?`<kbd>${shortcut}</kbd>`:''}</button>`;
  chatMenu.onclick=()=>C?.menu(chatMenu,chatMenuItem('find','search','查找对话','Ctrl F')+'<div class="wb-chat-action-separator" role="separator"></div>'+chatMenuItem('export','download','导出对话')+chatMenuItem('export-all','file','导出对话与工具记录')+(state.capabilities.history_actions!==false||state.capabilities.native_fork?'<div class="wb-chat-action-separator" role="separator"></div>'+chatMenuItem('branch','branch','从当前会话创建分支'):''),menu=>{
    for(const button of menu.querySelectorAll('[data-chat-action]'))button.onclick=()=>{const action=button.dataset.chatAction;C.close();if(action==='find')output?.find();else if(action==='branch'){if(EXECUTOR==='antigravity')void agyTools.branch();else forkOutput('branch');}else void exportOutput(action==='export-all');};
  },{label:'对话操作',width:256,className:'wb-chat-actions'});
  const serverViewFields=['projects','threads','thread','events','cursor','catalog','device','subscription','context','run','modelScope','modelSource','modelSavedAt','model','effort','permission','capabilities','runMetadata','runMetaKey','queue','queuePaused','queueReason','queueExpanded','pendingQuestions','awaitingReply','location','nativeHistoryRevision'];
  function cacheServerView(){
    const id=state.connection.serverId;if(!id)return;
    rememberReading();
    serverViews.set(id,{fields:Object.fromEntries(serverViewFields.map(k=>[k,state[k]])),drafts:state.drafts,unconfirmed:state.unconfirmed,
      connection:{...state.connection},reading:readingPositions.get(state.thread?.id)||output?.readingPosition(),positions:[...readingPositions],
      expanded:new Set(state.expanded),watchStates:new Map(state.watchStates),unread:new Set(state.unread),watch:state.watch,watchSeeded:state.watchSeeded,
      pane:sidePane?.snapshot(),details:detailsWanted,paneExpanded:shell.classList.contains('details-expanded'),outputUi:output?.captureUi()});
    while(serverViews.size>16)serverViews.delete(serverViews.keys().next().value);
  }
  async function beginServerSwitch({retained=false}={}){
    if(state.modelsUpdating)throw new Error('模型列表正在更新，请稍后切换服务器。');
    if(state.workflowBusy||state.switching||state.preparingSwitch||pendingOnServer()||!retained&&(busy()||state.queue.length&&!state.queuePaused))throw new Error('当前提交或保存尚未完成，请稍后切换服务器。');
    if(window.pokeCodeFeaturePages?.close({focus:false})===false)throw new Error('请先完成当前功能页面中的操作。');
    state.preparingSwitch=true;renderComposer();
    try{
      if(workspaceRead)await workspaceRead;
      saveDraft();cacheHistory(true);await workspaceSession?.flush();cacheServerView();
      state.switching=true;state.epoch++;state.contextEpoch++;
    }finally{state.preparingSwitch=false;renderComposer();}
  }
  async function finishServerSwitch(changed,serverId,warm={}){
    const id=serverId||state.connection.serverId;
    state.switching=false;state.epoch++;state.contextEpoch++;state.metadataRevision++;state.modelRevision++;error('');state.loading=false;
    const cached=serverViews.get(id);
    if(changed||cached){
      if(state.connection.serverId)serverDrafts.set(state.connection.serverId,{drafts:state.drafts,unconfirmed:state.unconfirmed});
      const saved=cached||serverDrafts.get(id);state.drafts=saved?.drafts||new Map();state.unconfirmed=saved?.unconfirmed||new Map();
      workspaceScope='';workspaceReading=null;readingPositions.clear();pendingThread=null;pendingReading=null;
      state.historyCacheRead=false;state.hydrating=false;state.restoredContent=false;state.hydrationDirty=false;state.awaitingReply=null;state.connection={serverId:id,parallel:!!warm.connection?.parallel,...(cached?.connection||{}),...(warm.connection||{}),connecting:false};state.modelScope='';state.modelSource='';state.modelSavedAt=0;state.modelsFeedback='';state.modelsError=false;state.projects=[];state.threads=[];state.thread=null;state.events=[];state.cursor=0;state.catalog=[];state.device=null;state.subscription=null;state.context=null;state.run=null;state.queue=[];state.pendingQuestions=null;state.answering.clear();state.answers.clear();state.creationId=null;state.model='';state.location={target:'local',workspace:'',projectId:null};state.online=false;state.expanded=new Set();state.details=null;
      state.cliProcess=null;state.runMetadata={};state.watchStates=new Map();state.watchSeeded=false;state.unread=new Set();state.watch=[];
      if(cached){
        Object.assign(state,cached.fields);state.connection={...cached.connection,...warm.connection,serverId:id,connecting:false};state.online=warm.connection?!!warm.connection.apiRunning:!!cached.connection.apiRunning;
        for(const [thread,position] of cached.positions||[])readingPositions.set(thread,position);
        state.expanded=new Set(cached.expanded);state.watchStates=new Map(cached.watchStates);state.unread=new Set(cached.unread);state.watch=cached.watch;state.watchSeeded=cached.watchSeeded;
        workspaceScope=historyScope()||'';workspaceReading=cached.reading;
        state.hydrating=!!state.thread;state.restoredContent=!!state.events.length;
      }else if(warm.state){
        state.projects=warm.state.projects||[];state.threads=warm.state.threads||[];state.device=warm.state.device;state.subscription=warm.state.subscription;state.capabilities=warm.state.capabilities||state.capabilities;
        setModels(warm.state.catalog);state.modelSource='server';state.online=!!warm.connection?.apiRunning;
      }
      if(state.thread&&!state.events.length){state.thread=null;state.hydrating=false;}
      loadDraft(state.thread?.id||'new');navigate('chat');renderHeader();renderThreads();renderComposer();
      renderTranscript({replay:true,reading:cached?.reading,ui:cached?.outputUi});
      if(cached?.pane)sidePane?.restore(cached.pane);
      setDetails(cached?.details===true);if(cached?.details&&cached.paneExpanded)expandDetails(true);
      fitWorkspace();
    }
    state.lastPoll=0;
    const metadata=refresh(true);if(state.thread)void poll();if(!cached&&!warm.state)await metadata;
  }
  const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)'),motions=new WeakMap();
  function enter(node,offset=4,duration=180) {
    if(!node||node.hidden||reducedMotion.matches)return;
    motions.get(node)?.cancel();
    motions.set(node,node.animate([{opacity:0,transform:`translateY(${offset}px)`},{opacity:1,transform:'translateY(0)'}],{duration,easing:'cubic-bezier(.2,.8,.2,1)'}));
  }
  const busy = () => ['pending','queued','running'].includes(state.run?.status);
  const receiptChecks=new Map();
  function classifySendFailure(message,posted){
    const text=String(message||'');
    if(!posted)return 'not_received';
    if(/确认该消息未送达|确认未收到|未送达且未执行/.test(text))return 'not_received';
    if(/核对回执|发送连接中断|发送结果待确认|提前断开|响应提前结束|response ended|timed out|超时|连接暂不可用|暂时无法连接|SSH|断开|网络/i.test(text))return 'uncertain';
    return 'not_received';
  }
  function error(message,network=false,options=null) {
    state.error=message || '';state.networkError=network;
    const node=$('#wb-error'),uncertain=!!options?.uncertain;
    node.hidden=!state.error;
    node.classList.toggle('is-uncertain',uncertain);
    node.replaceChildren();
    if(!state.error)return;
    const label=document.createElement('span');label.className='wb-inline-error-text';label.textContent=state.error;node.append(label);
    if(uncertain&&options?.threadId){
      const checkBtn=document.createElement('button');checkBtn.type='button';checkBtn.className='wb-inline-error-action';
      checkBtn.textContent=receiptChecks.has(options.threadId)?'核对中…':'核对回执';
      checkBtn.disabled=receiptChecks.has(options.threadId);
      checkBtn.onclick=()=>void verifyUnconfirmedReceipt(options.threadId,{silent:false});
      node.append(checkBtn);
    }
  }
  async function queryTurnReceipt(threadId,run){
    try{
      return await api('receipt',{thread:threadId,run});
    }catch(err){
      if(!/未知工作台操作|还未安装|404/.test(String(err?.message||'')))throw err;
      const data=await api('events',{thread:threadId,after:2147483647});
      if(data.run?.id===run)return {thread:threadId,run,received:true,status:data.run.status||'pending',queued:data.run.status==='pending',canceled:['canceled','withdrawn'].includes(data.run.status)};
      if((data.queue||[]).some(q=>q.id===run))return {thread:threadId,run,received:true,status:'pending',queued:true,canceled:false};
      if(Object.hasOwn(data.metadata||{},run))return {thread:threadId,run,received:true,status:'completed',queued:false,canceled:false};
      return {thread:threadId,run,received:false,status:null,queued:false,canceled:false};
    }
  }
  async function verifyUnconfirmedReceipt(threadId=state.thread?.id,{silent=false}={}){
    if(!threadId||receiptChecks.has(threadId))return;
    const uncertain=state.unconfirmed.get(threadId);if(!uncertain?.run)return;
    const serverId=state.connection.serverId,scope=historyScope(),run=uncertain.run;
    const job=(async()=>{
      if(state.thread?.id===threadId&&state.error)error(state.error,false,{uncertain:true,threadId});
      try{
        const receipt=await queryTurnReceipt(threadId,run);
        if(state.connection.serverId!==serverId||historyScope()!==scope)return;
        const current=state.unconfirmed.get(threadId);
        if(!current||current.run!==run)return;
        const box=outbox(threadId,true);
        if(receipt.received){
          state.unconfirmed.delete(threadId);
          if(box){box.error='';box.errorRun=null;if(!receipt.canceled)box.receipts.set(run,{run,at:Date.now(),text:current.text||'',attachments:current.attachments||[],queued:!!receipt.queued,model:state.model,effort:state.effort,permission:state.permission});}
          if(state.drafts.get(threadId)?.unconfirmedRun===run)state.drafts.delete(threadId);
          if(state.thread?.id===threadId){
            error('');
            if(state.loadedSubmissionDraft===run){$('#wb-input').value='';$('#wb-input').style.height='auto';state.attachments=[];state.loadedSubmissionDraft=null;}
            renderHeader();renderThreads();renderComposer();renderTranscript();void poll();
          }
          if(!silent)toast('已核对回执：服务器已收到该消息，继续执行原任务。');
          void workspaceSession?.save();
          return;
        }
        if(receipt.canceled){
          state.unconfirmed.delete(threadId);if(box){box.error='';box.errorRun=null;}
          if(state.thread?.id===threadId){error('');renderThreads();renderComposer();}
          if(!silent)toast('已核对回执：该消息已取消，未执行。');
          void workspaceSession?.save();
          return;
        }
        current.receiptState='not_received';
        current.error='已核对服务器回执：服务器未收到该消息（未执行），原内容已放回输入框，可安全重新发送。';
        if(box){box.error=current.error;box.errorRun=run;}
        if(current.text||current.attachments?.length){
          if(!state.drafts.has(threadId))state.drafts.set(threadId,{text:current.text||'',attachments:current.attachments||[],unconfirmedRun:run});
        }
        if(state.thread?.id===threadId){
          if(!$('#wb-input').value&&!state.attachments.length)loadDraft(threadId);
          error(current.error);renderThreads();renderComposer();
        }
        if(!silent)toast('已核对回执：服务器未收到该消息，可安全重新发送。');
        void workspaceSession?.save();
      }catch{
        if(state.connection.serverId!==serverId||historyScope()!==scope)return;
        if(state.thread?.id===threadId&&state.unconfirmed.get(threadId)?.run===run){
          const msg=state.unconfirmed.get(threadId)?.error||'发送连接中断，暂无法向服务器核对回执。请先核对回执，避免重复执行。';
          error(msg,false,{uncertain:true,threadId});
        }
        if(!silent)toast('暂无法连接到服务器核对回执，请连接恢复后重试，请勿重复发送。');
      }
    })().finally(()=>{
      receiptChecks.delete(threadId);
      if(state.thread?.id===threadId&&state.unconfirmed.get(threadId)?.receiptState==='uncertain'&&state.error)
        error(state.error,false,{uncertain:true,threadId});
    });
    receiptChecks.set(threadId,job);
    return job;
  }
  function toast(text) { $('.wb-toast')?.remove(); const node=document.createElement('div'); node.className='wb-toast';node.textContent=text;document.body.append(node);setTimeout(()=>node.remove(),6000); }
  function resetChat() {
    rememberReading();pendingThread=null;pendingReading=null;
    saveDraft();void workspaceSession?.save();
    cacheHistory();state.historyCacheRead=false;state.hydrating=false;state.restoredContent=false;state.hydrationDirty=false;state.awaitingReply=null;state.epoch++;state.thread=null;state.events=[];state.cursor=0;state.run=null;state.context=null;
    state.runMetadata={};
    state.creationId=null;
    state.queue=[];state.queuePaused=false;state.pendingQuestions=null;state.answering.clear();
    state.location={...state.location};state.expanded.clear();loadDraft('new');applyProjectDefaults();navigate('chat');render();enter($('#wb-transcript'));$('#wb-input').focus();
  }
  function saveDraft(persist=true){
    if(workspaceRestoring)return;
    const id=state.thread?.id||'new',text=$('#wb-input').value,attachments=state.attachments.slice();
    if(text||attachments.length)state.drafts.set(id,{text,attachments,...(state.loadedSubmissionDraft?{unconfirmedRun:state.loadedSubmissionDraft}:{})});else state.drafts.delete(id);
    if(persist)workspaceSession?.schedule();
  }
  function loadDraft(id){const explicit=state.drafts.get(id),uncertain=outbox(id)?.pending?null:state.unconfirmed.get(id),blockRestore=uncertain?.receiptState==='uncertain'&&(!explicit||explicit.unconfirmedRun===uncertain.run),draft=blockRestore?null:(explicit||uncertain);state.loadedSubmissionDraft=blockRestore?null:(explicit?.unconfirmedRun||(!explicit?uncertain?.run:null));$('#wb-input').value=draft?.text||'';$('#wb-input').style.height='auto';state.attachments=draft?.attachments?.slice()||[];}
  function navigate(view) {
    if(view!=='features'&&serverManagement?.info()&&!serverManagement.close()){toast('当前管理操作正在处理，请稍候。');return;}
    const changed=state.view!==view;
    if(changed&&state.view==='chat')rememberReading();
    slash?.close();
    if(view!=='settings'){usagePage?.hide();archivePage?.hide();state.archiveSettings=false;}
    if(!['search','tasks'].includes(view))clientFeatures?.hide();
    if(view!=='desktops')environments?.hide();
    state.view=view;
    $('#wb-home-shortcut').classList.toggle('active',view==='chat'&&!state.thread);
    for(const button of shell.querySelectorAll('[data-view]')) button.classList.toggle('active',(button.dataset.view===view||view==='features'&&button.dataset.view==='desktops') && (view!=='chat'||!state.thread));
    $('#wb-chat-scroll').hidden=view!=='chat';$('#wb-composer-wrap').hidden=view!=='chat';$('#wb-page').hidden=view==='chat';
    if(view!=='chat') { state.details=null;setDetails(false); renderPage(); }
    renderHeader();
    if(view==='settings')void loadOutputPreferences();
    if(changed)enter(view==='chat'?$('#wb-chat-scroll'):$('#wb-page'));
    if(changed&&view==='chat'&&state.thread&&readingPositions.has(state.thread.id))output?.restoreReading(readingPositions.get(state.thread.id));
  }
  function renderCliProcess(){
    if(!state.online||state.switching||state.preparingSwitch)state.cliProcess=null;
    const node=$('#wb-cli-process'),value=state.cliProcess;
    node.hidden=state.view!=='chat'||!state.thread||!state.online||state.switching||!clientFeatures?.showCliProcess()||value?.thread!==state.thread.id||value?.server!==state.connection.serverId||!(value.state==='available'&&/^\d{2}$/.test(value.suffix||'')||value.pinned===true||EXECUTOR==='antigravity'&&state.capabilities.cli_pinning);
    $('#wb-cli-number').textContent=node.hidden?'':'CLI · '+(value.suffix||'—');
    const pin=$('#wb-cli-pin');pin.hidden=EXECUTOR!=='claude'&&!state.capabilities.cli_pinning;
    pin.setAttribute('aria-pressed',String(value?.pinned===true));
    pin.setAttribute('aria-label',value?.pinned?'取消 CLI 常驻':'保持 CLI 常驻');
    pin.title=value?.pinned?'已常驻，点击取消':'保持此会话的 CLI 进程常驻';
    pin.disabled=!!state.cliPinSaving;
    node.title='当前对话的真实 CLI 进程编号后两位；复用时保持不变，尾号可能重复。';
  }
  window.addEventListener('pokecode-followup-display',()=>{renderComposer();if(state.view==='settings')renderPage();});
  window.addEventListener('pokecode-cli-display',()=>{renderCliProcess();if(state.view==='settings')renderPage();});
  function renderHeader() {
    const settings=state.view==='settings',welcome=state.view==='chat'&&!state.thread;
    shell.classList.toggle('wb-settings-open',settings);
    shell.classList.toggle('wb-welcome-open',welcome);
    shell.querySelector('.wb-topbar').hidden=settings||welcome;
    workspaceControls.hidden=settings||welcome;
    backgroundTasks.sync();
    renderCliProcess();
    updateThemeToggle();
    chatMenu.hidden=state.view!=='chat'||!state.thread;
    const names={desktops:'服务器',features:'服务器管理',settings:'设置',search:'搜索对话',tasks:'任务中心'};
    $('#wb-title').textContent=state.view==='chat'?(state.thread?.title || '新聊天'):names[state.view];
    const location=state.thread||state.location;
    const project=state.projects.find(p=>p.id===location.projectId);
    const hasProject=state.view==='chat'&&!!location.workspace;
    $('#wb-project-label').hidden=!hasProject;$('#wb-crumb-separator').hidden=true;
    const projectName=project?.name||state.thread?.projectName||M.basename(location.workspace);
    const projectMarkup=hasProject?projectIcons.html(project||{id:location.projectId}):'';
    if(headerProject._markup!==projectMarkup){headerProject.innerHTML=projectMarkup;headerProject._markup=projectMarkup;}
    headerProject.dataset.name=hasProject?projectName:'';
    headerProject.setAttribute('aria-label',hasProject?projectName:'项目');
    if(!hasProject)hideProjectName();
    $('#wb-account-name').textContent=state.connection.serverName || state.device?.hostname || '连接工作空间';
    const connectionLabel=state.online?'网关已连接':state.connection.connecting?'正在连接':state.connection.connected?'SSH 已连接':'未连接';
    $('#wb-account-state').replaceChildren();$('#wb-account-state').classList.toggle('offline',!state.online);$('#wb-account-state').title=connectionLabel;$('#wb-account-state').setAttribute('aria-label',connectionLabel);$('#wb-account').title=(state.connection.serverName||'服务器与账号')+' · '+connectionLabel;
    if(state.details){syncingSidePane=true;try{sidePane?.sync();}finally{syncingSidePane=false;}}
    filePreview?.sync();
  }
  let collapsedScope='',collapsedProjects=new Set();
  function projectFolds(){const key='safecode.project-folds.'+(state.connection.serverId||'offline');if(collapsedScope!==key){collapsedScope=key;try{const value=JSON.parse(localStorage.getItem(key)||'[]');collapsedProjects=new Set(Array.isArray(value)?value.filter(id=>typeof id==='string').slice(-300):[]);}catch{collapsedProjects=new Set();}}return collapsedProjects;}
  function toggleProject(id){const folds=projectFolds();if(folds.has(id))folds.delete(id);else folds.add(id);try{localStorage.setItem(collapsedScope,JSON.stringify([...folds].slice(-300)));}catch{}renderThreads();$('#wb-projects').querySelector(`[data-project-fold="${CSS.escape(id)}"]`)?.focus({preventScroll:true});}
  function projectTitleFade(){for(const node of $('#wb-projects').querySelectorAll('.wb-project-open .wb-sidebar-title'))node.classList.toggle('is-clipped',node.scrollWidth>node.clientWidth+1);}
  new ResizeObserver(projectTitleFade).observe($('#wb-projects'));
  const sidebar=$('#wb-projects');
  const threadGroupKey=()=>state.connection.serverId&&!state.switching?'safecode.thread-groups.'+state.connection.serverId:'';
  function threadFlags(){
    const scope=threadGroupKey()+'.flags.'+EXECUTOR;
    let value;
    try{value=JSON.parse(localStorage.getItem(scope));}catch{}
    const ids=list=>new Set(Array.isArray(list)?list.filter(s=>typeof s==='string'):[]);
    return {scope,pinned:ids(value?.pinned),unread:ids(value?.unread)};
  }
  function storeFlags({scope,pinned,unread}){
    try{localStorage.setItem(scope,JSON.stringify({pinned:[...pinned],unread:[...unread]}));}
    catch{toast('无法保存侧栏设置。');}
  }
  let threadGroupScope='',storedThreadGroups=[],lastThreadListMarkup;
  function threadGroups(){
    const scope=threadGroupKey();
    if(scope!==threadGroupScope){
      threadGroupScope=scope;
      storedThreadGroups=[];
      if(scope)try{
        const value=JSON.parse(localStorage.getItem(scope)||'[]');
        if(Array.isArray(value))storedThreadGroups=value.filter(group=>typeof group?.id==='string'&&typeof group.name==='string'&&Array.isArray(group.threads));
      }catch{}
    }
    return storedThreadGroups;
  }
  function saveThreadGroups(groups,scope=threadGroupKey()){
    if(!scope||scope!==threadGroupKey())throw Error('请在原服务器的工作空间内管理分组。');
    try{localStorage.setItem(scope,JSON.stringify(groups));}catch{throw Error('无法保存会话分组，请检查本机存储空间。');}
    threadGroupScope=scope;
    storedThreadGroups=groups;
    renderThreads();
  }
  function renderThreads() {
    const groupScope=threadGroupKey();
    $('#wb-add-thread-group').disabled=!groupScope;
    if(activityView?.render()){lastThreadListMarkup=undefined;return;}
    const query=$('#wb-search').value.trim().toLocaleLowerCase();
    const matches=value=>!query||String(value).toLocaleLowerCase().includes(query);
    const watchById=new Map((state.watch||[]).map(row=>[row.id,row]));
    const flags=threadFlags();
    const rows=list=>[...list].sort((a,b)=>Number(flags.pinned.has(b.id))-Number(flags.pinned.has(a.id))).map(t=>{
      const box=outbox(t.id),issue=box?.error||state.unconfirmed.get(t.id)?.error,info=watchById.get(t.id),status=info?(info.activeRuns>0&&['completed','failed','canceled','interrupted'].includes(info.status)?(info.queuePaused?'paused':'pending'):info.status):'';
      const label=box?.pending&&!box.pending.confirmed?'提交中':issue?'发送待确认':box?.receipts.size?'排队中':status==='running'?'运行中':['queued','pending'].includes(status)?'排队中':status==='waiting'?'等待确认':'';
      const marker=box?.pending&&!box.pending.confirmed||box?.receipts.size?'<span class="o-thread-spin" aria-hidden="true"></span>':issue?'<span class="o-thread-attention" aria-hidden="true"></span>':['running','queued','pending'].includes(status)?'<span class="o-thread-spin" aria-hidden="true"></span>':status==='waiting'?'<span class="o-thread-attention" aria-hidden="true"></span>':(state.unread.has(t.id)||flags.unread.has(t.id))?'<span class="o-thread-dot" aria-hidden="true"></span>':'';
      return `<div class="wb-thread-row ${state.thread?.id===t.id?'current':''}"><button class="wb-thread" aria-haspopup="menu" draggable="${!!groupScope}" data-thread="${h(t.id)}" title="${h(t.title)+(label?' · '+label:'')}" aria-label="${h(t.title)+(label?' · '+label:'')}">${flags.pinned.has(t.id)?'<i class="wb-pin-mark" aria-label="已置顶">'+icon('pin')+'</i>':''}<span class="wb-sidebar-title">${h(t.title)}</span>${marker}</button><span class="wb-thread-quick"><button type="button" class="wb-icon" data-quick-pin="${h(t.id)}" title="${flags.pinned.has(t.id)?'取消置顶':'置顶'}" aria-label="${flags.pinned.has(t.id)?'取消置顶':'置顶'}">${icon('pin')}</button><button type="button" class="wb-icon" data-quick-archive="${h(t.id)}" title="归档" aria-label="归档">${icon('archive')}</button></span><button class="wb-icon" data-menu="${h(t.id)}" aria-haspopup="menu" aria-label="${h(t.title)} 的更多操作">${icon('more')}</button></div>`;
    }).join('');
    const custom=threadGroups();
    const membership=new Map(custom.flatMap(group=>group.threads.map(id=>[id,group.id])));
    const groupedThreads=new Map(custom.map(group=>[group.id,[]]));
    for(const thread of state.threads)groupedThreads.get(membership.get(thread.id))?.push(thread);
    const projectNames=new Map(state.projects.map(project=>[project.id,project.name]));
    const groups=[];
    for(const group of custom){
      const all=groupedThreads.get(group.id),groupMatch=matches(group.name);
      const visible=groupMatch?all:all.filter(thread=>matches([thread.title,thread.workspace,projectNames.get(thread.projectId)].join(' ')));
      if(!groupMatch&&!visible.length)continue;
      const expanded=!!query||!group.collapsed;
      const selected=all.some(thread=>state.thread?.id===thread.id);
      groups.push(`<section class="wb-project-group wb-thread-group ${selected?'selected':''}" data-thread-group="${h(group.id)}">
        <div class="wb-project-heading"><button class="wb-project-open wb-thread-group-toggle" data-group-fold="${h(group.id)}" title="${h(group.name)}" aria-expanded="${expanded}" ${query?'disabled':''}>${icon('folder')}<span class="wb-sidebar-title">${h(group.name)}</span><i aria-hidden="true">${icon('chevron')}</i></button>
        <span class="wb-project-actions"><button class="wb-icon" data-group-menu="${h(group.id)}" aria-label="${h(group.name)} 分组设置" aria-haspopup="dialog">${icon('more')}</button></span></div>
        <div class="wb-project-threads" ${expanded?'':'hidden'}>${rows(visible)}${!all.length?'<p class="wb-project-empty">暂无会话</p>':''}</div>
      </section>`);
    }    for(const project of state.projects){
      const all=state.threads.filter(t=>t.projectId===project.id),projectMatch=matches(project.name+' '+project.workspace);
      const threads=all.filter(t=>!membership.has(t.id)&&(projectMatch||matches(t.title)));if(!projectMatch&&!threads.length)continue;
      const selected=(state.thread?.projectId||state.location.projectId)===project.id,expanded=!!query||!projectFolds().has(project.id);
      groups.push(`<section class="wb-project-group ${selected?'selected':''}"><div class="wb-project-heading"><button class="wb-project-open" data-project-open="${h(project.id)}" title="${h((project.target==='server'?'云端：':'本机：')+project.workspace)}">${projectIcons.html(project)}<span class="wb-sidebar-title">${h(project.name)}</span></button><button class="wb-project-fold" data-project-fold="${h(project.id)}" aria-label="${expanded?'折叠':'展开'} ${h(project.name)} 的会话" aria-expanded="${expanded}" ${query?'disabled':''}>${icon('chevron')}</button><span class="wb-project-heading-gap"></span><span class="wb-project-actions"><button class="wb-icon" data-project-new="${h(project.id)}" aria-label="在 ${h(project.name)} 中新建聊天">${icon('plus')}</button><button class="wb-icon" data-project-menu="${h(project.id)}" aria-label="${h(project.name)} 项目设置">${icon('more')}</button></span></div><div class="wb-project-threads" ${expanded?'':'hidden'}>${rows(threads)}${!all.length?'<p class="wb-project-empty">尚无会话，点击 ＋ 开始</p>':''}</div></section>`);
    }
    const legacy=new Map();
    for(const thread of state.threads.filter(t=>!t.projectId&&!membership.has(t.id)&&matches(t.title+' '+t.workspace))){const key=JSON.stringify([thread.target,thread.workspace]);if(!legacy.has(key))legacy.set(key,[]);legacy.get(key).push(thread);}
    for(const list of legacy.values())groups.push(`<div class="wb-group-label">${icon('folder')}<span>${h(list[0].workspace?M.basename(list[0].workspace):'普通聊天')}</span></div>${rows(list)}`);
    const markup=groups.join('')||`<p class="wb-empty-side">${query?'没有匹配的项目或会话。':state.online?'还没有项目。点击 ＋ 添加文件夹。':'连接后，你的项目与会话会显示在这里。'}</p>`;
    if(markup!==lastThreadListMarkup){
      if(sidebar.querySelector('.wb-thread-rename'))return;
      const scroll=sidebar.scrollTop;
      sidebar.innerHTML=markup;lastThreadListMarkup=markup;projectTitleFade();
      sidebar.scrollTop=scroll;
    }
  }
  function empty() {
    if(!preview&&!state.online&&(state.loading||state.connection.connecting))return `<div class="wb-empty wb-welcome wb-preparing" role="status" aria-live="polite"><div class="wb-preparing-heading">${EXECUTOR==='antigravity'?'<img src="../assets/icons/antigravity.svg" alt="" width="70" height="70">':'<video class="wb-clawd" src="../assets/icons/clawd-laptop.webm" autoplay loop muted playsinline aria-hidden="true"></video>'}<div><h1>工作区正在准备中</h1><p>${state.connection.connected?'正在连接模型与本机通道…':'正在连接工作空间…'}</p><div class="wb-preparing-track" aria-hidden="true"><span></span></div></div></div></div>`;
    if(!preview&&!state.online&&state.connection.serverId)return `<div class="wb-empty wb-welcome"><h1 class="wb-welcome-heading"><img src="../assets/icons/${EXECUTOR==='antigravity'?'antigravity.svg':'claude-welcome.svg'}" alt="" aria-hidden="true"><span>你的工作空间</span></h1><div class="wb-welcome-next"><button class="wb-action" data-setup-server="${h(state.connection.serverId)}">完成设置 ${icon('chevron')}</button></div></div>`;
    return `<div class="wb-empty wb-welcome"><h1 class="wb-welcome-heading" lang="en"><img src="../assets/icons/${EXECUTOR==='antigravity'?'antigravity.svg':'claude-welcome.svg'}" alt="" aria-hidden="true"><span>You’re here!</span></h1>${preview?'<p class="wb-preview-label">界面预览 · 未连接真实服务</p>':''}</div>`;
  }
  const statusText={running:'执行中',started:'执行中',completed:'已完成',failed:'失败',canceled:'已取消',interrupted:'已中断',unknown:'结果未确认',waiting:'等待确认',queued:'排队中'};
  function tool(block) {
    const input=block.input || {},label=input.description || input.file_path || input.path || input.command || '';
    const output=typeof block.output==='string'?block.output:JSON.stringify(block.output ?? '',null,2);
    const params=typeof input.command==='string'?input.command:JSON.stringify(input,null,2);
    const seconds=block.ended&&block.started?`${((block.ended-block.started)/1000).toFixed(1)}s`:'';
    return `<details class="wb-tool" data-tool="${h(block.id)}" ${state.expanded.has(block.id)?'open':''}><summary>${icon(block.status==='completed'?'check':block.status==='running'?'clock':'terminal')}<strong>${h(block.name)}</strong><span class="wb-tool-label">${h(String(label).slice(0,130))}</span><span class="wb-tool-state ${h(block.status)}">${h(statusText[block.status]||block.status||'执行中')}${seconds?' · '+seconds:''}</span><svg class="wb-chevron" viewBox="0 0 20 20" aria-hidden="true"><path d="M7 4l6 6-6 6"/></svg></summary><div class="wb-tool-content"><label>参数 / 命令</label><pre>${h(params)}</pre>${output?`<label>输出</label><pre>${h(output.slice(0,12000))}${output.length>12000?'\n…输出已截断':''}</pre>`:''}<div class="wb-tool-footer"><button data-output="${h(block.id)}">在右侧查看</button></div></div></details>`;
  }
  function question(block) {
    if(Array.isArray(state.pendingQuestions))block.answered=!state.pendingQuestions.includes(block.id);
    if(block.answered)return `<div class="wb-thinking">${icon('check')}${block.declined?'已拒绝本次请求':'已提交确认'}</div>`;
    if(state.answering.has(block.id))return '<div class="wb-thinking">正在提交确认…</div>';
    if(block.name==='AskUserQuestion') {
      const draft=state.answers.get(block.id) || {};
      const approval=block.approval;
      const context=approval?`<details class="wb-approval-context"><summary>${h(approval.toolName)} · 查看参数</summary><pre>${h(JSON.stringify(approval.input,null,2))}</pre></details>`:'';
      if(approval)return `<section class="wb-question"><h3>允许 ${h(approval.toolName)} 执行这次操作？</h3>${context}<div class="wb-question-actions"><button data-tool-decision="${h(block.id)}" data-allow="false">拒绝</button><button class="wb-tool-confirm-primary" data-tool-decision="${h(block.id)}" data-allow="true">允许一次</button></div></section>`;
      return `<section class="wb-question" data-question="${h(block.id)}"><h3>${approval?'操作确认':'需要你的选择'}</h3>${context}${(block.input.questions || []).map((q,i)=>`<fieldset><legend>${h(q.question)}${q.multiSelect?'（可多选）':''}</legend>${(q.options || []).map(o=>`<button data-choice="${h(block.id)}" data-index="${i}" data-value="${h(o.label)}" aria-pressed="${!!draft[i]?.selected?.includes(o.label)}" title="${h(o.description || '')}">${h(o.label)}</button>`).join('')}<input data-answer-text="${h(block.id)}" data-index="${i}" aria-label="${h(q.question)} 的自定义回答" placeholder="也可以输入自己的回答" value="${h(draft[i]?.text || '')}" maxlength="4096"></fieldset>`).join('')}<div class="wb-question-actions"><button data-decline-answer="${h(block.id)}">取消本次请求</button><button data-submit-answer="${h(block.id)}">提交回答</button></div></section>`;
    }
    return `<section class="wb-question"><h3>${h(block.name==='ExitPlanMode'?'确认执行计划':block.name)}</h3>${block.input?.plan?`<details class="wb-approval-context"><summary>查看执行计划</summary><div>${M.markdown(block.input.plan)}</div></details>`:'<p>请核对上方计划，确认后继续当前任务。</p>'}<button data-approve="${h(block.id)}" data-allow="true">同意继续</button><button data-approve="${h(block.id)}" data-allow="false">拒绝</button></section>`;
  }
  function renderTranscript(options={}) {
    syncSubmissionView();
    if(output){
      const blocks=M.project(state.events,state.run,state.runMetadata);
      backgroundTasks.update(blocks);
      const pending=state.pendingPresentation||(state.awaitingReply?{id:'pending-send',kind:'user',optimistic:true,...state.awaitingReply}:null);
      const echo=pending&&blocks.find(b=>b.kind==='user'&&b.run===pending.run&&b.text===pending.text);if(echo&&!echo.resources?.length&&pending.resources?.length)echo.resources=pending.resources;
      if(pending&&!echo){const index=blocks.findIndex(b=>b.run===pending.run);if(index<0)blocks.push(pending);else blocks.splice(index,0,pending);}
      if(blocks.length){$('#wb-transcript .wb-history-loading')?.remove();output.render(blocks,options);}else if(state.hydrating){output.reset();$('#wb-transcript').innerHTML='<div class="wb-history-loading" role="status">正在读取会话记录…</div>';}else{output.reset();$('#wb-transcript').innerHTML=empty();const video=$('#wb-transcript video');if(video){video.muted=true;if(reducedMotion.matches){video.autoplay=false;video.pause();}else void video.play().catch(()=>{});}}
      return;
    }
    const scroller=$('#wb-chat-scroll'),nearEnd=scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight<100;
    const blocks=M.project(state.events,state.run);
    const confirming=new Set(blocks.filter(b=>b.kind==='question'&&!b.answered).map(b=>b.run));
    const node=$('#wb-transcript');
    node.innerHTML=blocks.length?blocks.map(b=> {
      if(b.kind==='user')return `<div class="wb-message user">${h(b.text)}${b.attachments?.length?'<small> · '+h(b.attachments.join('、'))+'</small>':''}</div>`;
      if(b.kind==='delta')return `<div class="wb-message assistant">${M.markdown(b.text)}</div>`;
      if(b.kind==='thinking')return `<details class="wb-thinking" ${state.expanded.has(b.id)?'open':''} data-tool="${h(b.id)}"><summary>${icon('clock')}思考过程</summary><div>${h(b.text)}</div></details>`;
      if(b.kind==='tool')return tool(b);
      if(b.kind==='question')return question(b);
      if(b.kind==='error')return `<div class="${b.canceled?'wb-thinking':'wb-error-block'}">${h(b.canceled?'任务已停止。':b.text)}</div>`;
      if(b.kind==='task')return `<div class="wb-thinking">${icon('clock')} ${h(b.name)} · ${h(statusText[b.status] || b.status || '运行中')}</div>`;
      if(b.kind==='permission'&&b.status==='waiting'&&!confirming.has(b.run))return `<div class="wb-question"><h3>${h(b.name)} · 等待批准</h3><pre>${h(JSON.stringify(b.input,null,2))}</pre><p>请使用当前任务的确认卡片处理；也可从功能区打开原 CloudCLI 会话。</p></div>`;
      return '';
    }).join(''):empty();
    for(const details of node.querySelectorAll('details[data-tool]'))details.addEventListener('toggle',()=>{if(details.open)state.expanded.add(details.dataset.tool);else state.expanded.delete(details.dataset.tool);});
    if(nearEnd)scroller.scrollTop=scroller.scrollHeight;
    if(state.details==='tools'&&!state.outputBlock)renderTools();
  }
  let inputResizeFrame=0;
  function syncComposerButtons(){
    const hasContent=!!($('#wb-input').value.trim()||state.attachments.length);
    const active=busy();
    $('#wb-send').hidden=active&&!hasContent;
    $('#wb-send').disabled=workspaceRestoring||state.hydrating||state.workflowBusy||state.switching||state.preparingSwitch||state.sending||attachmentInput.busy()||!hasContent;
    $('#wb-send-options').hidden=!canGuide()||nextTurnEffort()||!active||!!state.pendingQuestions?.length||!hasContent;
    $('#wb-send-options').disabled=state.sending||state.switching;
  }
  function scheduleInputResize(){
    if(inputResizeFrame)return;
    inputResizeFrame=requestAnimationFrame(()=>{
      inputResizeFrame=0;
      const input=$('#wb-input');if(!input)return;
      input.style.height='auto';input.style.height=Math.min(190,input.scrollHeight)+'px';
    });
  }
  function renderComposer() {
    syncSubmissionView();
    const location=state.thread || state.location;
    const project=state.projects.find(p=>p.id===location.projectId);
    const locationMarkup=`${icon(location.target==='server'?'desktop':'folder')}<span>${location.target==='server'?'服务器':'本机'}${location.workspace?'<span class="wb-target-name"> · '+h(project?.name||location.projectName||M.basename(location.workspace))+'</span>':''}</span>`;
    const locationButton=$('#wb-location');if(locationButton._locationMarkup!==locationMarkup){locationButton.innerHTML=locationMarkup;locationButton._locationMarkup=locationMarkup;}
    $('#wb-location').title=(location.target==='server'?'云端':'本机')+'项目目录：'+(location.workspace || '未选择目录');
    renderContext();renderQueue();
    $('#wb-run-label').replaceChildren();$('#wb-run-label').parentElement.hidden=true;
    $('#wb-stop').hidden=!busy()&&!state.sending;$('#wb-stop').disabled=!!state.stopping;$('#wb-stop').classList.toggle('is-stopping',!!state.stopping);$('#wb-stop').title=state.stopping?'正在停止…':'停止当前任务，保留待处理消息';$('#wb-stop').setAttribute('aria-label',state.stopping?'正在停止':'停止当前任务');$('#wb-send').title=state.pendingQuestions?.length?'排队发送':busy()?(followupDelivery()==='now'?'引导当前任务':'排队发送'):'发送消息';$('#wb-send').setAttribute('aria-label',$('#wb-send').title);
    syncComposerButtons();
    // Default-account usage is available even when multi-account switching is not installed.
    claudeAccounts?.watchUsage(state.thread,!!state.online&&!state.switching&&!!state.connection.serverId);
    if(!state.thread&&state.capabilities.permission_modes?.length&&!state.capabilities.permission_modes.includes(state.permission))state.permission=state.capabilities.default_permission||state.capabilities.permission_modes[0];
    C?.render(state);window.PokeCodeServers?.renderQuota();
    const trigger=$('#wb-model-trigger'),locked=state.sending||state.switching||!!state.pendingQuestions?.length;
    const effortOnly=busy()&&EXECUTOR==='claude'&&!!state.catalog.find(m=>m.id===state.model)?.supported_effort_levels?.length;
    trigger.disabled=locked||(busy()&&!effortOnly);
    trigger.dataset.effortOnly=String(effortOnly);
    if(effortOnly)trigger.title='调整下一条消息的思考强度';
    $('#wb-permission').disabled=locked||busy();
    $('#wb-model').disabled=busy();attachmentInput.render();
  }
  function renderContext(){
    const c=state.context,r=c?.runtime,usage=c?.state==='available'&&Number.isFinite(c.used)&&c.used>=0;
    const measured=r?.source==='claude-sdk.context-summary'&&typeof r.autoCompact==='boolean'&&Number.isSafeInteger(r.window)&&r.window>0;
    const acp=EXECUTOR==='antigravity'&&c?.source==='antigravity-acp'&&Number.isSafeInteger(c.limit)&&c.limit>0;
    const total=acp?c.limit:measured?(r.autoCompact?r.threshold:r.window):null;
    const known=usage&&Number.isSafeInteger(total)&&total>0&&(acp||total<=r.window);
    const percentage=known?c.used/total*100:0,used=Math.max(0,Math.min(100,percentage)),percent=Math.round(percentage),remaining=Math.max(0,100-percent);
    const limit=Number.isFinite(c?.total)&&c.total>0?`模型上限 ${M.count(c.total)}`:'';
    const live=r?.live&&state.online&&state.cliProcess?.state==='available'&&state.cliProcess.thread===state.thread?.id&&state.cliProcess.server===state.connection.serverId;
    $('#wb-context-progress').setAttribute('stroke-dasharray',used+' 100');
    const detail=known?(acp?'Antigravity 原生上下文':r.autoCompact?`压缩窗口 ${M.count(r.window)} · 预留 ${M.count(r.window-total)}`:'自动压缩已关闭'):'';
    $('#wb-context').setAttribute('aria-label',known?`上下文 ${percent}% 已用，剩余 ${remaining}%，已用 ${M.count(c.used)}，共 ${M.count(total)}；${detail}；${limit}${live?'':'；上次执行实测'}`:usage?`上下文已用 ${M.count(c.used)}，实际压缩阈值待 CLI 回报；${limit}`:'上下文数据待更新');
    const tooltip=$('#wb-context-tooltip'),markup=known?`<span>上下文窗口：</span><strong>${percent}% 已用（剩余 ${remaining}%）</strong><span>已用 ${M.count(c.used)} 标记，共 ${M.count(total)}</span>`:usage?`<span>上下文窗口：</span><strong>已用 ${M.count(c.used)} 标记</strong><span>实际可用容量待 CLI 回报</span>`:'<span>上下文窗口：</span><strong>数据待更新</strong><span>等待 CLI 回报实际使用情况</span>';
    if(tooltip._contextMarkup!==markup){tooltip.innerHTML=markup;tooltip._contextMarkup=markup;}
  }
  function render() { renderHeader();renderThreads();renderTranscript();renderComposer();error(state.error); }
  function setModels(catalog) {
    const data=Array.isArray(catalog?.data)?catalog.data:Array.isArray(catalog)?catalog:[];
    state.catalog=data.filter(x=>typeof x.id==='string'&&!x.id.includes('classifier'));
    const selected=state.catalog.find(x=>x.id===state.model||x.native_model===state.model||x.aliases?.includes(state.model));
    state.model=selected?.id || (!state.thread?((EXECUTOR==='antigravity'?state.catalog.find(x=>x.id===state.capabilities.default_model)?.id:null)||state.catalog.find(x=>x.native_model?.startsWith('claude-opus-')||x.id==='claude-opus-5-5')?.id || state.catalog[0]?.id || ''):'');
    $('#wb-model').innerHTML=state.catalog.length?state.catalog.map(x=>`<option value="${h(x.id)}">${h(x.display_name || x.name || x.id)}</option>`).join(''):'<option value="">模型</option>';
    $('#wb-model').value=state.model;
  }
  function effortKey(id){
    const scope=historyScope();
    return id&&scope&&EXECUTOR==='claude'?'safecode.pending-effort.'+scope+':'+id:null;
  }
  function rememberEffort(){
    const key=effortKey(state.thread?.id);
    if(key)try{localStorage.setItem(key,JSON.stringify({model:state.model,effort:state.effort}));}catch{}
  }
  function threadEffort(thread){
    const key=effortKey(thread.id);
    if(key)try{
      const choice=JSON.parse(localStorage.getItem(key)||'null');
      if(choice&&choice.model===thread.model&&(choice.effort==='default'||
        state.catalog.find(m=>m.id===choice.model)?.supported_effort_levels?.includes(choice.effort)))return choice.effort;
    }catch{}
    return thread.effort||'default';
  }
  function modelChoiceKey(){return 'safecode.model-choice.'+(state.connection.serverId||'legacy')+'.'+state.modelScope;}
  function saveModelChoice(){if(state.modelScope)try{localStorage.setItem(modelChoiceKey(),JSON.stringify({model:state.model,effort:state.effort}));}catch{}}
  async function loadSavedModels(epoch,revision){
    if(state.modelsUpdating)return;
    try{
      const snapshot=await api('cachedModels');if(epoch!==state.contextEpoch||revision!==state.modelRevision||state.switching||state.modelsUpdating)return;
      const scope=typeof snapshot.scope==='string'?snapshot.scope:'';
      if(scope!==state.modelScope){state.modelScope=scope;state.catalog=[];state.modelSource='';state.modelSavedAt=0;state.modelsFeedback='';if(!state.thread)state.model='';state.capabilities={permission_modes:[],cli_version:''};}
      const rows=snapshot.catalog?.data;if(!Array.isArray(rows)||!rows.length){setModels(state.catalog);return;}
      if(!state.thread&&!state.model)try{const choice=JSON.parse(localStorage.getItem(modelChoiceKey())||'null');if(choice){state.model=choice.model||'';state.effort=choice.effort||'default';}}catch{}
      setModels(snapshot.catalog);state.modelSource=snapshot.source||'cache';state.modelSavedAt=Number.isFinite(snapshot.savedAt)?snapshot.savedAt:0;
      if(!state.online&&snapshot.capabilities)state.capabilities=snapshot.capabilities;
      const selected=state.catalog.find(m=>m.id===state.model);if(!state.thread&&state.effort!=='default'&&!selected?.supported_effort_levels?.includes(state.effort))state.effort='default';
      renderComposer();
    }catch{ /* Older clients can still display a catalog after connecting. */ }
  }
  async function updateModels(){
    if(state.modelsUpdating||state.switching)return;if(state.sending||busy()||state.pendingQuestions?.length){toast('请等待当前任务结束后再更新模型列表。');return;}const epoch=state.contextEpoch;
    state.modelsUpdating=true;state.modelRevision++;state.modelsError=false;state.modelsFeedback='正在获取最新模型…';renderPage();
    try{
      const connection=await api('connection');if(epoch!==state.contextEpoch)return;state.connection=connection;
      if(!connection.apiConfigured)throw Error('请先在账号与连接中配置模型服务，再更新模型。');
      const data=await api('state',{refreshModels:true});if(epoch!==state.contextEpoch||state.switching)return;
      if(!Array.isArray(data.catalog?.data)||!data.catalog.data.length)throw Error('没有获取到可用模型，已保留原有列表。');
      state.modelRevision++;setModels(data.catalog);state.capabilities=data.capabilities||state.capabilities;state.modelSource='server';state.modelSavedAt=Date.now();saveModelChoice();
      state.modelsFeedback=`已更新 ${state.catalog.length} 个模型。`;
    }catch(e){if(epoch===state.contextEpoch){state.modelsError=true;state.modelsFeedback='更新失败：'+e.message+' 已保存的列表仍可使用。';}}
    finally{state.modelsUpdating=false;if(epoch===state.contextEpoch){renderComposer();if(state.view==='settings')renderPage();}}
  }
  function refresh(afterPending=false) {
    if(state.refreshing&&state.refreshContext===state.contextEpoch)return afterPending?state.refreshing.then(()=>refresh()):state.refreshing;
    const refreshContext=state.contextEpoch;state.refreshContext=refreshContext;
    state.refreshing=(async()=>{
    const revision=state.metadataRevision,contextEpoch=state.contextEpoch,modelRevision=state.modelRevision;
    try {
      const connection=await api('connection');if(contextEpoch!==state.contextEpoch||state.switching)return;state.connection=connection;
      state.loading=!!connection.connecting;renderHeader();if(!state.events.length)renderTranscript();
      await loadSavedModels(contextEpoch,modelRevision);if(contextEpoch!==state.contextEpoch||state.switching)return;
      if(connection.parallel&&(connection.connecting||!connection.connected||!connection.apiRunning)){
        state.online=false;state.loading=!!connection.connecting;error('');renderHeader();renderThreads();renderComposer();if(!state.events.length)renderTranscript();if(state.view!=='chat')renderPage();return;
      }
      const data=await api('state');
      // Startup state waits for SSH authentication, while the earlier cache read may
      // still have used the pre-connection account. Rebind to the ready identity.
      if(connection.connecting||!state.modelScope){
        const ready=await api('connection');
        if(contextEpoch!==state.contextEpoch||state.switching)return;
        state.connection=ready;
        await loadSavedModels(contextEpoch,modelRevision);
      }
      if(contextEpoch!==state.contextEpoch||state.switching)return;
      const reconnecting=!state.online&&!!state.thread&&!state.thread.local;
      state.executorStatus=data.executorStatus;
      state.online=true;if(data.capabilities?.claude_accounts)claudeAccounts?.scopeChanged();state.device=data.device;state.subscription=data.subscription;if(revision===state.metadataRevision){state.projects=data.projects||[];state.threads=mergeLocalThreads(data.threads||[]);}if(modelRevision===state.modelRevision)state.capabilities=data.capabilities || state.capabilities;if(modelRevision===state.modelRevision&&!state.modelsUpdating&&(!state.catalog.length||state.modelSource!=='cache')){setModels(data.catalog);state.modelSource='server';}error('');
      if(data.nativeHistory?.state==='stale'&&state.nativeHistoryMessage!==data.nativeHistory.message){state.nativeHistoryMessage=data.nativeHistory.message;toast(data.nativeHistory.message);}
      state.nativeHistoryRevision=data.nativeHistory?.revision||state.nativeHistoryRevision;
      clientFeatures?.apply();
      await restoreWorkspace();if(contextEpoch!==state.contextEpoch||state.switching)return;
      state.metadataLoadedEpoch=contextEpoch;
      if(reconnecting&&!state.polling)void poll();
    } catch(e) { if(contextEpoch!==state.contextEpoch||state.switching)return;state.online=false; if(state.thread||window.pokeCodeRpc)error(e.message,true); }
    state.loading=false;state.connection.connecting=false;renderHeader();renderThreads();renderComposer();if(!state.events.length)renderTranscript();if(state.view!=='chat')renderPage();
    })().finally(()=>{if(state.refreshContext===refreshContext)state.refreshing=false;});
    return state.refreshing;
  }
  function historyScope(){return state.connection.serverId&&state.modelScope?JSON.stringify([state.connection.serverId,state.modelScope]):null;}
  function historyKey(id){return (historyScope()||state.connection.serverId||'')+':'+id;}
  const historySync=window.PokeCodeSync.create({state,rpc,historyScope,historyKey,queue:queueController,
    readingPositions,rememberReading,$});
  const {cacheHistory,historySnapshot,readHistoryPage,syncInactiveHistory,warmInactiveHistory}=historySync;
  function restoreSnapshot(snapshot){
    if(!snapshot)return;
    state.historyEpoch=snapshot.historyEpoch||null;
    state.thread={...snapshot.thread};state.events=snapshot.events.slice();state.cursor=snapshot.cursor;state.run=snapshot.run;state.context=snapshot.context;state.runMetadata={...snapshot.metadata};state.queue=snapshot.queue||[];state.queuePaused=!!snapshot.queuePaused;state.queueReason=snapshot.queueReason||'';state.pendingQuestions=snapshot.pendingQuestions||null;
  }
  async function openThread(id) {
    const flags=threadFlags();
    if(flags.unread.delete(id)){storeFlags(flags);state.unread.delete(id);renderThreads();}
    if(pendingThread===id)return;
    if(state.thread?.id===id){if(pendingThread){state.epoch++;pendingThread=null;state.historyCacheRead=false;void poll();}navigate('chat');return;}
    void workspaceSession?.save();cacheHistory();saveDraft();const epoch=++state.epoch,key=historyKey(id),scope=historyScope();
    state.cliProcess=null;renderCliProcess();
    pendingThread=id;state.historyCacheRead=true;let cached=historySync.get(key);
    const coldOpen=!cached||workspaceRestoring;
    // Commit the selection before disk/network work. Never leave the previous
    // conversation under the newly selected title while IndexedDB is loading.
    state.thread=state.threads.find(t=>t.id===id)||{id,title:'',target:'local'};
    state.historyEpoch=null;state.events=[];state.cursor=0;state.run=null;state.context=null;state.runMetadata={};state.runMetaKey='';
    state.queue=[];state.queuePaused=false;state.pendingQuestions=null;state.awaitingReply=null;state.hydrating=true;state.restoredContent=false;
    pendingReading=readingPositions.get(id)||cached?.reading||{following:true};
    if(pendingReading.following!==false)pendingReading={following:true,limit:100};
    loadDraft(id);output?.reset();navigate('chat');renderThreads();renderComposer();renderTranscript({replay:true});
    const detail=state.thread.local?Promise.resolve({thread:state.thread}):api('thread',{thread:id}).then(thread=>({thread}),error=>({error}));
    // Let selection feedback paint before parsing/projecting a large transcript.
    await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
    if(epoch!==state.epoch)return;
    if(!cached&&scope){try{cached=await window.PokeCodeHistoryCache?.read(scope,id);}catch{cached=null;}if(epoch!==state.epoch)return;cached=historySync.get(key)||cached;if(cached)historySync.remember(key,cached);}
    const listed=state.threads.find(t=>t.id===id);
    if(cached?.thread.local&&listed&&!listed.local)cached={...cached,thread:{...listed}};
    const known=listed||cached?.thread||{id,title:'',target:'local'};
    if(cached)confirmSubmission(key,cached);{const pendingIssue=state.unconfirmed.get(id);error(outbox(id)?.error||pendingIssue?.error||'',false,pendingIssue?.receiptState==='uncertain'?{uncertain:true,threadId:id}:null);}
    pendingThread=null;
    pendingReading=readingPositions.get(id)||cached?.reading||{following:true};
    if(pendingReading.following!==false)pendingReading={following:true,limit:100};
    state.thread=known;state.events=[];state.cursor=0;state.run=null;state.context=null;state.runMetadata={};state.runMetaKey='';state.unread.delete(id);state.expanded.clear();state.model=known.model||state.model;
    state.queue=[];state.queuePaused=false;state.pendingQuestions=null;state.answering.clear();state.hydrating=true;state.restoredContent=!!cached;state.hydrationDirty=false;state.awaitingReply=null;
    restoreSnapshot(cached);
    // A disk snapshot can be hours behind. Reuse its cursor immediately but
    // publish the transcript only after all missing pages have arrived.
    state.thread=known;
    const verify=!!cached&&!known.local&&state.online&&(coldOpen||cached.complete===false||
      Number(listed?.updated)>Number(cached.thread.updated));
    if(verify){
      state.restoredContent=false;
      const loading=$('#wb-transcript .wb-history-loading');
      if(loading)loading.textContent='正在同步最新消息…';
    }
    state.effort=threadEffort(known);state.permission=known.permission||(EXECUTOR==='antigravity'?'default':'bypassPermissions');state.location={projectId:known.projectId||null,target:known.target,workspace:known.workspace};loadDraft(id);navigate('chat');renderHeader();renderThreads();renderComposer();if(!verify)renderTranscript({replay:true,reading:pendingReading});
    warmInactiveHistory('switch');
    if(known.local){state.hydrating=false;state.historyCacheRead=false;renderComposer();renderTranscript({replay:true,reading:pendingReading});pendingReading=null;return;}
    try {
      if(epoch!==state.epoch)return;state.historyCacheRead=false;
      await Promise.all([detail.then(result=>{if(epoch!==state.epoch)return;if(result.error)throw result.error;state.thread=result.thread;state.model=result.thread.model;state.effort=threadEffort(result.thread);renderHeader();renderComposer();}),poll()]);
    }catch(e){if(epoch===state.epoch){
      state.historyCacheRead=false;
      if(state.hydrating&&!state.restoredContent&&state.events.length){
        state.restoredContent=true;renderTranscript({replay:true,reading:pendingReading});
      }
      error(e.message);renderComposer();
    }}
  }
  async function poll() {
    if(!state.thread||state.thread.local||document.hidden||state.switching||state.historyCacheRead)return;
    // Connection refresh owns recovery. Keep the cached transcript while the native
    // transport is unavailable instead of failing the same history request repeatedly.
    if(state.connection.parallel&&(state.connection.connecting||!state.connection.connected||!state.connection.apiRunning))return;
    if(state.polling&&state.pollingEpoch===state.epoch){state.pollAgain=true;return;}
    state.polling=true;const id=state.thread.id,epoch=state.epoch;state.pollingEpoch=epoch;
    try {
      const cached=historySync.get(historyKey(id)),base=cached?.cursor===state.cursor?cached:historySnapshot();
      const data=await readHistoryPage(id,state.cursor,state.hydrating,base);if(epoch!==state.epoch)return;
      state.nativeActiveThread=data.nativeActive?id:null;
      state.cliProcess={...(data.cliProcess||{}),thread:id,server:state.connection.serverId};
      const recovered=!state.online||state.networkError;
      if(state.networkError)error('');
      state.online=true;
      if(recovered)renderHeader();else renderCliProcess();
      const changed=(data.events || []).length;
      if(state.view==='chat'&&!document.hidden){
        const latest=data.events?.findLast(e=>e.proactive);
        if(latest){seenReply(id,latest.seq);if(state.unread.delete(id))renderThreads();}
      }
      const prevRunKey=state.run?state.run.id+':'+state.run.status:'',prevPendingKey=JSON.stringify(state.pendingQuestions||null)+'|'+(state.queue||[]).map(q=>q.id).join(',')+state.queuePaused;
      if(data.reset){const reading=output?.readingPosition();state.events=[];state.runMetadata={};state.hydrating=true;state.restoredContent=false;pendingReading=reading;}
      if(data.historyEpoch)state.historyEpoch=data.historyEpoch;
      state.events.push(...(data.events || []));state.cursor=data.cursor;state.run=data.run;if(state.awaitingReply&&state.run?.id===state.awaitingReply.run&&['completed','failed','canceled','interrupted','waiting'].includes(state.run.status))state.awaitingReply=null;state.context=data.context;if(data.subscription!==undefined)state.subscription=data.subscription;
      const metaKey=JSON.stringify(data.runs||{}),metaChanged=state.runMetaKey!==metaKey;state.runMetaKey=metaKey;
      Object.assign(state.runMetadata,data.runs||{});if(data.hasMore)state.pollAgain=true;
      state.queue=data.queue||[];state.queuePaused=!!data.queuePaused;state.queueReason=data.queueReason||'';state.pendingQuestions=data.pendingQuestions??null;
      confirmSubmission(historyKey(id),data);syncSubmissionView();
      if(['failed','canceled','interrupted'].includes(state.run?.status))state.answering.clear();
      const runKey=state.run?state.run.id+':'+state.run.status:'',pendingKey=JSON.stringify(state.pendingQuestions||null)+'|'+(state.queue||[]).map(q=>q.id).join(',')+state.queuePaused;
      const terminalTail=settledHistoryStatus(state.run?.status)&&!state.events.findLast(e=>e.run===state.run.id&&['completed','failed'].includes(e.kind));
      if(terminalTail&&(state.hydrating||prevRunKey!==runKey))state.terminalRefreshUntil=Date.now()+3000;
      else if(!terminalTail)state.terminalRefreshUntil=0;
      if(changed||metaChanged||state.hydrating||prevRunKey!==runKey||prevPendingKey!==pendingKey||state.finishedPageEpoch===epoch) {
        const replay=!!state.hydrating;
        if(changed||metaChanged||prevRunKey!==runKey||prevPendingKey!==pendingKey)state.hydrationDirty=true;
        if(!data.hasMore)state.hydrating=false;
        if(!state.hydrating){if(!replay||state.hydrationDirty||!state.restoredContent)renderTranscript({replay,reading:replay?pendingReading:null});pendingReading=null;state.restoredContent=false;state.hydrationDirty=false;}
        const finished=data.events.some(e=>e.kind==='completed'||e.kind==='failed');
        if(finished)state.finishedPageEpoch=epoch;
        if(!data.hasMore&&state.finishedPageEpoch===epoch){
          state.finishedPageEpoch=null;
          void refresh();
        }
        if(!state.hydrating&&(replay||finished||historySync.saveDue(historyKey(id))))cacheHistory();
      }
      const unresolved=state.unconfirmed.get(id);
      if(unresolved?.receiptState==='uncertain'&&!receiptChecks.has(id)&&Date.now()-(unresolved.lastReceiptCheck||0)>=4000){
        unresolved.lastReceiptCheck=Date.now();
        void verifyUnconfirmedReceipt(id,{silent:true});
      }
      renderComposer();
    }catch(e){if(epoch===state.epoch){
      state.online=false;renderHeader();
      if(state.hydrating&&!state.restoredContent&&state.events.length){
        state.restoredContent=true;renderTranscript({replay:true,reading:pendingReading});
      }
      const note=state.hydrating&&state.events.length?'当前显示尚未同步完成的记录。':'';
      error(note+'连接暂不可用：'+e.message+'。恢复后继续读取原任务，不会自动重发。',true);
    }}
    finally{if(state.pollingEpoch===epoch){state.polling=false;state.lastPoll=Date.now();if(state.pollAgain){state.pollAgain=false;queueMicrotask(()=>void poll());}}}
  }
  function nextTurnEffort(){
    const run=state.run?.id;
    return EXECUTOR==='claude'&&busy()&&run&&state.nextEffortRun===run&&state.nextEffortThread===state.thread?.id;
  }
  function followupDelivery(reverse=false){
    if(!canGuide()||nextTurnEffort())return 'queue';
    const preference=clientFeatures?.effective().followup??(EXECUTOR==='claude'?'steer':'queue');
    const selected=preference==='steer'?'now':'queue';
    return reverse?(selected==='now'?'queue':'now'):selected;
  }
  async function send(answer,delivery) {
    syncSubmissionView();
    if(workspaceRestoring||state.hydrating||state.sending||state.switching||state.preparingSwitch)return;
    const text=answer?'':$('#wb-input').value.trim();if(!text&&!answer&&!state.attachments.length)return;
    if(!answer&&slash?.submit())return;
    if(!answer&&attachmentInput.busy()){toast('附件正在添加，请稍候。');return;}
    if(!state.thread&&state.location.target==='server'&&!state.location.workspace){error('请先选择云端项目目录。');return;}
    if(!state.model){error('请先连接工作空间并选择模型。');return;}
    if(!state.connection.serverId||!historyScope()){error('工作空间仍在准备，请连接完成后发送。');return;}
    saveDraft();
    if(delivery===undefined)delivery=!answer&&busy()&&!state.pendingQuestions?.length&&state.capabilities.interrupt_queue?followupDelivery():'queue';
    if(!answer&&nextTurnEffort())delivery='queue';
    const interruptRun=delivery==='now'?state.run?.id:null;if(delivery==='now'&&(!canGuide()||state.pendingQuestions?.length)){toast('请先处理当前确认，或使用加入队列。');return;}
    const originalText=answer?'':$('#wb-input').value,attachments=answer?[]:state.attachments.slice();
    const welcome=!answer&&!!$('#wb-transcript').querySelector('.wb-welcome'),composer=$('#wb-composer-wrap'),oldTop=welcome?composer.getBoundingClientRect().top:0;
    const queued=!answer&&(busy()||!!state.pendingQuestions?.length||!!state.queue.length||[...(outbox()?.receipts.values()||[])].some(receipt=>receipt.queued));
    const options={model:state.model,effort:state.effort,permission:state.permission};const claudeAccount=state.capabilities.claude_accounts?claudeAccounts.selected(state.thread):undefined;
    if(!state.thread){
      const thread={id:state.creationId||crypto.randomUUID(),title:text.slice(0,50)||'新聊天',...state.location,...options,local:true};
      state.thread=thread;state.creationId=null;state.events=[];state.cursor=0;state.run=null;state.context=null;state.runMetadata={};state.epoch++;state.lastPoll=0;state.drafts.delete('new');
      state.metadataRevision++;state.threads=[thread,...state.threads.filter(t=>t.id!==thread.id)];
    }
    const thread={...state.thread},box=outbox(thread.id,true),key=box.key,serverId=state.connection.serverId,scope=historyScope();
    const request=(action,args)=>rpc('workbench.'+action,{...args,_executor:EXECUTOR,_server:serverId});
    const previous=state.unconfirmed.get(thread.id),run=crypto.randomUUID();
    const body={thread:thread.id,model:options.model,text,effort:options.effort,permission:options.permission,attachments:attachments.map(a=>a.attachment),...(claudeAccount?{claudeAccount}:{}),...(answer?{answer:structuredClone(answer)}:{})};
    const pendingEffortKey=effortKey(thread.id);
    const entry={key,serverId,scope,thread,run,body,originalText,text,attachments,answer,queued,optimistic:!answer&&!queued,
      creating:!!thread.local,confirmed:false,drafts:state.drafts,uncertain:state.unconfirmed,at:Date.now()};
    entry.record={run,text:originalText,attachments,thread,needsCreate:entry.creating};
    box.pending=entry;box.error='';box.errorRun=null;submissionRequests.add(entry);
    if(answer)box.answers.add(answer.id);
    if(entry.optimistic)box.echo={id:'user-'+run,run,kind:'user',optimistic:true,text,at:entry.at,resources:window.PokeCodeOutputModel.resources(attachments.map(a=>a.attachment))};
    entry.uncertain.set(thread.id,entry.record);
    if(!answer){$('#wb-input').value='';$('#wb-input').style.height='auto';state.attachments=[];state.loadedSubmissionDraft=null;entry.drafts.delete(thread.id);}
    error('');renderHeader();renderThreads();renderComposer();renderTranscript();cacheHistory();void workspaceSession?.save();
    if(welcome&&!reducedMotion.matches){const dy=oldTop-composer.getBoundingClientRect().top;if(Math.abs(dy)>1)composer.animate([{transform:`translateY(${dy}px)`},{transform:'translateY(0)'}],{duration:200,easing:'cubic-bezier(.2,.8,.2,1)'});}
    try{
      // Hash the frozen message while a new conversation is being created.
      const digest=crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(body)));
      const create=entry.creating?request('create',{id:thread.id,title:thread.title,target:thread.target,workspace:thread.workspace,projectId:thread.projectId,model:options.model}).then(created=>{
        entry.thread={...created};entry.creating=false;entry.record.thread=entry.thread;entry.record.needsCreate=false;
        if(state.connection.serverId===serverId){
          state.metadataRevision++;
          state.threads=[created,...state.threads.filter(t=>t.id!==created.id)];
          if(created.projectId&&!state.projects.some(p=>p.id===created.projectId))state.projects.push({id:created.projectId,name:created.projectName||M.basename(created.workspace),target:created.target,workspace:created.workspace});
          if(submissionVisible(entry))state.thread=created;
          renderHeader();renderThreads();
        }
        const cached=historySync.get(key);if(cached)cached.thread={...created};
        void workspaceSession?.save();
      }):Promise.resolve();
      const [hash]=await Promise.all([digest,create]);
      const signature=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
      entry.run=previous?.signature===signature?previous.run:run;entry.record.run=entry.run;entry.record.signature=signature;body.requestId=entry.run;if(delivery==='now'){body.delivery='now';body.interruptRun=interruptRun;}
      if(box.echo?.run===run){box.echo.run=entry.run;box.echo.id='user-'+entry.run;}
      if(entry.run!==run&&submissionVisible(entry))renderTranscript();
      void workspaceSession?.save();
      if(entry.cancelRequested)throw Object.assign(Error('已取消发送'),{canceled:true});
      entry.posted=true;const receipt=await request('turn',body);
      if(pendingEffortKey&&!answer)try{
        const choice=JSON.parse(localStorage.getItem(pendingEffortKey)||'null');
        if(choice?.model===options.model&&choice.effort===options.effort)localStorage.removeItem(pendingEffortKey);
      }catch{}
      if(!answer&&typeof receipt.queued==='boolean'){
        entry.queued=receipt.queued;
        if(!receipt.queued){
          box.echo={id:'user-'+entry.run,run:entry.run,kind:'user',optimistic:true,text,at:entry.at,resources:window.PokeCodeOutputModel.resources(attachments.map(a=>a.attachment))};
          if(submissionVisible(entry)){
            state.run={id:receipt.run||entry.run,status:receipt.status||'pending'};
            state.queue=state.queue.filter(item=>item.id!==entry.run);
          }
        }
      }
      if(claudeAccount&&submissionVisible(entry))state.thread.claudeAccount=claudeAccount;
      if(!entry.confirmed&&!entry.cancelRequested)box.receipts.set(entry.run,{run:receipt.run||entry.run,at:entry.at,text,attachments,queued:entry.queued,...options});
      if(entry.uncertain.get(thread.id)===entry.record)entry.uncertain.delete(thread.id);
      if(!box.errorRun||box.errorRun===entry.run){box.error='';box.errorRun=null;}
    }catch(failure){
      if(!entry.confirmed){
        const canceled=entry.cancelRequested||failure.canceled;
        const receiptState=canceled?'canceled':classifySendFailure(failure.message,entry.posted);
        entry.record.receiptState=receiptState;
        const displayMessage=canceled?'':receiptState==='uncertain'
          ?(String(failure.message||'').includes('核对回执')?failure.message:`发送结果待确认（${failure.message}）。请先核对回执，避免重复执行。`)
          :failure.message;
        if(canceled){box.error='';if(entry.uncertain.get(thread.id)===entry.record)entry.uncertain.delete(thread.id);}
        else box.error=displayMessage;
        box.errorRun=entry.run;entry.record.error=displayMessage;
        if(box.echo?.run===entry.run)box.echo=null;
        if(answer)box.answers.delete(answer.id);
        if(!answer&&!entry.drafts.has(thread.id))entry.drafts.set(thread.id,{text:originalText,attachments,unconfirmedRun:entry.run});
        if(submissionVisible(entry)){
          if(receiptState!=='uncertain'&&!answer&&!$('#wb-input').value&&!state.attachments.length)loadDraft(thread.id);
          error(displayMessage,false,receiptState==='uncertain'?{uncertain:true,threadId:thread.id}:null);
        }
      }
    }finally{
      if(box.pending===entry)box.pending=null;submissionRequests.delete(entry);
      const cached=historySync.get(key);if(cached){cached.thread={...entry.thread};overlayReceipts(cached,box);}
      if(state.connection.serverId===serverId)renderThreads();
      if(submissionVisible(entry)){
        renderHeader();renderComposer();renderTranscript();cacheHistory();saveDraft();
        // Receipt confirmation releases the composer; event synchronization continues separately.
        if(!entry.creating)void poll();
      }else if(!entry.creating&&scope===historyScope())void syncInactiveHistory(key);
      void workspaceSession?.save();
    }
  }

  async function stop(){
    const box=outbox(),entry=box?.pending&&!box.pending.confirmed&&!['queued','running'].includes(state.run?.status)?box.pending:null;
    const id=state.thread?.id,run=entry?.run||state.run?.id;if(!id||!run)return;
    const key=historyKey(id),serverId=state.connection.serverId;
    if(stopRequests.get(key)?.run===run)return;
    if(entry){
      entry.cancelRequested=true;box.echo=null;
      if(!entry.answer&&!state.drafts.has(id))state.drafts.set(id,{text:entry.originalText,attachments:entry.attachments,unconfirmedRun:run});
      if(!entry.answer&&!$('#wb-input').value&&!state.attachments.length)loadDraft(id);
      if(!entry.posted){renderComposer();renderTranscript();return;}
    }
    const control={run,at:Date.now()};stopRequests.set(key,control);renderComposer();renderTranscript();
    try{
      const result=await rpc('workbench.stop',{thread:id,run,_server:serverId});
      if(result.pendingCanceled||result.stopping===false){
        if(stopRequests.get(key)===control)stopRequests.delete(key);
        if(entry&&entry.uncertain.get(id)===entry.record)entry.uncertain.delete(id);
        if(state.thread?.id===id&&state.connection.serverId===serverId&&state.run?.id===run&&result.pendingCanceled)state.run=null;
      }
      if(state.thread?.id===id&&state.connection.serverId===serverId){renderComposer();renderTranscript();void poll();}
    }catch(e){if(stopRequests.get(key)===control)stopRequests.delete(key);if(state.thread?.id===id&&state.connection.serverId===serverId){error('停止未确认：'+e.message);renderComposer();renderTranscript();}}
  }

  let detailsTimer,detailsWanted=false,detailsAutoHidden=false,detailsCompactPinned=false,sidebarChoice=null,layoutFrame,resizeTimer;
  let sidebarWidth=null;
  try{const stored=Number(localStorage.getItem('safecode.sidebar-width'));if(Number.isFinite(stored)&&stored>=180&&stored<=360)sidebarWidth=stored;}catch{}
  function sidebarLimit(){return Math.max(180,Math.min(360,innerWidth-(shell.classList.contains('has-details')&&!shell.classList.contains('details-expanded')?(innerWidth<1200?581:781):320)));}
  function preferredSidebarWidth(){return Math.min(sidebarLimit(),sidebarWidth??(innerWidth<1200?225:250));}
  function saveSidebarWidth(){try{if(sidebarWidth===null)localStorage.removeItem('safecode.sidebar-width');else localStorage.setItem('safecode.sidebar-width',String(sidebarWidth));}catch{}}
  const layoutMotions=new Map();let layoutMotionRevision=0;
  const sidebarMotion={duration:360,easing:'cubic-bezier(.25,.1,.25,1)'};
  function clearLayoutMotion(){
    ++layoutMotionRevision;for(const motion of layoutMotions.values())motion.cancel();layoutMotions.clear();
    shell.classList.remove('wb-layout-moving');
    for(const key of ['position','right','top','bottom','width'])$('#wb-details').style.removeProperty(key);
  }
  function animateWorkspace(change,{duration=240,easing='cubic-bezier(.22,1,.36,1)'}={}){
    const panel=$('#wb-details'),main=$('.wb-main'),sidebar=$('.wb-sidebar');
    const targets=[sidebar,main,panel],before=targets.map(node=>node.getBoundingClientRect());
    const panelMoving=layoutMotions.has(panel);
    const wasOpen=shell.classList.contains('has-details'),wasExpanded=shell.classList.contains('details-expanded');
    clearLayoutMotion();const revision=layoutMotionRevision;
    change();
    clearTimeout(detailsTimer);
    if(reducedMotion.matches){if(!shell.classList.contains('has-details'))panel.hidden=true;return;}
    const open=shell.classList.contains('has-details'),expanded=shell.classList.contains('details-expanded');
    if(!open&&wasOpen){panel.hidden=false;Object.assign(panel.style,{position:'absolute',right:'0',top:'0',bottom:'0',width:before[2].width+'px'});}
    const after=targets.map(node=>node.getBoundingClientRect());
    shell.classList.add('wb-layout-moving');
    const pending=[];
    targets.forEach((node,index)=>{
      const from=before[index],to=after[index];if(!to.width||node===main&&expanded||node===panel&&!open&&!wasOpen)return;
      let x=from.left-to.left,clip=Math.max(0,to.width-from.width);
      if(node===panel&&!wasOpen&&!panelMoving){x=to.width;clip=0;}
      if(node===main&&wasExpanded){x=-24;clip=0;}
      const end=node===panel&&!open?to.width:0;
      if(Math.abs(x-end)<.5&&clip<.5)return;
      const motion=node.animate([{transform:`translateX(${x}px)`,clipPath:`inset(0 ${clip}px 0 0)`},{transform:`translateX(${end}px)`,clipPath:'inset(0 0 0 0)'}],{duration,easing,fill:'both'});
      layoutMotions.set(node,motion);pending.push(motion.finished.catch(()=>{}));
    });
    Promise.all(pending).then(()=>{if(revision!==layoutMotionRevision)return;clearLayoutMotion();if(!open)panel.hidden=true;});
  }
  function expandDetails(expanded){
    shell.classList.toggle('details-expanded',expanded);shell.querySelector('.wb-main').inert=expanded;
    const label=expanded?'恢复面板宽度':'放大右侧面板';
    $('#wb-expand-details').setAttribute('aria-expanded',String(expanded));$('#wb-expand-details').setAttribute('aria-label',label);$('#wb-expand-details').title=label;
  }
  let sidebarPeeking=false,sidebarPeekOpenTimer,sidebarPeekCloseTimer;
  const peekSidebar=$('.wb-sidebar'),homeShortcut=$('#wb-home-shortcut');
  const hoverSidebar=document.createElement('aside');hoverSidebar.className='wb-hover-sidebar';hoverSidebar.hidden=true;hoverSidebar.setAttribute('aria-label','会话快捷导航');
  hoverSidebar.innerHTML=`<div class="wb-hover-heading"><strong>${EXECUTOR_NAME}</strong><button type="button" class="wb-icon" data-pin-sidebar aria-label="固定展开侧栏" title="固定展开侧栏">${icon('panel')}</button></div><button class="wb-nav" data-view="chat">${icon('plus')}<span>新聊天</span></button><button class="wb-nav" data-view="desktops">${icon('desktop')}<span>服务器</span></button>`;
  shell.append(hoverSidebar);
  const hoverNodes=[$('.wb-project-title'),$('#wb-search'),$('#wb-projects')];
  hoverSidebar.querySelector('[data-pin-sidebar]').onclick=()=>animateWorkspace(()=>{closeSidebarPeek();sidebarChoice=false;fitWorkspace();workspaceSession?.schedule();},sidebarMotion);
  function closeSidebarPeek(){
    clearTimeout(sidebarPeekOpenTimer);clearTimeout(sidebarPeekCloseTimer);
    if(!sidebarPeeking)return;sidebarPeeking=false;hoverSidebar.hidden=true;for(const node of hoverNodes)peekSidebar.insertBefore(node,$('.wb-account-bar'));shell.classList.remove('sidebar-peeking');fitWorkspace();
  }
  function openSidebarPeek(){
    if(!shell.classList.contains('sidebar-collapsed')||modal.open)return;
    sidebarPeeking=true;for(const node of hoverNodes)hoverSidebar.append(node);hoverSidebar.hidden=false;shell.classList.add('sidebar-peeking');fitWorkspace();
  }
  function scheduleSidebarPeekClose(){
    clearTimeout(sidebarPeekOpenTimer);clearTimeout(sidebarPeekCloseTimer);
    sidebarPeekCloseTimer=setTimeout(()=>{
      if(peekSidebar.matches(':hover')||hoverSidebar.matches(':hover')||peekSidebar.contains(document.activeElement)||hoverSidebar.contains(document.activeElement))return;
      if(document.querySelector('.wb-popover')){scheduleSidebarPeekClose();return;}
      closeSidebarPeek();
    },240);
  }
  homeShortcut.addEventListener('pointerenter',event=>{if(event.pointerType==='touch')return;clearTimeout(sidebarPeekCloseTimer);sidebarPeekOpenTimer=setTimeout(openSidebarPeek,140);});
  homeShortcut.addEventListener('pointerleave',()=>clearTimeout(sidebarPeekOpenTimer));
  peekSidebar.addEventListener('pointerenter',()=>clearTimeout(sidebarPeekCloseTimer));
  peekSidebar.addEventListener('pointerleave',scheduleSidebarPeekClose);
  peekSidebar.addEventListener('focusout',scheduleSidebarPeekClose);
  hoverSidebar.addEventListener('pointerenter',()=>clearTimeout(sidebarPeekCloseTimer));
  hoverSidebar.addEventListener('pointerleave',scheduleSidebarPeekClose);
  hoverSidebar.addEventListener('focusout',scheduleSidebarPeekClose);
  hoverSidebar.addEventListener('click',event=>{if(sidebarPeeking&&event.target.closest('[data-thread],[data-project-open],.wb-nav,[data-view=settings]'))closeSidebarPeek();});
  homeShortcut.addEventListener('keydown',event=>{if(event.key==='ArrowRight'){event.preventDefault();openSidebarPeek();$('#wb-projects button')?.focus();}});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&sidebarPeeking){if(peekSidebar.contains(document.activeElement)||hoverSidebar.contains(document.activeElement))homeShortcut.focus();closeSidebarPeek();}});
  document.addEventListener('pointerdown',event=>{if(sidebarPeeking&&!peekSidebar.contains(event.target)&&!hoverSidebar.contains(event.target)&&!event.target.closest('.wb-popover'))closeSidebarPeek();});
  window.addEventListener('blur',closeSidebarPeek);
  function fitWorkspace(){
    const width=innerWidth,sideWidth=preferredSidebarWidth();
    if(width<1120&&shell.classList.contains('has-details')&&!shell.classList.contains('details-expanded')&&!detailsCompactPinned){detailsAutoHidden=true;setDetails(false,true);}
    if(width>=1200){detailsCompactPinned=false;if(detailsAutoHidden&&detailsWanted){detailsAutoHidden=false;setDetails(true,true);}}
    const needsSpace=shell.classList.contains('has-details')&&!shell.classList.contains('details-expanded')&&width<sideWidth+581;
    const collapsed=(sidebarChoice??width<900)||needsSpace;
    if(!collapsed&&sidebarPeeking){closeSidebarPeek();return;}
    shell.classList.toggle('sidebar-collapsed',collapsed);shell.style.setProperty('--wb-side-width',collapsed?'58px':sideWidth+'px');
    shell.style.setProperty('--wb-peek-width',Math.min(sideWidth,innerWidth-72)+'px');
    homeShortcut.setAttribute('aria-expanded',String(!collapsed||sidebarPeeking));
    const divider=$('#wb-sidebar-splitter');divider.hidden=collapsed;divider.setAttribute('aria-valuenow',String(sideWidth));divider.setAttribute('aria-valuemax',String(sidebarLimit()));
    $('#wb-collapse').setAttribute('aria-expanded',String(!collapsed));$('#wb-collapse').title=collapsed?'展开侧栏':'收起侧栏';$('#wb-collapse').setAttribute('aria-label',$('#wb-collapse').title);
  }
  function setDetails(open,automatic=false) {
    if(layoutMotions.size)clearLayoutMotion();
    if(!automatic){detailsWanted=open;detailsAutoHidden=false;detailsCompactPinned=open&&innerWidth<1120;}
    clearTimeout(detailsTimer);
    const panel=$('#wb-details');
    backgroundTasks.visibility(open);
    $('#wb-toggle-details').setAttribute('aria-expanded',String(open));
    $('#wb-toggle-details').setAttribute('aria-label',open?'收起右侧面板':'展开右侧面板');$('#wb-toggle-details').title=open?'收起右侧面板':'展开右侧面板';
    $('#wb-expand-details').disabled=!open;
    $('#wb-splitter').hidden=!open;
    if(open){
      panel.hidden=false;panel.inert=false;
      shell.classList.add('has-details');
    }else{
      expandDetails(false);
      if(panel.contains(document.activeElement))$('#wb-toggle-details').focus();
      panel.inert=true;shell.classList.remove('has-details');
      if(reducedMotion.matches||panel.hidden)panel.hidden=true;
      else detailsTimer=setTimeout(()=>{panel.hidden=true;},220);
    }
    if(!automatic)fitWorkspace();
  }
  function renderTools() {
    const tools=M.project(state.events,state.run).filter(x=>['tool','task','permission'].includes(x.kind));
    $('#wb-details-body').innerHTML=tools.length?`<div class="wb-execution-list">${tools.map(t=>`<section class="wb-execution-item"><header class="wb-execution-heading"><h3>${h(t.name)}</h3><span>${h(statusText[t.status]||t.status||'执行中')}</span></header><h4>参数 / 命令</h4><pre class="wb-execution-log">${h(JSON.stringify(t.input||{},null,2))}</pre><h4>输出</h4><pre class="wb-execution-log">${h(typeof t.output==='string'?t.output:JSON.stringify(t.output||'',null,2))}</pre></section>`).join('')}</div>`:`<div class="wb-detail-empty"><h3>打开</h3><div class="wb-detail-launchers"><button data-detail="files">${icon('folder')}文件</button><button data-desktop="open">${icon('desktop')}云端桌面</button></div><p>工具运行后，在这里查看命令、参数和输出。</p></div>`;
  }
  async function details(tab,block) {
    if(sidePane)sidePane.open(block?'output':tab,block?{block,title:block.name}:{});
    else{state.details=tab;setDetails(true);$('#wb-details-body').innerHTML='<p>右侧工作区组件尚未加载，请检查客户端安装包。</p>';}
  }
  function selectSideTab(tab){
    state.details=tab.type;state.outputBlock=tab.block||null;
    if(tab.type==='background')filePreview?.hide();
    backgroundTasks.sync();
    if(tab.type==='background')return;
    if(tab.type==='home'){filePreview?.hide();sidePane.home();return;}
    if(['files','file','diff','search'].includes(tab.type)){if(filePreview)filePreview.show(tab.type,{path:tab.path||'',query:tab.query,line:tab.line,chatLink:tab.chatLink,action:tab.type==='files'?'list':tab.type==='diff'?'diff':'read'});else $('#wb-details-body').innerHTML='<p>文件预览组件尚未加载。</p>';return;}
    filePreview?.hide();
    if(tab.block){const block=tab.block;if(output){void output.detail(block,$('#wb-details-body')).catch(e=>toast(e.message));return;}$('#wb-details-body').innerHTML=`<h3>${h(block.name)}</h3><pre>${h(JSON.stringify(block.input,null,2))}</pre><pre>${h(typeof block.output==='string'?block.output:JSON.stringify(block.output||'',null,2))}</pre>`;return;}
    renderTools();
  }
  async function saveOutput(value){const result=await api('save',value);if(result?.saved)toast('已保存输出。');return result;}
  function seenReply(id,seq=0){
    const key='safecode.reply.'+historyScope()+':'+EXECUTOR+':'+id;
    if(!historyScope())return 0;
    try{
      const last=Number(localStorage.getItem(key))||0;
      if(seq>last)localStorage.setItem(key,String(seq));
      return Math.max(last,seq);
    }catch{return 0;}
  }
  function backgroundOutput(value){
    if(value?.serverId&&value.serverId!==state.connection.serverId){
      const cached=serverViews.get(value.serverId);if(cached){cached.watch=value.threads||[];for(const item of value.threads||[])if(['completed','failed','waiting','interrupted'].includes(item.status)&&cached.watchStates.get(item.id+':'+item.run)!==item.status)cached.unread.add(item.id);}
      return;
    }
    if(!Array.isArray(value?.threads))return;
    const native=value.nativeHistory?.revision;
    if(native&&native!==state.nativeHistoryRevision){state.nativeHistoryRevision=native;void refresh();}
    const first=!state.watchSeeded;state.watchSeeded=true;
    for(const item of value.threads){
      if(!item.replySeq)continue;
      if(state.thread?.id===item.id&&state.view==='chat'&&!document.hidden){
        if(state.cursor>=item.replySeq){
          if(item.replySeq>seenReply(item.id))state.unread.delete(item.id);
          seenReply(item.id,item.replySeq);
        }
        else if(!state.hydrating&&!state.polling)void poll();
      }else if(item.replySeq>seenReply(item.id))state.unread.add(item.id);
    }
    for(const item of value.threads){const key=item.id+':'+item.run,previous=state.watchStates.get(key);state.watchStates.set(key,item.status);if(!first&&previous!==item.status&&['completed','failed','waiting','interrupted'].includes(item.status)&&(state.thread?.id!==item.id||state.view!=='chat'))state.unread.add(item.id);}
    for(const item of value.tasks||[]){const key='task:'+item.thread+':'+item.id,previous=state.watchStates.get(key);state.watchStates.set(key,item.status);if(!first&&previous!==item.status&&['completed','failed','stopped','canceled','unknown'].includes(item.status)&&(state.thread?.id!==item.thread||state.view!=='chat'))state.unread.add(item.thread);}
    state.watch=value.threads;renderThreads();warmInactiveHistory(true);
  }
  async function outputAction(name,args={}){
    if(name==='executor-permission'){await api('action',{action:'executor-permission',thread:state.thread?.id,request:args.block.id,option:args.option});await poll();return;}
    if(name==='answer'){if(args.value?.approved===true)state.permission=state.capabilities.permission_modes?.includes('manual')?'manual':'default';return send(args);}
    if(name==='refresh')return poll();
    if(name==='quote'){navigate('chat');const input=$('#wb-input');input.value+=(input.value?'\n\n':'')+args.text.split('\n').map(line=>'> '+line).join('\n')+'\n\n';input.focus();input.dispatchEvent(new Event('input'));return;}
    if(name==='open-thread')return openThread(args.thread);
    if(name==='diff')return details('diff');
    if(name==='preview-text')return previewOutput(args.text,args.name,args.mediaType);
    if(name==='preview-resource')return previewBinary(args.resource);
    if(name==='download-file')return downloadOutputFile(args.path,args.name);
    if(name==='stop-child')return stopOutputTask(args.block);
    if(name==='checkpoint')return viewCheckpoint(args.block);
    if(['edit-message','branch','regenerate','retry','rewind'].includes(name))return forkOutput(name,args.block);
  }
  function openExecutorAccount(){
    if(agyTools)return agyTools.account();
    showModal(`<h2>Antigravity 账号</h2><p class="wb-modal-note">${h(state.connection.serverName||'当前服务器')} · Google 账号</p><p class="wb-modal-note">${h(state.executorStatus?.message||'由云端官方 Antigravity CLI 保存登录状态。')}</p><p class="wb-modal-note">登录与账号验证请在云端桌面完成；更换账号后，在设置中更新模型。账号额度未知时不会套用 Claude 的额度。</p><div class="wb-modal-buttons"><button class="wb-action" id="executor-copy-login">复制登录命令</button><button class="wb-action" id="executor-desktop">查看服务器</button><button class="wb-action" data-dismiss>关闭</button></div>`);
    $('#executor-copy-login').onclick=async()=>{await rpc('copy',{text:'~/.local/bin/agy acp --login'});$('#executor-copy-login').textContent='已复制';};
    $('#executor-desktop').onclick=()=>{closeModal();navigate('desktops');};
  }
  async function editExecutorConfig(){
    const epoch=state.contextEpoch;let version='';
    showModal('<h2>Antigravity 原生设置</h2><p class="wb-modal-note">保存到当前服务器的 Antigravity CLI 配置，下次执行时生效。</p><textarea class="o-edit-input" rows="15" id="executor-config-text" aria-label="Antigravity settings.json" disabled spellcheck="false"></textarea><p id="executor-config-status" role="status">正在读取…</p><div class="wb-modal-buttons"><button class="wb-action" data-dismiss>取消</button><button class="wb-action primary" id="executor-config-save" disabled>保存</button></div>');
    const input=$('#executor-config-text'),status=$('#executor-config-status'),save=$('#executor-config-save'),current=()=>epoch===state.contextEpoch&&modal.open&&input.isConnected;
    try{const value=await api('action',{action:'executor-config-read'});if(!current())return;version=value.version;input.value=value.text;input.disabled=false;save.disabled=false;status.textContent=value.path;}
    catch(error){if(current())status.textContent=error.message;}
    save.onclick=async()=>{save.disabled=true;try{JSON.parse(input.value);await api('action',{action:'executor-config-write',version,text:input.value});if(current())closeModal();}catch(error){if(current()){status.textContent=error.message;save.disabled=false;}}};
  }
  const agyTools=EXECUTOR==='antigravity'?window.PokeCodeAntigravity?.create({getState:()=>state,request:api,showModal,closeModal,modal,notify:toast,refresh,openThread,renderComposer,rawConfig:editExecutorConfig,copy:text=>rpc('copy',{text}),desktop:()=>navigate('desktops')}):null;
  function previewOutput(text,name='内容',mediaType='text/plain'){
    showModal(`<div class="wb-account-heading"><h2>${h(name)}</h2><button class="wb-icon" data-dismiss aria-label="关闭预览">${icon('close')}</button></div><div class="o-text-preview"><pre class="o-log">${h(text)}</pre></div><div class="wb-modal-buttons"><button class="wb-action" data-preview-save>保存</button></div>`);
    if(/html/i.test(mediaType)||/\.html?$/i.test(name)){
      const frame=document.createElement('iframe');frame.className='o-artifact-frame';frame.title=name;frame.setAttribute('sandbox','allow-scripts');frame.setAttribute('referrerpolicy','no-referrer');
      frame.srcdoc='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data:; connect-src \'none\'; form-action \'none\'; base-uri \'none\'">'+text;
      modal.querySelector('.o-text-preview').replaceChildren(frame);
    }
    modal.querySelector('[data-preview-save]').onclick=()=>void saveOutput({name,text}).catch(e=>toast(e.message));
  }
  function previewBinary(resource){
    const source=resource.source||{},media=source.media_type||resource.mediaType||'application/octet-stream';
    if(!/^(?:image\/(?:png|jpeg|gif|webp|bmp)|application\/pdf)$/.test(media)){toast('此文件可保存后用本机应用打开。');return saveOutput({name:resource.name,data:source.data});}
    const raw=atob(source.data||'');if(raw.length>16*1024*1024)throw new Error('文件超过预览限制。');
    const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:media}));
    showModal(`<div class="wb-account-heading"><h2>${h(resource.name||'文件')}</h2><button class="wb-icon" data-dismiss aria-label="关闭预览">${icon('close')}</button></div><iframe class="o-artifact-frame" title="文件预览" src="${url}"></iframe><div class="wb-modal-buttons"><button class="wb-action" data-preview-save>保存</button></div>`);
    modal.addEventListener('close',()=>URL.revokeObjectURL(url),{once:true});modal.querySelector('[data-preview-save]').onclick=()=>void saveOutput({name:resource.name,data:source.data}).catch(e=>toast(e.message));
  }
  async function downloadOutputFile(path,name){
    const ctx=fileScope();if(!ctx)throw new Error('请先选择项目。');const args={...ctx.params,path,action:'read',format:'download-v1'};
    const first=await api('files',args);if(first.type==='unsupported')throw new Error(first.reason||'文件暂不支持保存');
    if(first.kind!=='file'||!Number.isInteger(first.previewSize)||typeof first.content!=='string')throw new Error('服务端尚未提供完整文件保存，请先更新工作台模块。');
    const bytes=new Uint8Array(first.previewSize);let chunk=first,loaded=0;
    for(;;){if(fileScope()?.key!==ctx.key)throw new Error('项目已切换，已停止下载。');const data=atob(chunk.content||'');for(let i=0;i<data.length;i++)bytes[chunk.offset+i]=data.charCodeAt(i);loaded+=data.length;if(chunk.nextOffset==null)break;chunk=await api('files',{...args,offset:chunk.nextOffset,version:first.version});if(chunk.version!==first.version)throw new Error('文件已更新，请重新保存。');}
    if(loaded!==bytes.length)throw new Error('文件读取不完整。');let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
    return saveOutput({name:name||first.name||path.split('/').at(-1),data:btoa(binary),mediaType:first.mediaType});
  }
  async function stopOutputTask(block){
    if(!state.capabilities.child_task_stop)throw new Error('当前执行端未提供单独停止接口，可停止当前整轮任务。');
    state.workflowBusy=true;renderComposer();try{const result=await api('action',{action:'stop-task',thread:state.thread.id,task:block.taskId});toast(result.confirmed?'执行端已返回任务状态。':'已提交停止请求，等待执行端确认。');await poll();}finally{state.workflowBusy=false;renderComposer();}
  }
  function forkOutput(name,block){
    if(!state.thread||state.workflowBusy||state.switching)return;
    if(!state.capabilities.history_actions){toast('请先更新服务器工作台模块。');return;}
    if(busy()||state.sending){toast('请先结束当前任务。');return;}
    const source=state.thread.id,epoch=state.epoch,operation={'edit-message':'edit',retry:'retry',regenerate:'regenerate',branch:'branch',rewind:'rewind'}[name],editing=name==='edit-message',rerun=['edit-message','regenerate','retry'].includes(name);
    const requestId=crypto.randomUUID();
    const submit=async()=>{
      if(state.workflowBusy)return;
      const button=name==='branch'?null:$('#o-fork-confirm');if(button)button.disabled=true;
      state.workflowBusy=true;renderComposer();
      try{
        const text=editing?$('#o-edit-message').value:null;if(editing&&!text.trim())throw new Error('请输入修改后的消息。');
        const run=block?(operation==='branch'?block.run:block.originRun||block.run):null;
        const response=await api('action',{action:operation,id:requestId,thread:source,...(run&&!block?.replayed?{run}:Number.isInteger(block?.messageIndex)?{messageIndex:block.messageIndex}:{})});
        if(epoch!==state.epoch||source!==state.thread?.id)return;
        const draft=response.draft;if(name!=='branch')closeModal();state.threads.unshift(response.thread);await openThread(response.thread.id);if(state.thread?.id!==response.thread.id)return;
        if(draft){$('#wb-input').value=text??draft.text??'';state.attachments=(draft.attachments||[]).map(attachment=>({name:attachment.title||'附件',attachment}));renderComposer();}
        if(rerun)await send();
      }catch(e){const error=name==='branch'?null:$('#o-fork-error');if(error){error.hidden=false;error.textContent=e.message;}else toast(e.message);}
      finally{state.workflowBusy=false;if(button?.isConnected)button.disabled=false;renderComposer();}
    };
    if(name==='branch'){void submit();return;}
    const title=editing?'编辑消息':name==='rewind'?'回退到本轮开始':'重新执行这一轮';
    showModal(`<h2>${title}</h2><p class="wb-modal-note">原会话会保留。${state.queue.length?'排队消息保留在原会话中。':''}${rerun?'确认后会在独立分支重新执行，可能再次产生文件修改或其他操作。':'这一步回退会话内容，文件状态保持当前值；有文件检查点时可另行恢复。'}</p>${editing?`<textarea id="o-edit-message" class="o-edit-input" rows="6" maxlength="1000000" aria-label="编辑原始消息">${h(block?.text||'')}</textarea>`:''}${name==='rewind'&&block?.meta?.checkpoint?.count?'<button class="wb-action" id="o-view-checkpoint">查看文件检查点</button>':''}<p class="o-question-error" id="o-fork-error" role="alert" hidden></p><div class="wb-modal-buttons"><button class="wb-action" data-dismiss>取消</button><button class="wb-action primary" id="o-fork-confirm">${rerun?'创建分支并执行':'创建分支'}</button></div>`);
    if($('#o-view-checkpoint'))$('#o-view-checkpoint').onclick=()=>void viewCheckpoint(block).catch(e=>toast(e.message));
    $('#o-fork-confirm').onclick=submit;
  }
  async function exportOutput(includeTools=false){if(!state.thread)return;try{const result=await api('action',{action:'export',thread:state.thread.id,includeTools});await saveOutput(result);}catch(e){toast(e.message);}}
  async function viewCheckpoint(block){
    const thread=state.thread?.id,run=block?.run,epoch=state.epoch;if(!thread||!run)return;
    const value=await api('action',{action:'checkpoint',thread,run});if(epoch!==state.epoch)return;
    showModal(`<h2>文件检查点</h2><p class="wb-modal-note">恢复列出的工作区文件内容，Git提交和暂存区保持当前状态。文件有后续修改时会拒绝覆盖。</p>${value.reason?`<p class="wb-modal-note">${h(value.reason)}</p>`:''}<div class="o-checkpoint-files">${(value.files||[]).map((file,i)=>`<button class="o-checkpoint-file" data-checkpoint-file="${i}"><span>${h(file.path)}</span><small>${file.created?'新增':file.deleted?'删除':'修改'} · ${file.beforeSize} → ${file.afterSize} B</small></button>`).join('')}</div>${value.skipped?`<p class="wb-modal-note">另有 ${value.skipped} 项未捕获，不在恢复范围内。</p>`:''}<pre id="o-checkpoint-patch" class="o-log" hidden></pre><p id="o-checkpoint-status" class="o-question-error" role="status"></p><div class="wb-modal-buttons"><button class="wb-action" data-dismiss>关闭</button><button class="wb-action primary" id="o-checkpoint-restore" ${value.state==='ready'&&value.count?'':'disabled'}>${value.state==='restored'?'文件已恢复':`恢复这 ${value.count||0} 个文件`}</button></div>`);
    for(const button of modal.querySelectorAll('[data-checkpoint-file]'))button.onclick=async()=>{try{const file=value.files[+button.dataset.checkpointFile],diff=await api('action',{action:'checkpoint-diff',thread,run,path:file.path});const node=$('#o-checkpoint-patch');if(node){node.hidden=false;node.textContent=diff.text+(diff.truncated?'\n…差异显示已截断':'');}}catch(e){toast(e.message);}};
    $('#o-checkpoint-restore').onclick=async()=>{const button=$('#o-checkpoint-restore');button.disabled=true;state.workflowBusy=true;renderComposer();try{const result=await api('action',{action:'restore-files',thread,run});if($('#o-checkpoint-status')){$('#o-checkpoint-status').textContent=`已恢复 ${result.count} 个文件。`;button.textContent='文件已恢复';}await poll();}catch(e){if($('#o-checkpoint-status'))$('#o-checkpoint-status').textContent=e.message;if(button.isConnected)button.disabled=false;}finally{state.workflowBusy=false;renderComposer();}};
  }
  async function editQueueMessage(run){
    const thread=state.thread?.id,epoch=state.epoch;if(!thread)return;
    const item=await api('queueItem',{thread,run});if(epoch!==state.epoch)return;
    showModal(`<h2>编辑排队消息</h2><textarea id="o-queue-edit" class="o-edit-input" rows="6" aria-label="排队消息" maxlength="1000000">${h(item.text)}</textarea>${item.attachments?.length?`<p class="wb-modal-note">保留附件：${h(item.attachments.join('、'))}</p>`:''}<p id="o-queue-error" class="o-question-error" role="alert" hidden></p><div class="wb-modal-buttons"><button class="wb-action" data-dismiss>取消</button><button class="wb-action primary" id="o-queue-save">保存消息</button></div>`);
    $('#o-queue-save').onclick=async()=>{const button=$('#o-queue-save');button.disabled=true;try{await api('queue',{thread,run,action:'edit',text:$('#o-queue-edit').value,version:item.version});closeModal();await poll();}catch(e){if($('#o-queue-error')){$('#o-queue-error').hidden=false;$('#o-queue-error').textContent=e.message;}}finally{if(button.isConnected)button.disabled=false;}};
  }
  async function loadOutputPreferences(){
    if(state.outputPreferencesLoaded||state.outputPreferencesLoading)return;
    state.outputPreferencesLoading=true;
    try{state.outputPreferences=await api('outputPreferences');state.outputPreferencesLoaded=true;if(state.view==='settings')renderPage();}catch{}finally{state.outputPreferencesLoading=false;}
  }
  async function editCliMemory(options={}){
    const server=state.connection.serverId;
    const epoch=state.contextEpoch;
    showModal(`<h2>${h(options.title||'Claude CLI 全局记忆')}</h2>${options.note?`<p class="wb-modal-note">${h(options.note)}</p>`:''}<p class="wb-modal-note" id="wb-memory-path">${h(state.connection.serverName||'当前服务器')}</p><textarea class="o-edit-input" id="wb-memory-text" rows="15" aria-label="${h(options.action==='cliManage'?'扩展配置内容':options.title||'全局记忆 Markdown')}" spellcheck="false" disabled></textarea><p id="wb-memory-status" role="status">正在读取…</p><div class="wb-modal-buttons"><button class="wb-action" id="wb-memory-reload" hidden>重新读取</button><button class="wb-action" data-dismiss>取消</button><button class="wb-action primary" id="wb-memory-save" disabled>保存</button></div>`);
    const input=$('#wb-memory-text'),status=$('#wb-memory-status'),save=$('#wb-memory-save'),reload=$('#wb-memory-reload'),cancel=modal.querySelector('[data-dismiss]');
    const current=()=>input.isConnected&&state.contextEpoch===epoch&&state.connection.serverId===server;
    let version,original,saving=false;
    async function read(){
      reload.disabled=true;
      try{
        const result=await api(options.action||'cliMemory',{...options.params,mode:'read',_server:server});
        if(!current())return;
        input.value=result.text;original=input.value;version=result.version;
        $('#wb-memory-path').textContent=[state.connection.serverName,result.path].filter(Boolean).join(' · ');
        input.disabled=false;save.disabled=true;reload.hidden=true;
        status.textContent=result.exists?'':'首次保存时创建文件。';input.focus();
      }catch(e){if(current()){status.textContent=e.message;reload.hidden=false;}}
      finally{reload.disabled=false;}
    }
    input.oninput=()=>{save.disabled=saving||input.value===original;};
    reload.onclick=()=>void read();
    save.onclick=async()=>{
      if(!current()||saving||save.disabled)return;
      saving=true;state.workflowBusy=true;input.readOnly=true;save.disabled=cancel.disabled=reload.disabled=true;
      modal.oncancel=e=>e.preventDefault();
      try{
        await api(options.action||'cliMemory',{...options.params,mode:'save',_server:server,version,text:input.value});
        if(current()){closeModal();toast('已保存。');}
      }catch(e){if(current()){status.textContent=e.message;reload.hidden=false;}}
      finally{state.workflowBusy=false;saving=false;if(current()){modal.oncancel=null;input.readOnly=false;cancel.disabled=reload.disabled=false;input.oninput();}}
    };
    await read();
  }
  async function connectionDiagnostics(){
    const server=state.connection.serverId,epoch=state.contextEpoch;
    const location=state.thread||state.location;
    showModal(`<h2>连接诊断</h2><p class="wb-modal-note">${h(state.connection.serverName||'当前服务器')} · 检查通道和模型目录</p><div id="wb-diagnostic-results"></div><p id="wb-diagnostic-status" role="status"></p><div class="wb-modal-buttons"><button class="wb-action" id="wb-diagnostic-repair">修复本机回连</button><button class="wb-action" id="wb-diagnostic-connect">恢复服务器连接</button><button class="wb-action" id="wb-diagnostic-retry">重新检测</button><button class="wb-action" data-dismiss>关闭</button></div>`);
    const results=$('#wb-diagnostic-results'),status=$('#wb-diagnostic-status');
    const current=()=>results.isConnected&&state.contextEpoch===epoch&&state.connection.serverId===server;
    const buttons=[...modal.querySelectorAll('button:not([data-dismiss])')];
    async function check(repair=false){
      if(!current())return;
      buttons.forEach(b=>b.disabled=true);status.textContent=repair?'正在修复本机回连…':'正在检测…';
      try{
        if(repair)await api('repairLocal');
        const params=location.projectId?{projectId:location.projectId}:state.thread?{thread:state.thread.id}:{};
        const response=await api('diagnostics',params);
        if(!current())return;
        results.innerHTML=response.checks.map(row=>`<div class="wb-settings-row"><div><strong>${h(row.name)} · ${row.ok?'可用':'需要处理'}</strong><small>${h(row.message)}</small></div><span class="wb-modal-note">${(row.elapsedMs/1000).toFixed(1)} 秒</span></div>`).join('');
        status.textContent='检测于 '+new Date(response.checkedAt).toLocaleTimeString();
      }catch(error){if(current())status.textContent=error.message;}
      finally{if(current())buttons.forEach(b=>b.disabled=false);}
    }
    $('#wb-diagnostic-retry').onclick=()=>void check();
    $('#wb-diagnostic-repair').onclick=()=>void check(true);
    $('#wb-diagnostic-connect').onclick=()=>{closeModal();openServers();};
    await check();
  }
  function outputSettings(){return `<section class="wb-settings-section"><h2>任务与输出</h2><div class="wb-settings-row"><div><strong>后台提醒</strong><small>窗口在后台时提醒完成、失败和待确认的任务</small></div><button class="wb-action" data-settings="output-notifications" aria-pressed="${state.outputPreferences.notifications}">${state.outputPreferences.notifications?'已开启':'已关闭'}</button></div>${state.outputPreferences.soundSupported?`<div class="wb-settings-row"><div><strong>提示音</strong><small>后台任务提醒出现时播放短提示音</small></div><button class="wb-action" data-settings="output-sound" aria-pressed="${state.outputPreferences.sound}" ${state.outputPreferences.notifications?'':'disabled'}>${state.outputPreferences.sound?'已开启':'已关闭'}</button></div>`:''}${EXECUTOR==='claude'?`<div class="wb-settings-row"><div><strong>文件检查点</strong><small>管理当前项目已捕获的文件恢复记录</small></div><button class="wb-action" data-settings="checkpoint-storage" ${state.thread?.workspace?'':'disabled'}>查看空间</button></div>`:''}</section>`;}
  async function checkpointStorage(){
    const thread=state.thread?.id,epoch=state.epoch;if(!thread)return;
    const value=await api('action',{action:'checkpoint-storage',thread});if(epoch!==state.epoch)return;
    showModal(`<h2>当前项目的文件检查点</h2><p class="wb-modal-note">${value.count} 份记录 · ${(value.bytes/1048576).toFixed(1)} MiB。清理后不能再通过这些记录恢复文件。</p><p class="wb-modal-note">${h(state.outputPreferences.checkpointDirectory||'检查点保存在项目目录之外')}</p><p id="o-storage-status" role="status"></p><div class="wb-modal-buttons"><button class="wb-action" data-dismiss>关闭</button><button class="wb-action" id="o-clear-checkpoints" ${value.count?'':'disabled'}>清理此项目的历史检查点</button></div>`);
    const button=$('#o-clear-checkpoints');button.onclick=async()=>{
      if(button.dataset.confirmed!=='true'){button.dataset.confirmed='true';button.textContent='确认清理这些恢复记录';return;}
      button.disabled=true;state.workflowBusy=true;
      try{const result=await api('action',{action:'clear-checkpoints',thread});if($('#o-storage-status'))$('#o-storage-status').textContent=`已清理 ${result.removed} 份记录。`;await poll();}catch(e){if($('#o-storage-status'))$('#o-storage-status').textContent=e.message;button.disabled=false;}finally{state.workflowBusy=false;}
    };
  }
  const serverManagement=window.PokeCodeServerManagement?.create({rpc,icon,navigate,edit:openServers,notify:toast});
  async function openManagement(server,action){
    if(!server){const list=await rpc('servers.list');server=list.servers?.find(s=>s.id===state.connection.serverId)||list.servers?.[0];}
    await serverManagement.open(server);if(action&&serverManagement.info()?.token)await window.pokeCodeFeaturePages?.open(action,null,serverManagement.info());
  }
  const environments=window.PokeCodeEnvironments?.create({rpc,icon,manage:openServers,manageServer:openManagement,select:(id,options)=>window.PokeCodeServers.select(id,options),connection:()=>state.connection,legacy:desktopAction});
  function renderPage() {
    const settingsPage=$('#wb-page'),settingsSnapshot=window.PokeCodeSettingsUI?.capture(settingsPage);
    settingsPage.classList.toggle('wb-settings-page',state.view==='settings');
    if(['search','tasks'].includes(state.view)){clientFeatures?.render(state.view);return;}
    const page=$('#wb-page');
    if(state.view==='settings'&&state.archiveSettings){archivePage?.show();return;}
    archivePage?.hide();
    if(state.view==='settings'&&state.usageSettings){usagePage?.show(page);return;}
    usagePage?.hide();
    if(state.view==='settings'&&state.serverSettings){if(!page.querySelector('#wb-server-management')){page.innerHTML='<button class="wb-action" id="wb-back-settings">‹ 设置</button><section id="wb-server-management" class="wb-server-management"></section>';$('#wb-back-settings').onclick=()=>{state.serverSettings=null;renderPage();};window.PokeCodeServers?.mount($('#wb-server-management'),state.serverSettings);}return;}
    if(state.view==='desktops'){environments?.show(page);return;}
    environments?.hide();
    if(state.view==='features'){serverManagement?.render(page);return;}
    if(state.view==='settings')page.innerHTML=`<div class="wb-settings-content"><section class="wb-settings-section"><h2>外观</h2><p>选择适合当前环境的主题。</p><div class="wb-theme-options">${['dark','light'].map(theme=>`<button class="wb-theme-choice ${document.body.classList.contains('wb-light')===(theme==='light')?'selected':''}" data-theme="${theme}" aria-pressed="${document.body.classList.contains('wb-light')===(theme==='light')}"><span class="wb-theme-preview ${theme}"><i></i><span><b></b><b></b><em></em></span></span><span>${theme==='dark'?'深色':'浅色'}<span class="wb-theme-check">✓</span></span></button>`).join('')}</div><select id="wb-theme" hidden aria-hidden="true"><option value="dark">深色</option><option value="light" ${document.body.classList.contains('wb-light')?'selected':''}>浅色</option></select></section><section class="wb-settings-section"><h2>模型</h2><p>勾选要在输入框显示的模型。按工作空间自动保存，不改变当前会话。</p><div class="wb-settings-row"><div><strong>${state.catalog.length?state.catalog.length+' 个可选模型':'尚未获取模型'}</strong><small>${state.modelSavedAt?'上次更新：'+h(new Date(state.modelSavedAt).toLocaleString()):state.catalog.length?'已保存的模型列表':'首次使用可点击更新'}</small></div><button class="wb-action" id="wb-refresh-models" data-settings="models" ${state.modelsUpdating||state.switching||state.sending||busy()||state.pendingQuestions?.length?'disabled':''}>${state.modelsUpdating?'更新中…':'更新模型'}</button></div><p id="wb-model-update-status" class="${state.modelsError?'wb-form-error':'wb-modal-note'}" role="status" aria-live="polite">${h(state.modelsFeedback)}</p></section>${clientFeatures?.settings()||''}${outputSettings()}<section class="wb-settings-section"><h2>使用情况</h2><div class="wb-settings-row"><div><strong>Token 用量</strong><small>查看输入、输出、缓存与每日使用趋势</small></div><button class="wb-action" data-settings="usage">查看使用情况</button></div></section><section class="wb-settings-section"><h2>工作空间</h2><div class="wb-settings-row"><div><strong>归档历史</strong><small>恢复已归档的会话与项目</small></div><button class="wb-action" data-settings="archive-history">管理归档</button></div><div class="wb-settings-row"><div><strong>连接诊断</strong><small>检测 SSH、模型接口和本机文件通道</small></div><button class="wb-action" data-settings="diagnostics">检测连接</button></div><div class="wb-settings-row"><div><strong>启动连接</strong><small>同时连接服务器、默认工作空间或手动连接</small></div><button class="wb-action" data-settings="startup">设置启动方式</button></div><div class="wb-settings-row"><div><strong>连接与接入</strong><small>服务器连接与本机访问</small></div><button class="wb-action" data-settings="connection">管理连接</button></div><div class="wb-settings-row"><div><strong>关于与反馈</strong><small>软件版本、反馈与使用偏好</small></div><button class="wb-action" data-settings="services">查看</button></div><div class="wb-settings-row"><div><strong>快捷键</strong><small>在工作台中快速操作</small></div><button class="wb-action" data-settings="shortcuts">查看</button></div></section></div>`;
    if(state.view==='settings'&&EXECUTOR==='antigravity'){for(const section of page.querySelectorAll('.wb-settings-section'))if(section.querySelector('h2')?.textContent==='Claude CLI')section.innerHTML=window.PokeCodeAntigravity.settingsMarkup(); }
    if(state.view==='settings'){
      C?.modelVisibilitySettings(page,state);
      window.PokeCodeSettingsUI?.enhance(page,settingsSnapshot);
    }
  }
  function showModal(html) { modal.classList.remove('wb-account-dialog','wb-project-dialog','wb-item-settings');modal.oncancel=null;modal.removeAttribute('aria-labelledby');modal.innerHTML=html;modal.showModal();window.PokeCodeSettingsUI?.dialog(modal,closeModal,icon);(modal.querySelector('input:not([disabled]),textarea:not([disabled]),select:not([disabled])')||modal.querySelector('button'))?.focus(); }
  function closeModal(){C?.close();window.PokeCodeSettingsUI?.cancelDialogMotion(modal);modal.close();modal.replaceChildren();}
  function applyProjectDefaults(){
    const defaults=clientFeatures?.effective()||{};
    if(defaults.model&&state.catalog.some(m=>m.id===defaults.model))state.model=defaults.model;
    const model=state.catalog.find(m=>m.id===state.model);
    if(defaults.effort==='default'||model?.supported_effort_levels?.includes(defaults.effort))state.effort=defaults.effort;
    if(state.capabilities.permission_modes?.includes(defaults.permission))state.permission=defaults.permission;
  }
  function selectProject(project) {
    resetChat();state.location={projectId:project.id,target:project.target,workspace:project.workspace};
    applyProjectDefaults();render();
  }
  function locationDialog() {
    let target=state.location.target,nameEdited=false,saving=false,request=0,current=null,submitId=crypto.randomUUID(),signature='';
    const paths={local:'',server:''};
    showModal(`<form id="wb-project-form" novalidate><div class="wb-project-dialog-heading"><div><h2>新建项目</h2><p class="wb-modal-note">为项目命名，选择代码所在的文件夹。</p></div><button class="wb-icon" type="button" data-dismiss aria-label="关闭新建项目">${icon('close')}</button></div>
      <label for="wb-project-name">项目名称</label><div class="wb-project-name-input"><button type="button" id="wb-project-icon" title="选择项目图标"></button><input id="wb-project-name" maxlength="80" autocomplete="off" placeholder="例如：审计工作台"></div>
      <label>代码位置</label><div class="wb-location-options">${[['local','本机'],['server','云端服务器']].map(([key,name])=>`<button type="button" data-target="${key}">${icon(key==='local'?'folder':'desktop')}${name}</button>`).join('')}</div>
      <label for="wb-path">项目文件夹</label><div class="wb-folder-input"><input id="wb-path" value="${h(paths[target])}" placeholder="选择或填写绝对路径" spellcheck="false" autocomplete="off"><button type="button" class="wb-action" id="wb-browse">浏览</button></div>
      <section id="wb-folder-browser" class="wb-folder-browser" aria-label="服务器文件夹" hidden><div class="wb-folder-toolbar"><button type="button" class="wb-action" id="wb-folder-up">上一级</button><button type="button" class="wb-action" id="wb-folder-home">工作目录</button><button type="button" class="wb-action" id="wb-folder-root">根目录</button><label class="wb-folder-hidden"><input type="checkbox" id="wb-folder-hidden">隐藏文件夹</label></div>
      <div class="wb-folder-input"><input id="wb-folder-address" aria-label="服务器目录路径" placeholder="服务器绝对路径" spellcheck="false"><button type="button" class="wb-action" id="wb-folder-go">转到</button></div>
      <p id="wb-folder-error" class="wb-form-error" role="alert"></p><div id="wb-folder-list" class="wb-folder-list" aria-live="polite"></div>
      <div class="wb-folder-new"><button type="button" class="wb-plain" id="wb-folder-new">＋ 新建文件夹</button><div id="wb-folder-new-row" class="wb-folder-input wb-folder-new-row" hidden><input id="wb-folder-new-name" aria-label="新文件夹名称" maxlength="128" placeholder="文件夹名称"><button type="button" class="wb-action" id="wb-folder-create">创建</button></div></div>
      <div class="wb-folder-footer"><button type="button" class="wb-action" id="wb-folder-cancel">取消浏览</button><button type="button" class="wb-action" id="wb-folder-use" disabled>选择此文件夹</button></div></section>
      <p class="wb-modal-note" id="wb-project-hint"></p><p id="wb-project-error" class="wb-form-error" role="alert"></p><div class="wb-modal-buttons"><button type="button" class="wb-action" data-dismiss>取消</button><button type="submit" class="wb-action primary" id="wb-save-location">创建项目</button></div></form>`);
    modal.classList.add('wb-project-dialog');
    const form=$('#wb-project-form'),name=$('#wb-project-name'),path=$('#wb-path'),pane=$('#wb-folder-browser'),save=$('#wb-save-location');
    const appearance=projectIcons.bind($('#wb-project-icon'));
    const active=()=>modal.open&&modal.contains(form);
    const feedback=message=>{if(active())$('#wb-project-error').textContent=message;};
    const autoName=()=>{if(!nameEdited)name.value=path.value.trim()?M.basename(path.value.trim()):'';};
    function cancelBrowse(){request++;pane.hidden=true;save.disabled=saving;}
    function setTarget(value){paths[target]=path.value;target=value;path.value=paths[target];cancelBrowse();for(const b of form.querySelectorAll('[data-target]')){b.classList.toggle('active',b.dataset.target===target);b.setAttribute('aria-pressed',b.dataset.target===target);}$('#wb-project-hint').textContent=target==='server'?'浏览模型服务器的真实目录；也可以直接填写路径。':'本机文件夹通过已授权的设备连接访问。';feedback('');autoName();}
    async function loadFolder(value,action='list'){
      const generation=++request;save.disabled=true;$('#wb-folder-error').textContent='';$('#wb-folder-list').textContent='正在加载文件夹…';$('#wb-folder-list').setAttribute('aria-busy','true');
      for(const id of ['up','home','root','go','new','create','use'])$('#wb-folder-'+id).disabled=true;
      try{
        const result=await api('directories',{target:'server',path:value,action,showHidden:$('#wb-folder-hidden').checked,...(action==='mkdir'?{name:$('#wb-folder-new-name').value}:{})});
        if(!active()||pane.hidden||generation!==request)return;
        current=result;$('#wb-folder-address').value=result.path;
        $('#wb-folder-list').innerHTML=result.entries.length?result.entries.map(entry=>`<button type="button" class="wb-folder-entry" data-folder="${h(entry.path)}" title="${h(entry.path)}">${icon('folder')}<span>${h(entry.name)}</span>${entry.linked?'<small>链接</small>':''}${icon('chevron')}</button>`).join(''):'<p class="wb-folder-empty">此目录没有子文件夹，可以直接选择。</p>';
        if(result.truncated)$('#wb-folder-error').textContent='文件夹较多，仅显示前300项；可输入路径直接转到。';
        for(const id of ['up','home','root','go','new','create','use'])$('#wb-folder-'+id).disabled=false;
        $('#wb-folder-up').disabled=!result.parent;$('#wb-folder-new-row').hidden=true;
        for(const button of $('#wb-folder-list').querySelectorAll('[data-folder]'))button.onclick=()=>loadFolder(button.dataset.folder);
      }catch(e){if(active()&&!pane.hidden&&generation===request){$('#wb-folder-error').textContent=e.message;$('#wb-folder-list').replaceChildren();for(const id of ['home','root','go'])$('#wb-folder-'+id).disabled=false;}}
      finally{if(active()&&!pane.hidden&&generation===request)$('#wb-folder-list').setAttribute('aria-busy','false');}
    }
    name.oninput=()=>{nameEdited=true;feedback('');};path.oninput=()=>{paths[target]=path.value;autoName();feedback('');};
    for(const button of form.querySelectorAll('[data-target]'))button.onclick=()=>setTarget(button.dataset.target);
    $('#wb-browse').onclick=async()=>{feedback('');const initial=path.value.trim()||(state.location.target===target?state.location.workspace:'');if(target==='server'){pane.hidden=false;await loadFolder(initial);return;}const button=$('#wb-browse');button.disabled=true;try{const chosen=await rpc('pickFolder',{title:'选择项目文件夹',path:initial});if(active()&&target==='local'&&chosen){path.value=chosen;paths.local=chosen;autoName();}}catch(e){feedback(e.message);}finally{if(active())button.disabled=false;}};
    $('#wb-folder-go').onclick=()=>loadFolder($('#wb-folder-address').value.trim());$('#wb-folder-home').onclick=()=>loadFolder('');$('#wb-folder-root').onclick=()=>loadFolder('/');$('#wb-folder-up').onclick=()=>{if(current?.parent)void loadFolder(current.parent);};
    $('#wb-folder-hidden').onchange=()=>loadFolder(current?.path||$('#wb-folder-address').value.trim());$('#wb-folder-cancel').onclick=cancelBrowse;
    $('#wb-folder-use').onclick=()=>{path.value=current.path;paths.server=current.path;autoName();cancelBrowse();name.focus();};
    $('#wb-folder-new').onclick=()=>{$('#wb-folder-new-row').hidden=false;$('#wb-folder-new-name').focus();};$('#wb-folder-create').onclick=()=>loadFolder(current.path,'mkdir');
    for(const [id,button] of [['wb-folder-address','wb-folder-go'],['wb-folder-new-name','wb-folder-create']])$('#'+id).onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();if(!$('#'+button).disabled)$('#'+button).click();}};
    form.onsubmit=async e=>{
      e.preventDefault();if(saving||!pane.hidden)return;
      const values={name:name.value.trim(),target,workspace:path.value.trim()};
      if(!values.name){feedback('请填写项目名称。');name.focus();return;}if(!values.workspace){feedback('请选择项目文件夹。');path.focus();return;}
      if(!state.online){feedback('请先连接模型服务，再创建项目；已填写内容会保留。');return;}
      const encoded=JSON.stringify(values);if(signature&&signature!==encoded)submitId=crypto.randomUUID();signature=encoded;
      saving=true;save.disabled=true;save.textContent='正在校验目录…';for(const button of form.querySelectorAll('button,input'))button.disabled=true;feedback('');
      try{const project=await api('projects',{action:'create',id:submitId,...values});if(!active()){void refresh();return;}state.metadataRevision++;state.projects=[project,...state.projects.filter(p=>p.id!==project.id)];appearance.commit(project.id);saving=false;closeModal();selectProject(project);void refresh(true);if(project.existing)toast('此目录已添加，已打开已有项目。');}
      catch(err){feedback(err.message);}
      finally{saving=false;if(active()){for(const button of form.querySelectorAll('button,input'))button.disabled=false;save.textContent='创建项目';}}
    };
    modal.oncancel=e=>{if(saving)e.preventDefault();};setTarget(target);name.focus();
  }
  function itemSettingsHeading(title){return `<header class="wb-item-heading"><h2 id="wb-item-settings-title">${title}</h2><button type="button" class="wb-icon" data-dismiss aria-label="关闭${title}">${icon('close')}</button></header>`;}
  function itemSettingsLocation(target,workspace){return `<div class="wb-item-location"><span>${workspace?(target==='server'?'云端服务器':'本机目录'):'工作空间'}</span><p>${h(workspace||'普通聊天')}</p></div>`;}
  function finishItemSettings(input){modal.classList.add('wb-item-settings');modal.setAttribute('aria-labelledby','wb-item-settings-title');$(input).focus();}
  function projectMenu(id){
    if([...submissionRequests].some(entry=>entry.serverId===state.connection.serverId&&entry.thread.projectId===id)){toast('此项目还有消息正在提交，请确认接收后再修改。');return;}
    const project=state.projects.find(p=>p.id===id);if(!project)return;
    showModal(`<form id="wb-project-settings">${itemSettingsHeading('项目设置')}<label for="wb-project-rename">项目名称</label><div class="wb-project-name-input"><button type="button" id="wb-project-icon" title="选择项目图标"></button><input id="wb-project-rename" maxlength="80" value="${h(project.name)}"></div>${itemSettingsLocation(project.target,project.workspace)}<p id="wb-project-settings-error" class="wb-form-error" role="alert"></p><div id="wb-project-remove-warning" hidden><p class="wb-modal-note">仅从列表移出，不删除文件或会话历史。重新添加同一目录即可恢复。</p><button type="button" class="wb-action" id="wb-project-remove-confirm">确认移出</button></div><div class="wb-modal-buttons"><button type="button" class="wb-action wb-item-secondary" id="wb-project-remove">移出列表</button><button type="button" class="wb-action" data-dismiss>取消</button><button type="submit" class="wb-action primary">保存</button></div></form>`);
    const appearance=projectIcons.bind($('#wb-project-icon'),project);
    finishItemSettings('#wb-project-rename');
    const form=$('#wb-project-settings');let saving=false;const active=()=>modal.open&&modal.contains(form);
    async function update(action){if(saving)return;const name=$('#wb-project-rename').value.trim();if(action==='rename'&&!name){$('#wb-project-settings-error').textContent='项目名称不能为空。';return;}saving=true;for(const b of form.querySelectorAll('button'))b.disabled=true;try{const result=await api('projects',{action,projectId:id,name});if(!active())return;state.metadataRevision++;if(action==='rename'){state.projects=state.projects.map(p=>p.id===id?result:p);appearance.commit(id);}else{state.projects=state.projects.filter(p=>p.id!==id);state.threads=state.threads.filter(t=>t.projectId!==id);if((state.thread?.projectId||state.location.projectId)===id){resetChat();state.location={projectId:null,target:'local',workspace:''};}}saving=false;closeModal();if(action==='archive')toast('项目已归档，可在设置 → 归档历史恢复。');render();void refresh(true);}catch(e){if(active())$('#wb-project-settings-error').textContent=e.message;}finally{saving=false;if(active())for(const b of form.querySelectorAll('button'))b.disabled=false;}}
    form.onsubmit=e=>{e.preventDefault();void update('rename');};$('#wb-project-remove').onclick=()=>{$('#wb-project-remove-warning').hidden=false;$('#wb-project-remove-confirm').focus();};$('#wb-project-remove-confirm').onclick=()=>update('archive');modal.oncancel=e=>{if(saving)e.preventDefault();};
  }
  function accountDialog(){window.PokeCodeServers?.open($('#wb-account'));}
  function showServerSetup(id){navigate('desktops');environments?.focus(id);}
  function openServers(options={}){state.usageSettings=false;state.serverSettings=options;$('#wb-page').replaceChildren();navigate('settings');}
  function moveThreadToGroup(thread,groupId,scope){
    const groups=threadGroups();
    const destination=groups.find(group=>group.id===groupId);
    if(groupId&&!destination)throw Error('这个分组已移除。');
    if(!state.threads.some(item=>item.id===thread))throw Error('这个会话已不在列表中。');
    saveThreadGroups(groups.map(group=>{
      const threads=group.threads.filter(id=>id!==thread);
      if(group.id===groupId)return {...group,collapsed:false,threads:[...threads,thread]};
      return threads.length===group.threads.length?group:{...group,threads};
    }),scope);
    sidebar.querySelector(`[data-thread="${CSS.escape(thread)}"]`)?.focus({preventScroll:true});
    toast(destination?`已移到「${destination.name}」`:'已移出分组');
  }
  function editThreadGroup(groupId,thread){
    const scope=threadGroupKey();
    if(!scope)return;
    const prior=threadGroups().find(group=>group.id===groupId);
    if(groupId&&!prior)return;
    showModal(`<form id="wb-thread-group-form">${itemSettingsHeading(prior?'重命名分组':'新建会话分组')}
      <label for="wb-thread-group-name">分组名称</label><input id="wb-thread-group-name" value="${h(prior?.name||'')}" placeholder="输入分组名称" maxlength="64" required>
      <p class="wb-form-error" role="alert"></p><div class="wb-modal-buttons"><button type="button" class="wb-action" data-dismiss>取消</button><button class="wb-action primary" type="submit">${prior?'保存':'创建'}</button></div></form>`);
    finishItemSettings('#wb-thread-group-name');
    const form=$('#wb-thread-group-form');
    form.onsubmit=event=>{
      event.preventDefault();
      try{
        const name=form.querySelector('input').value.trim(),groups=threadGroups();
        if(!name)throw Error('请输入分组名称。');
        if(groups.some(group=>group.id!==groupId&&group.name.toLocaleLowerCase()===name.toLocaleLowerCase()))throw Error('已有同名分组。');
        const id=prior?.id||crypto.randomUUID();
        const next=prior?groups.map(group=>group.id===id?{...group,name}:group):[...groups.map(group=>thread?{...group,threads:group.threads.filter(item=>item!==thread)}:group),{id,name,collapsed:false,threads:thread?[thread]:[]}];
        saveThreadGroups(next,scope);
        closeModal();
        sidebar.querySelector(`[data-group-fold="${CSS.escape(id)}"]`)?.focus({preventScroll:true});
      }catch(error){form.querySelector('[role=alert]').textContent=error.message;}
    };
  }
  function groupActions(id,anchor){
    const scope=threadGroupKey(),group=threadGroups().find(item=>item.id===id);
    if(!group)return;
    C.menu(anchor,'<button class="wb-menu-command" data-choice-option data-group-rename>重命名</button><button class="wb-menu-command" data-choice-option data-group-remove>移除分组</button>',node=>{
      node.querySelector('[data-group-rename]').onclick=()=>{C.close();editThreadGroup(id);};
      node.querySelector('[data-group-remove]').onclick=()=>{
        C.close();
        showModal(`${itemSettingsHeading('移除分组')}<p class="wb-modal-note">「${h(group.name)}」内的会话会回到原来的列表。</p><p class="wb-form-error" role="alert"></p><div class="wb-modal-buttons"><button type="button" class="wb-action" data-dismiss>取消</button><button class="wb-action primary" id="wb-confirm-group-remove">移除分组</button></div>`);
        finishItemSettings('#wb-confirm-group-remove');
        $('#wb-confirm-group-remove').onclick=()=>{
          try{saveThreadGroups(threadGroups().filter(item=>item.id!==id),scope);closeModal();$('#wb-add-thread-group').focus();}
          catch(error){modal.querySelector('[role=alert]').textContent=error.message;}
        };
      };
    },{label:group.name+' 分组设置',width:184,className:'wb-group-menu'});
  }
  Object.assign(paths,{
    pin:'M12 2l6 6-2.5.7-3.6 3.6-.4 3.2-7-7 3.2-.4 3.6-3.6z M8 12l-6 6',
    eye:'M1.5 10Q10-3 18.5 10Q10 23 1.5 10Z M13 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
    archive:'M2 3h16v4H2z M3.5 7v10h13V7 M8 10h4',
    duplicate:'M7 7h10v11H7z M4 14H2V2h10v2',
    moveGroup:'M2 4h2m3 0h11M2 10h2m3 0h11M2 16h2m3 0h11'
  });
  function toggleThreadPin(id){
    const flags=threadFlags();
    if(!flags.pinned.delete(id))flags.pinned.add(id);
    storeFlags(flags);renderThreads();
  }
  async function archiveThread(id,dialog=false){
    if(outbox(id)?.pending||state.thread?.id===id&&(busy()||state.sending)){
      toast('会话仍在运行，请稍后再归档。');return;
    }
    try{
      await api('update',{thread:id,archived:true});
      if(dialog)closeModal();
      if(state.thread?.id===id)resetChat();
      toast('会话已归档，可在设置 → 归档历史恢复。');await refresh();
    }catch(e){toast(e.message);}
  }
  function renameThread(id){
    const row=[...sidebar.querySelectorAll('.wb-thread-row')].find(n=>n.querySelector('[data-thread]')?.dataset.thread===id);
    const thread=state.threads.find(t=>t.id===id);
    if(!row||!thread)return;
    const input=document.createElement('input'),scope=threadGroupKey();
    input.className='wb-thread-rename';input.value=thread.title;input.maxLength=160;
    input.setAttribute('aria-label','重命名会话');
    row.append(input);input.focus();input.select();
    const cancel=()=>{input.onblur=null;input.remove();row.querySelector('[data-thread]')?.focus({preventScroll:true});};
    input.onblur=()=>{input.remove();renderThreads();};
    input.onkeydown=async e=>{
      e.stopPropagation();if(e.isComposing)return;
      if(e.key==='Escape'){cancel();return;}
      if(e.key!=='Enter'||input.readOnly)return;
      e.preventDefault();const title=input.value.trim();
      if(!title||title===thread.title||scope!==threadGroupKey()){cancel();return;}
      input.readOnly=true;
      try{
        await api('update',{thread:id,title});
        if(scope!==threadGroupKey())return;
        const saved=state.threads.find(t=>t.id===id);if(saved)saved.title=title;
        if(state.thread?.id===id){state.thread.title=title;renderHeader();}
        cancel();renderThreads();
      }catch(error){input.readOnly=false;toast(error.message);}
    };
  }
  function threadActions(id,anchor,point=null){
    const scope=threadGroupKey(),thread=state.threads.find(t=>t.id===id);
    if(!thread)return;
    if(!scope){void threadMenu(id);return;}
    C.close();
    const flags=threadFlags(),pinned=flags.pinned.has(id),unread=flags.unread.has(id)||state.unread.has(id);
    const groups=threadGroups(),current=groups.find(g=>g.threads.includes(id));
    const sep='<div class="wb-chat-action-separator" role="separator"></div>';
    const item=(op,symbol,name,key='',sub=false)=>`<button type="button" role="menuitem" class="wb-chat-action" data-op="${h(op)}" ${sub?'aria-haspopup="menu" aria-expanded="false"':''}>${icon(symbol)}<span>${h(name)}</span>${sub?icon('chevron'):key?'<kbd>'+key+'</kbd>':''}</button>`;
    const menus={
      groups:groups.map(g=>item('group:'+g.id,current===g?'check':'moveGroup',g.name)).join('')+
        (current?item('group:','back','移出分区'):'')+item('create-group','plus','新建分区并移入…'),
      copy:item('title','duplicate','复制会话名称')+item('id','chat','复制会话 ID')+(thread.workspace?item('path','folder','复制工作目录'):''),
      share:item('export','download','导出对话')+item('export-all','file','导出对话与工具记录')
    };
    const content=item('rename','edit','重命名','R')+item('pin','pin',pinned?'取消置顶':'置顶','P')+
      item('unread',unread?'check':'eye',unread?'标记为已读':'标记为未读','U')+item('groups','moveGroup','移至分区','',true)+
      ((state.capabilities.history_actions||state.capabilities.native_fork)?sep+item('branch','branch','创建聊天分支'):'')+
      sep+item('share','download','导出','',true)+item('copy','duplicate','复制','',true)+
      sep+item('settings','settings','会话设置')+item('archive','archive','归档','A');
    C.menu(anchor,content,node=>{
      node.setAttribute('role','menu');
      const sub=document.createElement('div');sub.className='wb-chat-actions wb-thread-popup wb-thread-sub';
      sub.setAttribute('popover','manual');sub.setAttribute('role','menu');node.append(sub);
      let active=null,timer;
      const hide=()=>{clearTimeout(timer);if(sub.matches(':popover-open'))sub.hidePopover();active?.setAttribute('aria-expanded','false');active=null;};
      const reveal=(b,focus=false)=>{
        clearTimeout(timer);
        if(active!==b){
          hide();const content=menus[b.dataset.op];if(!content)return;
          active=b;active.setAttribute('aria-expanded','true');
          sub.innerHTML=content;sub.setAttribute('aria-label',b.textContent);sub.showPopover();
          const a=b.getBoundingClientRect(),r=sub.getBoundingClientRect();
          sub.style.left=Math.max(6,a.right+r.width<innerWidth-8?a.right-1:a.left-r.width+1)+'px';
          sub.style.top=Math.max(6,Math.min(a.top-5,innerHeight-r.height-8))+'px';
        }
        if(focus)sub.querySelector('button')?.focus({preventScroll:true});
      };
      node.onpointerover=e=>{
        if(sub.contains(e.target)){clearTimeout(timer);return;}
        const b=e.target.closest('[data-op]');if(!b)return;
        clearTimeout(timer);timer=setTimeout(()=>{if(node.isConnected)reveal(b);},90);
      };
      node.oncontextmenu=e=>e.preventDefault();
      node.onkeydown=e=>{
        if(e.ctrlKey||e.altKey||e.metaKey||e.isComposing)return;
        const b=e.target.closest('[data-op]'),inner=sub.contains(e.target);
        const quick={r:'rename',p:'pin',u:'unread',a:'archive'}[e.key.toLowerCase()];
        if(quick&&!inner)node.querySelector('[data-op="'+quick+'"]').click();
        else if(e.key==='ArrowRight'&&b&&menus[b.dataset.op])reveal(b,true);
        else if((e.key==='ArrowLeft'||e.key==='Escape')&&active){const prev=active;hide();prev.focus({preventScroll:true});}
        else if(['ArrowUp','ArrowDown','Home','End'].includes(e.key)){
          if(!inner)hide();
          const buttons=[...(inner?sub:node).querySelectorAll(':scope > button')];
          const index=e.key==='Home'?0:e.key==='End'?buttons.length-1:(buttons.indexOf(b)+(e.key==='ArrowUp'?-1:1)+buttons.length)%buttons.length;
          buttons[index]?.focus();
        }else return;
        e.stopPropagation();e.preventDefault();
      };
      node.onclick=async e=>{
        const b=e.target.closest('[data-op]');if(!b)return;
        const op=b.dataset.op;
        if(scope!==threadGroupKey()||!state.threads.some(t=>t.id===id)){C.close();return;}
        if(menus[op]){reveal(b,true);return;}
        hide();C.close();
        try{
          if(op==='rename')return renameThread(id);
          if(op==='pin')return toggleThreadPin(id);
          if(op==='unread'){
            if(unread){state.unread.delete(id);flags.unread.delete(id);}
            else{flags.unread.add(id);state.unread.add(id);}
            storeFlags(flags);renderThreads();return;
          }
          if(op==='settings')return threadMenu(id);
          if(op==='archive')return archiveThread(id);
          if(op==='create-group')return editThreadGroup(undefined,id);
          if(op.startsWith('group:'))return moveThreadToGroup(id,op.slice(6),scope);
          if(op==='branch'){
            if(id!==state.thread?.id)await openThread(id);
            if(scope!==threadGroupKey()||state.thread?.id!==id||state.hydrating)return toast('会话仍在加载，请稍后再创建分支。');
            return EXECUTOR==='antigravity'?agyTools.branch():forkOutput('branch');
          }
          if(op==='export'||op==='export-all')return await saveOutput(await api('action',{action:'export',thread:id,includeTools:op==='export-all'}));
          await rpc('copy',{text:({title:thread.title,path:thread.workspace,id})[op]});toast('已复制');
        }catch(error){toast(error.message);}
      };
    },{label:'会话操作',width:190,align:'left',className:'wb-chat-actions wb-thread-popup',point});
  }
  sidebar.addEventListener('contextmenu',event=>{
    const row=event.target.closest('.wb-thread-row'),anchor=row?.querySelector('[data-thread]');
    if(!anchor){
      const heading=event.target.closest('.wb-project-heading');
      const project=heading?.querySelector('[data-project-menu]'),group=heading?.querySelector('[data-group-menu]');
      if(project||group){event.preventDefault();C.close();if(project)projectMenu(project.dataset.projectMenu);else groupActions(group.dataset.groupMenu,group);}
      return;
    }
    if(event.target.closest('input'))return;
    event.preventDefault();event.stopPropagation();
    threadActions(anchor.dataset.thread,anchor,event.clientX||event.clientY?{x:event.clientX,y:event.clientY}:null);
  });
  sidebar.addEventListener('keydown',e=>{
    if(e.key==='F2'&&e.target.dataset.thread){e.preventDefault();renameThread(e.target.dataset.thread);return;}
    if(e.shiftKey&&e.key==='F10'&&e.target.dataset.thread){e.preventDefault();threadActions(e.target.dataset.thread,e.target);}
  });
  let draggedThread=null,groupDropTarget=null;
  function setGroupDropTarget(target){
    groupDropTarget?.classList.remove('wb-group-drop-target');
    groupDropTarget=target;
    groupDropTarget?.classList.add('wb-group-drop-target');
  }
  sidebar.addEventListener('dragstart',event=>{
    const thread=event.target.closest('.wb-thread[draggable=true]'),scope=threadGroupKey();
    if(!thread||!scope)return;
    draggedThread={id:thread.dataset.thread,scope};
    event.dataTransfer.setData('application/x-pokecode-thread',draggedThread.id);
    event.dataTransfer.effectAllowed='move';
  });
  sidebar.addEventListener('dragover',event=>{
    const group=event.target.closest('[data-thread-group]');
    if(!group||!draggedThread||draggedThread.scope!==threadGroupKey()){setGroupDropTarget(null);return;}
    event.preventDefault();event.dataTransfer.dropEffect='move';
    if(group!==groupDropTarget)setGroupDropTarget(group);
  });
  sidebar.addEventListener('dragleave',event=>{if(groupDropTarget&&!groupDropTarget.contains(event.relatedTarget))setGroupDropTarget(null);});
  sidebar.addEventListener('drop',event=>{
    const group=event.target.closest('[data-thread-group]'),drag=draggedThread;
    setGroupDropTarget(null);draggedThread=null;
    if(!group||!drag||event.dataTransfer.getData('application/x-pokecode-thread')!==drag.id)return;
    event.preventDefault();
    try{moveThreadToGroup(drag.id,group.dataset.threadGroup,drag.scope);}catch(error){toast(error.message);}
  });
  document.addEventListener('dragend',()=>{draggedThread=null;setGroupDropTarget(null);});  async function threadMenu(id) {
    const thread=state.threads.find(x=>x.id===id);if(!thread)return;
    showModal(`${itemSettingsHeading('会话设置')}<label for="wb-thread-title">会话名称</label><input id="wb-thread-title" value="${h(thread.title)}">${itemSettingsLocation(thread.target,thread.workspace)}<div class="wb-modal-buttons"><button class="wb-action wb-item-secondary" id="wb-archive">归档</button><button class="wb-action" data-dismiss>取消</button><button class="wb-action primary" id="wb-rename">保存</button></div>`);
    finishItemSettings('#wb-thread-title');
    $('#wb-rename').onclick=async()=>{try{await api('update',{thread:id,title:$('#wb-thread-title').value});closeModal();await refresh();if(state.thread?.id===id){state.thread=state.threads.find(x=>x.id===id);renderHeader();}}catch(e){toast(e.message);}};
    $('#wb-archive').onclick=()=>archiveThread(id,true);
  }
  async function desktopAction(action) {
    try{
      if(action==='connect'){accountDialog();return;}
      if(action==='saved') { if(!window.pokeCodeLegacyConnectSaved)throw new Error('连接恢复入口尚未就绪');await window.pokeCodeLegacyConnectSaved();await refresh();return; }
      if(!state.connection.connected){toast('先恢复或配置 VPS 的 SSH 连接。');return;}
      if(action==='open')await rpc('desktop');
    }catch(e){toast(e.message);}
  }
  async function feature(action) {
    if(action==='connection'){accountDialog();return;}
    if(action==='cloud'){try{await rpc('cloud.open');}catch(e){toast(e.message);}return;}
    if(action==='clients'){
      if(!window.pokeCodeOpenClientSettings)return toast('请先连接服务器并完成相关组件安装。');
      window.showScreen?.('api');
      return window.pokeCodeOpenClientSettings();
    }
    if(window.pokeCodeFeaturePages?.supports(action)){
      try{await window.pokeCodeFeaturePages.open(action,null);}catch(e){toast(e.message);}
    }
  }
  shell.addEventListener('click',async event=>{
    const button=event.target.closest('button');if(!button)return;
    if(button.dataset.projectOpen||button.dataset.projectNew){const project=state.projects.find(p=>p.id===(button.dataset.projectOpen||button.dataset.projectNew));if(project)selectProject(project);}
    if(button.dataset.projectMenu)projectMenu(button.dataset.projectMenu);
    if(button.dataset.projectFold)toggleProject(button.dataset.projectFold);
    if(button.dataset.view){if(button.dataset.view==='chat')resetChat();else navigate(button.dataset.view);}
    if(button.dataset.setupServer)showServerSetup(button.dataset.setupServer);
    if(button.dataset.thread)void openThread(button.dataset.thread);
    if(button.dataset.quickPin)toggleThreadPin(button.dataset.quickPin);
    if(button.dataset.quickArchive)void archiveThread(button.dataset.quickArchive);
    if(button.dataset.menu)threadActions(button.dataset.menu,button);
    if(button.dataset.groupFold){
      const id=button.dataset.groupFold;
      try{saveThreadGroups(threadGroups().map(group=>group.id===id?{...group,collapsed:!group.collapsed}:group));sidebar.querySelector(`[data-group-fold="${CSS.escape(id)}"]`)?.focus({preventScroll:true});}catch(error){toast(error.message);}
    }
    if(button.dataset.groupMenu)groupActions(button.dataset.groupMenu,button);
    if(button.dataset.start==='project'){if(state.online)locationDialog();else accountDialog();}
    if(button.dataset.start==='desktop'||button.dataset.start==='features')navigate('desktops');
    if(button.dataset.desktop)await desktopAction(button.dataset.desktop);
    if(button.dataset.feature)await feature(button.dataset.feature);
    if(['output-notifications','output-sound'].includes(button.dataset.settings)){
      const action=button.dataset.settings,key=action==='output-sound'?'sound':'notifications',focused=document.activeElement===button;
      const mayRestore=()=>focused&&[button,document.body,document.documentElement].includes(document.activeElement);
      button.disabled=true;
      try{state.outputPreferences=await api('outputPreferences',{[key]:!state.outputPreferences[key]});const focus=mayRestore();renderPage();if(focus&&state.view==='settings'&&!modal.open)$('#wb-page').querySelector(`[data-settings="${action}"]`)?.focus({preventScroll:true});}
      catch(e){const focus=mayRestore();button.disabled=false;if(focus&&button.isConnected)button.focus({preventScroll:true});toast(e.message);}
    }
    if(button.dataset.clientSetting)clientFeatures?.action(button.dataset.clientSetting);
    if(button.hasAttribute('data-theme-toggle')){C?.close();setTheme(document.body.classList.contains('wb-light')?'dark':'light');if(state.view==='settings'&&!state.archiveSettings)renderPage();}
    if(button.dataset.settings==='archive-history'){state.usageSettings=false;state.serverSettings=null;state.archiveSettings=true;renderPage();}
    if(button.dataset.settings==='startup'){navigate('desktops');environments?.show($('#wb-page'),{startup:true});}
    if(button.dataset.settings==='diagnostics')void connectionDiagnostics();
    if(button.dataset.settings?.startsWith('agy-')){void Promise.resolve(agyTools?.open(button.dataset.settings.slice(4))).catch(error=>toast(error.message));return;}
    if(button.dataset.settings==='executor-account'){openExecutorAccount();return;}
    if(button.dataset.settings==='executor-config'){void editExecutorConfig();return;}
    if(button.dataset.settings==='claude-accounts')void claudeAccounts?.manage();
    if(button.dataset.settings==='cli-memory')void editCliMemory();
    if(button.dataset.settings==='checkpoint-storage')void checkpointStorage().catch(e=>toast(e.message));
    if(button.dataset.settings==='usage'){state.serverSettings=null;state.usageSettings=true;renderPage();}
    if(button.dataset.settings==='connection')openServers();
    if(button.dataset.settings==='services')$('#services-entry').click();
    if(button.dataset.settings==='models')void updateModels();
    if(button.dataset.settings==='shortcuts')shortcuts();
    if(button.dataset.theme){setTheme(button.dataset.theme);renderPage();}
    if(button.dataset.detail)void details(button.dataset.detail);
    if(button.dataset.output){const block=M.project(state.events,state.run).find(x=>x.id===button.dataset.output);if(block)void details('tools',block);}
    if(button.hasAttribute('data-remove-attachment')){state.loadedSubmissionDraft=null;state.attachments.splice(+button.dataset.removeAttachment,1);saveDraft();renderComposer();$('#wb-input').focus();}
    if(button.hasAttribute('data-preview-attachment')){const epoch=state.epoch,item=state.attachments[+button.dataset.previewAttachment];if(item?.attachment?.source?.type==='base64')previewBinary({name:item.name,source:item.attachment.source});else if(item?.attachment?.source?.type==='text')previewOutput(item.attachment.source.data,item.name);if(modal.open)modal.addEventListener('close',()=>{if(epoch===state.epoch&&state.view==='chat')$('#wb-input').focus();},{once:true});}
    if(button.id==='wb-toggle-queue'){state.queueExpanded=!state.queueExpanded;renderQueue();}
    if(button.dataset.queueCancel){try{await api('queue',{thread:state.thread.id,action:'cancel',run:button.dataset.queueCancel});await poll();}catch(e){error(e.message);}}
    if(button.dataset.queueEdit){try{await editQueueMessage(button.dataset.queueEdit);}catch(e){toast(e.message);}}
    if(button.dataset.queueMove){const run=button.dataset.queueMove,order=state.queue.map(v=>v.id),index=order.indexOf(run),next=index+(+button.dataset.direction);if(index>=0&&next>=0&&next<order.length){[order[index],order[next]]=[order[next],order[index]];try{await api('queue',{thread:state.thread.id,action:'reorder',order});await poll();}catch(e){toast(e.message);}}}
    if(button.dataset.queueNow){button.disabled=true;try{await api('queue',{thread:state.thread.id,run:button.dataset.queueNow,interruptRun:state.run?.id,action:'now'});await poll();}catch(e){toast(e.message);}finally{if(button.isConnected)button.disabled=false;}}
    if(button.hasAttribute('data-queue-pause')){try{await api('queue',{thread:state.thread.id,action:'pause'});await poll();}catch(e){toast(e.message);}}
    if(button.hasAttribute('data-queue-resume')){try{await api('queue',{thread:state.thread.id,action:'resume'});await poll();}catch(e){error(e.message);}}
    if(button.dataset.choice){
      const id=button.dataset.choice,index=+button.dataset.index,block=M.project(state.events,state.run).find(b=>b.id===id),draft=state.answers.get(id)||{},item=draft[index]||{selected:[],text:''},value=button.dataset.value;
      item.selected=block?.input?.questions?.[index]?.multiSelect?(item.selected.includes(value)?item.selected.filter(v=>v!==value):[...item.selected,value]):[value];draft[index]=item;state.answers.set(id,draft);
      for(const choice of button.closest('fieldset').querySelectorAll('[data-choice]'))choice.setAttribute('aria-pressed',String(item.selected.includes(choice.dataset.value)));
    }
    if(button.dataset.submitAnswer){
      const id=button.dataset.submitAnswer,block=M.project(state.events,state.run).find(b=>b.id===id),draft=state.answers.get(id)||{},answers={};
      for(const [index,q] of (block?.input?.questions||[]).entries()){const item=draft[index]||{};const value=[...(item.selected||[]),item.text?.trim()].filter(Boolean).join('；');if(!value){toast('请回答全部问题后提交。');return;}answers[q.question]=value;}
      await send({id,value:{answers}});
    }
    if(button.dataset.declineAnswer)await send({id:button.dataset.declineAnswer,value:{},declined:true});
    if(button.dataset.toolDecision){const id=button.dataset.toolDecision,block=M.project(state.events,state.run).find(b=>b.id===id),question=block?.input?.questions?.[0]?.question;if(question)await send({id,value:{answers:{[question]:button.dataset.allow==='true'?'允许一次':'拒绝'}},...(button.dataset.allow==='true'?{}:{declined:true})});}
    if(button.dataset.approve){const approved=button.dataset.allow==='true';if(approved)state.permission='manual';await send({id:button.dataset.approve,value:{approved}});}
  });
  shell.addEventListener('input',event=>{const node=event.target;if(!node.dataset.answerText)return;const draft=state.answers.get(node.dataset.answerText)||{},index=+node.dataset.index;draft[index]={...(draft[index]||{selected:[]}),text:node.value};state.answers.set(node.dataset.answerText,draft);});
  function updateThemeToggle(){const button=$('#wb-theme-toggle');if(!button)return;const light=document.body.classList.contains('wb-light'),target=light?'dark':'light';if(button.dataset.targetTheme===target)return;button.dataset.targetTheme=target;button.innerHTML=icon(light?'moon':'sun');const label=light?'切换为深色':'切换为浅色';button.title=label;button.setAttribute('aria-label',label);}
  function setTheme(theme){document.body.classList.toggle('wb-light',theme==='light');document.documentElement.classList.toggle('wb-light',theme==='light');updateThemeToggle();localStorage.setItem('safecode.theme',theme);if(window.chrome?.webview&&window.__pokeCodePlatform!=='macos')void rpc('window.theme',{theme}).catch(()=>{});}
  function shortcuts(){showModal('<h2>快捷键</h2><div class="wb-shortcut"><span>新聊天</span><kbd>Ctrl N</kbd></div><div class="wb-shortcut"><span>搜索会话</span><kbd>Ctrl K</kbd></div><div class="wb-shortcut"><span>收起侧栏</span><kbd>Ctrl \\</kbd></div><div class="wb-shortcut"><span>发送 / 换行</span><kbd>Enter / Shift Enter</kbd></div><div class="wb-shortcut"><span>关闭面板</span><kbd>Esc</kbd></div><div class="wb-modal-buttons"><button class="wb-action" data-dismiss>完成</button></div>');}
  shell.addEventListener('change',event=>{if(event.target.id==='wb-theme'){setTheme(event.target.value);renderPage();}});
  windowMenus.onclick=event=>{
    const button=event.target.closest('[data-window-menu]');if(!button||!C)return;
    const menus=[
      [['新聊天','Ctrl N',resetChat],['多开应用','',()=>rpc('window.mode.choose')],['选择项目','',locationDialog],['服务器','',()=>navigate('desktops')],['退出 '+EXECUTOR_NAME+' 窗口','',()=>rpc('window.exit')]],
      [['聚焦输入框','',()=>{navigate('chat');$('#wb-input').focus();}],['复制最后回复','',async()=>{const b=M.project(state.events,state.run).findLast(b=>b.kind==='delta');if(b)await rpc('copy',{text:b.text});}]],
      [['收起 / 展开侧栏','Ctrl \\',()=>$('#wb-collapse').click()],['执行详情','',()=>details('tools')],['深色主题','',()=>setTheme('dark')],['浅色主题','',()=>setTheme('light')],['设置','',()=>navigate('settings')]],
      [['快捷键','',shortcuts],['关于与反馈','',()=>$('#services-entry').click()],...(EXECUTOR==='claude'?[['CloudCLI 原会话','',()=>feature('cloud')]]:[])]
    ];
    const items=menus[+button.dataset.windowMenu];
    C.menu(button,items.map(([label,key],i)=>`<button class="wb-menu-command" data-command="${i}"><span>${h(label)}</span><kbd>${h(key)}</kbd></button>`).join(''),node=>{for(const item of node.querySelectorAll('[data-command]'))item.onclick=async()=>{C.close();try{await items[+item.dataset.command][2]();}catch(e){toast(e.message);}};},{label:button.textContent,width:240,align:'left'});
  };
  modal.addEventListener('click',e=>{if(e.target.closest('[data-dismiss]'))closeModal();});
  $('#wb-cli-pin').onclick=async()=>{
    const thread=state.thread?.id,server=state.connection.serverId,prior=state.cliProcess;
    if(!thread||!prior||state.cliPinSaving)return;
    state.cliPinSaving=true;renderCliProcess();
    try{
      const result=await rpc('workbench.action',{action:'cli-pin',thread,pinned:!prior.pinned,_server:server});
      if(thread===state.thread?.id&&server===state.connection.serverId){
        state.cliProcess={...state.cliProcess,...result};
        toast(result.pinned?'CLI 已设为常驻':'已取消 CLI 常驻');
      }
    }catch(error){toast(error.message);}
    finally{state.cliPinSaving=false;renderCliProcess();}
  };
  $('#wb-home').onclick=resetChat;
  homeShortcut.onclick=()=>{closeSidebarPeek();resetChat();};
  $('#wb-mode-switch').onclick=()=>void rpc('window.mode.choose');
  if(EXECUTOR==='antigravity'){document.body.classList.add('wb-antigravity');$('#wb-input').placeholder='与 Antigravity 一起工作…';for(const img of document.querySelectorAll('.wb-account-avatar img'))img.src='../assets/icons/antigravity.svg';}
  $('#wb-collapse').onclick=()=>animateWorkspace(()=>{const peeking=sidebarPeeking;closeSidebarPeek();sidebarChoice=peeking?false:!shell.classList.contains('sidebar-collapsed');if(!sidebarChoice&&shell.classList.contains('has-details')&&!shell.classList.contains('details-expanded')&&innerWidth<preferredSidebarWidth()+581){detailsAutoHidden=true;detailsCompactPinned=false;setDetails(false,true);}fitWorkspace();workspaceSession?.schedule();},sidebarMotion);$('#wb-add-project').onclick=locationDialog;
  $('#wb-add-thread-group').onclick=()=>editThreadGroup();
  $('#wb-location').onclick=()=>{const id=(state.thread||state.location).projectId;if(id)projectMenu(id);else locationDialog();};$('#wb-account').onclick=accountDialog;
  $('#wb-toggle-details').onclick=()=>animateWorkspace(()=>{if(shell.classList.contains('has-details')){state.details=null;setDetails(false);}else{state.details=sidePane?.active?.type||null;sidePane?.resume();}});
  $('#wb-new-detail-tab').onclick=()=>sidePane?.open('home');
  $('#wb-expand-details').onclick=()=>animateWorkspace(()=>{expandDetails(!shell.classList.contains('details-expanded'));fitWorkspace();workspaceSession?.schedule();});
  $('#wb-find').onclick=()=>{const input=$('#wb-search');input.hidden=!input.hidden;if(!input.hidden)input.focus();};
  $('#wb-search').oninput=renderThreads;$('#wb-model').onchange=e=>{state.model=e.target.value;saveModelChoice();};
  function changeOptions(options){
    if(busy()){
      if(EXECUTOR!=='claude'||!Object.hasOwn(options,'effort')||state.pendingQuestions?.length||state.sending||state.switching)return;
      state.nextEffortRun=state.run?.id;
      state.nextEffortThread=state.thread?.id;
      toast('新强度用于下一条消息，当前任务继续执行。');
    }
    Object.assign(state,options);const model=state.catalog.find(m=>m.id===state.model);if(state.effort!=='default'&&!model?.supported_effort_levels?.includes(state.effort))state.effort='default';$('#wb-model').value=state.model;saveModelChoice();if(Object.hasOwn(options,'effort'))rememberEffort();renderComposer();}
  $('#wb-model-trigger').onclick=()=>C?.modelMenu($('#wb-model-trigger'),state,changeOptions);
  $('#wb-permission').onclick=()=>C?.permissionMenu($('#wb-permission'),state,changeOptions);
  $('#wb-send').onclick=()=>void send();
  $('#wb-stop').onclick=()=>void stop();
  $('#wb-send-options').onclick=()=>C?.menu($('#wb-send-options'),'<button data-delivery="now">引导<small>'+guideNote()+'</small></button><button data-delivery="queue">加入队列<small>等当前回复完成后处理</small></button>',node=>{for(const b of node.querySelectorAll('[data-delivery]'))b.onclick=()=>{C.close();void send(null,b.dataset.delivery);};},{label:'发送方式',width:260});
  $('#wb-context').onclick=()=>$('#wb-context').parentElement.classList.toggle('show-context');
  $('#wb-context').onkeydown=e=>{if(e.key==='Escape'){e.stopPropagation();$('#wb-context').parentElement.classList.remove('show-context');$('#wb-context').blur();}};
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('.wb-context-anchor'))$('.wb-context-anchor')?.classList.remove('show-context');});
  $('#wb-attach').onclick=()=>void attachmentInput.pick();
  $('#wb-input').onkeydown=e=>{
    if(slash?.keydown(e))return;
    if(e.key!=='Enter'||e.shiftKey||e.isComposing)return;
    const modified=e.ctrlKey||e.metaKey;
    if(clientFeatures?.effective().send==='ctrl-enter'&&!modified)return;
    e.preventDefault();
    if(!$('#wb-send').disabled){
      const opposite=modified&&clientFeatures?.effective().send!=='ctrl-enter'&&busy()&&canGuide()&&!state.pendingQuestions?.length;
      void send(null,opposite?followupDelivery(true):undefined);
    }
  };
  $('#wb-input').oninput=()=>{state.loadedSubmissionDraft=null;scheduleInputResize();syncComposerButtons();saveDraft();};
  document.addEventListener('keydown',e=>{if(modal.open)return;if(e.ctrlKey&&e.shiftKey&&e.key.toLowerCase()==='f'){e.preventDefault();navigate('search');return;}if(e.ctrlKey&&e.key.toLowerCase()==='f'&&state.view==='chat'){e.preventDefault();output?.find();}if(e.ctrlKey&&e.key.toLowerCase()==='n'){e.preventDefault();resetChat();}if(e.ctrlKey&&e.key.toLowerCase()==='k'){e.preventDefault();$('#wb-search').hidden=false;$('#wb-search').focus();}if(e.ctrlKey&&e.key==='\\'){e.preventDefault();$('#wb-collapse').click();}if(e.key==='Escape'&&!modal.open){state.details=null;setDetails(false);}});
  function bindPaneResize(divider,readWidth,updateWidth,finish=()=>{},direction=1){
    divider.onpointerdown=e=>{
      if(e.button!==0)return;e.preventDefault();divider.dataset.pointerFocus='';divider.focus({preventScroll:true});
      const start=e.clientX,width=readWidth();let frame=0,next=width;
      shell.classList.add('wb-resizing');
      const apply=()=>{frame=0;updateWidth(next);};
      const move=ev=>{next=width+direction*(ev.clientX-start);if(!frame)frame=requestAnimationFrame(apply);};
      const up=()=>{if(frame){cancelAnimationFrame(frame);apply();}finish();shell.classList.remove('wb-resizing');window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',up);window.removeEventListener('blur',up);};
      window.addEventListener('pointermove',move);window.addEventListener('pointerup',up);window.addEventListener('pointercancel',up);window.addEventListener('blur',up);
    };
  }
  const sidebarDivider=$('#wb-sidebar-splitter');
  bindPaneResize(sidebarDivider,()=>$('.wb-sidebar').getBoundingClientRect().width,width=>{sidebarWidth=Math.round(Math.max(180,Math.min(sidebarLimit(),width)));fitWorkspace();},()=>{saveSidebarWidth();workspaceSession?.schedule();});
  sidebarDivider.ondblclick=()=>{sidebarWidth=null;saveSidebarWidth();fitWorkspace();};
  sidebarDivider.onblur=()=>{delete sidebarDivider.dataset.pointerFocus;};
  sidebarDivider.onkeydown=e=>{delete sidebarDivider.dataset.pointerFocus;if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();sidebarWidth=e.key==='Home'?180:e.key==='End'?sidebarLimit():Math.max(180,Math.min(sidebarLimit(),preferredSidebarWidth()+(e.key==='ArrowRight'?10:-10)));saveSidebarWidth();fitWorkspace();};
  bindPaneResize($('#wb-splitter'),()=>$('#wb-details').offsetWidth,width=>shell.style.setProperty('--wb-detail-width',Math.max(260,Math.min(700,width))+'px'),()=>workspaceSession?.schedule(),-1);
  $('#wb-transcript').addEventListener('click',e=>{const summary=e.target.closest('details[data-tool]>summary');if(summary&&!summary.parentElement.open)requestAnimationFrame(()=>{if(summary.parentElement.open)enter(summary.nextElementSibling,3,140);});});
  window.addEventListener('resize',()=>{clearLayoutMotion();if(!shell.classList.contains('has-details'))$('#wb-details').hidden=true;shell.classList.add('wb-window-resizing');clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>shell.classList.remove('wb-window-resizing'),160);if(layoutFrame)return;layoutFrame=requestAnimationFrame(()=>{layoutFrame=null;fitWorkspace();});});
  window.PokeCodeSync.start({state,preview,busy,outbox,poll,refresh,warmInactiveHistory});
  render();
  fitWorkspace();
  if(innerWidth>=1200)void details('home');
  window.pokeCodeWorkbench = {refresh,resetChat,navigate,showServerSetup,openManagement,managementInfo:()=>serverManagement?.info(),managementBusy:()=>serverManagement?.busy(),renderNavigation:renderThreads,beginServerSwitch,finishServerSwitch,openServers,accountStatus:()=>({subscription:claudeAccounts?.usage(state.thread,state.subscription)||state.subscription,account:EXECUTOR==='antigravity'?'Google 账号':claudeAccounts?.label(state.thread)||'默认账号',label:EXECUTOR==='antigravity'?'Antigravity 账号':'Claude 账号',supported:EXECUTOR==='antigravity'||!!state.capabilities.claude_accounts,connected:state.online&&!state.switching}),openAccounts:()=>{if(EXECUTOR==='antigravity'){C.close();openExecutorAccount();return;}if(!state.capabilities.claude_accounts)return;C.close();void claudeAccounts?.picker($('#wb-account'),state.thread,busy()||state.sending||state.switching||!!state.queue.length||!!state.pendingQuestions?.length);},background:backgroundOutput,
    transportReady:async id=>{
      const epoch=state.contextEpoch;
      if(state.switching||state.connection.serverId&&state.connection.serverId!==id)return;
      const pending=state.refreshing;
      if(pending)await pending;
      if(state.switching||epoch!==state.contextEpoch)return;
      if(!pending||!state.online||state.connection.connecting||!state.connection.apiRunning)await refresh();
      if(epoch===state.contextEpoch&&state.connection.serverId===id&&state.online&&!state.switching){
        if(state.thread&&!state.polling)void poll();
        warmInactiveHistory(true);
      }
    },
    flushSession:async token=>{
      // Transcripts can be reconstructed from the gateway. Never serialize
      // them on the native close path or wait for the display cache here.
      try{await workspaceSession?.flush({exiting:true});await rpc('workbench.sessionFlushed',{token,ok:true});}
      catch{await rpc('workbench.sessionFlushed',{token,ok:false});}
    },
    outputPreferences:value=>{state.outputPreferences=value;state.outputPreferencesLoaded=true;if(state.view==='settings')renderPage();},
    openNotification:async({thread,serverId})=>{try{if(serverId&&serverId!==state.connection.serverId)await window.PokeCodeServers.select(serverId);if(!serverId||serverId===state.connection.serverId)await openThread(thread);}catch(e){toast(e.message);}}};
})();
