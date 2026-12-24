/* Server-owned soft archives. Restoring never submits or restarts a model task. */
(() => {
  const h=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function create({host,request,scope,serverName,back,restored,notify}){
    let root=null,mounted='',kind='thread',query='',offset=0,sequence=0,timer;
    const pending=new Set();
    const active=key=>root?.isConnected&&key===mounted&&key===scope();
    const date=stamp=>stamp?new Date(stamp*1000).toLocaleDateString([],{year:'numeric',month:'short',day:'numeric'}):'较早归档';
    async function load(append=false){
      const key=mounted,version=++sequence,list=root?.querySelector('.archive-list'),status=root?.querySelector('.archive-status');
      if(!active(key))return;
      const wanted=kind,search=query,next=append?offset:0;
      status.textContent=append?'正在读取更多…':'正在读取归档…';list.setAttribute('aria-busy','true');
      try{
        const data=await request({action:'archive-history',kind:wanted,query:search,offset:next});
        if(!active(key)||version!==sequence)return;
        for(const button of root.querySelectorAll('[data-archive-kind]'))button.querySelector('span').textContent=data.counts?.[button.dataset.archiveKind==='thread'?'threads':'projects']??'';
        const rows=data.items.map(item=>{
          const name=wanted==='thread'?item.title:item.name;
          const detail=wanted==='thread'?(item.projectName||'普通聊天')+(item.projectArchived?' · 项目已归档':''):item.threadCount+' 个会话';
          const label=wanted==='thread'&&item.projectArchived?'恢复项目与会话':'恢复';
          return `<div class="archive-row"><div class="archive-item"><strong title="${h(name)}">${h(name)}</strong><small>${h(detail)} · ${h(date(item.archivedAt))}</small><span class="archive-path" title="${h(item.workspace)}">${h(item.target==='local'?'本机':'服务器')} · ${h(item.workspace||'未指定目录')}</span></div><button type="button" class="wb-action archive-restore" data-archive-id="${h(item.id)}" data-archive-type="${wanted}" data-archive-parent="${item.projectArchived?'true':'false'}" ${pending.has(item.id)?'disabled':''}>${pending.has(item.id)?'恢复中…':label}</button></div>`;
        }).join('');
        if(!append)list.innerHTML=rows||`<div class="archive-empty">${search?'未找到匹配的归档记录':wanted==='thread'?'暂无已归档的会话':'暂无已归档的项目'}</div>`;
        else list.insertAdjacentHTML('beforeend',rows);
        offset=data.nextOffset;status.textContent='';root.querySelector('.archive-more').hidden=!data.hasMore;
      }catch(error){if(active(key)&&version===sequence)status.innerHTML=h(error.message)+' <button type="button" class="wb-action" data-archive-retry>重试</button>';}
      finally{if(active(key)&&version===sequence)list.removeAttribute('aria-busy');}
    }
    function show(){
      const key=scope();if(root?.isConnected&&mounted===key)return;
      sequence++;mounted=key;kind='thread';query='';offset=0;
      host.innerHTML=`<section class="archive-page"><button type="button" class="wb-action archive-back" data-archive-back>‹ 返回设置</button><header><h2>归档历史</h2><p>${h(serverName()||'当前服务器')} · 已归档的内容会一直保留，手动恢复后才重新显示。</p></header><div class="archive-toolbar"><div class="archive-tabs" role="tablist" aria-label="归档类型"><button type="button" role="tab" aria-selected="true" data-archive-kind="thread">会话 <span></span></button><button type="button" role="tab" aria-selected="false" tabindex="-1" data-archive-kind="project">项目 <span></span></button></div><input type="search" class="archive-search" aria-label="搜索归档历史" placeholder="搜索名称或目录"></div><div class="archive-list" role="region" aria-label="归档记录"></div><div class="archive-status" role="status" aria-live="polite"></div><button type="button" class="wb-action archive-more" data-archive-more hidden>加载更多</button></section>`;
      root=host.firstElementChild;
      root.onclick=async event=>{
        const button=event.target.closest('button');if(!button)return;
        if(button.hasAttribute('data-archive-back'))return back();
        if(button.dataset.archiveKind){
          kind=button.dataset.archiveKind;offset=0;
          for(const tab of root.querySelectorAll('[data-archive-kind]')){const selected=tab===button;tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;}
          clearTimeout(timer);void load();return;
        }
        if(button.hasAttribute('data-archive-more'))return void load(true);
        if(button.hasAttribute('data-archive-retry'))return void load();
        const id=button.dataset.archiveId;if(!id||pending.has(id)||!active(key))return;
        pending.add(id);button.disabled=true;button.textContent='恢复中…';
        try{
          await request({action:'restore-archived',kind:button.dataset.archiveType,id,restoreProject:button.dataset.archiveParent==='true'});
          if(!active(key))return;
          await restored();if(!active(key))return;
          notify(button.dataset.archiveType==='project'?'项目已恢复，单独归档的会话仍保留在归档历史中。':'会话已恢复。');
          await load();
        }catch(error){if(active(key)){notify(error.message);if(button.isConnected){button.disabled=false;button.textContent=button.dataset.archiveParent==='true'?'恢复项目与会话':'恢复';}}}
        finally{pending.delete(id);}
      };
      root.querySelector('.archive-search').oninput=event=>{query=event.target.value;clearTimeout(timer);sequence++;timer=setTimeout(()=>void load(),180);};
      root.querySelector('.archive-tabs').onkeydown=event=>{
        if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
        event.preventDefault();const tabs=[...root.querySelectorAll('[data-archive-kind]')],selected=tabs.findIndex(t=>t.getAttribute('aria-selected')==='true');
        const target=event.key==='Home'?tabs[0]:event.key==='End'?tabs[1]:tabs[1-selected];target.focus();target.click();
      };
      void load();
    }
    return {show,hide(){sequence++;clearTimeout(timer);root=null;mounted='';}};
  }
  window.PokeCodeArchive={create};
})();
