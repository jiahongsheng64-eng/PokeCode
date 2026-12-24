/* Shared chat Markdown, safe project links, code blocks and local diagram/math rendering. */
(() => {
  'use strict';
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const loadedAssets=new Map();
  function loadScript(src){
    if(loadedAssets.has(src))return loadedAssets.get(src);
    const job=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=src;s.async=true;s.onload=()=>resolve(true);s.onerror=()=>reject(new Error('Failed to load '+src));document.head.append(s);}).catch(err=>{loadedAssets.delete(src);throw err;});
    loadedAssets.set(src,job);return job;
  }
  function loadStylesheet(href){
    if(loadedAssets.has(href))return loadedAssets.get(href);
    const job=new Promise(resolve=>{const l=document.createElement('link');l.rel='stylesheet';l.href=href;l.onload=()=>resolve(true);l.onerror=()=>resolve(false);document.head.append(l);});
    loadedAssets.set(href,job);return job;
  }
  function ensureMermaid(){return window.mermaid?Promise.resolve(window.mermaid):loadScript('vendor/output/mermaid/mermaid.min.js').then(()=>window.mermaid);}
  function ensureKatex(){
    if(window.katex&&window.renderMathInElement)return Promise.resolve(true);
    return Promise.all([loadStylesheet('vendor/output/katex/katex.min.css'),loadScript('vendor/output/katex/katex.min.js')])
      .then(()=>window.renderMathInElement?true:loadScript('vendor/output/katex/auto-render.min.js'));
  }
  const copyIcon='<svg viewBox="0 0 20 20" aria-hidden="true"><g class="o-copy-symbol"><rect x="7" y="7" width="10" height="10" rx="2"/><path d="M12 7V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h3"/></g><path class="o-copy-check" d="m4 10 4 4 8-8"/></svg>';
  const copyButton=(action,key,label,extra='')=>`<button type="button" class="o-copy-button" data-o="${action}" data-key="${escape(key)}" aria-label="${label}" title="${label}" ${extra}>${copyIcon}</button>`;
  function quoteContent(value,start,end) {
    const lines=(Array.isArray(value)?value:String(value||'').split(/\r\n?|\n/)).slice(start,end),marker=lines[0]?.indexOf('>')??-1;
    if(marker<0)return '';
    return lines.map((line,i)=>{
      if(i===0)return line.slice(marker+1).replace(/^[ \t]/,'');
      const prefix=line.match(/^[ \t]*>[ \t]?/);if(prefix)return line.slice(prefix[0].length);
      return marker?line.replace(new RegExp(`^ {0,${marker}}`),''):line;
    }).join('\n').replace(/\n+$/,'');
  }
  function fileLink(value, workspace='') {
    let path=String(value||'').trim(),line=null;
    try{path=decodeURIComponent(path);}catch{return null;}
    if(!path||path.length>4096||/[\x00-\x1f]/.test(path)||/^(?:https?:|javascript:|data:|vbscript:)/i.test(path))return null;
    const suffix=path.match(/(?:#L|:)(\d+)(?:(?:C|:)(\d+))?$/);if(suffix){line=+suffix[1];path=path.slice(0,suffix.index);}
    if(/^file:\/\//i.test(path)){try{path=new URL(path).pathname.replace(/^\/([A-Za-z]:)/,'$1');}catch{return null;}}
    if(/^[a-z][a-z\d+.-]*:/i.test(path)&&!/^[A-Za-z]:[\\/]/.test(path))return null;
    path=path.replace(/\\/g,'/');const root=String(workspace||'').replace(/\\/g,'/').replace(/\/$/,'');
    if(/^(?:[A-Za-z]:\/|\/)/.test(path)) {
      if(!root)return null;
      const a=/^[A-Za-z]:/.test(root)?path.toLowerCase():path,b=/^[A-Za-z]:/.test(root)?root.toLowerCase():root;
      if(a!==b&&!a.startsWith(b+'/'))return null;
      path=path.slice(root.length).replace(/^\//,'');
    }
    const parts=[];for(const part of path.split('/')){if(!part||part==='.')continue;if(part==='..'){if(!parts.length)return null;parts.pop();}else parts.push(part);}
    return {path:parts.join('/'),line:line&&line<=10000000?line:null};
  }
  const external=value=>{try{const u=new URL(value);return /^https?:$/.test(u.protocol)&&!u.username&&!u.password?u.href:null;}catch{return null;}};
  function imageSource(value) {const s=String(value||'');return /^data:image\/(?:png|jpeg|gif|webp|bmp|x-icon);base64,[A-Za-z\d+/=\r\n]+$/i.test(s)&&s.length<12*1024*1024?s:external(s);}
  function create({getWorkspace=()=>'',code=()=>'',notify=()=>{}}={}) {
    const md=window.markdownit?.({html:false,linkify:true,breaks:false,typographer:false});
    if(!md)return {render:value=>`<p>${escape(value)}</p>`,hydrate:()=>{},fileLink,external,imageSource};
    md.validateLink=value=>!!external(value)||value.startsWith('#')||!!fileLink(value,getWorkspace());
    const open=md.renderer.rules.link_open||((tokens,i,options,env,self)=>self.renderToken(tokens,i,options));
    const close=md.renderer.rules.link_close||((tokens,i,options,env,self)=>self.renderToken(tokens,i,options));
    md.renderer.rules.link_close=(tokens,i,options,env,self)=>{
      env.inLink=false;
      return close(tokens,i,options,env,self);
    };
    md.renderer.rules.link_open=(tokens,i,options,env,self)=>{
      env.inLink=true;
      const token=tokens[i],href=token.attrGet('href')||'',url=external(href);
      if(url){token.attrSet('href',url);token.attrSet('target','_blank');token.attrSet('rel','noopener noreferrer');}
      else if(!href.startsWith('#')) {const target=fileLink(href,getWorkspace());token.attrSet('href','#');token.attrSet('data-o','file');token.attrSet('data-path',target?.path||'');if(target?.line)token.attrSet('data-line',String(target.line));}
      return open(tokens,i,options,env,self);
    };
    md.renderer.rules.image=(tokens,i)=>{const token=tokens[i],src=imageSource(token.attrGet('src')),alt=token.content||'图片';return src?`<button class="o-image" data-o="image" data-src="${escape(src)}" aria-label="放大${escape(alt)}"><img src="${escape(src)}" alt="${escape(alt)}" loading="lazy" referrerpolicy="no-referrer"></button>`:`<span class="o-unsupported">图片地址不可用：${escape(alt)}</span>`;};
    // Keep a directory scoped to its own inline list, e.g. a folder followed by several filenames.
    md.renderer.rules.code_inline=(tokens,i,options,env)=>{
      const value=tokens[i].content,code='<code>'+escape(value)+'</code>',workspace=getWorkspace();
      if(env.inLink||!workspace||!/[^\s]+\.[a-z\d]{1,10}(?:(?::|#L)\d+(?::\d+)?)?$/i.test(value)||/[\n`<>]/.test(value))return code;
      const target=fileLink(value,workspace);
      if(!target?.path)return code;
      let folder='',shortFolder=false;
      if(!/[\\/]/.test(value)){
        for(let j=i-1;j>=0&&i-j<=80;j--){
          const t=tokens[j];
          if((t.type==='text'&&/[。；;！？!?\n]/.test(t.content))||/^(?:hardbreak|softbreak|link_close)$/.test(t.type))break;
          if(t.type!=='code_inline')continue;
          if(/[\\/]$/.test(t.content)){
            const dir=fileLink(t.content,workspace);
            if(!dir)return code;
            folder=dir.path;
            shortFolder=!/^(?:[a-z]:|file:|\.?[\\/])/i.test(t.content);
            break;
          }
          if(/[\\/]/.test(t.content))break;
        }
      }
      const path=folder?folder+'/'+target.path:target.path;
      const line=target.line?' data-line="'+target.line+'"':'';
      return '<a class="o-file-link" href="#" data-o="file" data-path="'+escape(path)+'"'+
        (folder&&shortFolder?' data-folder-hint="'+escape(folder)+'"':'')+line+'>'+code+'</a>';
    };
    md.renderer.rules.blockquote_open=(tokens,i,options,env)=>{
      if(env.quoteDepth++)return '<blockquote>\n';
      const [start,end]=tokens[i].map,source=quoteContent(env.lines,start,end),owner=env.owner||'quote';
      const key=code(source,owner+':quote:'+env.quoteIndex++);
      return `<blockquote class="o-quote">${source.trim()?copyButton('copy-quote',key,'复制引用内容',`data-id="${escape(owner)}" data-start="${start}" data-end="${end}"`):''}<div class="o-quote-content">\n`;
    };
    md.renderer.rules.blockquote_close=(tokens,i,options,env)=>--env.quoteDepth?'</blockquote>\n':'</div></blockquote>\n';
    md.renderer.rules.fence=(tokens,i,options,env)=>{
      const token=tokens[i],language=(token.info||'').trim().split(/\s/)[0].toLowerCase(),source=token.content,id=code(source,(env.owner||'code')+':code:'+env.codeIndex++),diagram=language==='mermaid';
      const closed=env.final||token.map&&/^\s*(`{3,}|~{3,})\s*$/.test(env.lines[token.map[1]-1]||'');
      const grammar=closed?window.Prism?.languages?.[language]:null;let html=escape(source);
      if(grammar&&source.length<120000)try{html=Prism.highlight(source,grammar,language);}catch{}
      return `<section class="o-code" data-code="${escape(id)}" data-language="${escape(language)}"><header><span>${escape(language||'代码')}</span><span class="o-spacer"></span>${diagram&&closed?'<button data-o="diagram-source">源码／图表</button>':''}<button data-o="wrap-code" aria-pressed="false">换行</button>${copyButton('copy-code',id,'复制代码')}<button data-o="save-code" data-key="${escape(id)}" title="保存代码">保存</button></header>${diagram&&closed?`<div class="o-diagram" data-diagram="${escape(id)}" role="img" aria-label="Mermaid图表">图表准备中…</div>`:''}<pre ${diagram&&closed?'hidden':''}><code class="${grammar?'language-'+escape(language):''}">${html}</code></pre></section>`;
    };
    md.renderer.rules.code_block=(tokens,i,options,env)=>md.renderer.rules.fence(tokens,i,options,env);
    md.inline.ruler.before('escape','o_math',(state,silent)=>{
      const start=state.pos;if(state.src[start]!=='$'||state.src[start+1]===' '||state.src[start-1]==='\\')return false;
      const delimiter=state.src[start+1]==='$'?'$$':'$',at=start+delimiter.length,end=state.src.indexOf(delimiter,at);
      if(end<0||end-at>5000||/\s/.test(state.src[end-1]||'')||delimiter==='$'&&/\d/.test(state.src[end+1]||''))return false;
      if(!silent){const token=state.push('o_math','math',0);token.content=state.src.slice(at,end);token.meta={display:delimiter==='$$'};}
      state.pos=end+delimiter.length;return true;
    });
    md.renderer.rules.o_math=(tokens,i)=>{const token=tokens[i];if(!window.katex)return `<span class="o-math-pending" data-math="${escape(token.content)}" data-display="${token.meta.display?'1':'0'}"><code>${escape(token.content)}</code></span>`;try{return katex.renderToString(token.content,{displayMode:token.meta.display,throwOnError:false,trust:false,maxSize:20,maxExpand:1000});}catch{return `<code>${escape(token.content)}</code>`;}};
    md.core.ruler.after('inline','o_task_list',state=>{
      for(let i=2;i<state.tokens.length;i++){
        const token=state.tokens[i];if(token.type!=='inline'||state.tokens[i-1].type!=='paragraph_open'||state.tokens[i-2].type!=='list_item_open')continue;
        const first=token.children?.[0],match=first?.type==='text'&&first.content.match(/^\[([ xX])\]\s+/);if(!match)continue;
        const checkbox=new state.Token('o_task_checkbox','input',0);checkbox.meta={checked:match[1].toLowerCase()==='x'};
        first.content=first.content.slice(match[0].length);token.children.unshift(checkbox);
      }
    });
    md.renderer.rules.o_task_checkbox=(tokens,i)=>`<input class="o-task-checkbox" type="checkbox" disabled ${tokens[i].meta.checked?'checked':''} aria-label="${tokens[i].meta.checked?'已完成':'待完成'}">`;
    let diagramQueue=Promise.resolve(),sequence=0;const diagramCache=new Map();
    function renderPendingMath(node){
      for(const pending of node.querySelectorAll('.o-math-pending')){
        if(!window.katex)break;
        try{pending.outerHTML=katex.renderToString(pending.dataset.math||'',{displayMode:pending.dataset.display==='1',throwOnError:false,trust:false,maxSize:20,maxExpand:1000});}
        catch{pending.classList.remove('o-math-pending');}
      }
      if(window.renderMathInElement)try{renderMathInElement(node,{delimiters:[{left:'\\[',right:'\\]',display:true},{left:'\\(',right:'\\)',display:false}],throwOnError:false,trust:false,maxSize:20,maxExpand:1000,ignoredClasses:['o-code','katex']});}catch{}
    }
    function hydrate(node,getCode) {
      const hasPendingMath=!!node.querySelector('.o-math-pending'),hasTexDelim=/\\[\(\[]/.test(node.textContent||'');
      if(hasPendingMath||hasTexDelim){
        if(window.katex&&window.renderMathInElement)renderPendingMath(node);
        else void ensureKatex().then(()=>{if(node.isConnected)renderPendingMath(node);}).catch(()=>{});
      }
      for(const diagram of node.querySelectorAll('[data-diagram]')) {
        const theme=document.body.classList.contains('wb-light')?'default':'dark';
        if(diagram.dataset.ready&&diagram.dataset.theme===theme)continue;diagram.dataset.ready='pending';diagram.dataset.theme=theme;
        const source=getCode(diagram.dataset.diagram);if(!source||source.length>40000){diagram.textContent='图表暂不可渲染，可查看或复制源码。';continue;}
        diagramQueue=diagramQueue.then(async()=>{
          if(!diagram.isConnected)return;
          try {
            const key=diagram.dataset.diagram+':'+theme+':'+source;
            if(diagramCache.has(key)){diagram.innerHTML=diagramCache.get(key);diagram.dataset.ready='true';return;}
            const lib=await ensureMermaid();
            if(!lib||!diagram.isConnected){if(diagram.isConnected)diagram.textContent='图表暂不可渲染，可查看或复制源码。';return;}
            lib.initialize({startOnLoad:false,securityLevel:'strict',theme,fontFamily:getComputedStyle(node).fontFamily,maxTextSize:40000,maxEdges:1000,flowchart:{htmlLabels:false},suppressErrorRendering:true});
            const rendered=await lib.render(`o-mermaid-${++sequence}`,source);
            if(rendered.svg.length<1000000){diagramCache.set(key,rendered.svg);while(diagramCache.size>20)diagramCache.delete(diagramCache.keys().next().value);}
            if(diagram.isConnected){diagram.innerHTML=rendered.svg;diagram.dataset.ready='true';}
          }catch{if(diagram.isConnected){diagram.textContent='图表语法未识别，可查看源码。';diagram.dataset.ready='failed';}}
        });
      }
    }
    return {render:(value,owner,final=false)=>{const source=String(value||'');return md.render(source,{owner,final,codeIndex:0,quoteIndex:0,quoteDepth:0,lines:source.split(/\r\n?|\n/)});},hydrate,fileLink,external,imageSource};
  }
  window.PokeCodeOutputMarkdown={create,fileLink,external,imageSource,quoteContent,escape};
})();
