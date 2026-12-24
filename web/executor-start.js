(() => {
  'use strict';
  const post=value=>window.chrome?.webview?.postMessage(value);
  const opened=window.__pokeCodeOpenExecutors||{};
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let opening=false,motion=null;

  function createMotion(cards){
    const canvas=document.querySelector('#start-particles'),atmosphere=document.querySelector('#start-atmosphere');
    const context=canvas?.getContext('2d',{alpha:true});
    if(!canvas||!context)return null;
    const particles=[],centers={},pointer={x:0,y:0,targetX:0,targetY:0};
    const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
    let width=0,height=0,dpr=1,dark=document.body.classList.contains('dark');
    let active='',selected='',selectionAt=0,last=0,frameId=0,sprites={};

    function makeSprites(){
      const colors=dark?{warm:'236,153,123',cool:'132,166,221',neutral:'220,215,205'}:{warm:'179,107,77',cool:'80,110,160',neutral:'108,102,95'};
      sprites={};
      for(const [tone,color] of Object.entries(colors)){
        const sprite=document.createElement('canvas');sprite.width=32;sprite.height=32;
        const brush=sprite.getContext('2d'),gradient=brush.createRadialGradient(16,16,0,16,16,16);
        gradient.addColorStop(0,`rgba(${color},.9)`);gradient.addColorStop(.16,`rgba(${color},.5)`);gradient.addColorStop(.42,`rgba(${color},.1)`);gradient.addColorStop(1,`rgba(${color},0)`);
        brush.fillStyle=gradient;brush.fillRect(0,0,32,32);sprites[tone]=sprite;
      }
    }
    function layout(){
      for(const card of cards){const rect=card.getBoundingClientRect();card.rect=rect;centers[card.dataset.executor]={x:rect.left+rect.width/2,y:rect.top+rect.height/2};}
    }
    function seed(){
      particles.length=0;
      const count=Math.min(68,Math.max(32,Math.round(width*height/18000)));
      for(let i=0;i<count;i++){
        const depth=.25+Math.random()*.75,x=Math.random()*width,y=Math.random()*height;
        const positionTone=x<width*.43?'warm':x>width*.57?'cool':'neutral';
        const speed=1.2+depth*2.4;
        particles.push({x,y,depth,size:5+depth*7,alpha:.18+Math.random()*.34,phase:Math.random()*Math.PI*2,magnet:Math.random(),tone:Math.random()<.68?positionTone:'neutral',baseX:(Math.random()-.5)*speed,baseY:(Math.random()-.5)*speed*.7-.12,vx:0,vy:0});
      }
      for(const particle of particles){particle.vx=particle.baseX;particle.vy=particle.baseY;}
    }
    function resize(){
      width=Math.max(1,innerWidth);height=Math.max(1,innerHeight);dpr=Math.min(devicePixelRatio||1,1.75);
      canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);canvas.style.width=width+'px';canvas.style.height=height+'px';
      context.setTransform(dpr,0,0,dpr,0,0);seed();layout();
      if(reduced.matches)context.clearRect(0,0,width,height);
    }
    function update(dt,time){
      const mode=selected||active,center=centers[mode],selecting=selected&&time-selectionAt<430;
      for(const particle of particles){
        particle.vx+=(particle.baseX-particle.vx)*dt*(selecting?.08:.3);
        particle.vy+=(particle.baseY-particle.vy)*dt*(selecting?.08:.3);
        if(center&&particle.magnet<(selecting?.62:.34)){
          const dx=center.x-particle.x,dy=center.y-particle.y,distance=Math.max(1,Math.hypot(dx,dy));
          if(selecting){
            const strength=2.8*(1-clamp((time-selectionAt)/430,0,1))+.45;
            particle.vx+=dx*dt*strength;particle.vy+=dy*dt*strength;
          }else if(distance<310){
            const influence=1-distance/310,radial=(distance-210)*.55*influence;
            particle.vx+=(dx/distance*radial-dy/distance*.42*influence)*dt;
            particle.vy+=(dy/distance*radial+dx/distance*.42*influence)*dt;
          }
        }
        const limit=selecting?240:24;particle.vx=clamp(particle.vx,-limit,limit);particle.vy=clamp(particle.vy,-limit,limit);
        particle.x+=particle.vx*dt;particle.y+=particle.vy*dt;
        if(particle.x<-30)particle.x=width+30;else if(particle.x>width+30)particle.x=-30;
        if(particle.y<-30)particle.y=height+30;else if(particle.y>height+30)particle.y=-30;
      }
    }
    function draw(time){
      context.clearRect(0,0,width,height);context.globalCompositeOperation=dark?'lighter':'source-over';
      for(const particle of particles){
        const x=particle.x+pointer.x*particle.depth*7,y=particle.y+pointer.y*particle.depth*5;
        const twinkle=.76+Math.sin(time*.00055+particle.phase)*.24;
        context.globalAlpha=particle.alpha*twinkle*(dark?.58:.34);
        const size=particle.size;context.drawImage(sprites[particle.tone],x-size/2,y-size/2,size,size);
      }
      context.globalAlpha=1;context.globalCompositeOperation='source-over';
    }
    function frame(time){
      frameId=0;
      if(reduced.matches||document.hidden)return;
      const dt=Math.min(.04,Math.max(.001,(time-last)/1000));last=time;
      const pointerEase=1-Math.exp(-dt*7),tiltEase=1-Math.exp(-dt*10);
      pointer.x+=(pointer.targetX-pointer.x)*pointerEase;pointer.y+=(pointer.targetY-pointer.y)*pointerEase;
      atmosphere.style.transform=`translate3d(${(pointer.x*4).toFixed(2)}px,${(pointer.y*3).toFixed(2)}px,0)`;
      for(const card of cards){
        card.tiltX+=(card.targetTiltX-card.tiltX)*tiltEase;card.tiltY+=(card.targetTiltY-card.tiltY)*tiltEase;
        if(Math.abs(card.tiltX)<.005)card.tiltX=0;if(Math.abs(card.tiltY)<.005)card.tiltY=0;
        card.style.setProperty('--tilt-x',card.tiltX.toFixed(3)+'deg');card.style.setProperty('--tilt-y',card.tiltY.toFixed(3)+'deg');
      }
      update(dt,time);draw(time);frameId=requestAnimationFrame(frame);
    }
    function start(){
      if(frameId||reduced.matches||document.hidden)return;
      canvas.hidden=false;if(!particles.length)resize();last=performance.now();frameId=requestAnimationFrame(frame);
    }
    function stop(){
      if(frameId)cancelAnimationFrame(frameId);frameId=0;canvas.hidden=true;context.clearRect(0,0,width,height);
      pointer.x=pointer.y=pointer.targetX=pointer.targetY=0;active='';atmosphere.style.transform='';
      for(const card of cards){card.tiltX=card.tiltY=card.targetTiltX=card.targetTiltY=0;card.style.removeProperty('--tilt-x');card.style.removeProperty('--tilt-y');}
    }
    for(const card of cards){
      card.tiltX=card.tiltY=card.targetTiltX=card.targetTiltY=0;
      card.addEventListener('pointerenter',()=>{if(reduced.matches)return;active=card.dataset.executor;layout();});
      card.addEventListener('pointermove',event=>{
        if(reduced.matches)return;
        const rect=card.rect||card.getBoundingClientRect(),x=clamp((event.clientX-rect.left)/rect.width,0,1),y=clamp((event.clientY-rect.top)/rect.height,0,1);
        card.style.setProperty('--glow-x',(x*100).toFixed(1)+'%');card.style.setProperty('--glow-y',(y*100).toFixed(1)+'%');
        if(event.pointerType!=='touch'){card.targetTiltX=(.5-y)*3;card.targetTiltY=(x-.5)*3;}
      },{passive:true});
      card.addEventListener('pointerleave',()=>{if(active===card.dataset.executor&&!selected)active='';card.targetTiltX=card.targetTiltY=0;card.style.setProperty('--glow-x','50%');card.style.setProperty('--glow-y','40%');});
      card.addEventListener('focus',()=>{if(!reduced.matches)active=card.dataset.executor;});
      card.addEventListener('blur',()=>{if(active===card.dataset.executor&&!selected)active='';card.targetTiltX=card.targetTiltY=0;});
    }
    document.addEventListener('pointermove',event=>{pointer.targetX=clamp(event.clientX/Math.max(1,width)*2-1,-1,1);pointer.targetY=clamp(event.clientY/Math.max(1,height)*2-1,-1,1);},{passive:true});
    document.documentElement.addEventListener('mouseleave',()=>{pointer.targetX=pointer.targetY=0;});
    window.addEventListener('resize',resize,{passive:true});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();else start();});
    window.addEventListener('pagehide',stop);
    reduced.addEventListener('change',()=>{if(reduced.matches)stop();else start();});
    makeSprites();resize();start();
    return {
      setTheme(value){dark=value;makeSprites();if(!frameId&&!reduced.matches&&!document.hidden)draw(performance.now());},
      select(mode){if(reduced.matches)return;selected=mode;active=mode;selectionAt=performance.now();layout();start();},
      cancelSelection(){selected='';active='';selectionAt=0;}
    };
  }

  function theme(value){document.body.classList.toggle('dark',value==='dark');try{localStorage.setItem('safecode.selector.theme',value);}catch{}motion?.setTheme(value==='dark');post({action:'theme',theme:value});}
  let saved;try{saved=localStorage.getItem('safecode.selector.theme');}catch{}
  theme(saved|| (matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light'));
  document.querySelector('[data-theme]').onclick=()=>theme(document.body.classList.contains('dark')?'light':'dark');
  document.querySelectorAll('[data-window]').forEach(button=>button.onclick=()=>post({action:button.dataset.window}));
  document.querySelector('.start-caption').onpointerdown=event=>{if(event.button===0&&!event.target.closest('button'))post({action:'drag'});};
  const cards=[...document.querySelectorAll('[data-executor]')];
  motion=createMotion(cards);motion?.setTheme(document.body.classList.contains('dark'));
  for(const card of cards){
    const mode=card.dataset.executor,action=card.querySelector('[data-choice-action]');
    card.title=opened[mode]?'返回已打开的窗口':'';
    if(action)action.textContent=opened[mode]?'返回已打开窗口':'打开工作台';
    card.setAttribute('aria-label',(opened[mode]?'返回 ':'打开 ')+card.querySelector('h2').textContent);
    card.onclick=()=>{
      if(opening)return;opening=true;card.classList.add('opening');document.querySelector('.start-choices').classList.add('leaving');motion?.select(mode);
      for(const item of cards)item.disabled=true;
      const delay=reduced.matches?0:150;
      setTimeout(()=>{
        if(window.chrome?.webview)post({action:'open',executor:mode});
        else{document.querySelector('#start-status').textContent='启动页预览；实际客户端会打开对应工作窗口。';opening=false;for(const item of cards)item.disabled=false;document.querySelector('.start-choices').classList.remove('leaving');card.classList.remove('opening');motion?.cancelSelection();}
      },delay);
    };
  }
  const receive=event=>{if(event.data?.type==='open-error'){opening=false;document.querySelector('#start-status').textContent=String(event.data.message||'暂时无法打开，请重试。');for(const item of cards){item.disabled=false;item.classList.remove('opening');}document.querySelector('.start-choices').classList.remove('leaving');motion?.cancelSelection();}};
  window.chrome?.webview?.addEventListener('message',receive);
  // The native host can keep this WebView hidden until all static resources are
  // ready. Never gate this notification on requestAnimationFrame.
  Promise.all([
    document.fonts?.ready,
    ...[...document.images].map(image=>image.decode())
  ]).then(()=>{
    if(getComputedStyle(document.querySelector('.start-choice')).display!=='flex')throw new Error('Startup styles unavailable');
    post({action:'ready',generation:window.__pokeCodeSelectorGeneration});
  }).catch(()=>post({action:'load-error',generation:window.__pokeCodeSelectorGeneration}));
})();
