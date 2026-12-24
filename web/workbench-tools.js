/* Workbench feature pages reuse the native controls and their operation guards. */
(() => {
  'use strict';
  const $=selector=>document.querySelector(selector);
  if(!$('#wb-shell'))return;
  const main=$('.wb-main'),page=document.createElement('section');
  page.id='wb-tool-page';page.className='wb-tool-page';page.hidden=true;
  page.innerHTML='<header class="wb-tool-page-head"><button type="button" class="wb-icon" data-tool-back aria-label="返回服务器管理" title="返回服务器管理"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12 4-6 6 6 6"/></svg></button><div><span class="wb-managed-server"></span><h2 id="wb-tool-page-title"></h2></div><button type="button" class="wb-icon" data-tool-back aria-label="关闭管理页面" title="关闭管理页面"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15"/></svg></button></header><div class="wb-tool-page-scroll"><div class="wb-tool-page-content"><p id="wb-tool-page-description"></p><p id="wb-tool-page-status" role="status"></p><div id="wb-tool-page-controls"></div><div id="wb-tool-page-forms"></div></div></div>';
  main.append(page);
  const controls=$('#wb-tool-page-controls'),forms=$('#wb-tool-page-forms'),status=$('#wb-tool-page-status');
  const routes={
    deploy:{title:'部署与修复',description:'安装和维护开发组件，查看各项状态。',nodes:['#connection-progress','#deployment-panel']},
    'mount-settings':{title:'目录挂载',description:'管理本机目录与服务器目录的映射。',cards:['#install-mount'],dialogs:['mount-dialog']},
    'host-manage':{title:'本机控制',description:'管理服务器访问这台电脑的授权和连接。',cards:['#host-manage'],dialogs:['host-dialog']},
    ip:{title:'网络与代理',description:'配置服务器入口、出口与代理。',cards:['#change-ips'],dialogs:['ip-policy-dialog','socks-dialog']}
  };
  let active=null,generation=0,returnFocus=null;
  const requestedDialogs=new Map(),dialogTriggers={'mount-settings':'mount-dialog','host-manage':'host-dialog','change-ips':'ip-policy-dialog','socks-experimental':'socks-dialog'};
  const mounted=[];
  function mount(node,target,show=true){
    if(!node||mounted.some(x=>x.node===node))return;
    const marker=document.createComment('workbench feature control');node.before(marker);
    mounted.push({node,marker,hidden:node.hidden});target.append(node);if(show)node.hidden=false;
  }
  function canClose(){
    if(window.pokeCodeManagement?.busy())return false;
    for(const {node} of mounted){
      if(node.tagName!=='DIALOG'||!node.open)continue;
      const cancel=new Event('cancel',{cancelable:true});
      if(!node.dispatchEvent(cancel))return false;
      const close=node.querySelector('.titlebar button.close');
      if(close?.disabled)return false;
    }
    return true;
  }
  function close({focus=true}={}){
    if(!active)return true;
    if(!canClose()){status.textContent='当前操作正在保存，请等待完成后返回。';return false;}
    window.pokeCodeManagement?.invalidateReads?.();
    active=null;generation++;
    for(const {node,marker,hidden} of mounted.splice(0).reverse()){
      if(node.tagName==='DIALOG'&&node.open)node.close();
      node.classList.remove('wb-inline-form');node.hidden=hidden;marker.replaceWith(node);
    }
    controls.replaceChildren();forms.replaceChildren();page.hidden=true;page.classList.remove('wb-gateway-page');main.classList.remove('wb-tool-active');
    if(focus&&returnFocus?.isConnected)returnFocus.focus();
    return true;
  }
  for(const id of new Set(Object.values(routes).flatMap(route=>route.dialogs||[]))){
    const dialog=$('#'+id);if(!dialog)continue;
    const showModal=dialog.showModal.bind(dialog);
    dialog.showModal=()=>{
      if(requestedDialogs.has(id)){const epoch=requestedDialogs.get(id);requestedDialogs.delete(id);if(epoch!==generation)return;}
      if(!active||!routes[active].dialogs?.includes(id))return showModal();
      mount(dialog,forms);dialog.classList.add('wb-inline-form');
      if(!dialog.open)dialog.show();
      dialog.querySelector('input:not([disabled]),select:not([disabled]),button:not([disabled])')?.focus();
      dialog.scrollIntoView({block:'nearest',behavior:'instant'});
    };
  }
  function button(label,handler){const node=document.createElement('button');node.type='button';node.className='wb-action';node.textContent=label;node.onclick=handler;return node;}
  async function open(action,trigger,server){
    const bound=window.pokeCodeManagement?.info();
    if(!bound){await window.pokeCodeWorkbench?.openManagement(server,action);return;}
    if(server&&server.id!==bound.id)throw Error('管理服务器已变化，请返回服务器列表。');
    if(!routes[action]||!close({focus:false}))return;
    active=action;const epoch=++generation;returnFocus=trigger;
    const route=routes[action];page.querySelector('.wb-managed-server').textContent=bound.name+' · '+bound.username+'@'+bound.host+(bound.port!==22?':'+bound.port:'');$('#wb-tool-page-title').textContent=route.title;$('#wb-tool-page-description').textContent=route.description;
    status.textContent='';page.hidden=false;main.classList.add('wb-tool-active');
    for(const selector of route.nodes||[])mount($(selector),controls,selector!=='#connection-progress');
    for(const selector of route.cards||[])mount($(selector)?.closest('article'),controls);
    if(action==='deploy'){
      const actions=document.createElement('div');actions.className='wb-tool-shortcuts';actions.setAttribute('role','group');actions.setAttribute('aria-label','服务器设置');
      for(const [label,id] of [['工作账户','account-card'],['桌面显示设置','desktop-resolution']])actions.append(button(label,()=>$('#'+id)?.click()));
      controls.append(actions);
    }
    page.querySelector('[data-tool-back]').focus();
    try{
      if(!window.pokeCodeRpc){status.textContent='界面预览：连接服务器后可使用这些操作。';return;}
      const connected=await window.pokeCodeManagement.loadWorkspace(bound);
      if(!connected&&epoch===generation)status.textContent='此服务器尚未连接，请返回服务器列表重试。';
    }catch(e){if(epoch===generation)status.textContent=e.message;}
  }
  page.addEventListener('click',event=>{if(event.target.closest('[data-tool-back]'))close();});
  document.addEventListener('click',event=>{
    const trigger=event.target.closest('button');if(!trigger)return;
    if(window.pokeCodeWorkbench?.managementBusy()&&trigger.matches('[data-view],#wb-home,[data-thread],#wb-add-project,[data-project-open],#wb-account')){event.preventDefault();event.stopImmediatePropagation();status.textContent='当前管理操作正在处理，请稍候。';return;}
    if(active&&dialogTriggers[trigger.id])requestedDialogs.set(dialogTriggers[trigger.id],generation);
    if(routes[trigger.dataset.feature]){event.preventDefault();event.stopImmediatePropagation();void open(trigger.dataset.feature,trigger);return;}
    if(active&&(trigger.matches('[data-view],#wb-home,[data-thread],#wb-add-project,[data-project]'))&&!close({focus:false})){event.preventDefault();event.stopImmediatePropagation();}
  },true);
  document.addEventListener('keydown',event=>{
    if(active&&event.ctrlKey&&event.key.toLowerCase()==='n'&&!document.querySelector('dialog:modal')){if(!close({focus:false})){event.preventDefault();event.stopImmediatePropagation();}return;}
    if(!active||event.key!=='Escape'||document.querySelector('dialog:modal'))return;
    event.preventDefault();event.stopImmediatePropagation();close();
  },true);
  // Keep legacy operation bindings, but give every secondary form a visible close control.
  for(const dialog of document.querySelectorAll('dialog:not(#wb-modal)')){
    dialog.classList.add('wb-settings-dialog');
    const header=dialog.querySelector(':scope > .titlebar');if(!header)continue;
    const closer=header.querySelector('button.close');
    if(closer){closer.setAttribute('title','关闭');if(!closer.getAttribute('aria-label'))closer.setAttribute('aria-label','关闭');}
  }
  if($('#desktop-key-title'))$('#desktop-key-title').textContent='模型接入';
  window.pokeCodeFeaturePages={open,close,supports:action=>Object.hasOwn(routes,action)};
})();
