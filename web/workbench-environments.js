/* Saved-server desktop cards and startup preferences. Every action carries its server ID. */
(() => {
  'use strict';
  const executorName=window.__pokeCodeExecutor==='antigravity'?'Antigravity':'Claude',executorLogin=window.__pokeCodeExecutor==='antigravity'?'~/.local/bin/agy acp --login':'claude auth login';
  const h=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function create({rpc,icon,manage,manageServer,select,connection,legacy}){
    let host=null,epoch=0,timer=null,snapshot=null,loading=false,focusId='';
    const pending=new Set(),messages=new Map(),setup=new Map(),checks=new Set(),attempted=new Set(),operations=new Map(),consents=new Set();
    const active=(root,version)=>host===root&&root.isConnected&&version===epoch;
    function hide(){epoch++;host=null;clearTimeout(timer);loading=false;}
    function focus(id){focusId=id;reveal();}
    function reveal(){const card=host&&[...host.querySelectorAll('[data-environment]')].find(c=>c.dataset.environment===focusId);if(card){card.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});card.querySelector('.env-setup')?.focus({preventScroll:true});focusId='';}}
    const environment=(action,id)=>window.pokeCodeConnections?.environment?window.pokeCodeConnections.environment(action,id):rpc('servers.'+action,{id});
    async function inspectSetup(id,root,version){
      if(checks.has(id)||pending.has(id))return;
      attempted.add(id);checks.add(id);if(active(root,version))renderCards(root);
      try{const result=await environment('setupStatus',id);if(result?.status){setup.set(id,result.status);if(!result.status.gatewayReady||result.status.loggedIn!==true)consents.delete(id);messages.delete(id);}if(active(root,version)&&result?.servers)snapshot=result.servers;}
      catch(error){if(active(root,version))messages.set(id,error.message);}
      finally{checks.delete(id);if(active(root,version))renderCards(root);}
    }
    function setupGuide(s){
      if(s.ready&&setup.get(s.id)?.loggedIn===true&&setup.get(s.id)?.gatewayReady===true)return '';
      const value=setup.get(s.id),busy=pending.has(s.id)||checks.has(s.id)||s.operationPending||s.connecting;
      const button=(action,label,disabled=false)=>`<button class="wb-action" data-env-action="${action}" ${busy||disabled?'disabled':''}>${label}</button>`;
      const prepared=value?.gatewayReady===true,logged=value?.loggedIn===true;
      const stage=!s.connected?'连接服务器后，按以下步骤完成设置。':checks.has(s.id)?'正在检查接口与 '+executorName+' 登录状态…':operations.get(s.id)==='prepare'?'正在准备模型接口，首次安装可能需要几分钟。':!value?'先检查此服务器，确认下一步。':!prepared?'先准备模型接口，再完成 '+executorName+' 授权。':!logged?'接口已准备好，请在云端桌面完成 '+executorName+' 授权。':'登录已确认，检查连接后即可开始对话。';
      const feedback=messages.get(s.id)||(['error','attention','consent','local_setup'].includes(s.state)?s.message:''),notice=feedback?`<p class="env-setup-feedback" role="status">${h(feedback)}</p>`:'';
      const step=(n,title,done,current,body)=>`<li class="${done?'done':current?'current':''}" ${current?'aria-current="step"':''}><span class="env-step-number">${done?icon('check'):n}</span><div><strong>${title}<small>${done?'已完成':current?'下一步':'待完成'}</small></strong>${body}${current?notice:''}</div></li>`;
      return `<section class="env-setup" tabindex="-1" aria-label="${h(s.name)} 设置引导"><div class="env-setup-title"><h3>完成工作空间设置</h3>${button('setupStatus',checks.has(s.id)?'检查中…':'重新检查',!s.connected)}</div><p class="env-setup-note" role="status">${h(stage)}</p>${!value?notice:''}<ol>
        ${step(1,'准备模型接口',prepared,!!value&&!prepared,`<p>${prepared?'此服务器的模型接口已运行。':'安装必要组件并配置此服务器的模型接口。'}</p>${!prepared&&value?button('prepare',operations.get(s.id)==='prepare'?'正在准备…':'准备环境',!s.connected):''}`)}
        ${step(2,'登录 '+executorName,logged,prepared&&!logged,`<p>${logged?'已检测到工作用户的 '+executorName+' 登录。':value?.loggedIn===false?executorName+' 尚未登录，请在云端桌面的终端运行下方命令，并在云端浏览器完成授权。':'登录状态尚未确认，完成环境准备后重新检查。'}</p>${!logged&&prepared?`<div class="env-login-command"><code>${h(executorLogin)}</code>${button('copyLogin','复制命令')}</div><p>使用 ${h(value?.workUser||'工作用户')} 的终端，不在本机浏览器登录。完成后点击“重新检查”。</p><div class="env-step-actions">${s.desktopReady?button('desktop','打开云端桌面'):button('manage','部署云端桌面')}</div>`:''}`)}
        ${step(3,'检查模型并开始使用',false,prepared&&logged,`<p>确认模型接口和本机访问通道均可用；需要首次授权时会明确提示。</p>${consents.has(s.id)?'<p>此服务器需要访问本机命令行、文件和开发环境。请确认后继续。</p><label class="env-consent"><input type="checkbox" data-env-consent>允许此服务器访问本机</label>':''}${prepared&&logged?button('finishSetup',consents.has(s.id)?'授权并连接':'检查并连接'):''}`)}
      </ol></section>`;
    }
    function renderCards(root){
      const list=root.querySelector('.env-list');if(!list)return;
      list.querySelector('.env-loading')?.remove();
      const rows=snapshot?.servers||[],ids=new Set(rows.map(s=>s.id));
      for(const card of list.querySelectorAll('[data-environment]'))if(!ids.has(card.dataset.environment))card.remove();
      list.querySelector('.env-empty')?.remove();
      for(const s of rows){
        let card=[...list.children].find(c=>c.dataset.environment===s.id);
        if(!card){card=document.createElement('article');card.className='wb-server-card env-card';card.dataset.environment=s.id;list.append(card);}
        const busy=pending.has(s.id)||s.operationPending,ready=s.connected&&!s.connecting;
        const ssh=s.connecting?'连接中…':s.connected?'SSH 已连接':s.state==='error'?'暂时无法连接':s.state==='attention'?'等待确认身份':'未连接';
        const detail=setup.get(s.id);
        const model=detail?.loggedIn===false?executorName+' 待登录':s.ready&&detail?.loggedIn===true?'模型已就绪':s.connecting?'模型待连接':detail?.gatewayReady===false?'模型接口待准备':['consent','local_setup'].includes(s.state)?'本机访问待授权':s.state==='error'?'模型暂不可用':s.modelConfigured?'模型待检查':'等待设置';
        const message=s.ready&&detail?.loggedIn===true&&detail?.gatewayReady===true?(messages.get(s.id)||''):'';
        const markup=`<div class="wb-server-heading"><span class="wb-server-symbol">${icon('desktop')}</span><div class="env-identity"><h2>${h(s.name||s.host)}${s.current?'<span class="env-current">当前工作空间</span>':''}</h2><p>${h(s.username?s.username+'@':'')}${h(s.host)}${s.port&&s.port!==22?':'+s.port:''}</p></div></div><div class="env-status"><span><i class="env-dot ${s.connecting?'pending':s.connected?'ready':''}" aria-hidden="true"></i>${ssh}</span><span>${s.desktopReady?'桌面已就绪':'桌面未部署'}</span><span>${model}</span></div><div class="wb-server-buttons"><button class="wb-action primary" data-env-action="desktop" ${!ready||!s.desktopReady||busy?'disabled':''} title="${s.desktopReady?'查看此服务器的桌面':'此服务器尚未部署远程桌面'}">${icon('desktop')}打开桌面</button>${!s.connected?`<button class="wb-action" data-env-action="restore" ${s.connecting||busy?'disabled':''}>${s.connecting?'连接中…':'连接服务器'}</button>`:''}${s.ready?`<button class="wb-action" data-env-action="chat" ${busy?'disabled':''}>查看会话</button>`:''}<button class="wb-action env-manage" data-env-action="manage" ${busy?'disabled':''}>${icon('settings')}管理</button></div><p class="env-message" role="status" ${message?'':'hidden'}>${h(message)}${s.retryScheduled?' 将在后台重试。':''}</p>`;
        // Preserve keyboard focus and button hover while the status is unchanged.
        const fullMarkup=markup+setupGuide(s);
        if(card._markup!==fullMarkup){const focus=card.contains(document.activeElement)?document.activeElement.dataset.envAction:null;card.innerHTML=fullMarkup;card._markup=fullMarkup;if(focus)card.querySelector(`[data-env-action="${focus}"]`)?.focus({preventScroll:true});}
      }
      if(!rows.length)list.innerHTML='<div class="env-empty"><p>还没有保存的服务器。</p><button class="wb-action" data-env-add>添加服务器</button></div>';
      reveal();
    }
    function renderStartup(root){
      const details=root.querySelector('.env-startup');if(!details)return;
      if(!snapshot?.startup){details.hidden=true;return;}details.hidden=false;
      if(details.querySelector('form'))return;
      const settings=snapshot.startup;
      details.innerHTML=`<summary>启动连接<span class="env-startup-summary"></span></summary><form class="env-startup-form"><label>打开软件时<select name="mode"><option value="all">同时连接所有已保存服务器</option><option value="default">仅连接默认服务器</option><option value="manual">手动连接</option></select></label><label>默认工作空间<select name="defaultId"><option value="">上次使用的服务器</option>${snapshot.servers.map(s=>`<option value="${h(s.id)}">${h(s.name)} · ${h(s.host)}</option>`).join('')}</select></label><p>默认打开所选工作空间。其他连接在后台独立准备，失败时不会切换当前页面。</p><div class="env-startup-save"><button class="wb-action" type="submit">保存启动设置</button><span role="status" class="env-save-status">${h(settings.warning||'下次启动生效，当前连接保持。')}</span></div></form>`;
      const form=details.querySelector('form');form.elements.mode.value=settings.mode;form.elements.defaultId.value=settings.defaultId||'';
      const label=()=>{details.querySelector('.env-startup-summary').textContent={all:'同时连接',default:'仅默认服务器',manual:'手动连接'}[form.elements.mode.value];};label();
      form.onchange=label;
      form.onsubmit=async event=>{event.preventDefault();const button=form.querySelector('button'),status=form.querySelector('.env-save-status');button.disabled=true;
        try{const result=await rpc('servers.startup',{mode:form.elements.mode.value,defaultId:form.elements.defaultId.value});if(!root.isConnected)return;snapshot.startup=result;status.textContent='已保存，下次启动生效。';}
        catch(error){if(root.isConnected)status.textContent=error.message;}
        finally{if(root.isConnected)button.disabled=false;}
      };
    }
    async function load(root,version){
      if(!active(root,version)||loading)return;loading=true;
      try{
        const value=await rpc('servers.list');if(!active(root,version))return;
        if(!Array.isArray(value?.servers))throw Error('Saved-server list unavailable');
        snapshot=value;root.querySelector('.env-load-status').textContent='';renderCards(root);renderStartup(root);
        for(const s of snapshot.servers)if(s.connected&&!s.connecting&&!s.operationPending&&!attempted.has(s.id))void inspectSetup(s.id,root,version);
      }catch(error){
        if(!active(root,version))return;
        if(!snapshot){const c=connection();snapshot={servers:c?.host?[{id:c.serverId||'legacy',name:c.serverName||c.host,...c,desktopReady:c.desktopReady,current:true}]:[]};renderCards(root);}
        root.querySelector('.env-load-status').textContent='服务器列表暂未更新，可重试或管理连接。';
      }finally{if(active(root,version)){loading=false;clearTimeout(timer);timer=setTimeout(()=>void load(root,version),snapshot?.servers?.some(s=>s.connecting)?800:3000);}}
    }
    function show(root,{startup=false}={}){
      if(host===root&&root.querySelector('.env-list')){if(startup){const d=root.querySelector('.env-startup');if(d){d.open=true;d.scrollIntoView({block:'nearest'});}}return;}
      hide();host=root;snapshot=null;messages.clear();const version=epoch;
      root.innerHTML=`<div class="wb-page-intro env-intro"><div><h2>你的工作环境</h2><p>每台服务器独立连接，随时打开桌面或继续会话。</p></div><button class="wb-action" data-env-add>${icon('plus')}添加服务器</button></div><div class="env-list"><p class="env-loading">正在读取已保存服务器…</p></div><p class="env-load-status" role="status"></p><details class="env-startup" hidden ${startup?'open':''}></details><p class="wb-page-hint">关闭桌面窗口只结束查看，远程会话和其他服务器连接继续保持。</p>`;
      root.onclick=async event=>{
        const button=event.target.closest('button');if(!button)return;
        if(button.hasAttribute('data-env-add')){manage({add:true});return;}
        const action=button.dataset.envAction,card=button.closest('[data-environment]'),id=card?.dataset.environment;if(!action||!id)return;
        const server=snapshot?.servers.find(s=>s.id===id);if(!server)return;
        if(action==='manage'){try{await manageServer(server);}catch(error){messages.set(id,error.message);if(active(root,version))renderCards(root);}return;}
        if(action==='setupStatus'){void inspectSetup(id,root,version);return;}
        if(action==='copyLogin'){try{await rpc('copy',{text:executorLogin});messages.set(id,'登录命令已复制，请粘贴到此服务器工作用户的终端。');}catch(error){messages.set(id,error.message);}if(active(root,version))renderCards(root);return;}
        if(action==='finishSetup'){
          if(pending.has(id))return;
          const consent=consents.has(id)&&card.querySelector('[data-env-consent]')?.checked;
          if(consents.has(id)&&!consent){messages.set(id,'请先勾选本机访问授权。');renderCards(root);return;}
          pending.add(id);renderCards(root);
          try{await environment('check',id);const result=await select(id,{consent:!!consent,allowPending:true});if(result?.requiresLocalConsent)consents.add(id);if(result?.servers)snapshot=result.servers;if(result?.message)messages.set(id,result.message);if(!result?.ready&&!host){window.pokeCodeWorkbench.navigate('desktops');focus(id);}}
          catch(error){messages.set(id,error.message);}
          finally{pending.delete(id);if(host?.isConnected){renderCards(host);void load(host,epoch);}}return;
        }
        if(pending.has(id))return;pending.add(id);messages.delete(id);renderCards(root);
        try{
          if(action==='chat'){await select(id);return;}
          if(action==='prepare'){
            operations.set(id,'prepare');renderCards(root);
            const result=await environment('prepare',id);if(result?.status)setup.set(id,result.status);
            if(active(root,version)){if(result?.servers)snapshot=result.servers;messages.set(id,result?.status?.gatewayReady?'环境准备完成，请继续登录 Claude。':'环境尚未准备完成，请查看服务器管理中的部署结果。');}
            return;
          }
          let result;
          if(!snapshot.environmentActions){if(!server.current)throw Error('请先切换到此服务器。');await legacy(action==='desktop'?'open':action==='check'||action==='restore'?'saved':action);}
          else result=await (window.pokeCodeConnections?.environment?window.pokeCodeConnections.environment(action,id):rpc('servers.'+action,{id}));
          if(!active(root,version))return;
          if(result?.servers)snapshot=result.servers;
          if(result?.canceled)messages.set(id,'已取消，原连接保持。');
          else if(action==='restore'&&result?.message)messages.set(id,result.message);
        }catch(error){if(active(root,version))messages.set(id,error.message);}
        finally{pending.delete(id);operations.delete(id);if(active(root,version)){renderCards(root);void load(root,version);}}
      };
      void load(root,version);
    }
    return{show,hide,focus};
  }
  window.PokeCodeEnvironments={create};
})();
