/* Project-scoped, read-only browsing. Optional HTML interaction uses a separate sandbox. */
(() => {
  const h=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const normal=path=>String(path||'').replace(/\\/g,'/');
  const parent=path=>normal(path).split('/').slice(0,-1).join('/');
  const base=path=>normal(path).split('/').at(-1)||'';
  const size=n=>!Number.isFinite(n)?'':n<1024?`${n} B`:n<1048576?`${+(n/1024).toFixed(1)} KiB`:`${+(n/1048576).toFixed(1)} MiB`;
  const languages={py:'python',pyi:'python',js:'javascript',mjs:'javascript',cjs:'javascript',jsx:'jsx',ts:'typescript',tsx:'tsx',cs:'csharp',json:'json',css:'css',html:'markup',htm:'markup',xml:'markup',svg:'markup',vue:'markup',md:'markdown',markdown:'markdown',yml:'yaml',yaml:'yaml',rs:'rust',sh:'bash',bash:'bash',ps1:'powershell',sql:'sql',toml:'toml'};
  function sourceLines(text,language){
    const raw=text.split('\n'),limited=raw.length>4000;
    const shown=raw.slice(0,4000).join('\n'),lines=[''];
    function append(value,classes=[]){
      if(typeof value==='string')value.split('\n').forEach((part,i)=>{if(i)lines.push('');lines[lines.length-1]+=classes.length?`<span class="token ${classes.map(h).join(' ')}">${h(part)}</span>`:h(part);});
      else if(Array.isArray(value))value.forEach(item=>append(item,classes));
      else if(value)append(value.content,[...classes,value.type,...(Array.isArray(value.alias)?value.alias:value.alias?[value.alias]:[])]);
    }
    try{append(window.Prism?.languages?.[language]&&shown.length<=180000?Prism.tokenize(shown,Prism.languages[language]):shown);}
    catch{lines.splice(0,lines.length,...raw.slice(0,4000).map(h));}
    return {html:lines.map((line,i)=>`<div class="fp-code-line" data-line="${i+1}"><span class="fp-line-number" aria-hidden="true">${i+1}</span><code>${line||' '}</code></div>`).join(''),limited,total:raw.length};
  }
  function decode(bytes,truncated){
    const encoding=bytes[0]===255&&bytes[1]===254?'utf-16le':bytes[0]===254&&bytes[1]===255?'utf-16be':'utf-8';
    for(const name of [encoding,...(encoding==='utf-8'?['gb18030','windows-1252']:[])]){
      try{return {text:new TextDecoder(name,{fatal:true}).decode(bytes,{stream:truncated}),encoding:name.toUpperCase()};}catch{}
    }
    return {text:new TextDecoder(encoding).decode(bytes),encoding:encoding.toUpperCase()};
  }
  function relativeLink(value,dir){
    let link;try{link=decodeURIComponent(value.split(/[?#]/)[0]);}catch{return null;}
    if(!link||/^[a-z][a-z\d+.-]*:|^[\\/]/i.test(link))return null;
    const parts=normal(dir).split('/').filter(Boolean);
    for(const part of normal(link).split('/')){if(!part||part==='.')continue;if(part==='..'){if(!parts.length)return null;parts.pop();}else parts.push(part);}
    return parts.join('/');
  }
  function create({host,request,getScope,icon,copy,notify,navigate,onLocation,download,preview}){
    let chatLink=false,active=false,tab='files',scopeKey='',sequence=0,path='',directory=true,data=null,text='',encoding='',objectUrl=null;
    let filter='',hidden=true,wrap=false,rendered=true,fit=true,filterTimer,matches=[],matchIndex=-1,targetLine=0;
    const remembered=new Map(),cache=new Map();let cacheSize=0;
    const scope=()=>getScope();
    function revoke(){if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl=null;}}
    function cancel(){sequence++;clearTimeout(filterTimer);revoke();}
    function current(ticket,key){return active&&ticket===sequence&&scope()?.key===key;}
    function chrome(){
      const ctx=scope(),pieces=normal(path).split('/').filter(Boolean),crumbs=[`<button data-file="" data-directory="true" title="项目根目录">${h(ctx?.name||'项目文件')}</button>`];
      pieces.forEach((part,i)=>{const final=i===pieces.length-1;crumbs.push(`<span aria-hidden="true">/</span>${final?`<span aria-current="page" title="${h(part)}">${h(part)}</span>`:`<button data-file="${h(pieces.slice(0,i+1).join('/'))}" data-directory="true">${h(part)}</button>`}`);});
      host.innerHTML=`<div class="fp-view"><header class="fp-toolbar"><button class="wb-icon" data-fp="up" title="返回上级目录" aria-label="返回上级目录" ${path?'':'disabled'}>${icon('back')}</button><nav class="fp-breadcrumbs" aria-label="文件路径">${crumbs.join('')}</nav><button class="wb-icon" data-fp="refresh" title="刷新文件" aria-label="刷新文件">${icon('refresh')}</button></header><div class="fp-tools"></div><div class="fp-content" tabindex="-1"></div><footer class="fp-status" role="status"></footer></div>`;
      host.classList.add('fp-host');
    }
    const content=()=>host.querySelector('.fp-content');
    const status=message=>{const node=host.querySelector('.fp-status');if(node)node.textContent=message;};
    function tools(){
      const node=host.querySelector('.fp-tools');if(!node)return;
      if(directory){node.innerHTML=`<label class="fp-filter"><span class="fp-sr-only">筛选当前目录</span><input type="search" data-fp-filter placeholder="筛选当前目录…" value="${h(filter)}" maxlength="128"></label><button class="wb-icon ${hidden?'selected':''}" data-fp="hidden" aria-pressed="${hidden}" title="显示隐藏文件" aria-label="显示隐藏文件">${icon('hidden')}</button>`;return;}
      if(!data){node.innerHTML='<span class="fp-type">正在读取</span>';return;}
      if(data.kind==='search'){node.innerHTML='<span class="fp-type">文件搜索</span>';return;}
      if(data.kind==='matches'){node.innerHTML='<span class="fp-type">匹配文件</span>';return;}
      if(tab==='diff'){node.innerHTML='<span class="fp-type">DIFF</span><span class="fp-tools-space"></span><button data-fp="copy">复制</button>';return;}
      const fileType=data?.type||'text',isMarkdown=/\.(md|markdown)$/i.test(path);
      node.innerHTML=`<span class="fp-type">${h(fileType==='text'?(languages[base(path).split('.').at(-1).toLowerCase()]||'文本'):fileType.toUpperCase())}</span><span class="fp-tools-space"></span>${fileType==='text'?`${isMarkdown?`<button data-fp="mode" aria-pressed="${rendered}">${rendered?'源码':'预览'}</button>`:''}${isMarkdown&&rendered?'':`<button data-fp="wrap" aria-pressed="${wrap}" title="自动换行">换行</button>`}<button data-fp="find" title="${isMarkdown&&rendered?'查找源码':'查找内容'}">查找</button><button data-fp="copy" title="复制预览内容">复制</button>`:fileType==='image'?`<button data-fp="fit" aria-pressed="${fit}">${fit?'100%':'适合窗口'}</button>`:''}<button data-fp="copy-path" title="复制完整路径">路径</button>`;
      if(scope()?.target==='local')node.insertAdjacentHTML('beforeend','<button data-fp="reveal" title="在资源管理器中显示">定位</button><button data-fp="editor" title="在记事本中打开">编辑器</button>');
      if(download)node.insertAdjacentHTML('beforeend','<button data-fp="download" title="保存完整文件">保存</button>');
      if(preview&&/\.html?$/i.test(path)&&fileType==='text')node.insertAdjacentHTML('beforeend',`<button data-fp="interactive" ${data.truncated?'disabled':''} title="运行文件内脚本，不加载外部资源">交互预览</button>`);
    }
    function directoryView(keepTools=false){
      if(!keepTools)tools();
      const entries=data.entries||[];
      content().innerHTML=entries.length?`<div class="fp-entry-list">${entries.map(e=>`<button class="wb-file-row fp-entry" data-file="${h(normal(e.path))}" data-directory="${!!e.directory}" ${e.linked?'disabled title="链接路径不在此处预览"':''}><span class="fp-entry-icon">${icon(e.directory?'folder':'file')}</span><span class="fp-entry-name">${h(e.name)}</span><small>${e.linked?'链接':e.directory?'':size(e.size)}</small>${e.directory?`<span class="fp-entry-chevron" aria-hidden="true">›</span>`:''}</button>`).join('')}</div>`:`<div class="fp-empty">${icon('folder')}<strong>${filter?'没有匹配的文件':'这个文件夹是空的'}</strong><p>${filter?'试试其他名称。':'可通过聊天创建文件，或选择其他文件夹。'}</p></div>`;
      status(`${entries.length} 项${data.truncated?' · 结果已截断，请按名称筛选':''}`);
    }
    function markdown(){
      if(!window.markdownit)return `<div class="fp-error">Markdown 预览组件未加载，可切换到源码。</div>`;
      const md=window.markdownit({html:false,linkify:false,typographer:false,highlight:(value,lang)=>{
        const grammar=window.Prism?.languages?.[lang];try{return grammar&&value.length<100000?Prism.highlight(value,grammar,lang):h(value);}catch{return h(value);}
      }});
      const defaultLink=md.renderer.rules.link_open||((tokens,idx,opts,env,self)=>self.renderToken(tokens,idx,opts));
      md.renderer.rules.link_open=(tokens,idx,opts,env,self)=>{
        const token=tokens[idx],href=token.attrGet('href')||'';
        if(/^https?:\/\//i.test(href)){token.attrSet('target','_blank');token.attrSet('rel','noopener noreferrer');}
        else if(!href.startsWith('#')){const target=relativeLink(href,parent(path));token.attrSet('href','#');if(target!==null){token.attrSet('data-file',target);token.attrSet('data-directory','false');}else token.attrSet('aria-disabled','true');}
        return defaultLink(tokens,idx,opts,env,self);
      };
      md.renderer.rules.image=(tokens,idx)=>{const token=tokens[idx],src=token.attrGet('src')||'',target=relativeLink(src,parent(path)),label=token.content||base(src)||'图片';return target!==null?`<button class="fp-md-resource" data-file="${h(target)}" data-directory="false">${icon('image')} ${h(label)}</button>`:`<span class="fp-md-resource" title="外部图片不自动加载">${icon('image')} ${h(label)}</span>`;};
      return `<article class="fp-markdown">${md.render(text)}</article>`;
    }
    function textView(){
      tools();const isMarkdown=/\.(md|markdown)$/i.test(path);
      if(isMarkdown&&rendered)content().innerHTML=markdown();
      else{
        const code=sourceLines(text,languages[base(path).split('.').at(-1).toLowerCase()]);
        content().innerHTML=`<div class="fp-find" hidden><label><span class="fp-sr-only">查找文件内容</span><input type="search" data-fp-search placeholder="查找内容…" maxlength="200"></label><small data-fp-count></small><button data-fp="previous" title="上一个匹配">↑</button><button data-fp="next" title="下一个匹配">↓</button><button data-fp="close-find" title="关闭查找">×</button></div><div class="fp-code ${wrap?'wrap':''}" tabindex="0" aria-label="文件源码"><div class="fp-code-lines">${code.html}</div></div>${code.limited?`<p class="fp-notice">共 ${code.total} 行，预览显示前 4,000 行。</p>`:''}`;
      }
      status(`${size(data.size)} · ${encoding}${data.size===0?' · 空文件':''}${data.truncated?' · 仅预览前 256 KiB':''}`);
    }
    function fileView(bytes){
      tools();
      if(data.type==='text'){
        ({text,encoding}=decode(bytes,!!data.truncated));text=text.replace(/\r\n?/g,'\n');if(targetLine)rendered=false;textView();
        if(targetLine){const line=host.querySelector(`[data-line="${targetLine}"]`);if(line){line.classList.add('o-line-target');line.scrollIntoView({block:'center',inline:'nearest'});}else notify('该行超出当前预览范围，可保存完整文件后查看。');targetLine=0;}return;
      }
      if(data.type==='unsupported'){
        content().innerHTML=`<div class="fp-empty">${icon('file')}<strong>${h(data.reason||'此格式暂不支持预览')}</strong><p>${h(base(path))}</p></div>`;status(size(data.size));return;
      }
      const accepted={'image':['image/png','image/jpeg','image/gif','image/webp','image/bmp','image/x-icon'],pdf:['application/pdf']};
      if(!accepted[data.type]?.includes(data.mediaType))throw Error('预览返回了不支持的文件类型。');
      objectUrl=URL.createObjectURL(new Blob([bytes],{type:data.mediaType}));
      if(data.type==='image'){
        content().innerHTML=`<div class="fp-image ${fit?'fit':''}"><img alt="${h(base(path))}" draggable="false"></div>`;
        const image=content().querySelector('img'),ticket=sequence,key=scope()?.key,fileSize=data.size;image.onload=()=>{if(current(ticket,key)&&image.isConnected)status(`${size(fileSize)} · ${image.naturalWidth} × ${image.naturalHeight}`);};image.onerror=()=>{if(current(ticket,key)&&image.isConnected)content().innerHTML='<div class="fp-error">图片无法解码，请检查文件是否完整。</div>';};image.src=objectUrl;
      }else{
        const frame=document.createElement('iframe');frame.className='fp-pdf';frame.title='PDF 文件预览';frame.referrerPolicy='no-referrer';frame.src=objectUrl+'#toolbar=0&navpanes=0&view=FitH';content().replaceChildren(frame);
      }
      status(`${size(data.size)}${data.type==='pdf'?' · PDF':''}`);
    }
    async function load(value='',action='list',keepChrome=false){
      cancel();const ticket=sequence,ctx=scope();if(!ctx)return empty();
      path=normal(value);directory=action==='list';data=null;text='';encoding='';if(!keepChrome)chrome();
      let body=content();if(!body)return;
      if(!keepChrome)tools();body.innerHTML=`<div class="fp-loading" role="status"><span></span>正在读取${directory?'目录':'文件'}…</div>`;status('');
      try{
        const args={...ctx.params,path,action,format:'preview-v1',...(chatLink&&ctx.target==='local'&&action==='read'?{chatLink:true}:{}),filter:directory?filter:'',showHidden:hidden};
        const first=await request(args);if(!current(ticket,ctx.key))return;
        data=first;const requestedPath=path;path=first.kind==='diff'?'':normal(first.path??path);directory=first.kind==='directory';
        // Resolution may replace a short chat link with its real project-relative path.
        // All following chunks, refreshes and file actions must use that same path.
        args.path=path;
        if(path!==requestedPath){chatLink=false;delete args.chatLink;chrome();body=content();}
        if(first.kind==='matches'){
          tools();
          body.innerHTML=`<div class="fp-match-heading"><strong>${first.entries?.length?'请选择要打开的文件':'暂未找到匹配文件'}</strong><p>${first.truncated?'项目较大或部分目录无法读取，以下结果可能不完整。可选择文件，或从目录输入完整相对路径。':'项目内存在同名文件，请按路径选择。'}</p></div><div class="fp-entry-list">${(first.entries||[]).map(e=>`<button class="wb-file-row fp-entry" data-file="${h(normal(e.path))}" data-directory="false" title="${h(e.path)}"><span class="fp-entry-icon">${icon('file')}</span><span class="fp-entry-name">${h(e.path)}</span></button>`).join('')}</div>`;
          status(`${first.entries?.length||0} 个匹配${first.truncated?' · 部分结果':''}`);return;
        }
        onLocation?.({path,directory});
        remembered.set(ctx.key,{path,directory});if(remembered.size>8)remembered.delete(remembered.keys().next().value);
        if(directory){directoryView(keepChrome);return;}
        if(first.kind==='diff'){
          text=first.text||'';
          const lines=text.split('\n');tools();body.innerHTML=first.text?`<pre class="fp-diff">${lines.slice(0,4000).map(l=>`<span class="wb-diff-line ${l.startsWith('+')&&!l.startsWith('+++')?'add':l.startsWith('-')&&!l.startsWith('---')?'remove':''}">${h(l)}</span>`).join('')}</pre>`:'<div class="fp-empty"><strong>没有未暂存的 Git 改动</strong></div>';status(first.truncated||lines.length>4000?'结果已截断':'工作区改动');return;
        }
        if(typeof first.text==='string'){data={...first,type:'text',size:new TextEncoder().encode(first.text).length};text=first.text;encoding='UTF-8';textView();return;}
        if(first.type==='unsupported'){fileView(new Uint8Array());return;}
        if(!Number.isInteger(first.previewSize)||first.previewSize<0||first.previewSize>8388608)throw Error('文件超过预览限制。');
        const cacheKey=ctx.key+':'+path,cached=cache.get(cacheKey);
        if(cached&&cached.version===first.version&&cached.bytes.length===first.previewSize){cache.delete(cacheKey);cache.set(cacheKey,cached);fileView(cached.bytes);return;}
        const bytes=new Uint8Array(first.previewSize);
        function put(chunk,expected){
          if(chunk.version!==first.version||chunk.previewSize!==first.previewSize||chunk.offset!==expected)throw Error('文件已更新，请刷新后重试。');
          const raw=atob(chunk.content||'');if(raw.length!==Math.min(131072,bytes.length-chunk.offset))throw Error('文件分片无效。');
          for(let i=0;i<raw.length;i++)bytes[chunk.offset+i]=raw.charCodeAt(i);
          return raw.length;
        }
        let loaded=put(first,0);const offsets=[];for(let offset=loaded;offset<bytes.length;offset+=131072)offsets.push(offset);
        for(let i=0;i<offsets.length;i+=2){
          if(!current(ticket,ctx.key))return;
          const chunks=await Promise.all(offsets.slice(i,i+2).map(offset=>request({...args,offset,version:first.version})));
          if(!current(ticket,ctx.key))return;
          for(let n=0;n<chunks.length;n++)loaded+=put(chunks[n],offsets[i+n]);
          status(`正在读取 · ${Math.round(loaded/Math.max(1,bytes.length)*100)}%`);
        }
        if(loaded!==bytes.length)throw Error('文件读取不完整，请重试。');
        if(current(ticket,ctx.key)){
          if(cache.has(cacheKey)){cacheSize-=cache.get(cacheKey).bytes.length;cache.delete(cacheKey);}cache.set(cacheKey,{version:first.version,bytes});cacheSize+=bytes.length;
          while(cacheSize>12*1048576||cache.size>12){const key=cache.keys().next().value;cacheSize-=cache.get(key).bytes.length;cache.delete(key);}
          fileView(bytes);
        }
      }catch(error){if(current(ticket,ctx.key)){revoke();data=null;const toolbar=host.querySelector('.fp-tools');if(toolbar)toolbar.innerHTML='<span class="fp-type">读取失败</span>';body.innerHTML=`<div class="fp-empty fp-error" role="alert"><strong>读取失败</strong><p>${h(error.message)}</p><button class="wb-action" data-fp="refresh">重试</button></div>`;status('');}}
    }
    let checking=false;
    setInterval(async()=>{
      if(!active||document.hidden||checking||data?.kind!=='file'||!data.version||!scope())return;
      const key=scope().key,ticket=sequence,original=path,version=data.version,top=content()?.scrollTop||0;
      checking=true;
      try{
        const result=await request({...scope().params,path:original,action:'stat'});
        if(current(ticket,key)&&path===original&&result.version!==version){await load(original,'read');if(current(ticket+1,key)&&path===original&&data?.kind==='file'){content().scrollTop=top;status('文件已更新');}}
      }catch{}finally{checking=false;}
    },4000);
    async function search(query){
      cancel();const ticket=sequence,ctx=scope();if(!ctx)return empty();path='';directory=false;data=null;chrome();tools();content().innerHTML='<p class="fp-loading">正在搜索…</p>';
      try{
        const result=await request({...ctx.params,path:'',action:'search',query});if(!current(ticket,ctx.key))return;data=result;tools();
        content().innerHTML=`<div class="fp-match-heading"><strong>${h(query)}</strong><p>${result.entries.length} 个结果${result.truncated?' · 部分目录尚未搜索，可输入更具体的路径':''}</p></div><div class="fp-entry-list">${result.entries.map(e=>`<button class="wb-file-row fp-entry" data-file="${h(normal(e.path))}" data-directory="false"><span class="fp-entry-name">${h(e.path)}</span></button>`).join('')}</div>`;
      }catch(e){if(current(ticket,ctx.key)){data={kind:'search'};tools();content().innerHTML=`<p class="fp-error">${h(e.message)}</p>`;}}
    }
    function empty(){host.classList.add('fp-host');host.innerHTML=`<div class="fp-empty">${icon('folder')}<strong>选择项目即可浏览文件</strong><p>文件预览与聊天独立，不需要先发送消息。</p></div>`;}
    function sync(){
      if(!active)return;const ctx=scope();if((ctx?.key||'')===scopeKey){const root=host.querySelector('.fp-breadcrumbs button');if(root&&ctx)root.textContent=ctx.name||'项目文件';return;}
      cancel();cache.clear();cacheSize=0;scopeKey=ctx?.key||'';filter='';data=null;const previous=remembered.get(scopeKey);path=previous?.path||'';directory=previous?.directory??true;
      if(!ctx)empty();else void load(tab==='diff'?'':path,tab==='diff'?'diff':directory?'list':'read');
    }
    function find(value){
      matches=[];matchIndex=-1;
      for(const line of host.querySelectorAll('.fp-code-line')){const match=!!value&&line.querySelector('code').textContent.toLocaleLowerCase().includes(value.toLocaleLowerCase());line.classList.toggle('fp-search-match',match);line.classList.remove('fp-search-active');if(match)matches.push(line);}
      const count=host.querySelector('[data-fp-count]');if(count)count.textContent=value?`${matches.length} 行`:'';
      if(matches.length)jump(1);
    }
    function jump(direction){if(!matches.length)return;matches[matchIndex]?.classList.remove('fp-search-active');matchIndex=(matchIndex+direction+matches.length)%matches.length;const line=matches[matchIndex];line.classList.add('fp-search-active');line.scrollIntoView({block:'center',inline:'nearest'});const count=host.querySelector('[data-fp-count]');if(count)count.textContent=`${matchIndex+1}/${matches.length} 行`;}
    host.addEventListener('click',async event=>{
      const target=event.target.closest('button,a');if(!target)return;
      if(target.getAttribute('aria-disabled')==='true'){event.preventDefault();return;}
      if(target.hasAttribute('data-file')){event.preventDefault();filter='';const path=target.dataset.file,action=target.dataset.directory==='true'?'list':'read';if(navigate)navigate({path,action});else void load(path,action);return;}
      const action=target.dataset.fp;if(!action)return;
      if(action==='reveal'||action==='editor'){try{await request({...scope().params,path,action});}catch(error){notify(error.message);}return;}
      if(action==='download'){try{await download(path,data?.name||base(path));}catch(error){notify(error.message);}return;}
      if(action==='interactive'){if(preview&&!data?.truncated)preview(text,base(path),'text/html');return;}
      if(action==='refresh'){void load(path,tab==='diff'?'diff':directory?'list':'read');return;}
      if(action==='up'){filter='';const value=parent(path);if(navigate)navigate({path:value,action:'list'});else void load(value,'list');return;}
      if(action==='hidden'){hidden=!hidden;void load(path,'list');return;}
      if(action==='mode'){rendered=!rendered;textView();return;}
      if(action==='wrap'){wrap=!wrap;host.querySelector('.fp-code')?.classList.toggle('wrap',wrap);target.setAttribute('aria-pressed',String(wrap));return;}
      if(action==='fit'){fit=!fit;host.querySelector('.fp-image')?.classList.toggle('fit',fit);tools();return;}
      if(action==='find'){if(/\.(md|markdown)$/i.test(path)&&rendered){rendered=false;textView();}const box=host.querySelector('.fp-find');box.hidden=false;box.querySelector('input').focus();return;}
      if(action==='close-find'){host.querySelector('.fp-find').hidden=true;find('');return;}
      if(action==='next'||action==='previous'){jump(action==='next'?1:-1);return;}
      if(action==='copy'||action==='copy-path'){
        try{const value=action==='copy'?text:scope().workspace.replace(/[\\/]+$/,'')+(path?(scope().target==='local'?'\\':'/')+path.replace(/\//g,scope().target==='local'?'\\':'/'):'');await copy(value);notify('已复制。');}catch(error){notify(error.message);}
      }
    });
    host.addEventListener('input',event=>{const target=event.target;if(target.hasAttribute('data-fp-filter')){filter=target.value;clearTimeout(filterTimer);filterTimer=setTimeout(()=>void load(path,'list',true),240);}if(target.hasAttribute('data-fp-search'))find(target.value);});
    host.addEventListener('keydown',event=>{if(event.target.hasAttribute('data-fp-search')){if(event.key==='Enter'){event.preventDefault();jump(event.shiftKey?-1:1);}if(event.key==='Escape'){event.stopPropagation();host.querySelector('.fp-find').hidden=true;find('');}}});
    return {
      show(value,options){if(value==='search'){active=true;tab='search';scopeKey=scope()?.key||'';void search(options?.query||'');return;}chatLink=options?.chatLink===true;const changed=tab!==value;tab=value;active=true;targetLine=Number.isInteger(options?.line)&&options.line>0?options.line:0;if(changed)cancel();if(!scope()){cancel();scopeKey='';empty();return;}if(options&&options.path!==undefined){if(scopeKey!==scope().key){cache.clear();cacheSize=0;scopeKey=scope().key;}void load(options.path,value==='diff'?'diff':options.action||'read');}else if(scopeKey!==scope()?.key)sync();else void load(tab==='diff'?'':path,tab==='diff'?'diff':directory?'list':'read');},
      sync,
      hide(){active=false;cancel();host.classList.remove('fp-host');},
      reset(){active=false;scopeKey='';remembered.clear();cache.clear();cacheSize=0;cancel();host.classList.remove('fp-host');}
    };
  }
  window.PokeCodeFilePreview={create};
})();
