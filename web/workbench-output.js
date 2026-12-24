/* Incremental chat output and real interaction cards. Execution remains in the existing gateway. */
(() => {
  'use strict';
  const D=window.PokeCodeOutputModel,H=window.PokeCodeOutputMarkdown;
  const h=H.escape,labels={command:'运行命令',read:'读取文件',search:'搜索',edit:'修改文件',agent:'子任务',plan:'更新计划',web:'网页',mcp:'外部工具',tool:'工具'};
    const statuses={running:'执行中',pending:'等待开始',queued:'排队中',completed:'已完成',failed:'失败',blocked:'被阻止',denied:'被拒绝',canceled:'已取消',interrupted:'已中断',waiting:'等待确认',unknown:'结果未确认',not_running:'已结束，结果未确认'};
  const pretty=value=>typeof value==='string'?value:JSON.stringify(value??{},null,2);
  function messageTime(value,now=new Date()){
    const date=new Date(value);
    if(value==null||!Number.isFinite(date.getTime()))return null;
    const sameDay=date.getFullYear()===now.getFullYear()&&date.getMonth()===now.getMonth()&&date.getDate()===now.getDate();
    const yesterday=new Date(now.getFullYear(),now.getMonth(),now.getDate()-1);
    const previousDay=date.getFullYear()===yesterday.getFullYear()&&date.getMonth()===yesterday.getMonth()&&date.getDate()===yesterday.getDate();
    const time=date.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
    const label=sameDay?time:previousDay?'昨天 '+time:date.toLocaleDateString([],{...(date.getFullYear()===now.getFullYear()?{}:{year:'numeric'}),month:'short',day:'numeric'});
    const full=date.toLocaleString([],{year:'numeric',month:'long',day:'numeric',weekday:'long',hour:'2-digit',minute:'2-digit',second:'2-digit',timeZoneName:'short'});
    return {label,full,iso:date.toISOString()};
  }
  function create({host,scroller,getState,request,action,copy,save,openFile,showOutput,notify,icon=()=>''}) {
    host.classList.add('wb-output');host.setAttribute('role','log');host.setAttribute('aria-label','对话与执行过程');
    const nodes=new Map(),codes=new Map(),blocksById=new Map(),forms=new Map(),full=new Map(),resourceCache=new Map();
    const copyFeedback=new WeakMap();
    async function copyBlock(button,text) {
      const context=currentScope,label=button.dataset.o==='copy-quote'?'复制引用内容':'复制代码';
      clearTimeout(copyFeedback.get(button));delete button.dataset.copied;button.setAttribute('aria-label',label);button.title=label;
      await copy(text);if(disposed||context!==currentScope||!button.isConnected)return;
      clearTimeout(copyFeedback.get(button));button.dataset.copied='true';button.setAttribute('aria-label','已复制');button.title='已复制';
      copyFeedback.set(button,setTimeout(()=>{if(!button.isConnected)return;delete button.dataset.copied;button.setAttribute('aria-label',label);button.title=label;},1500));
    }
    const imageCache=new Map(),resourceLoads=new Map(),outputLoads=new Map();let imageBytes=0,imageQueue={active:0,jobs:[]};
    const imageObserver=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){imageObserver.unobserve(entry.target);const queue=imageQueue;queue.jobs.push(entry.target);drainImages(queue);}},{root:scroller,rootMargin:'160px'});
    let railRows=[];
    let allBlocks=[],currentScope='',limit=100,lastGroupedLength=0,lastNotice='',disposed=false,searchQuery='';
    const paints=new Map(),reduceMotion=matchMedia('(prefers-reduced-motion: reduce)');let paintFrame=0,lastPaintAt=0;
    function schedulePaint(){if(paintFrame||disposed)return;paintFrame=requestAnimationFrame(now=>{paintFrame=0;paintIncrement(now);});}
    function paintIncrement(now=performance.now()){
      if(disposed||document.hidden)return;
      let longest=0,hasMore=false;
      for(const paint of paints.values())if(paint.shown<paint.text.length){hasMore=true;if(paint.text.length>longest)longest=paint.text.length;}
      if(!hasMore)return;
      const minGap=longest>1500?32:0;
      if(minGap&&now-lastPaintAt<minGap){schedulePaint();return;}
      lastPaintAt=now;
      const near=follow();let changed=false;
      for(const [id,paint] of paints){
        if(paint.shown>=paint.text.length)continue;
        const entry=nodes.get(id),block=blocksById.get(id),prose=entry?.node.querySelector('.o-message-content>.o-markdown');
        if(!entry||!block||!prose)continue;
        const selection=getSelection();if(selection&&!selection.isCollapsed&&(entry.node.contains(selection.anchorNode)||entry.node.contains(selection.focusNode)))continue;
        const before=paint.shown,shown=displayBlock(block);if(before===paint.shown)continue;if(shown.final){render(allBlocks);return;}const template=document.createElement('template');template.innerHTML=markdown.render(shown.text,shown.id,false);
        syncProse(prose,template.content);entry.signature=JSON.stringify(shown)+'false';changed=true;
      }
      if(changed&&near)setScroll(scroller.scrollHeight);
      updateJump();
    }
    const segmenter=new Intl.Segmenter('zh',{granularity:'word'});
    function displayBlock(block,instant=false){
      if(block.kind!=='delta'||typeof block.text!=='string')return block;
      const now=performance.now(),live=block.run===state().run?.id&&['running','queued'].includes(state().run?.status);
      let paint=paints.get(block.id);
      if(!paint){const arriving=live&&!block.final||block.final&&state().sending&&!block.replayed&&block.run===state().run?.id&&block.text.length>100;paint={shown:arriving?0:block.text.length,text:'',last:now,credit:0,rate:45,ends:[]};paints.set(block.id,paint);}
      const instantText=instant||reduceMotion.matches||document.hidden||searchQuery||block.replayed||
        (!live&&!block.final)||block.final&&block.text.length<=100;
      if(instantText||!block.text.startsWith(paint.text))paint.shown=block.text.length;
      if(paint.text!==block.text){
        paint.text=block.text;
        paint.ends=[];
        paint.next=0;
        // Preserve the segmenter's full context, but only retain unpainted word ends.
        if(paint.shown<block.text.length){
          for(const part of segmenter.segment(block.text)){
            const end=part.index+part.segment.length;
            if(end>paint.shown)paint.ends.push(end);
          }
        }
        const target=Math.max(45,paint.ends.length/1.8);
        paint.rate=Math.max(45,paint.rate*.65+target*.35);
        if(block.final)paint.rate=Math.max(paint.rate,paint.ends.length/1.8);
      }
      if(block.final&&!paint.finishing){
        paint.finishing=true;
        if(paint.shown<block.text.length)paint.rate=Math.max(paint.rate,(paint.ends.length-paint.next)/1.8);
      }
      if(paint.shown<block.text.length){
        paint.credit+=Math.min(64,now-paint.last)*paint.rate/1000;
        const count=Math.floor(paint.credit);
        if(count){
          paint.next=Math.min(paint.ends.length,paint.next+count);
          paint.shown=paint.ends[paint.next-1];
          paint.credit-=count;
        }
        schedulePaint();
      }else paint.credit=0;
      if(paint.shown===block.text.length)paint.ends.length=0;
      paint.last=now;
      return paint.shown===block.text.length?block:{...block,text:block.text.slice(0,paint.shown),final:false};
    }
    function syncProse(target,source){
      const fresh=[...source.childNodes];for(let i=0;i<fresh.length;i++){
        const next=fresh[i],old=target.childNodes[i];if(!old){target.append(next.cloneNode(true));continue;}
        if(old.nodeType!==next.nodeType||old.nodeName!==next.nodeName){old.replaceWith(next.cloneNode(true));continue;}
        if(old.nodeType===Node.TEXT_NODE){if(old.data!==next.data)old.data=next.data;continue;}
        if(old.nodeType!==Node.ELEMENT_NODE)continue;
        if(old.isEqualNode(next))continue;
        if(old.matches('.o-code,.katex,.o-diagram')){old.replaceWith(next.cloneNode(true));continue;}
        for(const attribute of [...old.attributes])if(!next.hasAttribute(attribute.name))old.removeAttribute(attribute.name);
        for(const attribute of next.attributes)if(old.getAttribute(attribute.name)!==attribute.value)old.setAttribute(attribute.name,attribute.value);
        syncProse(old,next);
      }
      while(target.childNodes.length>fresh.length)target.lastChild.remove();
    }
    const state=()=>getState(),scope=()=>`${state().connection?.serverId||''}:${state().thread?.id||'new'}:${state().contextEpoch||0}`;
    const codeText=id=>codes.get(id)||host.querySelector(`[data-code="${CSS.escape(id)}"] pre code`)?.textContent||'';
    const markdown=H.create({getWorkspace:()=>state().thread?.workspace||state().location?.workspace||'',code:(source,owner)=>{codes.set(owner,source);while(codes.size>500)codes.delete(codes.keys().next().value);return owner;},notify});
    const jump=document.createElement('button');jump.className='o-jump';jump.hidden=true;jump.type='button';jump.title='回到底部';jump.setAttribute('aria-label','回到底部');
    jump.innerHTML='<span class="o-jump-dots" aria-hidden="true"><i></i><i></i><i></i></span><svg class="o-jump-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M5 13l7 7 7-7"/></svg>';scroller.after(jump);
    const announce=document.createElement('span');announce.className='o-sr';announce.setAttribute('role','status');announce.setAttribute('aria-live','polite');scroller.after(announce);
    const find=document.createElement('div');find.className='o-find';find.hidden=true;find.innerHTML='<input aria-label="查找当前会话" placeholder="查找当前会话"><span class="o-find-count"></span><button data-find="previous" aria-label="上一个匹配">↑</button><button data-find="next" aria-label="下一个匹配">↓</button><button data-find="close" aria-label="关闭查找">×</button>';scroller.before(find);
    let found=[],foundAt=-1;
    let following=true,lastTop=scroller.scrollTop,internalTop=null,jumping=false;
    function atBottom(){return scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight<=4;}
    function follow(){return following;}
    function setScroll(top){scroller.scrollTop=top;lastTop=scroller.scrollTop;internalTop=lastTop;}
    function pauseFollow(){following=false;jumping=false;}
    function onWheel(event){if(event.deltaY<0)pauseFollow();else if(event.deltaY>0&&atBottom())following=true;}
    function onScrollKey(event){if(event.target.closest('input,textarea,[contenteditable=true]'))return;if(['ArrowDown','PageDown','End'].includes(event.key)&&atBottom()){following=true;return;}if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key))pauseFollow();}
    function onScroll(){
      const top=scroller.scrollTop,programmatic=internalTop!==null&&Math.abs(top-internalTop)<.5;internalTop=null;
      if(!programmatic&&!jumping){if(top<lastTop-.5)following=false;else if(top>lastTop+.5&&atBottom())following=true;}
      if(jumping&&atBottom())jumping=false;lastTop=top;updateJump();
    }

    // Paints may still be draining, paused by a selection, or suspended by WebView.
    // Only the execution state and a new submission own the two activity indicators.
    function replyInFlight(){
      const s=state(),pending=s.pendingPresentation||s.awaitingReply;
      if(pending&&pending.run!==s.run?.id)return true;
      if(s.sending&&!pending)return true;
      return !s.hydrating&&['pending','queued','running'].includes(s.run?.status);
    }
    function updateJump(){
      jump.classList.toggle('is-streaming',replyInFlight());jump.hidden=!!searchQuery||atBottom();
    }
    function positionJump(){jump.style.top=(scroller.offsetTop+scroller.clientHeight-8)+'px';jump.style.left=(scroller.offsetLeft+scroller.clientWidth/2)+'px';}
    const jumpObserver=new ResizeObserver(()=>{positionJump();updateJump();});jumpObserver.observe(scroller);
    scroller.addEventListener('scroll',onScroll,{passive:true});scroller.addEventListener('wheel',onWheel,{passive:true});scroller.addEventListener('pointerdown',pauseFollow,{passive:true});scroller.addEventListener('keydown',onScrollKey);
    jump.onclick=()=>{following=true;jumping=true;scroller.scrollTo({top:scroller.scrollHeight,behavior:reduceMotion.matches?'instant':'smooth'});};
    let imageDialog=null;
    function reset(clearScope=true){imageDialog?.close();allBlocks=[];railRows=[];cancelAnimationFrame(paintFrame);paintFrame=0;imageObserver.disconnect();imageQueue={active:0,jobs:[]};resourceLoads.clear();outputLoads.clear();for(const entry of imageCache.values())URL.revokeObjectURL(entry.url);imageCache.clear();imageBytes=0;paints.clear();nodes.clear();codes.clear();blocksById.clear();forms.clear();full.clear();resourceCache.clear();limit=100;lastGroupedLength=0;host.replaceChildren();following=true;jumping=false;lastTop=scroller.scrollTop;internalTop=lastTop;jump.hidden=true;lastNotice='';forms.lastPending='';searchQuery='';found=[];foundAt=-1;find.hidden=true;find.querySelector('input').value='';if(clearScope)currentScope='';}
    function cacheImage(key,r){
      const cached=imageCache.get(key);if(cached)return cached.url;
      const source=r.source||{},media=source.media_type||r.mediaType||'';
      if(source.type!=='base64'||!/^image\/(png|jpeg|gif|webp|bmp|x-icon)$/.test(media)||typeof source.data!=='string'||source.data.length>14*1024*1024)throw Error('图片格式或大小不支持预览。');
      const raw=Uint8Array.fromBase64?Uint8Array.fromBase64(source.data):Uint8Array.from(atob(source.data),c=>c.charCodeAt(0));if(raw.length>10*1024*1024)throw Error('图片超过10 MiB预览限制。');
      const url=URL.createObjectURL(new Blob([raw],{type:media}));imageCache.set(key,{url,size:raw.length});imageBytes+=raw.length;
      while(imageCache.size>32||imageBytes>64*1024*1024){const [old,entry]=imageCache.entries().next().value;imageCache.delete(old);imageBytes-=entry.size;URL.revokeObjectURL(entry.url);for(const node of host.querySelectorAll(`[data-image-key="${CSS.escape(old)}"]`)){node.innerHTML='<span class="o-image-placeholder">点击重新载入图片</span>';node.removeAttribute('aria-busy');}}
      return url;
    }
    function imageCard(r,key){
      let src=imageCache.get(key)?.url;
      if(!src&&r.source?.type==='base64')try{src=cacheImage(key,r);}catch{}
      if(!src)src=H.imageSource(r.source?.url||r.uri);
      return `<div class="o-resource o-picture-resource" data-resource="${h(key)}"><button class="o-picture" data-o="image-resource" data-key="${h(key)}" data-image-key="${h(key)}" ${src?'':'data-image-load="true" aria-busy="true"'} aria-label="查看图片：${h(r.name||'图片')}" title="${h(r.name||'图片')}">${src?`<img src="${h(src)}" alt="${h(r.name||'图片')}" loading="lazy">`:'<span class="o-image-placeholder">正在读取图片…</span>'}</button></div>`;
    }
    const readPictures=items=>(items||[]).filter(r=>r.kind==='image'&&r.source?.type==='base64');
    function readGallery(block){
      if(block.kind!=='toolgroup'&&block.kind!=='tool')return '';
      const cards=[];
      function collect(tool){
        if(tool.category==='read'&&tool.status==='completed'){
          const images=readPictures(tool.resources);
          const file=String(tool.input?.file_path||tool.input?.path||'').split(/[\\/]/).pop();
          if(images.length){
            cards.push(readCards(tool,images,file));
          }else if(tool.imageOutput){
            const loaded=full.get(tool.id);
            if(loaded)cards.push(readCards(tool,readPictures(loaded.resources),file));
            else cards.push('<div class="o-read-slot" data-read-id="'+h(tool.id)+'" data-image-load data-file="'+h(file)+'"><span class="o-image-placeholder" role="status">正在读取缩略图…</span></div>');
          }
        }
        for(const child of tool.children||[])if(child.kind==='tool')collect(child);
      }
      for(const tool of block.tools||[block])collect(tool);
      return cards.length?'<div class="o-read-gallery" role="group" aria-label="读取的图片">'+cards.join('')+'</div>':'';
    }
    function readCards(tool,pictures,file){
      return pictures.map((picture,i)=>{
        const name=picture.name&&picture.name!=='图片'?picture.name:(file||'图片')+(pictures.length>1?' · '+(i+1):'');
        const key='read:'+tool.id+':'+(tool.outputRef?.id||'inline')+':'+i;
        const r={...picture,name};
        resourceCache.set(key,tool.outputRef?{name,source:{type:'read-image',tool:tool.id,index:i}}:r);
        return '<figure class="o-read-card">'+imageCard(r,key)+'<figcaption title="'+h(name)+'">'+h(name)+'</figcaption></figure>';
      }).join('');
    }
    async function fillReadSlot(slot){
      const context=currentScope,tool=blocksById.get(slot.dataset.readId);
      if(!tool||!slot.isConnected)return;
      try{
        const output=await loadOutput(tool);
        if(context!==scope()||!slot.isConnected)return;
        const pictures=readPictures(output.resources);
        if(!pictures.length){slot.remove();return;}
        slot.innerHTML=readCards(tool,pictures,slot.dataset.file);
        hydrateImages();
      }catch{
        if(context===scope()&&slot.isConnected)slot.innerHTML='<button type="button" class="o-subtle" data-o="retry-read">图片加载失败，重试</button>';
      }
    }
    async function fillImage(node){
      if(node.hasAttribute('data-read-id'))return fillReadSlot(node);
      const context=currentScope,key=node.dataset.imageKey;if(!node.isConnected||!resourceCache.has(key))return;
      try{
        const cached=imageCache.get(key)?.url;const resource=cached?null:await loadResource(key);
        if(context!==scope()||!node.isConnected)return;
        const src=cached||cacheImage(key,resource),img=document.createElement('img');img.src=src;img.alt=resource?.name||resourceCache.get(key)?.name||'图片';
        img.onerror=()=>{if(node.isConnected&&node.firstChild===img){const cached=imageCache.get(key);if(cached){URL.revokeObjectURL(cached.url);imageBytes-=cached.size;imageCache.delete(key);}node.innerHTML='<span class="o-image-placeholder">图片无法显示，点击重试</span>';}};node.replaceChildren(img);
      }catch(e){if(context===scope()&&node.isConnected){node.innerHTML='<span class="o-image-placeholder">图片暂不可用，点击重试</span>';node.title=e.message;}}
      finally{if(node.isConnected)node.removeAttribute('aria-busy');}
    }
    function drainImages(queue){
      while(queue===imageQueue&&queue.active<2&&queue.jobs.length){const node=queue.jobs.shift();queue.active++;void fillImage(node).finally(()=>{queue.active--;drainImages(queue);});}
    }
    function hydrateImages(root=host){for(const node of root.querySelectorAll('[data-image-load]')){node.removeAttribute('data-image-load');if(root===host)imageObserver.observe(node);else imageQueue.jobs.push(node);}drainImages(imageQueue);}
    function resourceCards(values=[],owner='') {
      return values.map((r,index)=>{
        const key=`${owner}:resource:${index}`;resourceCache.set(key,r);
        if(r.kind==='image')return imageCard(r,key);
        const src=r.kind==='image'?(r.source?.type==='base64'?H.imageSource(`data:${r.source.media_type||r.mediaType};base64,${r.source.data}`):H.imageSource(r.source?.url||r.uri)):null;
        return `<div class="o-resource" data-resource="${h(key)}">${src?`<button class="o-image o-thumb" data-o="image" data-src="${h(src)}" aria-label="放大${h(r.name)}"><img src="${h(src)}" alt="${h(r.name)}" loading="lazy"></button>`:r.kind==='image'?`<button class="o-resource-icon" data-o="resource" data-key="${h(key)}" aria-label="查看${h(r.name)}">${icon('file')}</button>`:`<span class="o-resource-icon">${icon('file')}</span>`}<div><strong>${h(r.name||'文件')}</strong><small>${h(r.mediaType||r.source?.media_type||'附件')}</small></div><button data-o="resource" data-key="${h(key)}">查看</button><button data-o="save-resource" data-key="${h(key)}">保存</button></div>`;
      }).join('');
    }
    function toolbar(b) {
      if(b.optimistic||b.kind!=='user'&&!b.final)return '';
      const canFork=!['running','queued','waiting'].includes(state().run?.status),historyActions=!b.proactive&&state().capabilities?.history_actions!==false,index=Number.isInteger(b.messageIndex)?b.messageIndex:null;
      const paths={copy:'<rect x="7" y="7" width="11" height="11" rx="2"/><path d="M13 7V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3"/>',branch:'<path d="M3 16h3c6 0 4-12 10-12h2M14 1l4 3-4 3M3 4h3c2 0 3 2 4 4M14 13l4 3-4 3"/>',rewind:'<path d="M4 7a7 7 0 1 1-1 7M4 2v5H0"/>',edit:'<path d="m3 13-1 5 5-1L18 6a2 2 0 0 0-4-4L3 13ZM12 4l4 4"/>',pin:'<path d="m12 2 6 6-3 1-3 4v3l-3-3-6 6M7 7H4l3-3V1l5 1"/>'};
      const button=(op,label,glyph,enabled=true)=>`<button data-o="${op}" data-id="${h(b.id)}" title="${label}" aria-label="${label}" ${enabled?'':'disabled'}><svg viewBox="0 0 20 20" aria-hidden="true">${paths[glyph]}</svg></button>`;
      const stamp=messageTime(b.at);
      const time=stamp?`<time class="o-message-time" datetime="${h(stamp.iso)}" title="${h(stamp.full)}" aria-label="${h(stamp.full)}">${h(stamp.label)}</time>`:'';

      return `<div class="o-message-actions" aria-label="消息操作">${b.kind==='user'?time+(historyActions?button('branch','从此处分支','branch',canFork)+(index!==null?button('rewind','回退到此处','rewind',canFork)+button('edit-message','编辑消息','edit',canFork):''):'')+button('copy-message','复制消息','copy'):button('copy-message','复制回复','copy')+(historyActions?button('branch','从此处分支','branch',canFork):'')+button('quote','引用回复','pin')+time}</div>`;
    }
    function message(b) {
      const attachments=b.resources?.length?`<div class="o-message-resources">${resourceCards(b.resources,b.id)}</div>`:b.attachments?.length?`<div class="o-attachment-names">${b.attachments.map(v=>`<span>${icon('file')}${h(v)}</span>`).join('')}</div>`:'';
      return `<article class="wb-message ${b.kind==='user'?'user':'assistant'} ${b.final?'o-final':'o-commentary'}"><div class="o-message-content"><div class="o-markdown">${b.kind==='user'?h(b.text).replace(/\n/g,'<br>'):markdown.render(b.text,b.id,b.final)}</div>${attachments}</div>${toolbar(b)}</article>`;
    }

    function details(b,nested=false,depth=0,summary='') {
      const label=b.input?.description||b.input?.file_path||b.input?.path||b.input?.pattern||b.input?.query||b.input?.command||b.name;
      const name=labels[b.category]||b.name||'工具';
      const issue=!['completed','running','pending','queued'].includes(b.status)?statuses[b.status]||'结果未确认':'';
      const loaded=full.get(b.id),output=loaded?.text??b.output??'',items=loaded?.resources||b.resources||[];
      const media=b.category==='read'&&b.status==='completed'?items.filter(r=>r.kind!=='image'||r.source?.type!=='base64'):items;
      const activeChildren=(b.children||[]).filter(t=>t.kind==='task'&&['running','pending','queued','unknown'].includes(t.status)).length;
      return `<details class="wb-tool o-tool ${nested?'o-nested':''}" data-tool="${h(b.id)}" ${state().expanded?.has(b.id)?'open':''}><summary><span class="o-tool-label" title="${h(String(label))}">${h(summary||String(label).slice(0,180)||name)}</span>${activeChildren?`<span class="o-status">${activeChildren} 个后台任务</span>`:''}${issue&&!summary?`<span class="o-status ${h(b.status)}">${h(issue)}</span>`:''}<span class="o-chevron" aria-hidden="true">›</span></summary><div class="o-tool-body"><div class="o-tool-context"><span>${h(b.name)}</span>${b.cwd?`<code title="执行目录">${h(b.cwd)}</code>`:b.meta?.workspace?`<span>项目：${h(b.meta.workspace)}</span>`:''}${b.target?`<span>执行位置：${h(b.target)}</span>`:''}${Number.isFinite(b.exitCode)?`<span>退出码 ${b.exitCode}</span>`:''}</div><div class="o-section-label">${b.category==='command'?'命令':'参数'}<button data-o="copy-input" data-id="${h(b.id)}">复制</button></div><pre class="o-parameters">${h(typeof b.input?.command==='string'?b.input.command:pretty(b.input))}</pre>${output?`<div class="o-section-label">输出<button data-o="copy-output" data-id="${h(b.id)}">复制</button><button data-o="save-output" data-id="${h(b.id)}">保存</button></div><pre class="o-log" tabindex="0">${h(String(output).slice(0,64000))}${String(output).length>64000?'\n…显示已截断，可保存完整输出。':''}</pre>`:''}${b.stderr?`<div class="o-section-label">标准错误</div><pre class="o-log o-log-error">${h(b.stderr)}</pre>`:''}${resourceCards(media,b.id)}${b.outputRef?`<button class="o-subtle" data-o="full-output" data-id="${h(b.id)}">${loaded?'重新读取完整输出':'读取完整输出'}</button>`:''}${b.fullOutputUnavailable?'<p class="o-warning">执行端未保存完整输出，当前内容可能已截断。</p>':''}${b.children?.length?`<div class="o-child-tools"><div class="o-section-label">子任务过程</div>${b.children.map(t=>depth>=7?`<button data-o="tool-detail" data-id="${h(t.id)}">${h(t.name||'查看子任务')}</button>`:t.kind==='tool'?details(t,true,depth+1):task(t)).join('')}</div>`:''}<div class="o-tool-actions"><button data-o="tool-detail" data-id="${h(b.id)}">在右侧查看</button>${b.category==='edit'?'<button data-o="diff">查看工作区差异</button>':''}</div></div></details>`;
    }
    function task(b) {return `<details class="o-background"><summary>${icon(['running','pending','unknown'].includes(b.status)?'clock':'check')}<span>${h(b.name||'后台任务')}</span><span class="o-status ${h(b.status)}">${b.control==='requested'?'已请求停止，等待确认':h(statuses[b.status]||b.status)}</span></summary><div>${b.output?`<pre class="o-log">${h(pretty(b.output))}</pre>`:'<p class="o-muted">此任务暂未返回输出。</p>'}<button data-o="task-detail" data-id="${h(b.id)}">查看任务详情</button>${['running','pending','queued','unknown'].includes(b.status)&&state().capabilities?.child_task_stop&&(b.sessionId||b.meta?.nativeSession)?`<button data-o="stop-child" data-id="${h(b.id)}" ${b.control==='requested'?'disabled':''}>${b.status==='unknown'?'请求停止此任务':'停止此任务'}</button>`:''}</div></details>`;}
    function updateReview(id){const b=blocksById.get(id),form=forms.get(id);if(!b||!form)return;const review=host.querySelector(`[data-answer-review="${CSS.escape(id)}"]`);for(const node of review?.querySelectorAll('[data-review-index]')||[]){const value=form.answers[+node.dataset.reviewIndex]||{};node.textContent=[...(value.selected||[]),value.text?.trim()].filter(Boolean).join('；')||'尚未回答';}}
    function denialNote(b){const form=forms.get(b.id)||{page:0,answers:{}};forms.set(b.id,form);return `<label class="o-custom-label">拒绝时的说明（可选）<textarea data-approval-note="${h(b.id)}" maxlength="4096" rows="2" placeholder="说明原因或希望如何调整">${h(form.note||'')}</textarea></label>`;}
    function question(b) {
      if(b.answered||b.closed) {
        const title=b.closed?'此请求已结束':b.declined?'已拒绝／取消':b.name==='ExitPlanMode'?'计划已确认':'已提交回答';
        return `<details class="o-resolved"><summary>${icon(b.declined||b.closed?'clock':'check')}${h(title)}<span class="o-chevron">⌄</span></summary><div>${b.name==='ExitPlanMode'&&b.input?.plan?markdown.render(b.input.plan,b.id):`<dl>${(b.input?.questions||[]).map(q=>`<dt>${h(q.question)}</dt><dd>${h(b.answer?.answers?.[q.question]||b.answer?.text||(b.declined?'已取消':'已处理'))}</dd>`).join('')}</dl>`}${b.note?`<p>备注：${h(b.note)}</p>`:''}${b.approval?`<small>工具：${h(b.approval.toolName)} · 本次请求</small>`:''}</div></details>`;
      }
      if(state().answering?.has(b.id))return '<div class="o-waiting" role="status">正在提交确认，请稍候…</div>';
      if(b.name==='ExitPlanMode')return `<section class="wb-question o-question"><div class="o-eyebrow">需要确认</div><h3>执行这个计划？</h3><div class="o-plan-text o-markdown">${b.input?.plan?markdown.render(b.input.plan,b.id):'<p>请核对上方计划后决定是否继续。</p>'}</div><p class="o-muted">确认后继续当前任务，后续操作按实际权限模式处理。</p>${denialNote(b)}<div class="o-question-actions"><button data-o="plan-deny" data-id="${h(b.id)}">暂不执行</button><button class="o-primary" data-o="plan-allow" data-id="${h(b.id)}">确认并继续</button></div></section>`;
      if(b.approval) {
        const a=b.approval,input=full.get('input:'+b.id)||a.input||{},needsInput=!!a.inputRef&&!full.has('input:'+b.id);
        return `<section class="wb-question o-question"><div class="o-eyebrow">操作审批 · 仅本次</div><h3>允许 ${h(a.toolName)} 执行这次操作？</h3>${a.reason||input.description?`<p>${h(a.reason||input.description)}</p>`:''}${input.command?`<pre class="o-parameters">${h(input.command)}</pre>`:`<pre class="o-parameters">${h(pretty(input))}</pre>`}${input.cwd||b.meta?.workspace?`<p class="o-muted">目录：${h(input.cwd||b.meta.workspace)}</p>`:''}<details><summary>查看完整参数</summary><pre class="o-log">${h(pretty(input))}</pre></details>${a.inputUnavailable?'<p class="o-warning">完整参数未保存，请拒绝后重新发起操作。</p>':''}${needsInput?`<p class="o-warning">参数较长，下方确认前请先读取全文。</p><button data-o="full-input" data-id="${h(b.id)}">读取完整参数</button>`:''}${denialNote(b)}<div class="o-question-actions"><button data-o="deny" data-id="${h(b.id)}">拒绝</button><button class="o-primary" data-o="allow" data-id="${h(b.id)}" ${needsInput||a.inputUnavailable?'disabled':''}>允许一次</button></div></section>`;
      }
      const questions=b.input?.questions||[],form=forms.get(b.id)||{page:0,answers:{}};forms.set(b.id,form);form.page=Math.min(form.page,Math.max(0,questions.length-1));
      return `<section class="wb-question o-question" data-question="${h(b.id)}"><div class="o-eyebrow">需要你的选择${questions.length>1?` · ${form.page+1} / ${questions.length}`:''}</div>${questions.map((q,index)=>{const answer=form.answers[index]||{selected:[],text:''};return `<fieldset ${index===form.page?'':'hidden'} data-question-page="${index}"><legend>${h(q.question)}${q.multiSelect?'<small>可多选</small>':''}</legend>${(q.options||[]).map((option,n)=>`<button class="o-option ${answer.selected.includes(option.label)?'selected':''}" data-o="choice" data-id="${h(b.id)}" data-question-index="${index}" data-value="${h(option.label)}" aria-pressed="${answer.selected.includes(option.label)}"><span class="o-option-number">${n+1}</span><span><strong>${h(option.label)}</strong>${option.description?`<small>${h(option.description)}</small>`:''}</span><span class="o-option-check">${answer.selected.includes(option.label)?'✓':''}</span></button>`).join('')}<label class="o-custom-label">自己的回答<textarea data-answer-id="${h(b.id)}" data-answer-index="${index}" maxlength="4096" rows="2" placeholder="补充你的选择或输入其他答案">${h(answer.text)}</textarea></label></fieldset>`;}).join('')}${questions.length>1&&form.page===questions.length-1?`<details class="o-answer-review"><summary>回答汇总</summary><dl data-answer-review="${h(b.id)}">${questions.map((q,i)=>`<dt>${h(q.question)}</dt><dd data-review-index="${i}">${h([...(form.answers[i]?.selected||[]),form.answers[i]?.text].filter(Boolean).join('；')||'尚未回答')}</dd>`).join('')}</dl></details>`:''}<p class="o-question-error" role="alert" hidden></p><div class="o-question-actions"><button data-o="cancel-question" data-id="${h(b.id)}">取消</button><span class="o-spacer"></span>${form.page?`<button data-o="previous-question" data-id="${h(b.id)}">上一题</button>`:''}${form.page<questions.length-1?`<button class="o-primary" data-o="next-question" data-id="${h(b.id)}">下一题</button>`:`<button class="o-primary" data-o="submit-question" data-id="${h(b.id)}">提交回答</button>`}</div></section>`;
    }
    function renderBlock(b) {
      if(b.kind==='user'||b.kind==='delta')return message(b);
      if(b.kind==='compact')return '<details class="o-thinking o-compact" data-tool="'+h(b.id)+'"><summary><svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3l4 4 4-4M4 10h12M6 17l4-4 4 4"/></svg>已自动压缩上下文<span class="o-chevron">⌄</span></summary><div>Claude 已将较早的对话整理为摘要，用于继续当前会话。原聊天记录仍可向上查看。</div></details>';
      if(b.kind==='thinking')return `<details class="o-thinking" data-tool="${h(b.id)}"><summary>${icon('clock')}思考摘要<span class="o-chevron">⌄</span></summary><div>${h(b.text).replace(/\n/g,'<br>')}</div></details>`;
      if(b.kind==='tool')return details(b);
      if(b.kind==='toolgroup')return b.tools.length===1?details(b.tools[0],false,0,D.toolSummary(b.tools)):`<details class="o-tool-group" data-tool="${h(b.id)}"><summary><span>${h(D.toolSummary(b.tools))}</span><span class="o-chevron" aria-hidden="true">›</span></summary><div class="o-tool-list">${b.tools.map(t=>details(t,true)).join('')}</div></details>`;
      if(b.kind==='question')return question(b);
      if(b.kind==='task')return task(b);
      if(b.kind==='plan'){const completed=b.steps.filter(s=>s.status==='completed').length;return `<section class="o-plan"><details open><summary><strong>任务计划</strong><span>${completed} / ${b.steps.length} 已完成</span></summary><ol>${b.steps.map(s=>`<li class="${h(s.status)}"><span>${s.status==='completed'?'✓':s.status==='running'?'◉':'○'}</span><span>${h(s.text)}</span><small>${h(statuses[s.status]||s.status)}</small></li>`).join('')}</ol></details></section>`;}
      if(b.kind==='permission')return b.status==='waiting'?`<section class="o-notice o-warning"><strong>${h(b.name)} · 等待确认</strong>${b.reason?`<p>${h(b.reason)}</p>`:''}<details><summary>查看请求</summary><pre>${h(pretty(b.input))}</pre></details>${b.options?.length?`<div class="o-permission-options">${b.options.map(option=>`<button class="wb-action" data-o="executor-permission" data-id="${h(b.id)}" data-option="${h(option.id)}">${h(option.name)}</button>`).join('')}</div>`:'<button data-o="refresh-request">刷新确认状态</button>'}</section>`:'';
      if(b.kind==='error'&&b.canceled)return '<p class="o-stopped" role="status">已停止</p>';
      if(b.kind==='error')return `<section class="${b.canceled?'o-notice':'o-error'}" role="${b.canceled?'status':'alert'}"><strong>${b.canceled?'任务已停止':'任务未完成'}</strong><p>${h(b.text)}</p><div class="o-tool-actions"><button data-o="refresh-request">重新读取状态</button>${b.meta?.beforeCount!=null?`<button data-o="retry" data-id="${h(b.id)}">重新执行这一轮</button>`:''}${b.meta?.checkpoint?.count?`<button data-o="checkpoint" data-id="${h(b.id)}">查看文件检查点</button>`:''}<button data-o="copy-error" data-id="${h(b.id)}">复制错误</button></div></section>`;
      if(b.kind==='notice')return `<details class="o-notice"><summary>${h(b.title||'会话提示')}</summary><p>${h(b.text)}</p>${b.sourceThread?`<button data-o="source-thread" data-thread="${h(b.sourceThread)}">查看原会话</button>`:''}</details>`;
      if(b.kind==='resources')return resourceCards(b.resources,b.id);
      if(b.kind==='citation')return `<div class="o-citation">${b.url&&H.external(b.url)?`<a href="${h(b.url)}" target="_blank" rel="noopener noreferrer">${h(b.title||b.url)}</a>`:b.path?`<button data-o="file" data-path="${h(b.path)}" data-line="${b.line||''}">${h(b.title||b.path)}</button>`:h(b.title||'来源')}</div>`;
      if(b.kind==='changes'){
        const rows=b.changes||[],counts=c=>`${Number.isFinite(c.additions)?`<span class="o-add">+${c.additions}</span>`:''}${Number.isFinite(c.deletions)?`<span class="o-remove">−${c.deletions}</span>`:''}`,known=rows.length&&rows.every(c=>Number.isFinite(c.additions)&&Number.isFinite(c.deletions));
        return `<section class="o-changes"><header>已编辑 ${rows.length} 个文件</header><div>${rows.map(c=>{const path=c.path||c.file||'';return `<button data-o="file" data-path="${h(path)}" title="${h(path)}"><span class="o-change-icon" aria-hidden="true">‹›</span><span class="o-change-path">${h(path.replace(/\\/g,'/').split('/').at(-1)||'文件')}</span><span class="o-change-counts">${counts(c)}</span></button>`;}).join('')}</div><button class="o-changes-all" data-o="diff"><span>查看全部</span><span class="o-change-counts">${known?counts({additions:rows.reduce((n,c)=>n+c.additions,0),deletions:rows.reduce((n,c)=>n+c.deletions,0)}):''}</span></button></section>`;
      }
      return '';
    }
    function jumpBlock(id){
      searchQuery='';find.hidden=true;following=false;jumping=false;
      limit=Math.max(limit,allBlocks.length);
      render(allBlocks,{replay:true});
      const node=nodes.get(id)?.node;
      if(node){setScroll(scroller.scrollTop+node.getBoundingClientRect().top-scroller.getBoundingClientRect().top-16);rail?.update();return true;}
      return false;
    }
    const rail=window.PokeCodeConversationRail?.create({scroller,host,items:()=>railRows,select:jumpBlock,pause:pauseFollow});
    function render(blocks,{replay=false,reading=null,ui=null}={}) {
      if(disposed)return;const key=scope();if(key!==currentScope){currentScope=key;reset(false);}
      if(ui?.forms){for(const [id,value] of ui.forms)forms.set(id,structuredClone(value));forms.lastPending=ui.lastPending;}
      if(reading){following=reading.following!==false;jumping=false;if(Number.isInteger(reading.limit))limit=Math.max(limit,Math.min(reading.limit,10000));}
      allBlocks=blocks;
      blocksById.clear();
      railRows=[];
      const confirming=new Set(),hasPlan=new Set(),interactive=new Set();
      let pending=null;
      for(const b of blocks){
        blocksById.set(b.id,b);
        if(b.kind==='user'||b.kind==='delta'&&b.final)railRows.push(b);
        if(b.kind==='plan')hasPlan.add(b.run);
        if(b.kind==='question'){
          interactive.add(b.run+':'+b.name);
          if(!b.answered&&!b.closed){confirming.add(b.run);pending=b;}
        }
      }
      rail?.update();
      const grouped=D.group(blocks.filter(b=>!(b.kind==='permission'&&confirming.has(b.run))&&!(b.kind==='tool'&&['AskUserQuestion','ExitPlanMode'].includes(b.name)&&interactive.has(b.run+':'+b.name))&&!(b.kind==='tool'&&b.category==='plan'&&hasPlan.has(b.run)&&b.status!=='failed')));
      const pendingGroups=[...grouped];for(let i=0;i<pendingGroups.length;i++){const b=pendingGroups[i];blocksById.set(b.id,b);pendingGroups.push(...(b.children||[]),...(b.tools||[]));}
      const near=follow(),beforeHeight=scroller.scrollHeight,wanted=new Set();
      const firstVisible=!near&&!searchQuery&&grouped.length>lastGroupedLength&&host.querySelector('.o-block')?.dataset.outputBlock;
      if(firstVisible){const index=grouped.findIndex(b=>b.id===firstVisible);if(index>=0)limit=Math.max(limit,grouped.length-index);}
      lastGroupedLength=grouped.length;
      let waiting=host.querySelector('.o-response-wait');
      let visible=grouped.slice(-limit);
      if(searchQuery){
        const selected=found[foundAt]?.id;
        found=grouped.filter(b=>searchText(b).includes(searchQuery));
        foundAt=Math.max(0,found.findIndex(b=>b.id===selected));
        const start=Math.max(0,foundAt-49);visible=found.slice(start,start+100);
        find.querySelector('.o-find-count').textContent=found.length?`${foundAt+1} / ${found.length}`:'无匹配';
      }
      let older=host.querySelector('.o-load-older');
      if(!searchQuery&&grouped.length>limit){if(!older){older=document.createElement('button');older.className='o-load-older';older.dataset.o='older';host.prepend(older);}older.textContent=`显示更早的内容（还有 ${grouped.length-limit} 项）`;}else {older?.remove();older=null;}
      let cursor=older?.isConnected?older.nextSibling:host.firstChild;
      const selection=getSelection();
      for(const raw of visible) {
        const b=displayBlock(raw,replay);
        wanted.add(b.id);let entry=nodes.get(b.id);const signature=JSON.stringify(b.kind==='question'?{...b,meta:undefined}:b)+String(b.kind==='question'&&state().answering?.has(b.id));
        const fresh=!entry;
        if(!entry){const node=document.createElement('div');node.className='o-block';node.dataset.outputBlock=b.id;entry={node,signature:''};nodes.set(b.id,entry);}
        const selecting=selection&&!selection.isCollapsed&&(entry.node.contains(selection.anchorNode)||entry.node.contains(selection.focusNode));
        if(entry.signature!==signature&&!selecting){
          const openIds=[...entry.node.querySelectorAll('details[open][data-tool]')].map(n=>n.dataset.tool);
          if(b.kind==='toolgroup'&&b.tools.length>1&&entry.node.firstElementChild?.matches('.o-tool[open]'))state().expanded?.add(b.id);
          const prose=entry.node.querySelector('.o-message-content>.o-markdown');
          if(b.kind==='delta'&&prose){
            const template=document.createElement('template');template.innerHTML=markdown.render(b.text,b.id,b.final);syncProse(prose,template.content);
            const article=prose.closest('article');article.classList.toggle('o-final',!!b.final);article.classList.toggle('o-commentary',!b.final);
            if(!!b.final!==entry.final){const actions=article.querySelector('.o-message-actions'),html=toolbar(b);if(actions)actions.outerHTML=html;else if(html)article.insertAdjacentHTML('beforeend',html);}
          }
          else entry.node.innerHTML=renderBlock(b)+readGallery(b);
          entry.final=!!b.final;
          entry.signature=signature;
          for(const id of openIds)state().expanded?.add(id);
          for(const node of entry.node.querySelectorAll('details[data-tool]')){node.open=!!state().expanded?.has(node.dataset.tool);node.addEventListener('toggle',()=>{if(node.open)state().expanded?.add(node.dataset.tool);else state().expanded?.delete(node.dataset.tool);});}
          markdown.hydrate(entry.node,codeText);
          entry.deferred=false;
        }else if(entry.signature!==signature)entry.deferred=true;
        entry.node.classList.toggle('o-find-match',!!searchQuery);entry.node.classList.toggle('o-find-current',!!searchQuery&&b.id===found[foundAt]?.id);
        if(entry.node!==cursor)host.insertBefore(entry.node,cursor);cursor=entry.node.nextSibling;
        if(!replay&&fresh&&b.kind==='delta'&&b.text&&!b.replayed&&b.run===state().run?.id&&!reduceMotion.matches){entry.node.animate([{opacity:.35},{opacity:1}],{duration:160,easing:'ease-out'});}
      }
      for(const [id,entry] of nodes)if(!wanted.has(id)){entry.node.remove();nodes.delete(id);}
      hydrateImages();
      for(const id of paints.keys())if(!wanted.has(id))paints.delete(id);
      const activeResources=new Set([...document.querySelectorAll('[data-resource]')].map(n=>n.dataset.resource));for(const key of resourceCache.keys())if(!activeResources.has(key))resourceCache.delete(key);
      for(const id of forms.keys()){const b=blocksById.get(id);if(!b||b.answered||b.closed)forms.delete(id);}
      const run=state().run,requested=state().awaitingReply,runId=requested?.run||run?.id,unresolved=!!pending;
      const activeTool=blocks.findLast(b=>b.run===runId&&b.kind==='tool'&&b.status==='running');
      if(!searchQuery&&!unresolved&&replyInFlight()){
        const waitKey=state().pendingPresentation?.run||requested?.run||runId||'sending';
        if(!waiting){waiting=document.createElement('div');waiting.className='o-response-wait';waiting.setAttribute('role','status');waiting.innerHTML='<span class="o-wait-dots" aria-hidden="true"><i></i><i></i><i></i></span><button class="o-wait-activity" type="button"><span class="o-wait-label"></span><span class="o-wait-time" aria-hidden="true"></span><span class="o-wait-more" aria-hidden="true">›</span></button>';waiting.onclick=()=>{let tool=blocksById.get(waiting.dataset.tool);if(!tool)return;const id=tool.id;state().expanded?.add(id);while(tool?.parent){state().expanded?.add(tool.parent);tool=blocksById.get(tool.parent);}for(const group of D.group(allBlocks))if(group.tools?.some(t=>t.id===id))state().expanded?.add(group.id);const detail=host.querySelector(`[data-tool="${CSS.escape(id)}"]`);for(let parent=detail;parent;parent=parent.parentElement?.closest('details')){parent.open=true;if(parent.dataset.tool)state().expanded?.add(parent.dataset.tool);}detail?.scrollIntoView({block:'nearest',behavior:reduceMotion.matches?'instant':'smooth'});};}
        if(waiting.dataset.run!==String(waitKey))waiting.dataset.since=String(state().pendingPresentation?.at||requested?.at||blocks.find(b=>b.run===runId&&b.kind==='user')?.at||Date.now());
        const preparation=run?.metadata?.preparation?.phase;
        const preparing={waiting_slot:'等待其他会话',preparing_device:'准备工作环境',starting_cli:'启动执行器',loading_session:'恢复会话',creating_session:'创建会话',reusing_session:'接续会话',configuring_model:'准备模型'}[preparation];
        const label=state().stopping?'正在停止':activeTool?(activeTool.input?.description||[labels[activeTool.category]||activeTool.name,activeTool.input?.file_path||activeTool.input?.path||activeTool.input?.pattern].filter(Boolean).join(' · ')):state().sending?'正在发送':preparing||(['pending','queued'].includes(run?.status)?'排队中':blocks.some(b=>b.run===runId&&b.kind==='delta'&&b.text)?'正在回复':'思考中');
        const activity=waiting.querySelector('.o-wait-activity');activity.disabled=!activeTool;activity.title=activeTool?'查看当前操作：'+String(label):'';
        waiting.dataset.tool=activeTool?.id||'';waiting.querySelector('.o-wait-label').textContent=String(label);updateWaitTime(waiting);
        waiting.dataset.run=waitKey;if(waiting!==host.lastChild)host.append(waiting);
      }else waiting?.remove();
      if(!searchQuery&&near)setScroll(scroller.scrollHeight);
      if(beforeHeight===0&&visible.length&&following)setScroll(scroller.scrollHeight);
      if(reading)restoreReading(reading);
      positionJump();updateJump();
      const notice=pending?`需要你的${pending.approval?'批准':'回答'}`:statuses[state().run?.status]||'';
      if(notice&&notice!==lastNotice){announce.textContent=notice;lastNotice=notice;}
      if(pending&&pending.id!==forms.lastPending){forms.lastPending=pending.id;const editing=document.activeElement?.matches('input,textarea,[contenteditable=true]');if(near&&!editing)requestAnimationFrame(()=>{const heading=nodes.get(pending.id)?.node.querySelector('legend,h3');if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}});}
    }
    async function loadOutput(b) {
      if(full.has(b.id))return full.get(b.id);if(!b.outputRef)return b.category==='read'?{text:b.output||'',resources:b.resources||[]}:D.result(b.output);
      if(outputLoads.has(b.id))return outputLoads.get(b.id);
      const key=currentScope,queue=imageQueue;
      const pending=request('artifact',{thread:state().thread.id,artifact:b.outputRef.id},true).then(response=>{
        if(key!==scope()||queue!==imageQueue)throw new Error('会话已切换，已忽略旧输出。');
        const value=b.category==='read'?D.readResult(response.value):D.result(response.value);
        full.set(b.id,value);while(full.size>5)full.delete(full.keys().next().value);
        return value;
      });
      outputLoads.set(b.id,pending);
      try{return await pending;}finally{if(outputLoads.get(b.id)===pending)outputLoads.delete(b.id);}
    }
    async function loadInput(b) {
      const ref=b.inputRef||b.approval?.inputRef;if(!ref)return b.approval?.input||b.input||{};
      const id='input:'+b.id;if(full.has(id))return full.get(id);
      const key=currentScope,value=await request('artifact',{thread:state().thread.id,artifact:ref.id},true);
      if(key!==scope())throw new Error('会话已切换，已忽略旧参数。');
      full.set(id,value.value);while(full.size>5)full.delete(full.keys().next().value);return value.value;
    }
    async function loadResource(key) {
      const r=resourceCache.get(key);if(!r)throw new Error('附件已失效，请刷新会话。');
      if(r.source?.type==='read-image'){
        const tool=blocksById.get(r.source.tool);
        if(!tool)throw Error('图片已失效，请重新打开会话。');
        const picture=readPictures((await loadOutput(tool)).resources)[r.source.index];
        if(!picture)throw Error('该记录没有保存图片。');
        return {...picture,name:r.name};
      }
      if(r.source?.type==='reference') {
        if(resourceLoads.has(key))return resourceLoads.get(key);
        const context=currentScope;
        const pending=(async()=>{const value=await request('resource',{thread:state().thread.id,message:r.source.messageIndex,content:r.source.contentIndex},true);if(context!==scope())throw new Error('会话已切换，已忽略旧附件。');return D.resources([value])[0];})();
        resourceLoads.set(key,pending);try{return await pending;}finally{if(resourceLoads.get(key)===pending)resourceLoads.delete(key);}
      }
      return r;
    }
    function image(src,name='图片',saveImage=null,fromRead=false) {
      imageDialog?.close();
      const dialog=imageDialog=document.createElement('dialog');
      dialog.className='o-image-dialog'+(fromRead?' o-read-zoom':'');
      dialog.setAttribute('aria-label',name);
      dialog.innerHTML=`<header><strong>${h(name)}</strong>${saveImage?'<button class="o-image-save">保存</button>':''}<button class="o-image-close" aria-label="关闭图片">×</button></header><img src="${h(src)}" alt="${h(name)}">`;document.body.append(dialog);dialog.querySelector('.o-image-close').onclick=()=>dialog.close();if(saveImage)dialog.querySelector('.o-image-save').onclick=()=>void saveImage().catch(e=>notify(e.message));dialog.onkeydown=e=>{if(e.key==='Escape')e.stopPropagation();};dialog.onclick=e=>{if(e.target===dialog)dialog.close();};dialog.onclose=()=>{if(imageDialog===dialog)imageDialog=null;dialog.remove();};
      dialog.showModal();
    }
    function answerValue(b,form) {const answers={};for(const [index,q] of (b.input.questions||[]).entries()){const item=form.answers[index]||{};const value=[...(item.selected||[]),item.text?.trim()].filter(Boolean).join('；');if(!value)return {missing:index};answers[q.question]=value;}return {answers};}
    // A short folder in a reply may be the tail of a full path given earlier.
    // Only use an unambiguous, project-scoped expansion. Never select by search order.
    function expandFolder(button,target,workspace){
      const hint=button.dataset.folderHint;
      if(!hint||!workspace||!target.path.startsWith(hint+'/'))return target.path;
      const owner=button.closest('[data-output-block]')?.dataset.outputBlock;
      const at=allBlocks.findIndex(b=>b.id===owner);
      const root=workspace.replace(/\\/g,'/').replace(/\/$/,'');
      const fold=/^[a-z]:/i.test(root)?s=>s.toLowerCase():s=>s;
      const prefix=fold(root+'/'),suffix=fold('/'+hint);
      const paths=new Map();
      function remember(value){
        const dir=H.fileLink(value,workspace)?.path;
        if(dir&&(fold(dir)===fold(hint)||fold(dir).endsWith(suffix)))paths.set(fold(dir),dir);
      }
      for(let i=at;i>=0&&i>at-16;i--){
        const b=allBlocks[i];
        for(const raw of [b.text,b.input?.file_path,b.input?.path,b.input?.command]){
          if(typeof raw!=='string')continue;
          const source=raw.slice(-65536).replace(/\\/g,'/'),text=fold(source);
          // Permit spaces in absolute paths, but never cross quotes or a line boundary.
          for(let start=text.indexOf(prefix);start>=0;start=text.indexOf(prefix,start+prefix.length)){
            const end=text.slice(start,start+4096).indexOf(suffix,prefix.length-1);
            if(end<0)continue;
            const stop=start+end+suffix.length,dir=source.slice(start,stop);
            if(/[\r\n"'<>|`，。；]/.test(dir))continue;
            if(stop===source.length||/[\s/，。；、：,:;!?)\]）"'`]/.test(source[stop]))remember(dir);
          }
          for(const m of source.matchAll(/`([^`\n]{1,4096})`/g)){
            const path=m[1].replace(/\/+$/,'');
            if(fold(path).endsWith(suffix))remember(path);
          }
        }
      }
      return paths.size===1?paths.values().next().value+target.path.slice(hint.length):target.path;
    }
    async function handle(event) {
      const button=event.target.closest('[data-o]');if(!button)return;event.preventDefault();const name=button.dataset.o,id=button.dataset.id,b=blocksById.get(id);
      try {
        if(name==='executor-permission'){button.disabled=true;try{return await action('executor-permission',{block:b,option:button.dataset.option});}finally{if(button.isConnected)button.disabled=false;}}
        if(name==='older'){const height=scroller.scrollHeight;limit+=100;render(allBlocks);setScroll(scroller.scrollTop+scroller.scrollHeight-height);return;}
        if(name==='file'){
          const workspace=state().thread?.workspace||state().location?.workspace;
          const target=H.fileLink(button.dataset.path,workspace);
          if(!target)throw new Error('该文件不在当前项目中。');
          return openFile(expandFolder(button,target,workspace),+(button.dataset.line||target.line||0));
        }
        if(name==='retry-read')return fillReadSlot(button.closest('.o-read-slot'));
        if(name==='image')return image(button.dataset.src,button.getAttribute('aria-label')||'图片');
        if(name==='image-resource'){
          const context=currentScope,key=button.dataset.key,resource=resourceCache.get(key);if(!resource)throw Error('附件已失效，请重新打开会话。');
          const remote=H.imageSource(resource.source?.url||resource.uri),src=imageCache.get(key)?.url||remote||cacheImage(key,await loadResource(key));if(context!==scope())return;
          if(!remote)await fillImage(button);if(context!==scope())return;return image(src,resource.name||'图片',remote?null:async()=>{if(context!==scope())throw Error('会话已切换，请重新打开图片。');const r=await loadResource(key);return save({name:r.name||'图片.png',data:r.source.data,mediaType:r.source.media_type||r.mediaType});},!!button.closest('.o-read-gallery'));
        }
        if(name==='copy-code')return await copyBlock(button,codeText(button.dataset.key));
        if(name==='copy-quote')return await copyBlock(button,codeText(button.dataset.key)||H.quoteContent(b?.text||b?.input?.plan,+button.dataset.start,+button.dataset.end));
        if(name==='save-code'){const language=button.closest('.o-code')?.dataset.language,extension={python:'py',javascript:'js',typescript:'ts',csharp:'cs',bash:'sh',powershell:'ps1',markup:'html',html:'html',json:'json',css:'css',sql:'sql',mermaid:'mmd'}[language]||'txt';return save({name:'代码.'+extension,text:codeText(button.dataset.key)});}
        if(name==='wrap-code'){const block=button.closest('.o-code');block.classList.toggle('o-wrap');button.setAttribute('aria-pressed',String(block.classList.contains('o-wrap')));return;}
        if(name==='diagram-source'){const block=button.closest('.o-code'),pre=block.querySelector('pre'),diagram=block.querySelector('.o-diagram');pre.hidden=!pre.hidden;diagram.hidden=!pre.hidden;return;}
        if(name==='copy-message')return copy(b?.text||'');
        if(name==='quote') {const selected=getSelection()?.toString();return action('quote',{text:selected||b?.text||''});}
        if(name==='branch'&&event.detail>1)return;
        if(['edit-message','branch','regenerate','retry','rewind'].includes(name))return action(name,{block:b});
        if(name==='source-thread')return action('open-thread',{thread:button.dataset.thread});
        if(name==='refresh-request')return action('refresh');
        if(name==='diff')return action('diff');
        if(name==='copy-error')return copy(b?.text||'');
        if(name==='copy-input'){const input=await loadInput(b);return copy(typeof input?.command==='string'?input.command:pretty(input));}
        if(name==='copy-output'||name==='save-output'){const output=await loadOutput(b);return name==='copy-output'?copy(output.text):save({name:(b.name||'工具')+'-输出.txt',text:output.text+(output.stderr?'\n\n[stderr]\n'+output.stderr:'')});}
        if(name==='full-input'){await loadInput(b);const entry=nodes.get(button.closest('.o-block')?.dataset.outputBlock);if(entry)entry.signature='';render(allBlocks);return;}
        if(name==='full-output'){await loadOutput(b);const entry=nodes.get(button.closest('.o-block')?.dataset.outputBlock);if(entry)entry.signature='';render(allBlocks);return;}
        if(name==='tool-detail'||name==='task-detail')return showOutput(b);
        if(name==='stop-child')return action('stop-child',{block:b});
        if(name==='checkpoint')return action('checkpoint',{block:b});
        if(name==='resource'||name==='save-resource') {
          const r=await loadResource(button.dataset.key),s=r.source||{};
          if(name==='save-resource'&&s.type==='base64')return save({name:r.name,data:s.data,mediaType:s.media_type||r.mediaType});
          if(name==='save-resource'&&s.type==='text')return save({name:r.name,text:s.data});
          if(r.kind==='image'&&s.type==='base64'){const src=H.imageSource(`data:${s.media_type||r.mediaType};base64,${s.data}`);if(src)return image(src,r.name);}
          if(r.kind==='image'&&H.imageSource(s.url||r.uri))return image(H.imageSource(s.url||r.uri),r.name);
          if(s.type==='text')return action('preview-text',{text:s.data,name:r.name,mediaType:s.media_type||r.mediaType});
          if(s.type==='base64')return action('preview-resource',{resource:r});
          if(H.external(r.uri)){window.open(r.uri,'_blank','noopener');return;}
          const target=H.fileLink(r.uri,state().thread?.workspace||state().location?.workspace);if(target)return name==='save-resource'?action('download-file',{path:target.path,name:r.name}):openFile(target.path,target.line);
          throw new Error('此资源未提供可打开或保存的内容。');
        }
        if(name==='choice') {
          const form=forms.get(id),index=+button.dataset.questionIndex,q=b.input.questions[index],value=button.dataset.value,a=form.answers[index]||{selected:[],text:''};
          a.selected=q.multiSelect?(a.selected.includes(value)?a.selected.filter(v=>v!==value):[...a.selected,value]):[value];form.answers[index]=a;
          for(const option of button.closest('fieldset').querySelectorAll('[data-o="choice"]')){const selected=a.selected.includes(option.dataset.value);option.classList.toggle('selected',selected);option.setAttribute('aria-pressed',String(selected));option.querySelector('.o-option-check').textContent=selected?'✓':'';}updateReview(id);return;
        }
        if(['next-question','previous-question'].includes(name)) {
          const form=forms.get(id),answer=form.answers[form.page];if(name==='next-question'&&!answer?.selected?.length&&!answer?.text?.trim())throw new Error('请先回答当前问题。');
          form.page+=name==='next-question'?1:-1;nodes.get(id).signature='';render(allBlocks);nodes.get(id)?.node.querySelector('fieldset:not([hidden]) button,fieldset:not([hidden]) textarea')?.focus();return;
        }
        if(name==='submit-question') {
          const form=forms.get(id),value=answerValue(b,form);if(value.missing!=null){form.page=value.missing;nodes.get(id).signature='';render(allBlocks);throw new Error('请完整回答所有问题。');}
          return await action('answer',{id,value:{answers:value.answers}});
        }
        if(name==='cancel-question')return await action('answer',{id,value:{},declined:true});
        if(name==='plan-allow'||name==='plan-deny'){const note=name==='plan-deny'?forms.get(id)?.note?.trim():'';return await action('answer',{id,value:{approved:name==='plan-allow',...(note?{note}:{})}});}
        if(name==='allow'||name==='deny') {if(name==='allow'&&(b.approval?.inputUnavailable||b.approval?.inputRef&&!full.has('input:'+b.id)))throw new Error('请先读取完整参数再确认。');const question=b.input.questions?.[0]?.question,note=name==='deny'?forms.get(id)?.note?.trim():'';if(!question)throw new Error('原始确认问题未就绪，请刷新。');return await action('answer',{id,value:{answers:{[question]:name==='allow'?'允许一次':'拒绝'},...(note?{note}:{})},...(name==='deny'?{declined:true}:{})});}
      }catch(error){const card=button.closest('.o-question'),feedback=card?.querySelector('.o-question-error');if(feedback){feedback.hidden=false;feedback.textContent=error.message;}else notify(error.message);}
    }
    host.addEventListener('click',event=>{void handle(event).catch(error=>notify(error.message));});
    host.addEventListener('input',event=>{const node=event.target;if(node.dataset.approvalNote){const form=forms.get(node.dataset.approvalNote)||{page:0,answers:{}};form.note=node.value;forms.set(node.dataset.approvalNote,form);return;}if(!node.dataset.answerId)return;const form=forms.get(node.dataset.answerId),index=+node.dataset.answerIndex;form.answers[index]={...(form.answers[index]||{selected:[]}),text:node.value};updateReview(node.dataset.answerId);});
    host.addEventListener('keydown',event=>{if(event.target.matches('input,textarea,[contenteditable=true]')||event.ctrlKey||event.altKey||event.metaKey)return;if(/^[1-9]$/.test(event.key)){const option=event.target.closest('.o-question')?.querySelectorAll('fieldset:not([hidden]) [data-o="choice"]')[+event.key-1];if(option){event.preventDefault();option.click();}}});
    function searchText(b){const values=[],queue=[b];for(let i=0;i<queue.length;i++){const item=queue[i];values.push(item.text,item.name,item.output,item.input,item.steps,item.changes,item.resources);queue.push(...(item.children||[]),...(item.tools||[]));}return values.map(v=>typeof v==='string'?v:v?JSON.stringify(v):'').join('\n').toLocaleLowerCase();}
    function scrollMatch(){following=false;jumping=false;nodes.get(found[foundAt]?.id)?.node.scrollIntoView({block:'center'});}
    function closeFind(){searchQuery='';find.hidden=true;find.querySelector('input').value='';find.querySelector('.o-find-count').textContent='';found=[];foundAt=-1;render(allBlocks);}
    function findMatches(){searchQuery=find.querySelector('input').value.toLocaleLowerCase().trim();found=[];foundAt=0;render(allBlocks);if(!searchQuery)find.querySelector('.o-find-count').textContent='';scrollMatch();}
    find.querySelector('input').oninput=findMatches;
    function moveMatch(direction){if(found.length){foundAt=(foundAt+direction+found.length)%found.length;render(allBlocks);scrollMatch();}}
    find.onclick=event=>{const name=event.target.closest('[data-find]')?.dataset.find;if(name==='close')closeFind();else if(name)moveMatch(name==='next'?1:-1);};
    find.onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeFind();}if(event.key==='Enter'){event.preventDefault();moveMatch(event.shiftKey?-1:1);}};
    function updateWaitTime(wait){const seconds=Math.max(0,Math.floor((Date.now()-+wait.dataset.since)/1000));wait.querySelector('.o-wait-time').textContent=seconds>=2?seconds+'s':'';}
    let timeMinute=-1;
    const timer=setInterval(()=>{
      if(document.hidden)return;
      const wait=host.querySelector('.o-response-wait');
      if(wait){
        if(replyInFlight())updateWaitTime(wait);
        else{wait.remove();updateJump();}
      }
      const minute=Math.floor(Date.now()/60000);
      if(timeMinute!==minute){
        timeMinute=minute;
        for(const node of host.querySelectorAll('time.o-message-time')){
          const stamp=messageTime(node.dateTime);
          if(stamp){node.textContent=stamp.label;node.title=stamp.full;node.setAttribute('aria-label',stamp.full);}
        }
      }
    },1000);
    function resumePaint(){
      if(disposed||document.hidden||scope()!==currentScope)return;
      const deferred=[...nodes.values()].some(v=>v.deferred);
      if(!deferred&&![...paints.values()].some(v=>v.shown<v.text.length))return;
      if(!replyInFlight()){
        cancelAnimationFrame(paintFrame);paintFrame=0;
        render(allBlocks,{replay:true});
      }else if(deferred)render(allBlocks);
      else schedulePaint();
    }
    const selectionChanged=()=>{if(getSelection()?.isCollapsed)queueMicrotask(resumePaint);};
    document.addEventListener('selectionchange',selectionChanged);
    document.addEventListener('visibilitychange',resumePaint);
    const themeObserver=new MutationObserver(()=>markdown.hydrate(host,codeText));themeObserver.observe(document.body,{attributes:true,attributeFilter:['class']});
    function restoreReading(position){
      following=position?.following!==false;jumping=false;
      if(Number.isInteger(position?.limit)&&position.limit>limit){limit=Math.min(position.limit,10000);render(allBlocks,{replay:true});}
      const anchor=position?.anchor?[...host.querySelectorAll('[data-output-block]')].find(node=>node.dataset.outputBlock===position.anchor):null;
      const top=anchor?scroller.scrollTop+anchor.getBoundingClientRect().top-scroller.getBoundingClientRect().top-(Number(position.offset)||0):Number(position?.top)||0;
      setScroll(following?scroller.scrollHeight:Math.max(0,top));updateJump();
    }
    return {render,reset,blocks:()=>allBlocks,jumpBlock,
      captureUi:()=>({forms:[...forms].map(([id,value])=>[id,structuredClone(value)]),lastPending:forms.lastPending}),
      jumpMessage(index){const block=allBlocks.find(b=>b.messageIndex===index);return block?jumpBlock(block.id):false;},
      readingPosition(){
        const edge=scroller.getBoundingClientRect().top;
        const anchor=[...host.querySelectorAll('[data-output-block]')].find(node=>node.getBoundingClientRect().bottom>edge);
        return {top:scroller.scrollTop,following,limit,anchor:anchor?.dataset.outputBlock,offset:anchor?anchor.getBoundingClientRect().top-edge:0};
      },
      restoreReading,
      find(){find.hidden=false;find.querySelector('input').focus();},
      async detail(b,container){
        const key=currentScope,[output,input]=await Promise.all([loadOutput(b),loadInput(b)]);
        if(key!==scope()||state().details!=='output'||state().outputBlock?.id!==b.id)return;
        const value=String(output.text||b.output||'')+(output.stderr?'\n\n[stderr]\n'+output.stderr:'');
        container.innerHTML=`<section class="o-detail"><h3>${h(b.name||'执行详情')}</h3><div class="o-tool-context">${h(statuses[b.status]||b.status||'')}${b.cwd?` · ${h(b.cwd)}`:''}${Number.isFinite(output.exitCode??b.exitCode)?` · 退出码 ${output.exitCode??b.exitCode}`:''}</div><h4>参数</h4><pre class="o-parameters">${h(pretty(input))}</pre><h4>输出</h4><input type="search" placeholder="筛选输出行" aria-label="筛选工具输出"><pre class="o-log" tabindex="0"></pre><div class="o-tool-actions"><button data-detail-save>保存完整输出</button><button data-detail-copy>复制</button></div>${resourceCards(output.resources,b.id)}${b.children?.length?`<h4>子任务</h4>${b.children.map(t=>`<button data-o="tool-detail" data-id="${h(t.id)}">${h(t.name||'子任务')} · ${h(statuses[t.status]||t.status||'')}</button>`).join('')}`:''}</section>`;
        hydrateImages(container);
        const log=container.querySelector('.o-log');log.textContent=value;
        container.querySelector('input').oninput=e=>{const q=e.target.value.toLocaleLowerCase();log.textContent=q?value.split('\n').filter(line=>line.toLocaleLowerCase().includes(q)).join('\n'):value;};
        container.querySelector('[data-detail-save]').onclick=()=>void save({name:(b.name||'工具')+'-输出.txt',text:value}).catch(e=>notify(e.message));
        container.querySelector('[data-detail-copy]').onclick=()=>void copy(value).catch(e=>notify(e.message));
        container.onclick=event=>{void handle(event).catch(e=>notify(e.message));};
      },
      dispose(){rail?.dispose();disposed=true;clearInterval(timer);imageObserver.disconnect();themeObserver.disconnect();jumpObserver.disconnect();scroller.removeEventListener('scroll',onScroll);scroller.removeEventListener('wheel',onWheel);scroller.removeEventListener('pointerdown',pauseFollow);scroller.removeEventListener('keydown',onScrollKey);document.removeEventListener('selectionchange',selectionChanged);document.removeEventListener('visibilitychange',resumePaint);jump.remove();find.remove();announce.remove();reset();}};
  }
  window.PokeCodeWorkbenchOutput={create};
})();
