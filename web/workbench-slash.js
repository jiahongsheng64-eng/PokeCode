/* Commands operate the existing workbench actions, never masquerade as chat text. */
(() => {
  function create({input,anchor,commands,execute,scope,notify}) {
    const menu=document.createElement('div');menu.className='wb-slash-menu';menu.hidden=true;
    menu.id='wb-slash-options';menu.setAttribute('role','listbox');menu.setAttribute('aria-label','斜杠命令');document.body.append(menu);
    let choices=[],selected=0,composing=false,dismissed='',pending=false;
    const parse=()=>input.value.match(/^\/([^\s/]*)(?:[ \t]+([^\n]*))?$/);
    function close(){menu.hidden=true;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');}
    function position(){
      if(menu.hidden)return;
      const rect=anchor.getBoundingClientRect(),width=Math.min(560,rect.width,innerWidth-24);
      menu.style.width=width+'px';menu.style.left=Math.max(12,Math.min(rect.left,innerWidth-width-12))+'px';
      menu.style.maxHeight=Math.max(100,Math.min(370,rect.top-20))+'px';menu.style.top=Math.max(8,rect.top-menu.offsetHeight-7)+'px';
    }
    function highlight(){
      for(const [index,row] of [...menu.querySelectorAll('[data-command]')].entries()){
        row.classList.toggle('selected',index===selected);row.setAttribute('aria-selected',String(index===selected));
        if(index===selected){input.setAttribute('aria-activedescendant',row.id);row.scrollIntoView({block:'nearest'});}
      }
    }
    function render(){
      const match=parse();if(composing||pending||!match||document.activeElement!==input||dismissed===input.value)return close();
      const query=match[1].toLowerCase();choices=commands().filter(c=>[c.name,...(c.aliases||[])].some(name=>name.includes(query))||c.label.includes(match[1]));
      if(!choices.length)return close();selected=Math.min(selected,choices.length-1);menu.replaceChildren();
      choices.forEach((command,index)=>{
        const row=document.createElement('div');row.id='wb-slash-'+index;row.dataset.command=index;row.className='wb-slash-option';row.setAttribute('role','option');row.setAttribute('aria-disabled',String(!!command.disabled));
        const glyph=document.createElement('span');glyph.className='wb-slash-icon';glyph.innerHTML=command.icon||'';
        const title=document.createElement('strong');title.textContent=command.label;
        const description=document.createElement('span');description.className='wb-slash-description';description.textContent=command.disabled||command.description;
        const name=document.createElement('small');name.textContent='/'+command.name;
        row.append(glyph,title,description,name);row.onpointermove=()=>{selected=index;highlight();};
        row.onpointerdown=e=>e.preventDefault();row.onclick=()=>void run(command,match[2]||'');menu.append(row);
      });
      menu.hidden=false;input.setAttribute('aria-controls',menu.id);input.setAttribute('aria-expanded','true');highlight();position();
    }
    async function run(command,args){
      if(pending)return true;
      command=commands().find(c=>c.name===command.name);if(!command)return true;
      if(command.disabled){notify(command.disabled);return true;}
      const context=scope(),original=input.value;pending=true;close();input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));
      try{await execute(command.name,args.trim());}
      catch(error){if(context===scope()&&!input.value){input.value=original;input.dispatchEvent(new Event('input',{bubbles:true}));}notify(error.message||'命令未完成，请重试。');}
      finally{pending=false;}
      return true;
    }
    function submit(){
      const match=parse();if(!match)return false;
      const exact=commands().find(c=>c.name===match[1].toLowerCase()||c.aliases?.includes(match[1].toLowerCase()));
      if(exact){void run(exact,match[2]||'');return true;}
      if(!menu.hidden&&choices[selected]){void run(choices[selected],match[2]||'');return true;}
      notify('当前客户端尚未接入这个命令，输入 /help 查看可用命令。');return true;
    }
    function keydown(event){
      if(event.isComposing||composing)return false;
      if(event.key==='Escape'&&!menu.hidden){dismissed=input.value;close();event.preventDefault();event.stopPropagation();return true;}
      if(!menu.hidden&&['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();selected=(selected+(event.key==='ArrowDown'?1:-1)+choices.length)%choices.length;highlight();return true;}
      if(!menu.hidden&&event.key==='Tab'){
        event.preventDefault();const command=choices[selected];if(command){input.value='/'+command.name+' ';selected=0;input.dispatchEvent(new Event('input',{bubbles:true}));}return true;
      }
      if(event.key==='Enter'&&!event.shiftKey&&parse()){event.preventDefault();event.stopPropagation();return submit();}
      return false;
    }
    input.addEventListener('input',()=>{dismissed='';selected=0;render();});input.addEventListener('focus',render);
    input.addEventListener('compositionstart',()=>{composing=true;close();});input.addEventListener('compositionend',()=>{composing=false;render();});
    input.addEventListener('blur',()=>{if(!menu.contains(document.activeElement))close();});
    document.addEventListener('pointerdown',event=>{if(!menu.contains(event.target)&&event.target!==input)close();});
    window.addEventListener('resize',position);const observer=new ResizeObserver(position);observer.observe(anchor);
    return {keydown,submit,close,refresh:render};
  }
  window.PokeCodeSlash={create};
})();
