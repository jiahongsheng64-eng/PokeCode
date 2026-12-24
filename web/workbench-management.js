/* Server management owns an explicit native lease; the chat selection stays unchanged. */
(() => {
  'use strict';
  const h=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const groups=[
    ['环境与模型',[
      ['desktop','部署与修复','工作用户、桌面与开发环境','deploy']
    ]],
    ['资源与连接',[
      ['folder','目录挂载','本机与此服务器的目录映射','mount-settings'],
      ['shield','本机访问','此服务器的本机授权与回连','host-manage'],
      ['network','网络与代理','网络入口、出口和代理设置','ip'],
      ['check','连接诊断','检查 SSH、模型和本机通道','diagnostics']
    ]]
  ];
  function create({rpc,icon,navigate,edit,notify}){
    let selected=null,root=null,opening=false,epoch=0,diagnosing=false;
    const busy=()=>opening||window.pokeCodeManagement?.busy()===true;
    function close(){
      if(!selected&&!opening)return true;
      if(busy()||window.pokeCodeFeaturePages?.close({focus:false})===false)return false;
      if(window.pokeCodeManagement?.close()===false)return false;
      selected=null;root=null;diagnosing=false;epoch++;return true;
    }
    async function open(server){
      if(!server?.id)throw Error('请先选择服务器。');
      if(!close())throw Error('当前管理操作正在处理，请稍候。');
      selected={...server};opening=true;const version=++epoch;navigate('features');
      try{
        if(!window.pokeCodeManagement)throw Error('请更新客户端后使用服务器管理。');
        const lease=await window.pokeCodeManagement.open(server.id);if(version!==epoch)return;
        selected={...selected,...lease};render(root);
      }catch(error){if(version===epoch){selected.error=error.message;render(root);}}
      finally{if(version===epoch){opening=false;render(root);}}
    }
    function render(container){
      if(container)root=container;if(!root||!selected)return;
      if(root.dataset.managementId===selected.id&&root.querySelector('.mg-server-content')&&!opening&&!selected.error){syncHeader();return;}
      root.dataset.managementId=selected.id;root.onclick=null;
      root.innerHTML=`<section class="mg-server-page"><button class="mg-server-back" data-management-back>${icon('chevron')}服务器</button><header class="mg-server-head"><span class="mg-server-symbol">${icon('desktop')}</span><div><h2>${h(selected.name||selected.host)}</h2><p>${h(selected.username?selected.username+'@':'')}${h(selected.host)}${selected.port&&selected.port!==22?':'+selected.port:''}</p></div><button class="wb-action" data-management-edit>连接设置</button></header><p class="mg-server-note">管理操作仅应用于此服务器，聊天工作空间保持原选择。</p><div class="mg-server-feedback" role="status">${opening?'正在连接管理入口…':h(selected.error||'')}</div>${!opening&&!selected.error?`<div class="mg-server-content">${groups.map(([title,items])=>`<section class="mg-server-group"><h3>${title}</h3><div>${items.map(([symbol,label,description,action])=>`<button class="mg-server-tool" data-management-action="${action}"><span class="mg-server-tool-icon">${icon(symbol)}</span><span><strong>${label}</strong><small>${description}</small></span>${icon('chevron')}</button>`).join('')}</div></section>`).join('')}<section class="mg-server-diagnostics" hidden aria-label="连接检查结果"></section></div>`:''}${selected.error?'<button class="wb-action" data-management-retry>重试</button>':''}</section>`;
      root.onclick=async event=>{
        const button=event.target.closest('button');if(!button)return;
        if(button.hasAttribute('data-management-back')){if(!close()){notify('当前管理操作正在处理，请稍候。');return;}navigate('desktops');return;}
        if(button.hasAttribute('data-management-edit')){const id=selected.id;if(!close()){notify('当前管理操作正在处理，请稍候。');return;}edit({editId:id});return;}
        if(button.hasAttribute('data-management-retry')){const server={...selected};await open(server);return;}
        const action=button.dataset.managementAction;if(!action)return;
        if(action==='diagnostics'){await diagnose();return;}
        if(busy()){notify('当前管理操作正在处理，请稍候。');return;}
        await window.pokeCodeFeaturePages?.open(action,button,selected);
      };
    }
    function syncHeader(){const header=root?.querySelector('.mg-server-head');if(!header)return;header.querySelector('h2').textContent=selected.name||selected.host;}
    async function diagnose(){
      if(busy()||diagnosing)return;diagnosing=true;const version=epoch,box=root.querySelector('.mg-server-diagnostics');box.hidden=false;box.innerHTML='<p role="status">正在检查此服务器的连接…</p>';box.scrollIntoView({block:'nearest',behavior:'smooth'});
      try{
        const value=await window.pokeCodeManagement.rpc('workbench.diagnostics');if(epoch!==version||!box.isConnected)return;
        box.innerHTML=`<h3>连接检查</h3>${value.checks.map(c=>`<div class="mg-check-row"><span class="mg-check-icon ${c.ok?'ok':''}">${icon(c.ok?'check':'clock')}</span><div><strong>${h(c.name)} · ${c.ok?'可用':'待处理'}</strong><p>${h(c.message)}</p></div></div>`).join('')}<small>检查于 ${h(new Date(value.checkedAt).toLocaleTimeString())}</small>`;
      }catch(error){if(box.isConnected)box.textContent=error.message;}
      finally{if(version===epoch)diagnosing=false;}
    }
    return{open,render,close,busy,info:()=>selected};
  }
  window.PokeCodeServerManagement={create};
})();
