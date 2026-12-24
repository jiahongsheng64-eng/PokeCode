/* Closable workbench tabs; the control buttons live outside this scrolling strip. */
(() => {
  const h=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const basename=value=>String(value||'').replace(/\\/g,'/').split('/').at(-1)||'文件';
  function create({strip,host,getScope,icon,onSelect,onOpen,notify,onChanged=()=>{}}){
    let tabs=[],activeId='',count=0,scopeKey='',revealFrame=0;
    const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
    function overflow(){
      strip.classList.toggle('scroll-left',strip.scrollLeft>1);
      strip.classList.toggle('scroll-right',strip.scrollWidth-strip.clientWidth-strip.scrollLeft>1);
    }
    function reveal(animate=false){
      cancelAnimationFrame(revealFrame);
      revealFrame=requestAnimationFrame(()=>{
        const tab=strip.querySelector('.wb-side-tab.active');if(!tab||!strip.clientWidth)return;
        const viewport=strip.getBoundingClientRect(),box=tab.getBoundingClientRect();
        const delta=box.right>viewport.right-8?box.right-viewport.right+8:box.left<viewport.left+8?box.left-viewport.left-8:0;
        if(delta)strip.scrollTo({left:strip.scrollLeft+delta,behavior:animate&&!reducedMotion.matches&&Math.abs(delta)<=strip.clientWidth?'smooth':'instant'});
        overflow();
      });
    }
    function render(showActive=true,animate=false){
      const focused=strip.contains(document.activeElement);
      const scroll=strip.scrollLeft;
      strip.innerHTML=tabs.map(tab=>`<div class="wb-side-tab ${tab.id===activeId?'active':''}"><button class="wb-side-tab-select" id="${tab.id}-selector" role="tab" aria-controls="wb-details-body" aria-selected="${tab.id===activeId}" tabindex="${tab.id===activeId?0:-1}" data-side-tab="${h(tab.id)}" title="${h(tab.path||tab.title)}">${icon(tab.type==='file'?'file':tab.type==='files'?'folder':tab.type==='diff'?'diff':tab.type==='tools'?'terminal':tab.type==='background'?'clock':'plus')}<span>${h(tab.title)}</span></button><button class="wb-side-tab-close" tabindex="${tab.id===activeId?0:-1}" data-side-close="${h(tab.id)}" aria-label="关闭 ${h(tab.title)}" title="关闭标签页">×</button></div>`).join('');
      host.setAttribute('role','tabpanel');host.setAttribute('aria-labelledby',activeId+'-selector');
      strip.scrollLeft=scroll;
      if(focused)strip.querySelector(`[data-side-tab="${activeId}"]`)?.focus({preventScroll:true});
      if(showActive)reveal(animate);else overflow();
      onChanged();
    }
    function select(id){const tab=tabs.find(t=>t.id===id);if(!tab)return;activeId=id;render(true,true);onOpen();onSelect(tab);}
    function open(type='home',options={}){
      const keyScope=getScope()?.key||'';if(keyScope!==scopeKey){scopeKey=keyScope;tabs=[];activeId='';}
      const key=type==='home'?`home-${++count}`:type==='search'?`search:${options.query}`:type==='file'?`file:${options.path}`:type==='output'?`output:${options.block?.id}`:type;
      let tab=tabs.find(t=>t.key===key);
      if(!tab){tab={id:`side-${++count}`,key,type,title:options.title||({home:'新标签页',files:'文件',tools:'执行',diff:'差异',search:'搜索文件'}[type]||basename(options.path)),...options};tabs.push(tab);}
      else Object.assign(tab,options);
      select(tab.id);
    }
    function close(id){const index=tabs.findIndex(t=>t.id===id);if(index<0)return;const wasActive=activeId===id;tabs.splice(index,1);if(!tabs.length){open('home');return;}if(wasActive)select(tabs[Math.min(index,tabs.length-1)].id);else render(false);}
    function home(){
      const scope=getScope();
      host.innerHTML=`<section class="wb-side-home"><div class="wb-side-home-content"><form class="wb-side-path-form"><label class="wb-side-path">${icon('search')}<input name="path" aria-label="搜索文件或输入项目路径" placeholder="搜索文件或输入项目内路径" spellcheck="false" autocomplete="off"></label><button class="wb-action" type="button" id="wb-side-search-files">按文件名搜索</button></form><div class="wb-side-home-label">打开${scope?`<span>${h(scope.name)}</span>`:''}</div><div class="wb-side-shortcuts"><button data-side-open="files">${icon('folder')}<span>文件</span></button><button data-side-open="tools">${icon('terminal')}<span>执行</span></button><button data-side-open="diff">${icon('diff')}<span>差异</span></button></div><p>${scope?'浏览项目文件，或查看本次任务的执行过程。':'选择项目后，即可在这里浏览文件。'}</p></div></section>`;
      host.querySelector('#wb-side-search-files').onclick=()=>{const query=host.querySelector('input').value.trim();if(query)open('search',{query,title:'搜索 · '+query});else notify('请输入文件名。');};
      host.querySelector('form').onsubmit=event=>{event.preventDefault();let path=host.querySelector('input').value.trim().replace(/\\/g,'/');if(!getScope()){notify('请先选择项目。');return;}if(!path||/^[a-z][a-z\d+.-]*:|^\/|(^|\/)\.\.(\/|$)/i.test(path)){notify('请输入项目内的相对文件或目录路径。');return;}const directory=path.endsWith('/');path=path.replace(/\/+$/,'');open(directory?'files':'file',{path});};
    }
    strip.addEventListener('click',event=>{const tab=event.target.closest('[data-side-tab]'),button=event.target.closest('[data-side-close]');if(button)close(button.dataset.sideClose);else if(tab)select(tab.dataset.sideTab);});
    strip.addEventListener('keydown',event=>{
      const target=event.target.closest('[data-side-tab]');if(!target)return;const index=tabs.findIndex(t=>t.id===target.dataset.sideTab);
      if(event.key==='Delete'){event.preventDefault();close(target.dataset.sideTab);return;}
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;select(tabs[next].id);strip.querySelector(`[data-side-tab="${activeId}"]`)?.focus({preventScroll:true});
    });
    strip.addEventListener('scroll',overflow,{passive:true});
    strip.addEventListener('wheel',event=>{
      if(event.ctrlKey||event.altKey||Math.abs(event.deltaX)>=Math.abs(event.deltaY)||strip.scrollWidth<=strip.clientWidth)return;
      event.preventDefault();strip.scrollLeft+=event.deltaY*(event.deltaMode===1?24:event.deltaMode===2?strip.clientWidth:1);
    },{passive:false});
    new ResizeObserver(()=>reveal()).observe(strip);
    host.addEventListener('click',event=>{const button=event.target.closest('[data-side-open]');if(!button)return;open(button.dataset.sideOpen);});
    return {
      open,home,
      snapshot(){
        const kept=tabs.filter(tab=>['home','file','files','diff','tools','search','background'].includes(tab.type));
        return {tabs:kept.map(tab=>({type:tab.type,path:tab.path||'',title:tab.title,query:tab.query,line:tab.line,chatLink:tab.chatLink===true})),active:Math.max(0,kept.findIndex(tab=>tab.id===activeId))};
      },
      restore(saved){
        if(!saved||!Array.isArray(saved.tabs))return;
        scopeKey=getScope()?.key||'';tabs=[];activeId='';
        for(const item of saved.tabs.slice(0,100)){
          if(!['home','file','files','diff','tools','search','background'].includes(item.type)||typeof item.path!=='string'||item.path.length>4096)continue;
          const id=`side-${++count}`,key=item.type==='home'?id:item.type==='file'?'file:'+item.path:item.type==='search'?'search:'+item.query:item.type;
          if(tabs.some(tab=>tab.key===key))continue;
          tabs.push({...item,id,key,title:String(item.title||basename(item.path)).slice(0,200)});
        }
        if(tabs.length)select(tabs[Math.min(Math.max(0,saved.active||0),tabs.length-1)].id);
        else open('home');
      },
      resume(){const key=getScope()?.key||'';if(key!==scopeKey){scopeKey=key;tabs=[];activeId='';}if(tabs.length)onOpen();else open('home');},
      sync(){const key=getScope()?.key||'';if(key===scopeKey)return;scopeKey=key;tabs=[];activeId='';open('home');},
      location(value){const tab=tabs.find(t=>t.id===activeId);if(!tab)return;if(tab.type==='file'){if(!value.directory&&tab.path===value.path)return;const key=value.directory?'files':`file:${value.path}`;tabs=tabs.filter(other=>other===tab||other.key!==key);tab.type=value.directory?'files':'file';tab.title=basename(value.path)||'文件';tab.key=key;tab.path=value.path;tab.chatLink=false;render();}else if(tab.type==='files')tab.path=value.path;},
      get active(){return tabs.find(t=>t.id===activeId)||null;}
    };
  }
  function createTasks({button,host,state,toggle,detail,stop,notify}){
    const labels={running:'执行中',waiting:'等待确认',pending:'等待开始',queued:'排队中',completed:'已完成',failed:'失败',
      stopped:'已停止',not_running:'已结束，结果未确认',canceled:'已取消',interrupted:'已中断',unknown:'状态未确认',stopping:'正在停止'};
    const active=t=>['running','pending','queued','stopping','waiting'].includes(t.status);
    const scope=()=>JSON.stringify([state.contextEpoch,state.connection?.serverId,state.thread?.id]);
    const badge=button.querySelector('span');
    const panel=document.createElement('section');
    panel.className='wb-task-panel';
    panel.innerHTML='<header><select aria-label="筛选后台任务"><option>全部任务</option><option>进行中</option><option>子 Agent</option></select><span></span><select class="wb-task-order" aria-label="组内排序" title="进行中置顶，组内排序"><option value="default">默认排序</option><option value="recent">最近开始</option><option value="longest">耗时最长</option></select></header><button class="wb-task-back" hidden>‹　返回任务列表</button><p role="status"></p><div class="wb-task-list"></div>';
    const summary=panel.querySelector('p'),list=panel.lastChild,back=panel.querySelector('button');
    const filter=panel.querySelector('select'),counter=panel.querySelector('header span');
    const order=panel.querySelector('.wb-task-order');
    const history=document.createElement('button'),pager=document.createElement('nav');
    history.className='wb-task-history';
    history.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 4v5h5M3 9a7 7 0 1 1 1 5m6-8v4l3 2"/></svg>已结束<span></span><b aria-hidden="true">›</b>';
    pager.className='wb-task-pager';
    pager.setAttribute('aria-label','历史任务分页');
    pager.innerHTML='<button>上一页</button><span aria-live="polite"></span><button>下一页</button>';
    panel.append(history,pager);
    const pageSize=30;
    let page=0,historyTop=0;
    function showPage(value){
      page=value;sync();host.scrollTop=0;
      back.focus({preventScroll:true});
    }
    history.onclick=()=>{historyTop=host.scrollTop;showPage(1);};
    pager.firstChild.onclick=()=>showPage(page-1);
    pager.lastChild.onclick=()=>showPage(page+1);
    const orderKey='safecode.taskOrder';
    try{
      const saved=localStorage.getItem(orderKey);
      if(['recent','longest'].includes(saved))order.value=saved;
    }catch{}
    order.onchange=()=>{
      try{localStorage.setItem(orderKey,order.value);}catch{}
      sync();host.scrollTop=0;
    };
    let selected=null,listTop=0;
    filter.onchange=()=>{sync();host.scrollTop=0;};
    back.onclick=()=>{
      if(selected===null){
        page=0;sync();host.scrollTop=historyTop;history.focus({preventScroll:true});return;
      }
      const previous=selected;
      selected=null;sync();host.scrollTop=listTop;
      (rows.get(previous)?.open||(!history.hidden?history:page?back:filter)).focus({preventScroll:true});
    };
    panel.onkeydown=e=>{
      if(e.key==='Escape'&&(selected!==null||page)){
        e.stopPropagation();e.preventDefault();back.click();
      }
    };
    const rank=t=>active(t)?0:t.status==='unknown'||!labels[t.status]?1:2;
    // Allocate before sorting or paging. A tool and its linked task share one sprite.
    const palette=['#df805a','#538fe4','#34b697','#a184e7','#e56f99','#d8a02b','#38aacd','#90b848'];
    const agentColors=new Map();
    function agentColor(id){
      if(!agentColors.has(id)){
        const n=agentColors.size;
        agentColors.set(id,palette[n]||'hsl('+((355+(n-palette.length)*137.508)%360)+' 62% 60%)');
      }
      return agentColors.get(id);
    }
    function collect(blocks){
      const agents=new Map(),items=[];
      for(const b of blocks){
        if(b.kind==='tool'&&b.category==='agent'){
          agents.set(b.id,b);
          agentColor(b.id);
        }
        if(b.kind==='task')items.push(b);
      }
      const linked=new Set();
      const result=items.map(t=>{
        // A shell command launched inside an agent is a separate task.
        if(t.taskType==='local_bash')return t;
        const agent=agents.get(t.toolUseId||t.parent)||agents.get(t.taskId);
        if(agent)linked.add(agent.id);
        if(!agent&&!/^(local_agent|remote_agent|agent|subagent)$/.test(t.taskType))return t;
        return {...t,agent:true,color:agentColor(agent?.id||t.toolUseId||t.taskId),role:agent?.input?.subagent_type,name:agent?.input?.description||t.name};
      });
      for(const agent of agents.values()){
        if(linked.has(agent.id))continue;
        result.push({...agent,agent:true,color:agentColor(agent.id),role:agent.input?.subagent_type,
          name:agent.input?.description||agent.input?.name||agent.input?.subagent_type||'子 Agent'});
      }
      return result;
    }
    const rows=new Map(),pending=new Set();
    const commandDelay=60_000;
    let current='',tasks=[],visible=false,timer=null,revealTimer=null,revealAt=0;
    // Keep one wake-up for the nearest threshold, even with the panel closed.
    // All underlying events remain available to the transcript and history.
    function panelTasks(){
      const now=Date.now();
      let next=0;
      const shown=tasks.filter(task=>{
        if(task.agent||!active(task))return true;
        if(!Number.isFinite(task.started)||task.started<=0)return false;
        const due=task.started+commandDelay;
        if(due<=now)return true;
        if(!next||due<next)next=due;
        return false;
      });
      if(button.hidden)next=0;
      if(next!==revealAt){
        clearTimeout(revealTimer);
        revealAt=next;
        revealTimer=next?setTimeout(()=>{
          revealAt=0;revealTimer=null;sync();
        },Math.min(next-now,2147483647)):null;
      }
      return shown;
    }
    button.onclick=toggle;

    function elapsed(task,now){
      if(task.status==='not_running')return -1;
      const end=active(task)?now:task.ended;
      return Number.isFinite(task.started)&&Number.isFinite(end)&&end>=task.started&&rank(task)!==1?end-task.started:-1;
    }
    function orderedTasks(items){
      const mode=order.value,now=Date.now();
      return items.sort((a,b)=>{
        const group=rank(a),other=rank(b);
        if(group!==other)return group-other;
        const recent=(b.started||0)-(a.started||0);
        if(mode==='longest')return elapsed(b,now)-elapsed(a,now)||recent;
        if(mode==='recent'||group===1)return recent;
        if(group===0)return Number(!!b.agent)-Number(!!a.agent)||recent;
        return (b.ended||b.started||0)-(a.ended||a.started||0)||recent;
      });
    }
    function duration(task){
      const ms=elapsed(task,Date.now());
      if(ms<0)return '';
      const seconds=Math.floor(ms/1000);
      const pad=n=>String(n).padStart(2,'0');
      return (seconds>=3600?Math.floor(seconds/3600)+':':'')+pad(Math.floor(seconds/60)%60)+':'+pad(seconds%60);
    }
    function clock(){
      for(const {task,time} of rows.values()){
        const value=duration(task);
        if(time.textContent!==value)time.textContent=value;
      }
    }
    function createRow(id){
      const node=document.createElement('div');
      node.className='wb-task-row';
      node.innerHTML='<button class="wb-task-open"><svg class="wb-task-pal" viewBox="0 0 21 14" aria-hidden="true" shape-rendering="crispEdges"><path fill="color-mix(in srgb,currentColor 84%,black)" d="M4 10h2v4H4zM7 10h2v4H7zM13 10h2v4h-2zM16 10h2v4h-2z"/><path fill="currentColor" d="M3 0h15v11H3z"/><path fill="color-mix(in srgb,currentColor 92%,black)" d="M15 0h3v11h-3zM0 5h5v4H0zM16 5h5v4h-5z"/><path fill="#261b16" d="M4 3h2v2H4zM11 3h2v2h-2z"/></svg><svg class="wb-task-command" viewBox="0 0 20 20" aria-hidden="true"><rect x="1.5" y="3" width="17" height="14" rx="3"/><path d="m5.5 7 3 3-3 3m5.5 0h3.5"/></svg><span><strong></strong><small><em></em><span></span></small></span><time></time></button><button data-stop title="停止任务" aria-label="停止任务"></button><div class="wb-task-log" hidden><pre tabindex="0"></pre><button class="wb-action" data-full>查看完整输出</button></div>';
      const row={node,open:node.firstChild,pal:node.querySelector('.wb-task-pal'),title:node.querySelector('strong'),role:node.querySelector('em'),label:node.querySelector('small span'),time:node.querySelector('time'),
        log:node.lastChild,output:node.querySelector('pre'),full:node.querySelector('[data-full]'),stop:node.querySelector('[data-stop]')};
      row.open.onclick=()=>{
        if(scope()!==current||rows.get(id)!==row||selected!==null)return;
        listTop=host.scrollTop;selected=id;sync();host.scrollTop=0;back.focus({preventScroll:true});
      };
      row.full.onclick=()=>{if(scope()===current&&rows.get(id)===row)detail(row.task);};
      row.stop.onclick=async()=>{
        if(scope()!==current||rows.get(id)!==row||row.stop.disabled||row.stop.hidden||!active(row.task))return;
        const key=current;
        pending.add(id);row.stop.disabled=true;
        try{await stop(row.task);}
        catch(error){if(scope()===key)notify(error.message);}
        finally{if(current===key){pending.delete(id);sync();}}
      };
      rows.set(id,row);return row;
    }
    function draw(shown){
      if(panel.parentNode!==host)host.replaceChildren(panel);
      const index=filter.selectedIndex;
      const items=index===0?shown:shown.filter(t=>index===1?active(t):t.agent);
      const inspected=selected===null?null:tasks.find(t=>t.id===selected);
      if(!inspected)selected=null;
      const currentItems=[],finished=[];
      for(const t of items)(rank(t)===2?finished:currentItems).push(t);
      const pages=Math.ceil(finished.length/pageSize);
      page=Math.min(page,pages);
      const sorted=inspected?[inspected]:page?orderedTasks(finished).slice((page-1)*pageSize,page*pageSize):orderedTasks(currentItems);
      back.hidden=!inspected&&!page;panel.firstChild.hidden=!back.hidden;
      const backLabel=inspected&&page?'‹　返回历史任务':'‹　返回任务列表';
      if(back.textContent!==backLabel)back.textContent=backLabel;
      history.hidden=!!inspected||!!page||!pages;
      const total=String(finished.length);
      if(history.children[1].textContent!==total)history.children[1].textContent=total;
      pager.hidden=!!inspected||!page;
      if(!pager.hidden){
        pager.firstChild.disabled=page===1;pager.lastChild.disabled=page===pages;
        const label='已结束　'+page+' / '+pages;
        if(pager.children[1].textContent!==label)pager.children[1].textContent=label;
      }
      const hint=items.filter(active).length+' 个进行中';
      if(counter.textContent!==hint)counter.textContent=hint;
      const text=sorted.length?'':state.hydrating?'正在读取任务…':
        index!==2&&shown.length<tasks.length?'后台命令运行满 1 分钟后显示':finished.length?'没有进行中的任务':
        ['当前会话还没有后台任务','没有进行中的任务','当前会话还没有子 Agent'][index];
      summary.hidden=!text;
      if(summary.textContent!==text)summary.textContent=text;
      const seen=new Set();
      let last=null;
      for(const task of sorted){
        const row=rows.get(task.id)||createRow(task.id);
        seen.add(task.id);
        const next=last?last.nextSibling:list.firstChild;
        if(row.node!==next)list.insertBefore(row.node,next);
        last=row.node;
        const inspecting=selected===task.id;
        row.log.hidden=!inspecting;
        row.open.disabled=inspecting;
        row.open.title=inspecting?'':task.name;
        row.node.classList.toggle('is-agent',!!task.agent);
        row.node.classList.toggle('is-detail',inspecting);
        const role=task.agent?'子 Agent'+(task.role&&task.role!==task.name?' · '+task.role:''):'';
        if(row.role.textContent!==role)row.role.textContent=role;
        if(task.agent&&row.task?.color!==task.color)row.pal.style.color=task.color;
        row.task=task;
        const stopping=active(task)&&(pending.has(task.id)||task.control==='requested'||task.status==='stopping');
        row.node.dataset.state=active(task)?'active':task.status;
        const label=stopping?'已请求停止，等待确认':labels[task.status]||'状态未确认';
        if(row.title.textContent!==task.name)row.title.textContent=task.name;
        if(row.label.textContent!==label)row.label.textContent=label;
        if(inspecting){
          const text=typeof task.output==='string'?task.output:JSON.stringify(task.output,null,2);
          const value=text||'执行端暂未返回输出。';
          if(row.output.textContent!==value){
            const follow=row.output.scrollTop+row.output.clientHeight>=row.output.scrollHeight-8;
            row.output.textContent=value;
            if(follow)row.output.scrollTop=row.output.scrollHeight;
          }
          row.full.hidden=!task.outputRef;
        }
        else if(row.output.textContent)row.output.textContent='';
        row.stop.setAttribute('aria-label','停止任务 '+task.name);
        row.stop.hidden=!(active(task)&&state.capabilities.child_task_stop&&task.taskId&&(task.sessionId||task.meta?.nativeSession));
        row.stop.disabled=stopping||!state.online||state.switching||state.workflowBusy||state.hydrating;
      }
      for(const [id,row] of rows)if(!seen.has(id)){row.node.remove();rows.delete(id);}
      clock();
    }
    function sync(){
      if(current!==scope()){
        current=scope();tasks=[];rows.clear();agentColors.clear();pending.clear();filter.selectedIndex=0;selected=null;page=0;historyTop=listTop=0;list.replaceChildren();
      }
      button.hidden=state.view!=='chat'||!state.thread;
      const open=visible&&!button.hidden&&state.details==='background';
      button.setAttribute('aria-expanded',String(open));
      const shown=panelTasks();
      const count=shown.filter(active).length;
      const hint=count?'后台任务 · '+count+' 个进行中':'后台任务';
      button.title=hint;button.setAttribute('aria-label',hint);
      badge.hidden=!count;
      const number=count>99?'99+':String(count);
      if(badge.textContent!==number)badge.textContent=number;
      if(open)draw(shown);
      if(open&&count&&(!page||selected!==null)){if(!timer)timer=setInterval(clock,1000);}
      else{clearInterval(timer);timer=null;}
    }
    return {
      sync,
      visibility(open){visible=open;sync();},
      update(blocks){
        if(current!==scope())sync();
        tasks=collect(blocks);
        sync();
      }
    };
  }
  window.PokeCodeWorkbenchPane={create,createTasks};
})();
