/* Settings presentation; all persistence and permission checks stay in the existing actions. */
(() => {
  'use strict';
  const reduced=matchMedia('(prefers-reduced-motion: reduce)'),motions=new WeakMap();
  let selectedCategory='';
  const controlKey=node=>node?.matches?.('[data-settings],[data-client-setting],[data-theme]')?['data-settings','data-client-setting','data-theme'].find(key=>node.hasAttribute(key))+':'+(node.dataset.settings||node.dataset.clientSetting||node.dataset.theme):null;
  function capture(page){
    const content=page.querySelector('.wb-settings-content');
    return {scroll:page.scrollTop,existing:!!content,category:content?.dataset.category,focus:content?.contains(document.activeElement)?controlKey(document.activeElement):null,
      switches:new Map([...page.querySelectorAll('[role="switch"]')].map(b=>[b.dataset.settings,b.getAttribute('aria-checked')]))};
  }

  function portSettings(panel){
    if(panel.dataset.loaded)return;
    panel.dataset.loaded='1';
    const heading=panel.querySelector('h2');
    panel.innerHTML=`<h2>端口映射</h2>
      <p>勾选后，VPS 可通过 127.0.0.1 访问这台电脑的 TCP 服务。请只分享可信服务，服务器上的其他用户也可能访问这些端口。</p>
      <div class="ports-tools"><strong></strong><button type="button" class="wb-action" data-refresh>刷新</button></div>
      <div class="port-filter"><input type="search" aria-label="搜索端口、进程或项目" placeholder="搜索端口、进程或项目"></div>
      <div class="ports-grid ports-label"><span>本机端口</span><span>VPS 端口</span><span>状态</span></div>
      <div class="ports-list" aria-label="本机 TCP 端口" tabindex="0"></div><p class="ports-empty" hidden>未找到开发端口，可在下方手动添加</p>
      <div class="ports-tools"><input type="number" min="1" max="65535" placeholder="手动添加端口" aria-label="手动添加本机端口"><button type="button" class="wb-action" data-add>添加</button></div>
      <div class="ports-tools"><small role="status"></small><button type="button" class="wb-action primary" data-save>保存并应用</button></div>`;
    panel.firstElementChild.replaceWith(heading);
    const q=s=>panel.querySelector(s),list=q('.ports-list'),msg=q('[role=status]'),manual=q('.ports-tools input');
    let server='',busy=false,dirty=false;
    const valid=n=>Number.isInteger(n)&&n>0&&n<=65535;
    function change(){dirty=true;msg.textContent='有未保存的更改';}
    const search=q('.port-filter input[type=search]');
    function filter(){
      const term=search.value.trim().toLowerCase();
      let visible=0;
      for(const el of list.children){
        const target=el.querySelector('input[type=number]');
        el.hidden=!(el.dataset.search+' '+target.value).includes(term);
        if(!el.hidden)visible++;
      }
      q('.ports-empty').hidden=visible!==0;
      list.scrollTop=0;
    }
    search.oninput=filter;
    function row(local,rule,listening,owner={}){
      const el=document.createElement('div');
      el.className='ports-grid';el.dataset.local=local;
      el.innerHTML='<label><input type="checkbox"><span></span></label><input type="number" min="1" max="65535"><small></small>';
      const [check,target]=el.querySelectorAll('input'),status=el.querySelector(':scope > small');
      el.querySelector('span').textContent=local;
      const label=el.querySelector('label'),copy=label.querySelector('span');
      const caption=document.createElement('small');
      caption.textContent=[owner.project,owner.framework,owner.processName].filter(Boolean).join(' · ')||(listening?'未知进程':'手动添加');
      caption.title=caption.textContent;
      copy.append(caption);
      el.dataset.search=(local+' '+caption.textContent).toLowerCase();
      check.checked=!!rule;target.value=rule?.remote??local;target.disabled=!rule;
      target.setAttribute('aria-label',local+' 对应的 VPS 端口');
      const original=rule&&rule.error?rule.error:rule?(listening?'已映射':'等待本机服务'):'未映射';
      function update(){
        target.disabled=!check.checked;
        const edited=check.checked!==!!rule||(check.checked&&target.valueAsNumber!==rule?.remote);
        status.textContent=edited?(check.checked?'待应用':'待移除'):original;
        status.className=edited?'':rule?.error?'port-error':rule&&listening?'port-active':'';
      }
      check.onchange=target.oninput=()=>{update();change();};
      update();list.append(el);return check;
    }
    async function load(save=false){
      if(busy)return;
      const rules=[];
      if(save){
        for(const el of list.children){
          const [check,target]=el.querySelectorAll('input');
          if(!check.checked)continue;
          const remote=target.valueAsNumber;
          if(!valid(remote)||rules.some(r=>r.remote===remote)){
            if(el.hidden){search.value='';filter();}msg.textContent='VPS 端口须为 1–65535 的整数且不能重复';target.focus();return;
          }
          rules.push({local:Number(el.dataset.local),remote});
        }
      }
      busy=true;panel.inert=true;msg.textContent=save?'正在应用…':'正在读取…';
      try{
        const result=await window.pokeCodeRpc(save?'ports.save':'ports.list',save?{id:server,rules}:{});
        server=result.id;dirty=false;list.replaceChildren();
        q('strong').textContent=result.name+' · '+result.rules.length+' 项映射';
        const saved=new Map(result.rules.map(r=>[r.local,r]));
        const owners=result.owners||{};
        const development=result.listening.filter(n=>owners[n]?.development===true);
        const ports=new Set([...saved.keys(),...development]);
        for(const local of ports)row(local,saved.get(local),result.listening.includes(local),owners[local]);
        filter();
        msg.textContent=result.rules.some(r=>r.error)?'部分映射未生效，请检查状态后重新应用':save?'已保存，SSH 重连时自动恢复':'仅对当前服务器生效';
      }catch(e){msg.textContent=e.message||'读取失败，请重试';}
      finally{busy=false;panel.inert=false;q('[data-save]').disabled=!server;q('[data-add]').disabled=!server;}
    }
    q('[data-refresh]').onclick=()=>{if(!dirty||confirm('刷新将放弃未保存的更改，继续吗？'))load();};
    q('[data-save]').onclick=()=>load(true);
    q('[data-add]').onclick=()=>{
      const n=manual.valueAsNumber;
      if(!valid(n)){msg.textContent='请输入 1–65535 的整数';manual.focus();return;}
      const check=list.querySelector('[data-local="'+n+'"] input')||row(n,null,false);
      search.value='';check.closest('[data-local]').hidden=false;
      if(!check.checked)check.click();
      filter();
      check.focus();manual.value='';
    };
    manual.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();q('[data-add]').click();}};
    load();
  }

  function enhance(page,previous){
    const content=page.querySelector('.wb-settings-content');if(!content)return;
    window.PokeCodeAppearance?.settings(content);
    if(window.__pokeCodeExecutor==='claude'&&window.__pokeCodePlatform!=='macos'&&window.pokeCodeRpc&&!content.querySelector('#phone-panel')){
      const panel=document.createElement('section');
      panel.id='phone-panel';panel.className='wb-settings-section';
      panel.innerHTML='<h2>手机连接</h2><p>手机与这台电脑共享当前服务器的项目和对话。</p><div class="phone-content"></div>';
      content.append(panel);
    }
    if(window.__pokeCodePlatform!=='macos'&&window.pokeCodeRpc){
      const section=document.createElement('section');
      section.className='wb-settings-section ports-panel';
      section.innerHTML='<h2>端口映射</h2>';
      content.append(section);
    }
    const sections=[...content.querySelectorAll(':scope > .wb-settings-section')];
    const nav=document.createElement('nav');nav.className='wb-settings-nav';nav.setAttribute('aria-label','设置分类');
    sections.forEach((section,index)=>{
      if(section.id!=='phone-panel')section.id='wb-settings-section-'+index;
      const heading=section.querySelector(':scope > h2');if(!heading)return;heading.id=section.id+'-title';section.setAttribute('aria-labelledby',heading.id);
      const b=document.createElement('button');b.type='button';b.textContent=heading.textContent;b.setAttribute('aria-controls',section.id);
      nav.append(b);
    });
    content.prepend(nav);
    for(const button of content.querySelectorAll('[data-settings="output-notifications"],[data-settings="output-sound"]')){
      const checked=button.getAttribute('aria-pressed')==='true',name=button.closest('.wb-settings-row').querySelector('strong').textContent;
      button.classList.add('wb-settings-switch');button.setAttribute('role','switch');button.setAttribute('aria-checked',String(checked));button.setAttribute('aria-label',name);button.title=name+'：'+(checked?'已开启':'已关闭');button.removeAttribute('aria-pressed');
      button.innerHTML='<span class="wb-switch-thumb" aria-hidden="true"></span>';
      const before=previous?.switches.get(button.dataset.settings);
      if(before!==undefined&&before!==String(checked)&&!reduced.matches)button.firstElementChild.animate([{transform:`translateX(${before==='true'?18:0}px)`},{transform:`translateX(${checked?18:0}px)`}],{duration:170,easing:'cubic-bezier(.2,.8,.2,1)'});
    }
    const panels=document.createElement('div');panels.className='wb-settings-panels';
    const title=document.createElement('h2');title.textContent='设置';nav.prepend(title);
    panels.append(...sections);content.append(panels);
    const choices=[...nav.querySelectorAll('button')];
    const saved=previous?.category||content.dataset.category||selectedCategory;
    function select(index,animate=false){
      const heading=sections[index]?.querySelector('h2');
      if(!heading)return;
      selectedCategory=heading.textContent;
      content.dataset.category=selectedCategory;
      sections.forEach((section,i)=>section.hidden=i!==index);
      if(sections[index].classList.contains('ports-panel'))portSettings(sections[index]);
      if(sections[index].id==='phone-panel')phoneSettings(sections[index]);
      choices.forEach((button,i)=>button.setAttribute('aria-current',i===index?'page':'false'));
      if(animate){
        page.scrollTop=0;
        if(!reduced.matches)sections[index].animate([{opacity:.45,transform:'translateY(3px)'},{opacity:1,transform:'translateY(0)'}],{duration:130,easing:'ease-out'});
      }
    }
    choices.forEach((button,index)=>{
      button.onclick=()=>select(index,true);
      button.onkeydown=event=>{
        if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
        event.preventDefault();
        const target=event.key==='Home'?0:event.key==='End'?choices.length-1:(index+(event.key==='ArrowDown'?1:-1)+choices.length)%choices.length;
        select(target,true);choices[target].focus();
      };
    });
    const selected=sections.findIndex(section=>section.querySelector('h2')?.textContent===saved);
    select(selected<0?0:selected);
    if(previous?.existing)page.scrollTop=previous.scroll;
    if(previous?.focus){const target=[...content.querySelectorAll('button')].find(b=>controlKey(b)===previous.focus);if(target&&!target.disabled)target.focus({preventScroll:true});}
  }
  function dialog(modal,close,icon){
    motions.get(modal)?.cancel();modal.classList.add('wb-polished-dialog');
    const title=modal.querySelector(':scope > h2');
    if(title){
      const head=document.createElement('div');head.className='wb-dialog-heading';title.before(head);head.append(title);title.id='wb-dialog-heading';modal.setAttribute('aria-labelledby',title.id);
      const x=document.createElement('button');x.type='button';x.className='wb-icon';x.setAttribute('aria-label','关闭'+title.textContent);x.innerHTML=icon('close');
      x.onclick=()=>{if(modal.dispatchEvent(new Event('cancel',{cancelable:true})))close();};head.append(x);
    }
    if(!reduced.matches)motions.set(modal,modal.animate([{opacity:0,transform:'translateY(8px) scale(.985)'},{opacity:1,transform:'translateY(0) scale(1)'}],{duration:180,easing:'cubic-bezier(.2,.8,.2,1)'}));
  }
  function phoneSettings(panel){
    const box=panel.querySelector('.phone-content');
    const escaped=value=>{const span=document.createElement('span');span.textContent=value||'';return span.innerHTML;};
    let previous='',timer;
    const button=(action,text,primary=false)=>'<button class="wb-action'+(primary?' primary':'')+'" data-phone="'+action+'">'+text+'</button>';
    const render=async(op='status',args={})=>{
      clearTimeout(timer);
      if(!panel.isConnected||panel.hidden)return;
      const token=panel.readToken={};
      try{
        const data=await window.pokeCodeRpc('mobile.'+op,args);
        if(panel.readToken!==token||!panel.isConnected||panel.hidden)return;
        const s=data.state;
        const row=(title,help,control='')=>'<div class="wb-settings-row"><div><strong>'+title+'</strong><small>'+help+'</small></div>'+control+'</div>';
        const server=escaped(data.server||'未连接');
        let html;
        if(data.error||data.mismatch)html=row('连接已暂停',escaped(data.error||'请在电脑上切回配对时的服务器。'),button('stop','解除配对'));
        else if(!s)html=row('连接地址 · '+server,'首次配对请使用同一 Wi-Fi。配对后优先直连，配置了中继的手机可在外网自动切换。')+
          '<div class="phone-actions"><select aria-label="连接地址">'+data.addresses.map(ip=>'<option value="'+ip+'">'+ip+(/^100\./.test(ip)?' · Tailscale':'')+'</option>').join('')+'</select>'+
          (data.addresses.length?button('start','生成配对码',true):'未找到可用地址')+'</div>';
        else if(s.expired)html=row('配对码已过期','请取消后重新生成。',button('stop','取消'));
        else if(s.paired){
          html=row('已配对 · '+server,(escaped(s.address)||'局域网不可用')+' · '+(s.write?'可查看、发送和停止任务':'仅查看')+' · 请保持电脑在线',button('stop','解除配对'));
          if(data.relay&&data.relay!=='none')html+=row('外网中继 · '+({off:'已关闭',connecting:'连接中',ready:'已连接'}[data.relay]),
            '手机优先直连电脑，离开局域网后自动切换。',button('relay',data.relay==='off'?'开启中继':'关闭中继'));
        }
        else if(s.code)html=row('核对手机上的数字和字母','只有两边一致才允许连接。允许操作后，手机可按原会话权限让模型修改项目。')+
          '<div class="phone-code">'+s.code.slice(0,4)+' '+s.code.slice(4)+'</div><div class="phone-actions">'+button('stop','拒绝')+button('view','仅查看')+button('write','允许操作',true)+'</div>';
        else html=row('用 PokeCode 手机版扫码','两分钟内有效，请勿分享二维码。',button('stop','取消'))+
          '<img class="phone-qr" alt="一次性配对码" src="data:image/png;base64,'+s.image+'">';
        if(previous!==html){box.innerHTML=html;previous=html;}
        box.onclick=event=>{
          const action=event.target.closest('[data-phone]')?.dataset.phone;
          if(!action)return;
          box.querySelectorAll('button').forEach(b=>b.disabled=true);previous='';
          if(action==='start')render('start',{address:box.querySelector('select').value});
          else if(action==='stop')render('stop');
          else if(action==='relay')render('relay',{enabled:data.relay==='off'});
          else render('approve',{code:s.code,write:action==='write'});
        };
        if(s&&!s.expired&&!data.mismatch&&(!s.paired||data.relay&&data.relay!=='none'))timer=setTimeout(()=>render(),s.paired?4000:1200);
      }catch(error){
        if(panel.readToken!==token)return;
        box.innerHTML=row('无法完成操作',escaped(error.message),button('retry','重新读取'));
        box.onclick=()=>render();previous='';
      }
    };
    render();
  }
  function cancelDialogMotion(modal){motions.get(modal)?.cancel();motions.delete(modal);}
  window.PokeCodeSettingsUI={capture,enhance,dialog,cancelDialogMotion};
})();
