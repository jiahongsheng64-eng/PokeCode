/* Project appearance is a client preference, scoped by saved server and project. */
(() => {
  'use strict';
  const drawings={
    folder:['文件夹 folder','M3 6.5V5a2 2 0 0 1 2-2h3l2 2h9a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6.5ZM3 8h18'],
    paw:['足迹 paw','M8 13c1-3 7-3 8 0l2 4c1 3-2 4-4 3l-2-1-2 1c-2 1-5 0-4-3l2-4ZM8 6a2 3 0 1 0 0 .1M16 6a2 3 0 1 0 0 .1M3 10a1.5 2 0 1 0 0 .1M21 10a1.5 2 0 1 0 0 .1'],
    code:['代码 code','m8 6-6 6 6 6m8-12 6 6-6 6M14 3l-4 18'],
    terminal:['终端 terminal','M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm2 5 4 4-4 4m7 0h3'],
    book:['书籍 book','M4 3h13a2 2 0 0 1 2 2v16H6a3 3 0 0 1-3-3V5a2 2 0 0 1 1-2ZM3 17h16M8 7h7'],
    layers:['分层 layers','m12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5'],
    globe:['网络 globe','M21 12a9 9 0 1 0-18 0 9 9 0 0 0 18 0ZM3 12h18M12 3c-5 5-5 13 0 18 5-5 5-13 0-18'],
    flask:['实验 flask','M9 3h6M10 3v6L4 19a1.3 1.3 0 0 0 1 2h14a1.3 1.3 0 0 0 1-2L14 9V3M8 14h8'],
    heart:['爱心 heart','M20.8 4.6a5.6 5.6 0 0 1 0 7.8L12 21l-8.8-8.6a5.5 5.5 0 0 1 7.8-7.8l1 1 1-1a5.6 5.6 0 0 1 7.8 0Z'],
    spark:['灵感 spark','m12 2 2.8 7.2L22 12l-7.2 2.8L12 22l-2.8-7.2L2 12l7.2-2.8L12 2Z'],
    rocket:['火箭 rocket','M14 4c3-2 6-1 7-1 0 1 1 4-1 7l-7 7-6-6 7-7ZM7 11H3l4-5h5m1 11v4l5-4v-5M5 16l-2 5 5-2M16 8h.01'],
    leaf:['自然 leaf','M20 3c-7 0-14 1-15 8-1 7 8 10 12 5 3-4 3-8 3-13ZM3 21l12-12'],
    palette:['设计 palette','M21 12a9 9 0 1 0-9 9h1a2 2 0 0 0 0-4 2 2 0 0 1 0-4h5a3 3 0 0 0 3-1ZM7 9h.01M10 6h.01M15 6h.01M18 9h.01'],
    camera:['相机 camera','M4 6h3l2-3h6l2 3h3a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm12 7a4 4 0 1 0-8 0 4 4 0 0 0 8 0Z'],
    music:['音乐 music','M9 18V5l12-2v13M9 8l12-2M9 18a3 3 0 1 0-6 0 3 3 0 0 0 6 0Zm12-2a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z'],
    coffee:['咖啡 coffee','M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V8Zm14 1h2a3 3 0 1 1 0 6h-2M6 2v3m4-3v3m4-3v3'],
    chart:['数据 chart','M4 3v17h17M8 15v-4m5 4V7m5 8V4'],
    shield:['安全 shield','m12 2 9 4v6c0 5-9 10-9 10S3 17 3 12V6l9-4Zm-5 10 3 3 7-7'],
    scale:['审计 scale','M12 3v18m-6 0h12M4 7h16M5 7l-4 7h8L5 7Zm14 0-4 7h8l-4-7Z'],
    briefcase:['工作 briefcase','M8 7V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v3M4 7h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM2 12c6 4 14 4 20 0M12 12v4'],
    gift:['礼物 gift','M3 8h18v4H3V8Zm2 4v9h14v-9M12 8v13M12 8H7a3 3 0 1 1 3-3l2 3Zm0 0h5a3 3 0 1 0-3-3l-2 3Z'],
    star:['星标 star','m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1 3-6Z'],
    lightbulb:['想法 lightbulb','M9 18h6m-5 3h4M8 15a7 7 0 1 1 8 0c-1 1-1 2-1 3H9c0-1 0-2-1-3Z'],
    puzzle:['组件 puzzle','M3 3h5a3 3 0 1 1 6 0h7v7a3 3 0 1 0 0 6v5h-7a3 3 0 1 0-6 0H3v-7a3 3 0 1 0 0-6V3Z']
  };
  const colors={default:null,red:'#e86562',orange:'#e58a41',amber:'#c99c25',green:'#39a76d',blue:'#498de0',violet:'#9475dc',pink:'#d76ca5'};
  const colorNames={default:'默认',red:'珊瑚红',orange:'暖橙',amber:'琥珀',green:'青绿',blue:'湖蓝',violet:'紫罗兰',pink:'蔷薇'};
  const svg=id=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+drawings[id][1]+'"/></svg>';
  const safe=value=>({icon:Object.hasOwn(drawings,value?.icon)?value.icon:'folder',color:Object.hasOwn(colors,value?.color)?value.color:'default'});
  function create({scope,changed,notify}){
    let key='',saved={};
    function load(){
      const next='safecode.project-icons.'+(scope()||'offline');
      if(next!==key){key=next;saved={};try{const data=JSON.parse(localStorage.getItem(key)||'{}');if(data&&typeof data==='object'&&!Array.isArray(data))saved=data;}catch{}}
      return saved;
    }
    const read=id=>safe(load()[id]);
    function html(project){
      const value=read(project?.id);
      return '<span class="wb-project-symbol" data-project-icon="'+value.icon+'"'+(colors[value.color]?' style="color:'+colors[value.color]+'"':'')+'>'+svg(value.icon)+'</span>';
    }
    function bind(button,project){
      const initialScope=scope();load();const initialKey=key;
      let value=read(project?.id),dirty=false;
      const paint=()=>{button.innerHTML=svg(value.icon);button.style.color=colors[value.color]||'';};
      paint();
      const picker=document.createElement('div');picker.className='wb-project-icon-picker';picker.popover='auto';
      picker.setAttribute('role','dialog');picker.setAttribute('aria-label','选择项目图标');
      button.setAttribute('aria-label','选择项目图标');button.setAttribute('aria-haspopup','dialog');
      button.onclick=()=>{
        if(button.disabled)return;
        if(picker.matches(':popover-open')){picker.hidePopover();return;}
        button.closest('dialog').append(picker);
        picker.innerHTML='<label class="wb-icon-search"><input type="search" placeholder="搜索图标" aria-label="搜索图标"></label><div class="wb-icon-colors" role="group" aria-label="图标颜色"></div><div class="wb-icon-grid" role="group" aria-label="项目图标"></div><button type="button" class="wb-icon-default">恢复默认图标</button>';
        const grid=picker.querySelector('.wb-icon-grid'),swatches=picker.querySelector('.wb-icon-colors');
        function choose(next,close=false){value=safe(next);dirty=true;paint();if(close)picker.hidePopover();}
        for(const [id,color] of Object.entries(colors)){
          const swatch=document.createElement('button');swatch.type='button';swatch.className='wb-icon-swatch';swatch.dataset.iconColor=id;
          swatch.setAttribute('aria-label',colorNames[id]);swatch.setAttribute('aria-pressed',String(id===value.color));
          swatch.style.setProperty('--icon-swatch',color||'var(--wb-text)');
          swatch.onclick=()=>{choose({...value,color:id});for(const b of swatches.children)b.setAttribute('aria-pressed',String(b===swatch));};
          swatches.append(swatch);
        }
        function render(query=''){
          grid.replaceChildren();
          for(const [id,[label]] of Object.entries(drawings)){
            if(query&&!label.includes(query.toLowerCase()))continue;
            const option=document.createElement('button');option.type='button';option.innerHTML=svg(id);option.dataset.projectGlyph=id;
            option.title=label.split(' ')[0];option.setAttribute('aria-label',label.split(' ')[0]);option.setAttribute('aria-pressed',String(id===value.icon));
            option.onclick=()=>choose({...value,icon:id},true);grid.append(option);
          }
          if(!grid.children.length){const empty=document.createElement('p');empty.textContent='没有匹配的图标';grid.append(empty);}
        }
        picker.querySelector('input').oninput=event=>render(event.target.value.trim());
        picker.querySelector('.wb-icon-default').onclick=()=>choose({icon:'folder',color:'default'},true);
        render();picker.showPopover();
        const r=button.getBoundingClientRect(),box=picker.getBoundingClientRect();
        picker.style.left=Math.max(8,Math.min(innerWidth-box.width-8,r.left))+'px';
        picker.style.top=Math.max(8,Math.min(innerHeight-box.height-8,r.bottom+8))+'px';
        picker.querySelector('input').focus();
      };
      const dismiss=()=>{if(picker.matches(':popover-open'))picker.hidePopover();};
      window.addEventListener('resize',dismiss);
      button.closest('dialog').addEventListener('close',()=>window.removeEventListener('resize',dismiss),{once:true});
      picker.addEventListener('keydown',event=>{
        if(event.key==='Escape'){event.preventDefault();event.stopPropagation();picker.hidePopover();button.focus();}
        const glyph=event.target.closest('[data-project-glyph]');
        if(!glyph||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
        event.preventDefault();const list=[...picker.querySelectorAll('[data-project-glyph]')],i=list.indexOf(glyph);
        const step={ArrowLeft:-1,ArrowRight:1,ArrowUp:-8,ArrowDown:8}[event.key];
        list[(i+step+list.length)%list.length]?.focus();
      });
      return {commit(id){
        if(!dirty)return;
        try{
          let data;try{data=JSON.parse(localStorage.getItem(initialKey)||'{}');}catch{data={};}
          if(!data||typeof data!=='object'||Array.isArray(data))data={};
          data[id]=value;localStorage.setItem(initialKey,JSON.stringify(data));
          if(initialScope===scope()){key='';changed();}
        }catch{notify('项目已保存，图标未能保存，请检查本机存储空间。');}
      }};
    }
    return {html,bind};
  }
  window.PokeCodeProjectIcons={create};
})();