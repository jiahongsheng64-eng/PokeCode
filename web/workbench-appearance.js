/* Appearance only. Reads the existing workbench DOM, never submits a task or invokes native RPC. */
(()=>{
  'use strict';
  const body=document.body;
  const shell=document.querySelector('#wb-shell');
  if(!shell||window.__pokeCodePlatform==='macos')return;
  const composer=shell.querySelector('.wb-composer'),input=shell.querySelector('#wb-input');
  const transcript=shell.querySelector('#wb-transcript'),detail=shell.querySelector('#wb-details-body');
  const projects=shell.querySelector('#wb-projects');
  const agy=body.classList.contains('wb-antigravity');
  const key='safecode.appearance.'+(agy?'antigravity':'claude');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let saved={};
  try{saved=JSON.parse(localStorage.getItem(key))||{};}catch{}
  let studio=saved.style!=='classic',enabled=saved.pet!==false;
  let ratio=Number.isFinite(saved.position)?Math.min(1,Math.max(0,saved.position)):null;
  function save(){
    try{localStorage.setItem(key,JSON.stringify({style:studio?'studio':'classic',pet:enabled,position:ratio}));}catch{}
  }

  // Keep the effect outside the transcript so streaming and navigation never recreate it.
  const snowButton=document.createElement('button');
  snowButton.type='button';
  snowButton.id='wb-snow-toggle';
  snowButton.className='wb-icon';
  snowButton.setAttribute('aria-label','飘雪');
  snowButton.setAttribute('aria-pressed','false');
  snowButton.title='开启飘雪';
  const crystal='<svg viewBox="0 0 24 24" aria-hidden="true">'+
    [0,60,120].map(a=>'<path transform="rotate('+a+' 12 12)" d="M12 1.5v21M8.8 4 12 7l3.2-3M8.8 20l3.2-3 3.2 3"/>').join('')+'</svg>';
  snowButton.innerHTML=crystal;
  document.querySelector('#window>.titlebar .window-controls')?.prepend(snowButton);
  const chat=shell.querySelector('#wb-chat-scroll');
  let snow=null;
  snowButton.addEventListener('click',()=>{
    if(snow){
      snow.remove();
      snow=null;
    }else{
      snow=document.createElement('div');
      snow.className='wb-snow';
      snow.setAttribute('aria-hidden','true');
      const count=Math.max(28,Math.min(68,Math.round(chat.clientWidth/16)));
      for(let i=0;i<count;i++){
        const flake=document.createElement('i');
        const depth=Math.random(),edge=i%3!==2;
        const x=edge?(i%2?96:4)+(Math.random()-.5)*5:9+Math.random()*82;
        const detailed=i%5===0;
        const seconds=18-depth*10+Math.random()*4;
        const size=detailed?12+depth*8:1.5+depth*3;
        const drift=(i%2?1:-1)*(4+Math.random()*12);
        const alpha=edge ? .48+depth*.45 : .14+depth*.22;
        flake.style.cssText=`left:${x}%;--size:${size}px;--drift:${drift}px;--alpha:${alpha};
          --angle:${Math.random()*360}deg;animation-duration:${seconds}s,${seconds/4}s;
          animation-delay:${-seconds*(i+Math.random())/count}s`;
        if(detailed)flake.innerHTML=crystal;
        snow.append(flake);
      }
      chat.before(snow);
    }
    snowButton.setAttribute('aria-pressed',String(!!snow));
    snowButton.title=snow?'关闭飘雪':'开启飘雪';
  });

  // The SVG paths stay static. Only two layers drift, even when a long chat is open.
  function waves(el) {
    if(!el||el.querySelector('.wb-light-waves'))return;
    const w=document.createElement('div');w.className='wb-light-waves';w.setAttribute('aria-hidden','true');
    w.innerHTML=['var(--peach)','var(--pale)'].map(c=>{
     let a='<svg viewBox="0 0 380 800" preserveAspectRatio="none" style="stroke:'+c+'">';
     for(let n=0;n<21;n++){
      const f=n/20;
      a+='<path d="M -60 '+(86+110*f)+' C 78 '+(48+112*f)+' 115 '+(297-182*f)+' 251 '+(116-24*f)+' S 349 '+(-4+215*f)+' 467 '+(24+137*f)+'" />';
     }
     return a+'</svg>';
    }).join('');
    el.prepend(w);
  }
  function decorate(node){
    if(studio&&node?.matches?.('.wb-side-home,.wb-welcome'))waves(node);
  }

  const pet=document.createElement('button');
  pet.type='button';pet.id='desk-pal';pet.setAttribute('aria-label','小精灵 · 点击打招呼，沿输入框左右拖动');pet.title='点一下打招呼，左右拖动可以换位置';
  pet.innerHTML='<svg viewBox="0 0 34 23" width="85" height="57.5" aria-hidden="true" shape-rendering="crispEdges">'+
  '<g class="sprite"><g class="legs" fill="#cd704b"><path class="foot1" d="M14 19h2v4h-2zm9 0h2v4h-2z"/><path class="foot2" d="M17 19h2v4h-2zm9 0h2v4h-2z"/></g>'+
  '<g class="crab"><path fill="#bc603e" d="M13 9h15v11H13z"/><path fill="#df805a" d="M13 9h12v11H13z"/><path fill="#d87851" d="M25 9h3v11h-3z"/>'+
  '<g class="santa-hat">'+
    '<path fill="#bc263c" d="M13 8V6h1V4h2V3h2V2h2V1h6v1h2v1h1v2h1v2h-2V6h-2v2Z"/>'+
    '<path fill="#ec4145" d="M13 8V6h1V4h2V3h2V2h2V1h6v1h-2v2h-1v2h1v2Z"/>'+
    '<path fill="#ff8068" d="M15 6V5h2V4h2v1h-1v1Z"/>'+
    '<path class="hat-trim" fill="#d5dbe9" d="M12 8h17v2H12zM30 5h2v1h1v2h-1v1h-2V8h-1V6h1Z"/>'+
    '<path fill="#fffaf0" d="M12 8h13v2H12zM30 5h2v2h-1v1h-2V6h1Z"/>'+
  '</g>'+
  '<path class="claw" fill="#d97850" d="M10 14h5v4h-5z"/><path class="far" fill="#cc6945" d="M26 14h5v4h-5z"/>'+
  '<g class="eyes" fill="#261b16"><path d="M14 12h2v2h-2zm7 0h2v2h-2z"/></g><path class="cheeks" fill="#ffb69b" d="M14 15h2v1h-2zm7 0h2v1h-2z"/></g></g>'+
  '<g class="computer"><path fill="var(--case)" d="M2 17h2v2H2zm2 2h2v2H4zm2 2h2v1H6zm2 1h11v1H8z"/><path fill="var(--case2)" d="M4 18h1v1H4zm2 2h1v1H6zm3 1h7v1H9z"/></g>'+
  '<g class="greeting"><g class="heart"><path fill="#e25e48" d="M17 1h2v1h1V1h2v1h1v2h-1v1h-1v1h-1v1h-1V6h-1V5h-1V4h-1V2h1z"/><path fill="#ffbcb2" d="M17 2h1v1h-1z"/></g></g>'+
  '<g class="typing" fill="var(--peach)"><path d="M6 14h1v2H6zm2-2h1v2H8zm-5 0h1v2H3z"/></g></svg>';
  if(agy){
    const colors={'#cd704b':'#8060c9','#bc603e':'#6f51c0','#df805a':'#a38af3','#d87851':'#8d6cda','#d97850':'#997bec','#cc6945':'#8363d7','#261b16':'#231838','#ffb69b':'#edafe7','#e25e48':'#b175e0','#ffbcb2':'#ffe2fc'};
    pet.querySelectorAll('[fill]').forEach(n=>{const color=colors[n.getAttribute('fill')];if(color)n.setAttribute('fill',color)});
  }
  composer.append(pet);

  let cursor=null,typingTimer,heartTimer,walkTimer,walking=false,space=0;
  function place(){
    if(!enabled||!pet.offsetWidth)return;
    space=Math.max(0,composer.clientWidth-pet.offsetWidth);
    if(ratio!==null){
      pet.style.left=Math.round(10+ratio*Math.max(0,space-20))+'px';
      pet.style.right='auto';
    }
    const dx=pet.offsetLeft>space/2?-Math.min(118,pet.offsetLeft-8):Math.min(118,space-pet.offsetLeft-8);
    // Translate CSS pixels into the sprite's viewBox units.
    pet.style.setProperty('--stride',(dx*34/pet.offsetWidth)+'px');
  }
  const resize=new ResizeObserver(place);
  resize.observe(composer);resize.observe(pet);

  function mayMove(){
    return enabled&&!document.hidden&&!body.classList.contains('wb-dormant')&&!reduced.matches&&!cursor;
  }
  function greet(){
    if(!mayMove())return;
    clearTimeout(heartTimer);
    pet.classList.remove('hi');
    requestAnimationFrame(()=>{
      if(!mayMove())return;
      pet.classList.add('hi');
      heartTimer=setTimeout(()=>pet.classList.remove('hi'),1080);
    });
  }
  function type(){
    if(!mayMove())return;
    clearTimeout(typingTimer);
    pet.classList.add('tap');
    typingTimer=setTimeout(()=>pet.classList.remove('tap'),900);
  }
  function stopWalk(){
    clearTimeout(walkTimer);walking=false;pet.classList.remove('walk');
  }
  function syncWalk(){
    const active=mayMove()&&!!transcript.querySelector(':scope > .o-response-wait');
    if(!active){if(walking)stopWalk();return;}
    if(walking)return;
    walking=true;
    const stroll=()=>{
      if(!mayMove()||!transcript.querySelector(':scope > .o-response-wait')){stopWalk();return;}
      pet.classList.add('walk');
      walkTimer=setTimeout(()=>{
        pet.classList.remove('walk');
        walkTimer=setTimeout(stroll,5500);
      },2700);
    };
    stroll();
  }
  pet.style.setProperty('--duration','2600ms');
  input.addEventListener('focus',type);
  input.addEventListener('input',type);
  pet.onpointerdown=e=>{
    if(e.button!==0||!e.isPrimary)return;
    e.preventDefault();e.stopPropagation();stopWalk();
    cursor={id:e.pointerId,x:e.clientX,from:pet.offsetLeft,drag:false};
    pet.setPointerCapture(e.pointerId);
  };
  pet.onpointermove=e=>{
    if(cursor?.id!==e.pointerId)return;
    const dx=e.clientX-cursor.x;
    if(!cursor.drag&&Math.abs(dx)<4)return;
    cursor.drag=true;pet.classList.add('dragging');
    ratio=Math.max(0,Math.min(1,(cursor.from+dx-10)/Math.max(1,space-20)));
    place();
  };
  function release(e){
    if(cursor?.id!==e.pointerId)return;
    const dragged=cursor.drag;
    cursor=null;pet.classList.remove('dragging');
    if(dragged)save();
    if(pet.hasPointerCapture(e.pointerId))pet.releasePointerCapture(e.pointerId);
    syncWalk();
  }
  pet.onpointerup=e=>{
    const tap=cursor?.id===e.pointerId&&!cursor.drag;
    release(e);if(tap)greet();
  };
  pet.onlostpointercapture=pet.onpointercancel=release;
  pet.onclick=e=>{e.stopPropagation();if(!e.detail)greet();};
  pet.onpointerenter=()=>pet.classList.add('look');
  pet.onpointerleave=()=>pet.classList.remove('look');

  // Observe just the top-level changes, never the streaming Markdown subtree.
  const observer=new MutationObserver(records=>{
    for(const record of records)for(const node of record.addedNodes)decorate(node);
    if(enabled&&records.some(r=>r.target===transcript))syncWalk();
  });
  for(const host of [transcript,detail])observer.observe(host,{childList:true});
  function activity(){
    body.classList.toggle('wb-dormant',document.hidden||!document.hasFocus());
    syncWalk();
  }
  document.addEventListener('visibilitychange',activity);
  window.addEventListener('focus',activity);
  window.addEventListener('blur',activity);
  reduced.addEventListener('change',syncWalk);

  // Only animate explicit user selection. Background sidebar refreshes never move the highlight.
  projects.addEventListener('click',e=>{
    const button=e.target.closest('[data-thread]');
    if(!studio||!button||reduced.matches||button.closest('.current'))return;
    const previous=projects.querySelector('.wb-thread-row.current')?.getBoundingClientRect();
    const next=button.closest('.wb-thread-row')?.getBoundingClientRect();
    if(!previous||!next)return;
    const viewport=projects.getBoundingClientRect();
    if(previous.bottom<viewport.top||previous.top>viewport.bottom)return;
    const id=button.dataset.thread;
    requestAnimationFrame(()=>{
      const row=projects.querySelector('.wb-thread-row.current');
      if(row?.querySelector('[data-thread]')?.dataset.thread!==id)return;
      const ghost=document.createElement('span');
      ghost.className='wb-moving-highlight';ghost.setAttribute('aria-hidden','true');
      row.append(ghost);
      const animation=ghost.animate([
        {transform:'translateY('+(previous.top-next.top)+'px)',opacity:1},
        {transform:'translateY(0)',opacity:0}
      ],{duration:310,easing:'cubic-bezier(.2,.85,.3,1)'});
      animation.oncancel=animation.onfinish=()=>ghost.remove();
      transcript.animate([{opacity:.5,transform:'translateY(4px)'},{opacity:1,transform:'none'}],
        {duration:200,easing:'cubic-bezier(.2,.7,.25,1)'});
    });
  },true);

  function apply(){
    body.classList.toggle('wb-studio',studio);
    body.classList.toggle('wb-has-pal',enabled);
    if(studio){decorate(transcript.querySelector('.wb-welcome'));decorate(detail.querySelector('.wb-side-home'));}
    else shell.querySelectorAll('.wb-light-waves').forEach(el=>el.remove());
    if(enabled)place();
    else pet.classList.remove('hi','tap','look');
    syncWalk();
  }
  function settings(content){
    const options=content.querySelector('.wb-theme-options');
    if(!options||content.querySelector('[data-wb-skin]'))return;
    const section=document.createElement('div');
    section.className='wb-appearance-settings';
    section.innerHTML=`
      <div class="wb-settings-row"><div><strong>界面风格</strong><small>保留三栏布局，切换配色与动效。</small></div>
        <div class="wb-style-options" role="group" aria-label="界面风格">
          <button type="button" data-wb-skin="classic">原版</button>
          <button type="button" data-wb-skin="studio">光影版</button>
        </div>
      </div>
      <div class="wb-settings-row"><div><strong class="wb-pal-label">输入框小精灵
        <svg viewBox="0 0 20 16" aria-hidden="true"><path fill-rule="evenodd" d="M3 1h14v4h2v5h-2v5h-2v-3h-2v3h-2v-3H9v3H7v-3H5v3H3v-5H1V5h2zM5 4v3h2V4zm8 0v3h2V4z"/></svg>
      </strong><small>点击打招呼，左右拖动调整位置。</small></div>
        <button type="button" role="switch" class="wb-settings-switch" aria-label="输入框小精灵" data-wb-pal>
          <span class="wb-switch-thumb" aria-hidden="true"></span>
        </button>
      </div>`;
    const toggle=section.querySelector('[data-wb-pal]');
    function reflect(){
      section.querySelectorAll('[data-wb-skin]').forEach(b=>b.setAttribute('aria-pressed',String(studio===(b.dataset.wbSkin==='studio'))));
      toggle.setAttribute('aria-checked',String(enabled));
    }
    section.onclick=e=>{
      const b=e.target.closest('button');
      if(!b)return;
      if(b===toggle)enabled=!enabled;
      else studio=b.dataset.wbSkin==='studio';
      apply();reflect();save();
    };
    reflect();options.after(section);
  }
  window.PokeCodeAppearance={settings};
  apply();activity();
})();
