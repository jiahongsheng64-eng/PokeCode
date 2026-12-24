(() => {
  'use strict';
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function create({request,scope,showModal,modal,notify,changed,getThread,isBusy}){
    let data={default:'default',accounts:[{id:'default',name:'默认账号'}]},loadedScope='',timer=null;
    const preferences=new Map();
    const quotaCache=new Map(),quotaPending=new Map();
    let watchedKey='',quotaTimer;
    function usage(thread,fallback){
      const account=selected(thread),key=scope()+':'+account;
      const saved=quotaCache.get(key);
      if(saved)return saved;
      if(account==='default'&&fallback&&(!fallback.account||fallback.account===account))return fallback;
      return {state:'unknown',windows:{},message:quotaPending.has(key)?'正在读取额度…':'连接后自动读取额度。'};
    }
    async function readUsage(thread){
      const observed=scope(),account=selected(thread),key=observed+':'+account;
      if(quotaPending.has(key))return quotaPending.get(key);
      const task=request({action:'usage',account,mode:'automatic'}).then(value=>{
        if(observed===scope())quotaCache.set(key,value);
        return value;
      }).catch(()=>{
        if(observed===scope())quotaCache.set(key,{...quotaCache.get(key),state:'unavailable',message:'额度读取失败，稍后会自动重试。'});
      }).finally(()=>quotaPending.delete(key));
      quotaPending.set(key,task);return task;
    }
    function watchUsage(thread,enabled){
      const key=enabled&&!document.hidden?scope()+':'+selected(thread):'';
      if(key===watchedKey)return;
      clearInterval(quotaTimer);
      watchedKey=key;
      if(!key)return;
      const sample=()=>{if(!document.hidden)void readUsage(thread).then(()=>{if(key===watchedKey)changed();}).catch(()=>{});};
      sample();
      quotaTimer=setInterval(sample,60_000);
    }
    window.addEventListener('pagehide',()=>watchUsage(null,false));
    async function refresh(){const observed=scope();const value=await request({action:'list'});if(observed!==scope())return;data=value;loadedScope=observed;changed();return value;}
    function selected(thread){return preferences.get(scope()+':'+(thread?.id||'new'))||thread?.claudeAccount||(loadedScope===scope()?data.default:'default')||'default';}
    function label(thread){return loadedScope!==scope()?'默认账号':data.accounts.find(a=>a.id===selected(thread))?.name||'Claude账号';}
    function choose(thread,id){if(!data.accounts.some(a=>a.id===id))throw Error('账号不存在');preferences.set(scope()+':'+(thread?.id||'new'),id);changed();}
    async function picker(anchor,thread,busy){
      if(busy){notify('请等待当前会话、队列和确认结束后再换账号。');return;}
      const observed=scope(),threadId=thread?.id;
      const current=()=>observed===scope()&&(!getThread||getThread()?.id===threadId);
      try{
        if(loadedScope!==scope())await refresh();
        if(!current()||!anchor.isConnected)return;
        const check='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 4 4 8-8"/></svg>';
        window.PokeCodeControls.menu(anchor,'<div class="claude-account-menu-heading">Claude 账号</div>'+data.accounts.map(a=>`<button type="button" class="claude-account-option" data-choice-option data-account-pick="${escape(a.id)}" aria-pressed="${a.id===selected(thread)}"><span>${escape(a.name)}</span>${a.id===selected(thread)?check:''}</button>`).join('')+'<div class="claude-account-menu-separator" role="separator"></div><button type="button" class="claude-account-option" data-choice-option data-account-manage>管理 Claude 账号</button>',node=>{
          for(const button of node.querySelectorAll('[data-account-pick]'))button.onclick=()=>{if(!current()){window.PokeCodeControls.close();return;}if(isBusy?.()){notify('请等待当前会话、队列和确认结束后再换账号。');return;}choose(thread,button.dataset.accountPick);window.PokeCodeControls.close();};
          node.querySelector('[data-account-manage]').onclick=()=>{window.PokeCodeControls.close();if(current())void manage();};
        },{label:'选择 Claude 账号',width:256,align:'left',className:'wb-claude-account-menu',boundary:anchor,initialFocus:'[aria-pressed=true]'});
      }catch(e){notify(e.message);}
    }
    async function manage(){
      clearTimeout(timer);const observed=scope();showModal('<h2>Claude账号</h2><p class="wb-modal-note">账号登录分别保存，会话由当前服务器统一管理。</p><div id="claude-account-list">正在读取…</div><form id="claude-account-add" class="client-inline"><input name="name" maxlength="64" placeholder="新账号名称" aria-label="新账号名称" required><button class="wb-action" type="submit">添加账号</button></form><p id="claude-account-feedback" role="status"></p><div id="claude-account-login"></div>');
      const container=modal.querySelector('#claude-account-list'),feedback=modal.querySelector('#claude-account-feedback'),login=modal.querySelector('#claude-account-login');
      const current=()=>modal.open&&container.isConnected&&observed===scope();
      const statuses=new Map();
      function rows(){container.innerHTML=data.accounts.map(a=>{const status=statuses.get(a.id);return `<div class="claude-account-row"><div><strong>${escape(a.name)}${a.id===data.default?' · 默认':''}</strong><small>${status?status.loggedIn?escape(status.email||'已登录'):'尚未登录':'点击检查登录状态'}</small></div><div><button class="wb-action" data-auth-status="${a.id}">检查</button><button class="wb-action" data-auth-login="${a.id}">登录</button><button class="wb-action" data-account-default="${a.id}" ${a.id===data.default?'disabled':''}>设为默认</button></div></div>`;}).join('');}
      async function poll(id){
        if(!current())return;
        try{
          const value=await request({action:'login-status',account:id});if(!current())return;
          if(value.state==='logged-in'){statuses.set(id,value.account);feedback.textContent='登录成功，可在左下角工作空间中选择此账号。';login.replaceChildren();rows();return;}
          if(value.state==='ended'){feedback.textContent='登录未完成，请重新开始授权。';return;}
          if(value.url&&!login.querySelector('[data-login-copy]')){
            // CLI terminal hyperlinks may append BEL and repeat their display text.
            const loginUrl=String(value.url).match(/https:\/\/[^\s\x00-\x1f\x7f<>"']+/)?.[0];
            const parsed=new URL(loginUrl);if(parsed.protocol!=='https:'||parsed.username||parsed.password||!['claude.ai','console.anthropic.com','platform.claude.com'].includes(parsed.hostname))throw Error('登录地址无效');
            login.innerHTML=`<p class="wb-modal-note">复制链接，在云端桌面的浏览器中完成授权，请勿在本机浏览器登录。如果显示授权码，请粘贴到下方。</p><button class="wb-action" type="button" data-login-copy>复制登录链接</button><form class="client-inline"><input aria-label="Claude授权码" type="password" autocomplete="off" placeholder="授权码"><button class="wb-action" type="submit">完成授权</button></form><button class="wb-action" data-login-cancel>取消登录</button>`;
            login.querySelector('[data-login-copy]').onclick=async event=>{
              const button=event.currentTarget;button.disabled=true;
              try{
                try{await navigator.clipboard.writeText(loginUrl);}
                catch{
                  login.querySelector('[data-login-manual]')?.remove();
                  const field=document.createElement('textarea');field.dataset.loginManual='';field.value=loginUrl;field.readOnly=true;field.setAttribute('aria-label','登录链接（手动复制）');login.append(field);field.focus();field.select();
                  if(!document.execCommand('copy'))throw Error('自动复制失败，请复制下方选中的链接，在云端桌面打开。');
                  field.remove();
                }
                if(current()){button.textContent='已复制';feedback.textContent='链接已复制，请在云端桌面浏览器粘贴打开。';}
              }catch(e){if(current())feedback.textContent=e.message;}
              finally{if(button.isConnected)button.disabled=false;}
            };
            login.querySelector('form').onsubmit=async event=>{event.preventDefault();const field=login.querySelector('input'),code=field.value;field.value='';try{await request({action:'login-code',account:id,code});feedback.textContent='正在确认授权…';}catch(e){feedback.textContent=e.message;}};
            login.querySelector('[data-login-cancel]').onclick=async()=>{await request({action:'login-cancel',account:id});clearTimeout(timer);login.replaceChildren();feedback.textContent='已取消登录。';};
          }
          timer=setTimeout(()=>void poll(id),1500);
        }catch(e){if(current())feedback.textContent=e.message;}
      }
      container.onclick=async event=>{
        const button=event.target.closest('button');if(!button)return;button.disabled=true;feedback.textContent='';
        try{
          if(button.dataset.authStatus){const s=await request({action:'status',account:button.dataset.authStatus});if(current()){statuses.set(s.id,s);rows();}}
          if(button.dataset.accountDefault){await request({action:'default',account:button.dataset.accountDefault});await refresh();if(current()){rows();feedback.textContent='已设为新会话的默认账号。';}}
          if(button.dataset.authLogin){clearTimeout(timer);login.replaceChildren();feedback.textContent='正在启动官方登录…';await request({action:'login',account:button.dataset.authLogin});if(current())void poll(button.dataset.authLogin);}
        }catch(e){if(current())feedback.textContent=e.message;}finally{if(button.isConnected)button.disabled=false;}
      };
      modal.querySelector('#claude-account-add').onsubmit=async event=>{event.preventDefault();const form=event.target,b=form.querySelector('button');b.disabled=true;try{await request({action:'create',name:form.elements.name.value});await refresh();if(current()){form.reset();rows();feedback.textContent='账号已添加，点击登录完成授权。';}}catch(e){if(current())feedback.textContent=e.message;}finally{if(b.isConnected)b.disabled=false;}};
      try{await refresh();if(current())rows();}catch(e){if(current())feedback.textContent=e.message;}
    }
    return{selected,label,picker,manage,refresh,usage,watchUsage,scopeChanged:()=>{if(loadedScope!==scope())void refresh().catch(()=>{});}};
  }
  window.PokeCodeAccounts={create};
})();
