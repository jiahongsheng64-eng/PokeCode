'use strict';
const $=s=>document.querySelector(s), M=window.PokeCodeOutputModel;
const paths={
 menu:'M3 7h18M3 16h12',new:'M13 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-7M9 15l1-4 9-9 3 3-9 9z',
 scan:'M3 9V5a2 2 0 0 1 2-2h4M15 3h4a2 2 0 0 1 2 2v4M3 15v4a2 2 0 0 0 2 2h4M15 21h4a2 2 0 0 0 2-2v-4M3 12h18',
 gear:'M10 3l.5-1h3L15 5l3 .3 2 2-.3 3L22 12l-1 3-2.4 1.5-.6 3-3 1-2-1-2 2-3-1-.8-3L4 16l-1-3 1.7-2L4 8l2-2 3-.3zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
 lock:'M6 10h12v11H6zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
 send:'M12 20V4M5 11l7-7 7 7',down:'M12 4v16M5 13l7 7 7-7',stop:'M7 7h10v10H7z',
 plus:'M12 4v16M4 12h16',chevron:'M6 9l6 6 6-6',
 search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
 copy:'M8 8h12v13H8zM15 5V3H3v12h2',
 folder:'M2 6a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z',
 tool:'M3 5h18v14H3zM7 9l3 3-3 3M13 15h4'
};
const icon=(name,size=21)=>'<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" fill="'+(name==='stop'?'currentColor':'none')+'"><path d="'+paths[name]+'"/></svg>';
document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon,el.tagName==='I'||el.dataset.icon==='lock'?16:21));
const theme=matchMedia('(prefers-color-scheme: dark)');
theme.onchange=()=>Phone.theme(theme.matches);theme.onchange();
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uuid=()=>crypto.randomUUID();
const calls=new Map(),drafts=new Map(),unconfirmed=new Map();
let serial=0,epoch=0,timer,noticeTimer,pairId=0,current=null,threads=[],projects=[],catalog=[],write=false;
let events=[],cursor=0,run=null,queue=[],pending=[],loading=false,posting=false,online=false,paused=false,following=true,modelBlocks=[];
const feed=$('#feed'),draft=$('#draft'),send=$('#send'),sheet=$('#sheet');
const active=()=>['running','queued'].includes(run?.status);
function toast(message){
  clearTimeout(noticeTimer);$('#toast').textContent=message;$('#toast').hidden=false;
  noticeTimer=setTimeout(()=>$('#toast').hidden=true,3000);
}
function request(op,data={}){
  const id=String(++serial);
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{calls.delete(id);reject(Error('电脑响应超时'));},55000);
    calls.set(id,value=>{
      clearTimeout(timeout);
      if(value.startsWith('!'))return reject(Error({'!denied':'配对失效或没有操作权限','!pin':'电脑身份不匹配，请核对配对','!offline':'请检查电脑连接和所选服务器'}[value]||'连接中断'));
      try{resolve(JSON.parse(value));}catch{reject(Error('无法读取电脑响应'));}
    });
    Phone.request(id,JSON.stringify({op,...data}));
  });
}
let channel='';
function showRoute(){
  if(current)$('#sub').textContent=[current.projectName,locationName(current),channel].filter(Boolean).join(' · ');
}
window.receive=(id,value)=>{
  if(id==='channel'){channel=value==='relay'?'VPS 中继':'局域网直连';showRoute();return;}
  if(id==='scan'){pair(++pairId,value);return;}
  if(id==='error'){$('#pairError').textContent=value;return;}
  calls.get(id)?.(value);calls.delete(id);
};
function pairing(waiting=false,code=''){
  $('#pairTitle').textContent=waiting?'在电脑上确认连接':'把工作台带在身边';
  $('#intro').innerHTML=waiting?'确认两边的配对码一致<br>然后在电脑上选择允许的操作':'在电脑上打开 PokeCode<br>进入「设置 → 手机连接」生成配对码';
  $('#scan').hidden=waiting;$('#cancel').hidden=$('#code').hidden=!waiting;
  $('#code').textContent=code.slice(0,4)+' '+code.slice(4);
  $('#pairError').textContent='';
}
async function pair(id,code){
  pairing(true,code);
  const end=Date.now()+120000;
  while(id===pairId&&Date.now()<end){
    try{
      const result=await request('pair');
      if(id!==pairId)return;
      if(result.paired){start();return;}
    }catch(e){if(id===pairId){pairing();$('#pairError').textContent=e.message;}return;}
    await new Promise(r=>setTimeout(r,1200));
  }
  if(id===pairId){pairing();$('#pairError').textContent='配对码已过期，请重新扫码';}
}
$('#scan').onclick=()=>Phone.scanCode();
$('#cancel').onclick=()=>{pairId++;Phone.cancel();pairing();};
function drawer(show){
  $('#drawer').hidden=$('#overlay').hidden=!show;
  if(show){$('#search').value='';renderList();void loadState(epoch);}
}
$('#menu').onclick=()=>drawer(true);$('#overlay').onclick=()=>drawer(false);
window.back=()=>{
  if(sheet.open){sheet.close();return true;}
  if(!$('#drawer').hidden){drawer(false);return true;}
  return false;
};
function choices(title,detail,items,input=false){
  const box=$('#sheetBody');box.innerHTML='<h2>'+escape(title)+'</h2><p>'+escape(detail)+'</p>';
  if(input)box.insertAdjacentHTML('beforeend','<input aria-label="会话名称" placeholder="会话名称" maxlength="100">');
  for(const [name,action] of items){
    const button=document.createElement('button');button.textContent=name;
    button.onclick=()=>{const title=box.querySelector('input')?.value.trim();if(input&&!title){box.querySelector('input').focus();return;}sheet.close();action(title);};
    box.append(button);
  }
  if(!sheet.open)sheet.showModal();
  if(input)box.querySelector('input').focus();
}
$('#close').onclick=()=>sheet.close();
$('#settings').onclick=()=>choices($('#server').textContent,(online&&channel?channel+' · ':'')+(write?'允许发送及停止任务，沿用电脑端会话权限。':'只读连接，可在电脑上重新配对以更改权限。'),[
  ['重新连接',()=>{drawer(false);reconnect();}],
  ['忘记这台电脑',()=>choices('忘记这台电脑？','本机会清除配对。请在电脑的手机连接设置中解除配对。',[['确认忘记',()=>{
    ++epoch;clearTimeout(timer);Phone.forget();drafts.clear();unconfirmed.clear();events=[];modelBlocks=[];current=null;threads=[];projects=[];catalog=[];
    draft.value='';feed.replaceChildren();$('#threads').replaceChildren();drawer(false);$('#app').hidden=true;$('#pair').hidden=false;pairing();
  }]])]
]);
const byId=id=>threads.find(t=>t.id===id);
const modelName=t=>catalog.find(r=>r.id===t?.model||r.aliases?.includes(t?.model))?.display_name||t?.model||'Claude';
const locationName=t=>t?.target==='local'?'电脑':'服务器';
function info(){
  if(!current){drawer(true);return;}
  const info=[locationName(current),modelName(current),current.permission==='bypassPermissions'?'完全访问':current.permission,current.effort==='default'?'':current.effort].filter(Boolean);
  choices(current.title,info.join(' · '),[['重新读取对话',()=>openThread(current)],['切换对话',()=>drawer(true)],['电脑连接',()=>$('#settings').click()]]);
}
$('#info').onclick=$('#title').onclick=info;
function renderList(){
  const filter=$('#search').value.trim().toLowerCase();
  const sections=new Map(projects.map(p=>[p.id,{...p,rows:[]}]));
  for(const t of threads){
    const id=t.projectId||'none';
    if(!sections.has(id))sections.set(id,{id,name:t.projectName||'其他对话',rows:[]});
    sections.get(id).rows.push(t);
  }
  let html='';
  for(const p of sections.values()){
    const list=p.rows.filter(t=>(p.name+' '+t.title).toLowerCase().includes(filter));
    if(!list.length&&filter)continue;
    html+='<div class="project">'+icon('folder',16)+'<span>'+escape(p.name)+'</span>'+(write&&projects.some(x=>x.id===p.id)?'<button aria-label="在项目中新建聊天" data-project="'+escape(p.id)+'">'+icon('plus',17)+'</button>':'')+'</div>';
    for(const t of list){
      const date=new Date(t.updated*1000);
      html+='<button class="thread '+(t.id===current?.id?'selected':'')+'" data-thread="'+escape(t.id)+'"><span>'+escape(t.title||'未命名对话')+'</span><small>'+(t.updated?(date.getMonth()+1)+'/'+date.getDate():'')+'</small></button>';
    }
  }
  $('#threads').innerHTML=html||'<p class="notice">没有找到对话</p>';
}
$('#search').oninput=renderList;
$('#threads').onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.thread){drawer(false);openThread(byId(b.dataset.thread));}
  if(b.dataset.project)newThread(projects.find(p=>p.id===b.dataset.project));
};
function newThread(project){
  if(!write)return;
  if(!project)return choices('新聊天',projects.length?'选择电脑上已添加的项目。':'请先在电脑上添加项目。',projects.map(p=>[p.name+' · '+locationName(p),()=>newThread(p)]));
  choices('新聊天',project.name+' · '+locationName(project)+' · 新会话沿用工作台默认权限',[['创建会话',async title=>{
    const turn=epoch;
    try{
      const t=await request('create',{id:uuid(),title,projectId:project.id});
      if(turn!==epoch)return;
      if(!byId(t.id))threads.unshift(t);drawer(false);openThread(t);
    }catch(e){toast(e.message);}
  }]],true);
}
document.querySelectorAll('[data-new]').forEach(b=>b.onclick=()=>newThread());
function connection(message=''){
  online=!message;$('#banner').hidden=online;$('#banner span').textContent=message;
  document.body.classList.toggle('offline',!online);controls();
}
function controls(){
  $('#composer').hidden=!write||!current;$('#readonly').hidden=write||!current;
  document.querySelectorAll('[data-new]').forEach(b=>b.hidden=!write);
  const stop=active()&&!draft.value.trim();
  const label=stop?'停止任务':active()?'加入队列':'发送';
  if(send.getAttribute('aria-label')!==label){
    send.setAttribute('aria-label',label);send.innerHTML=icon(stop?'stop':'send');
  }
  send.disabled=!write||!online||!current||loading||posting||(!stop&&(!draft.value.trim()||!!pending.length));
  $('#queue').hidden=!queue.length&&!pending.length&&!unconfirmed.has(current?.id);
  $('#queue').textContent=unconfirmed.has(current?.id)?'发送结果待核对 · 不会自动重发':pending.length?'等待确认':queue.length?'队列中 '+queue.length+' 条'+(paused?' · 已暂停':''):'';
  $('#down').hidden=following||!current;
}
function layout(){
  controls();draft.style.height='auto';draft.style.height=Math.max(24,draft.scrollHeight)+'px';
}
draft.oninput=layout;
function bottom(){following=true;feed.scrollTop=feed.scrollHeight;$('#down').hidden=true;}
feed.onscroll=()=>{following=feed.scrollHeight-feed.clientHeight-feed.scrollTop<65;$('#down').hidden=following;};
$('#down').onclick=bottom;
window.addEventListener('resize',()=>{if(following)requestAnimationFrame(bottom);});
const formatted=s=>escape(s).replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>').replace(/\x60([^\x60\n]+)\x60/g,'<code>$1</code>');
function rich(s){
  return String(s).split(/\x60{3}/).map((part,i)=>i%2?'<pre>'+escape(part.replace(/^[\w+-]*\n/,''))+'</pre>':part.trim().split(/\n{2,}/).filter(Boolean).map(v=>/^#{1,4} [^\n]+$/.test(v)?'<h3>'+formatted(v.replace(/^#+ /,''))+'</h3>':'<p>'+formatted(v)+'</p>').join('')).join('');
}
function renderBlock(b,i){
  if(b.kind==='user')return '<div class="user">'+escape(b.text||b.attachments?.join(' · ')||'附件')+'</div>';
  if(b.kind==='delta')return '<div class="response">'+rich(b.text)+(b.final?'<button class="copy" data-copy="'+i+'" aria-label="复制回复">'+icon('copy',16)+'</button>':'')+'</div>';
  if(b.kind==='toolgroup'||b.kind==='tool'){
    const tools=b.tools||[b];
    return '<details data-key="'+escape(b.id)+'"><summary>'+icon('tool',16)+escape(M.toolSummary(tools))+'</summary>'+tools.map(t=>'<strong>'+escape(t.name)+'</strong><pre>'+escape([JSON.stringify(t.input,null,2),t.output,t.stderr].filter(Boolean).join('\n').slice(0,12000))+'</pre>').join('')+'</details>';
  }
  if(b.kind==='question'&&!b.answered&&!b.closed&&pending.includes(b.id)){
    const can=write&&b.name==='ExitPlanMode'&&b.input?.plan;
    return '<div class="notice">'+escape(b.input?.plan||'请在电脑上处理此确认')+(can?'<button data-plan="'+i+'">查看计划并决定</button>':'')+'</div>';
  }
  if(b.kind==='error'||b.kind==='notice')return '<div class="'+b.kind+'">'+escape(b.text)+'</div>';
  return '';
}
function render(){
  modelBlocks=M.group(M.project(events,run));
  const open=new Set(Array.from(feed.querySelectorAll('details[open]'),e=>e.dataset.key));
  const start=Math.max(0,modelBlocks.length-limit);
  let html=start?'<button id="older">查看更早消息</button>':'';
  html+=modelBlocks.slice(start).map((b,i)=>renderBlock(b,start+i)).join('');
  if(active()||posting)html+='<div class="busy"><i class="orbit"></i>'+(posting?'正在发送':'正在处理')+'</div>';
  if(!html)html='<div class="empty"><img src="logo.svg" alt=""><h2>想从哪里开始？</h2>'+escape(current?.projectName||'')+'</div>';
  const before=feed.scrollTop;
  feed.innerHTML=html;
  for(const d of feed.querySelectorAll('details'))if(open.has(d.dataset.key))d.open=true;
  if(following)bottom();else feed.scrollTop=before;
}
feed.onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.id==='older'){const h=feed.scrollHeight;limit+=70;render();feed.scrollTop+=feed.scrollHeight-h;return;}
  if(b.dataset.copy){Phone.copy(modelBlocks[+b.dataset.copy].text);toast('已复制');}
  if(b.dataset.plan){
    const q=modelBlocks[+b.dataset.plan];
    choices('批准此计划？',q.input.plan,[['批准计划',()=>submit({id:q.id,approved:true})],['拒绝',()=>submit({id:q.id,approved:false})]]);
  }
};
let limit=70;
function schedule(id,delay){if(id===epoch){clearTimeout(timer);timer=setTimeout(()=>poll(id),delay);}}
let polling=null;
async function poll(id){
  if(id!==epoch||!current||document.hidden||polling===id)return;
  polling=id;
  try{
    let changed=loading;
    for(;;){
      const data=await request('events',{thread:current.id,after:cursor});
      if(id!==epoch)return;
      if(data.reset){events=[];loading=true;changed=true;}
      if(data.hasMore&&!data.reset&&data.cursor<=cursor)throw Error('请重新读取对话');
      changed=changed||data.events.length>0||run?.status!==data.run?.status;
      events.push(...data.events);cursor=data.cursor;run=data.run;queue=data.queue||[];paused=data.queuePaused;pending=data.pendingQuestions||[];
      if(!data.hasMore)break;
    }
    const prev=unconfirmed.get(current.id);
    if(prev&&(run?.id===prev.requestId||queue.some(q=>q.id===prev.requestId)||events.some(e=>e.run===prev.requestId))){
      unconfirmed.delete(current.id);if(!prev.answer&&draft.value===prev.original)draft.value='';layout();
    }
    loading=false;connection();if(changed)render();
    schedule(id,active()?350:3000);
  }catch(e){if(id===epoch){connection(e.message);schedule(id,6000);}}
  finally{if(polling===id)polling=null;}
}
function openThread(t){
  if(!t)return;
  if(current)drafts.set(current.id,draft.value);
  current=t;events=[];cursor=0;run=null;pending=[];queue=[];loading=true;following=true;limit=70;posting=false;
  $('#title b').textContent=t.title;showRoute();
  $('#model').textContent=modelName(t);
  draft.value=drafts.get(t.id)||'';layout();
  feed.innerHTML='<div class="loading"><i class="orbit"></i></div>';
  poll(++epoch);
}
async function loadState(id){
  try{
    const data=await request('state');if(id!==epoch)return;
    threads=data.threads;projects=data.projects;write=data.write;catalog=data.catalog?.data||[];
    $('#server').textContent=data.server;connection();renderList();return true;
  }catch(e){if(id===epoch)connection(e.message);return false;}
}
async function start(){
  $('#pair').hidden=true;$('#app').hidden=false;
  const id=++epoch;
  feed.innerHTML='<div class="loading"><i class="orbit"></i></div>';
  if(!await loadState(id)){
    if(id===epoch){feed.innerHTML='<div class="empty"><img src="logo.svg" alt=""><h2>电脑暂时离线</h2>请保持电脑开机并运行 PokeCode</div>';timer=setTimeout(()=>{if(id===epoch)start();},10000);}
    return;
  }
  if(threads.length)openThread(threads[0]);
  else{feed.innerHTML='<div class="empty"><img src="logo.svg" alt=""><h2>开始新对话</h2>点右上角选择一个项目</div>';$('#sub').textContent=$('#server').textContent;}
}
function reconnect(){if(current)poll(epoch);else start();}
$('#retry').onclick=reconnect;
async function submit(answer){
  if(!write||!current||!online||posting||loading)return;
  const original=draft.value,text=answer?'':original.trim(),thread=current.id;
  if(!answer&&!text)return;
  const old=unconfirmed.get(thread);
  if(old&&(old.original!==original||JSON.stringify(old.answer)!==JSON.stringify(answer))){
    const seen=epoch;
    try{
      const receipt=await request('receipt',{thread,run:old.requestId});
      if(seen!==epoch)return;
      if(receipt.received){unconfirmed.delete(thread);reconnect();toast('上一条已送达，请核对后再发送');return;}
      choices('上一条未确认送达','保留当前草稿，放弃对旧消息的重试？',[['保留草稿',()=>{unconfirmed.delete(thread);controls();}]]);
    }catch{toast('请先恢复连接，核对上一条消息');}
    return;
  }
  const payload=old||{thread,original,text,answer,requestId:uuid()};
  const id=epoch;posting=true;controls();following=true;render();
  try{
    await request('turn',{thread,text:payload.text,answer:payload.answer,requestId:payload.requestId});
    unconfirmed.delete(thread);
    if(id!==epoch){if(!answer&&drafts.get(thread)===original)drafts.delete(thread);return;}
    if(!answer&&draft.value===original)draft.value='';
    layout();toast(active()?'已加入队列':'已提交');
  }catch(e){
    unconfirmed.set(thread,payload);
    if(id===epoch)toast('发送未确认，请核对记录后再试');
  }finally{if(id===epoch){posting=false;controls();render();schedule(id,50);}}
}
send.onclick=()=>{
  if(active()&&!draft.value.trim()){
    const task=run.id,thread=current.id;
    choices('停止当前任务？','已完成的操作会保留。',[['停止任务',async()=>{
      try{await request('stop',{thread,run:task});reconnect();}catch(e){toast(e.message);}
    }]]);
  }else if(current.permission==='bypassPermissions'&&!current.confirmedAccess){
    const target=current;
    choices('该对话为完全访问','Claude 可以按电脑端权限修改项目和运行命令。仅在信任此项目时继续。',[['确认并发送',()=>{
      if(current===target){target.confirmedAccess=true;submit();}
    }]]);
  }else submit();
};
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!$('#app').hidden)reconnect();});
if(Phone.paired())start();
