/* Independent conversation ticks and a transient reading scrollbar. */
(() => {
  const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
  function plain(value){
    return String(value||'').replace(/```[^\n]*\n([\s\S]*?)```/g,'$1').replace(/!\[([^\]]*)\]\([^)]*\)/g,'$1').replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/^[#>\s*-]+/gm,'').replace(/[*_`]/g,'').trim();
  }
  function create({scroller,host,items,select,pause}) {
    const parent=scroller.parentElement;
    const rail=document.createElement('div');rail.className='conversation-rail';rail.tabIndex=0;
    const bar=document.createElement('div');bar.className='conversation-scrollbar';bar.tabIndex=0;
    const thumb=document.createElement('div');thumb.className='conversation-scrollthumb';bar.append(thumb);
    for(const [node,label] of [[rail,'会话刻度导航'],[bar,'阅读滚动条']]){
      node.setAttribute('role','scrollbar');node.setAttribute('aria-label',label);node.setAttribute('aria-orientation','vertical');node.setAttribute('aria-valuemin','0');node.setAttribute('aria-valuemax','100');parent.append(node);
    }
    const preview=document.createElement('div');preview.className='conversation-preview';preview.hidden=true;preview.setAttribute('role','tooltip');
    const title=document.createElement('strong'),body=document.createElement('p'),meta=document.createElement('small');preview.append(title,body,meta);parent.append(preview);
    const rowIndex=new Map();
    let frame=0,signature='',ticks=[],rows=[],hover=-1,railDrag=false,downY=0,thumbDrag=null,fadeTimer;
    let geometry={height:0,thumb:0,range:0};
    function schedule(){if(!frame)frame=requestAnimationFrame(update);}
    function illuminate(){
      clearTimeout(fadeTimer);bar.classList.add('scrolling');
      fadeTimer=setTimeout(()=>{if(!thumbDrag)bar.classList.remove('scrolling');},850);
    }
    function wave(index){
      hover=index;
      ticks.forEach((tick,i)=>{
        const distance=Math.abs(i-index),width=index<0?6:[30,23,16,10,6][Math.min(4,distance)];
        tick.style.width=width+'px';tick.classList.toggle('hovered',index===i);
      });
      if(index<0||railDrag||rail.hidden){preview.hidden=true;return;}
      const position=rowIndex.get(ticks[index]?.dataset.id),row=rows[position];if(!row)return;
      const text=plain(row.text)||'附件消息',lines=text.split(/\n+/).filter(Boolean);
      title.textContent=lines[0];
      const next=rows[position+1];
      body.textContent=lines.slice(1).join(' ').slice(0,280)||(row.kind==='user'&&next?.kind==='delta'?plain(next.text).slice(0,280):'');
      body.hidden=!body.textContent;
      const at=new Date(row.at);meta.textContent=(row.kind==='user'?'你':'Claude')+(Number.isFinite(at.getTime())?' · '+at.toLocaleString([],{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'');
      preview.hidden=false;
      const parentBox=parent.getBoundingClientRect(),box=rail.getBoundingClientRect();
      preview.style.left=(box.right-parentBox.left+10)+'px';
      preview.style.maxWidth=Math.max(160,Math.min(420,parentBox.right-box.right-26))+'px';
      const center=box.top+index/Math.max(1,ticks.length-1)*box.height;
      preview.style.top=clamp(center-parentBox.top-preview.offsetHeight/2,box.top-parentBox.top,box.bottom-parentBox.top-preview.offsetHeight)+'px';
    }
    function update(){
      frame=0;
      const updated=items();
      if(rows!==updated){
        rows=updated;
        rowIndex.clear();
        for(let i=0;i<rows.length;i++)if(!rowIndex.has(rows[i].id))rowIndex.set(rows[i].id,i);
      }
      const bounds=scroller.getBoundingClientRect(),parentBox=parent.getBoundingClientRect();
      const overflow=!scroller.hidden&&rows.length>0&&scroller.scrollHeight>scroller.clientHeight+4;
      // The whole hover/drag target (including the expanded wave) must fit in
      // the transcript gutter. A wide pane alone does not guarantee clearance:
      // at intermediate widths the centred transcript sits close to its edge.
      const style=getComputedStyle(rail),railRight=(parseFloat(style.left)||0)+(parseFloat(style.width)||38);
      const gutter=host.getBoundingClientRect().left-parentBox.left,focusedRail=document.activeElement===rail;
      bar.hidden=!overflow;rail.hidden=!overflow||gutter<railRight+12||bounds.width<760||bounds.height<260;
      if(rail.hidden){wave(-1);if(focusedRail){if(!scroller.hasAttribute('tabindex'))scroller.tabIndex=-1;scroller.focus({preventScroll:true});}}
      if(!overflow)return;
      geometry.height=Math.max(24,bounds.height-20);geometry.range=Math.max(1,scroller.scrollHeight-scroller.clientHeight);
      geometry.thumb=clamp(geometry.height*scroller.clientHeight/scroller.scrollHeight,28,geometry.height);
      const progress=clamp(scroller.scrollTop/geometry.range,0,1);
      bar.style.top=(bounds.top-parentBox.top+10)+'px';bar.style.height=geometry.height+'px';
      const inset=clamp(bounds.height*.16,48,140),railHeight=Math.max(32,bounds.height-inset-24);
      rail.style.top=(bounds.top-parentBox.top+inset)+'px';rail.style.height=railHeight+'px';
      for(const node of [rail,bar])node.setAttribute('aria-valuenow',String(Math.round(progress*100)));
      thumb.style.height=geometry.thumb+'px';thumb.style.transform='translateY('+progress*(geometry.height-geometry.thumb)+'px)';
      if(rail.hidden)return;
      const count=Math.min(rows.length,Math.max(2,Math.floor(railHeight/12)));
      const next=rows[0]?.id+':'+rows.at(-1)?.id+':'+rows.length+':'+count;
      if(signature!==next){signature=next;rail.replaceChildren();ticks=[];
        for(let i=0;i<count;i++){
          const row=rows[count===1?0:Math.round(i*(rows.length-1)/(count-1))];
          const tick=document.createElement('span');tick.className='conversation-tick';tick.dataset.id=row.id;tick.style.top=(count===1?0:i/(count-1)*100)+'%';rail.append(tick);ticks.push(tick);
        }
        wave(-1);
      }
      const top=bounds.top+Math.min(100,bounds.height/3),nodes=[...host.querySelectorAll('.o-block')];
      let lo=0,hi=nodes.length-1;
      while(lo<hi){const mid=(lo+hi)>>1;if(nodes[mid].getBoundingClientRect().bottom<top)lo=mid+1;else hi=mid;}
      const index=nodes[lo]?(rowIndex.get(nodes[lo].dataset.outputBlock)??-1):-1;
      const active=index>=0?index/Math.max(1,rows.length-1):progress;
      ticks.forEach((tick,i)=>tick.classList.toggle('current',i===Math.round(active*(ticks.length-1))));
      if(hover>=0)wave(hover);
    }
    function seek(clientY){const box=rail.getBoundingClientRect();pause();scroller.scrollTop=clamp((clientY-box.top)/box.height,0,1)*geometry.range;illuminate();schedule();}
    function hoverAt(event){const box=rail.getBoundingClientRect();wave(clamp(Math.round((event.clientY-box.top)/box.height*(ticks.length-1)),0,ticks.length-1));}
    rail.onpointermove=event=>{
      if(rail.hasPointerCapture(event.pointerId)){if(Math.abs(event.clientY-downY)>3)railDrag=true;if(railDrag){seek(event.clientY);preview.hidden=true;}}
      else hoverAt(event);
    };
    rail.onpointerleave=()=>{if(!railDrag)wave(-1);};
    rail.onpointerdown=event=>{if(event.button!==0)return;event.preventDefault();rail.focus({preventScroll:true});pause();railDrag=false;downY=event.clientY;rail.setPointerCapture(event.pointerId);hoverAt(event);};
    rail.onpointerup=event=>{if(!rail.hasPointerCapture(event.pointerId))return;rail.releasePointerCapture(event.pointerId);if(!railDrag&&hover>=0)select(ticks[hover].dataset.id);railDrag=false;wave(-1);schedule();};
    rail.onpointercancel=()=>{railDrag=false;wave(-1);};
    bar.onpointerdown=event=>{
      if(event.button!==0)return;event.preventDefault();bar.focus({preventScroll:true});pause();illuminate();bar.classList.add('dragging');
      const box=bar.getBoundingClientRect(),thumbBox=thumb.getBoundingClientRect();
      thumbDrag={offset:event.target===thumb?event.clientY-thumbBox.top:geometry.thumb/2};
      bar.setPointerCapture(event.pointerId);
      scroller.scrollTop=clamp((event.clientY-box.top-thumbDrag.offset)/Math.max(1,geometry.height-geometry.thumb),0,1)*geometry.range;schedule();
    };
    bar.onpointermove=event=>{if(!thumbDrag)return;pause();scroller.scrollTop=clamp((event.clientY-bar.getBoundingClientRect().top-thumbDrag.offset)/Math.max(1,geometry.height-geometry.thumb),0,1)*geometry.range;schedule();};
    function endDrag(){thumbDrag=null;bar.classList.remove('dragging');illuminate();}
    bar.onpointerup=event=>{if(bar.hasPointerCapture(event.pointerId))bar.releasePointerCapture(event.pointerId);endDrag();};bar.onpointercancel=endDrag;
    function keyboard(event){
      if(event.key==='Escape'){wave(-1);return;}
      const delta={ArrowDown:60,ArrowUp:-60,PageDown:scroller.clientHeight*.8,PageUp:-scroller.clientHeight*.8}[event.key];
      if(delta!==undefined||['Home','End'].includes(event.key)){event.preventDefault();pause();scroller.scrollTop=event.key==='Home'?0:event.key==='End'?scroller.scrollHeight:scroller.scrollTop+delta;illuminate();schedule();}
    }
    rail.onkeydown=bar.onkeydown=keyboard;rail.onblur=()=>wave(-1);
    rail.onwheel=bar.onwheel=event=>{event.preventDefault();pause();scroller.scrollTop+=event.deltaY;illuminate();schedule();};
    function scrolling(){illuminate();schedule();}
    const observer=new ResizeObserver(schedule);observer.observe(scroller);observer.observe(host);
    const visibility=new MutationObserver(schedule);visibility.observe(scroller,{attributes:true,attributeFilter:['hidden']});
    scroller.addEventListener('scroll',scrolling,{passive:true});window.addEventListener('resize',schedule);
    return {update:schedule,dispose(){observer.disconnect();visibility.disconnect();cancelAnimationFrame(frame);clearTimeout(fadeTimer);window.removeEventListener('resize',schedule);scroller.removeEventListener('scroll',scrolling);rail.remove();bar.remove();preview.remove();}};
  }
  window.PokeCodeConversationRail={create};
})();
