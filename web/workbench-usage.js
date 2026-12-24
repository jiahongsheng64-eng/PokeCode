/* Token analytics for the currently authenticated device/workspace. */
(() => {
  'use strict';
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const exact=value=>Number(value||0).toLocaleString('zh-CN');
  const short=value=>new Intl.NumberFormat('en',{notation:'compact',maximumFractionDigits:1}).format(value||0);
  const series=[['input','输入（未缓存）'],['output','输出'],['cacheRead','缓存读取'],['cacheWrite','缓存写入']];
  const sum=row=>series.reduce((value,[key])=>value+(row[key]||0),0);
  function metrics(total){
    const input=total.input+total.cacheRead+total.cacheWrite,calls=total.calls;
    const ratio=(n,d)=>d?new Intl.NumberFormat('zh-CN',{style:'percent',maximumFractionDigits:1}).format(n/d):'—';
    const average=n=>calls?new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1}).format(n/calls):'—';
    return `<dl class="u-metrics"><div><dt title="缓存读取 ÷（未缓存输入 + 缓存读取 + 缓存写入）">缓存命中率 · Token</dt><dd>${ratio(total.cacheRead,input)}</dd></div><div><dt title="使用缓存的模型调用次数 ÷ 全部模型调用次数">缓存命中率 · 调用</dt><dd>${typeof total.cacheHitCalls==='number'?ratio(total.cacheHitCalls,calls):'—'}</dd></div><div><dt title="全部Token（含缓存）÷ 模型调用次数">平均 Token / 调用</dt><dd>${average(sum(total))}</dd></div><div><dt title="输出Token ÷ 模型调用次数">平均输出 / 调用</dt><dd>${average(total.output)}</dd></div></dl>`;
  }
  function create({request,getScope,onBack}) {
    let resumeTimer,host=null,scopeKey='',days=30,view='chart',includeCache=false,data=null,error='',busy=false,serial=0,active=false;
    const zone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
    const valid=(ticket,key)=>active&&host?.isConnected&&ticket===serial&&getScope()?.key===key;
    async function load(resume=false){
      clearTimeout(resumeTimer);
      const scope=getScope(),ticket=++serial,key=scope?.key;
      if(!resume)data=null;error='';busy=true;draw();
      if(!scope?.connected){error='连接服务器后查看使用情况。';busy=false;draw();return;}
      try{const result=await request({days,timezone:zone});if(!valid(ticket,key))return;if(!result?.totals||!Array.isArray(result.daily)||!Array.isArray(result.models)||!result.coverage)throw Error('服务器未提供完整用量数据，请更新或重试。');data=result;}
      catch(e){if(!valid(ticket,key))return;error=e.message||'无法读取用量，请重试。';}
      finally{
        if(valid(ticket,key)){
          busy=false;draw();
          if(!error&&data?.coverage.pendingFiles&&!data.coverage.limited){
            resumeTimer=setTimeout(()=>{if(valid(ticket,key))void load(true);},300);
          }
        }
      }
    }
    function controls(){
      for(const button of host.querySelectorAll('[data-usage-days]'))button.setAttribute('aria-pressed',String(+button.dataset.usageDays===days));
      host.querySelector('[data-usage-refresh]').disabled=busy;
      host.querySelector('.u-scope').textContent=(getScope()?.name||'当前服务器')+' · 此设备的工作台调用';
    }
    function table(rows,model=false){return `<div class="u-table-wrap"><table><caption class="u-sr">${model?'按模型统计':'每日用量'}，单位Token</caption><thead><tr><th scope="col">${model?'模型':'日期'}</th>${series.map(([,label])=>`<th scope="col">${label}</th>`).join('')}<th scope="col">调用次数</th></tr></thead><tbody>${rows.map(row=>`<tr><th scope="row">${esc(model?row.model:row.date)}</th>${series.map(([key])=>`<td>${exact(row[key])}</td>`).join('')}<td>${exact(row.calls)}</td></tr>`).join('')}</tbody></table></div>`;}
    function chart(){
      const keys=includeCache?series:series.slice(0,2),rows=data.daily;
      const maximum=Math.max(1,...rows.map(row=>keys.reduce((n,[key])=>n+row[key],0)));
      const unit=10**Math.floor(Math.log10(maximum)),top=Math.ceil(maximum/unit)*unit;
      const x=54,y=16,width=650,height=190,step=width/rows.length,bar=Math.min(22,step*.72);
      let svg='';
      for(let i=0;i<=4;i++){const yy=y+height-i*height/4;svg+=`<line x1="${x}" x2="${x+width}" y1="${yy}" y2="${yy}" class="u-grid"/><text x="${x-9}" y="${yy+4}" text-anchor="end">${short(top*i/4)}</text>`;}
      rows.forEach((row,i)=>{let bottom=y+height;const left=x+i*step+(step-bar)/2;
        const title=row.date+'\n'+keys.map(([key,label])=>`${label}：${exact(row[key])}`).join('\n');
        svg+=`<g tabindex="0" role="img" aria-label="${esc(title)}"><title>${esc(title)}</title><rect x="${x+i*step}" y="${y}" width="${step}" height="${height}" fill="transparent"/>`;
        for(const [key] of keys){const h=row[key]/top*height;bottom-=h;svg+=`<rect class="u-${key}" x="${left}" y="${bottom}" width="${bar}" height="${h}" rx="1.5"/>`;}
        svg+='</g>';
        if(i===0||i===rows.length-1||i%Math.max(1,Math.floor(rows.length/5))===0)svg+=`<text x="${x+i*step+step/2}" y="231" text-anchor="middle">${esc(row.date.slice(5).replace('-','/'))}</text>`;
      });
      return `<div class="u-legend">${keys.map(([key,label])=>`<span><i class="u-${key}"></i>${label}</span>`).join('')}</div><svg class="u-chart" viewBox="0 0 730 245" role="group" aria-label="每日Token用量柱状图，使用表格按钮查看精确数字">${svg}</svg>`;
    }
    function draw(){
      if(!active||!host?.querySelector('.u-content'))return;controls();
      const content=host.querySelector('.u-content');
      if(busy&&data)return;
      if(busy){content.innerHTML='<div class="u-placeholder" role="status">正在统计 Token 用量…</div>';return;}
      if(error&&!data){content.innerHTML=`<div class="u-placeholder" role="alert"><p>${esc(error)}</p><button class="wb-action" data-usage-refresh>重试</button></div>`;return;}
      if(!data)return;
      const total=data.totals;
      const {pendingFiles,limited,missingSessions,skippedRecords}=data.coverage;
      const notes=[];
      if(error)notes.push('后续统计暂时中断，可点击刷新继续');
      if(limited)notes.push('记录数达到上限，仅显示已统计部分');
      else if(pendingFiles&&!error)notes.push('正在继续统计，还有 '+exact(pendingFiles)+' 个文件');
      if(missingSessions)notes.push(exact(missingSessions)+' 个会话缺少原始记录，未计入');
      if(skippedRecords)notes.push(exact(skippedRecords)+' 条记录无法读取，未计入');
      const coverage=notes.length?'<p class="u-coverage" role="status">'+esc(notes.join('。'))+'。</p>':'';
      if(!total.calls&&notes.length){
        content.innerHTML=coverage+'<p class="u-note">暂时没有可确认的 Token 用量。</p>';return;
      }
      content.innerHTML=`${coverage}<div class="u-total"><span>${notes.length?'已统计':'累计'} Token <small>含缓存</small></span><strong title="${exact(sum(total))} Token" aria-label="${exact(sum(total))} Token">${short(sum(total))}</strong><small>${exact(total.calls)} 次模型调用 · ${data.models.length} 个模型</small></div><div class="u-cards">${series.map(([key,label])=>`<section class="u-card"><h2><i class="u-${key}"></i>${label}</h2><strong title="${exact(total[key])}">${short(total[key])}</strong><small>${exact(total[key])} tokens</small>${key==='cacheWrite'?`<dl><dt>5 分钟</dt><dd>${exact(total.write5m)}</dd><dt>1 小时</dt><dd>${exact(total.write1h)}</dd>${total.writeUnknown?`<dt>未标注时长</dt><dd>${exact(total.writeUnknown)}</dd>`:''}</dl>`:''}</section>`).join('')}</div>
        ${metrics(total)}<section class="u-daily"><header><div><h2>每日用量</h2><p>${esc(data.start)} — ${esc(data.end)} · ${esc(data.timezone)}</p></div><div class="u-view-toggle" aria-label="用量展示方式"><button data-usage-view="chart" aria-pressed="${view==='chart'}">图表</button><button data-usage-view="table" aria-pressed="${view==='table'}">表格</button></div></header><label class="u-cache-toggle"><input type="checkbox" data-usage-cache ${includeCache?'checked':''}>图表包含缓存</label>${sum(total)?view==='chart'?chart():table([...data.daily].reverse()):'<div class="u-empty">所选时间范围内暂无已记录用量</div>'}</section>
        <section class="u-models"><h2>按模型统计</h2>${data.models.length?table(data.models,true):'<p class="u-note">有实际调用记录后，会在这里显示。</p>'}</section>
        <p class="u-note">总量包含输入、输出、缓存读取和缓存写入。仅统计此设备在当前服务器关联的工作台会话。订阅剩余额度按百分比显示，不能直接换算成剩余 Token。</p><p class="u-updated">更新于 ${esc(new Date(data.updatedAt).toLocaleString())}</p>`;
    }
    function show(container){
      const key=getScope()?.key||'';
      if(host===container&&active&&scopeKey===key&&container.querySelector('.u-page'))return;
      host=container;scopeKey=key;active=true;
      host.innerHTML='<section class="u-page"><button type="button" class="u-back" data-usage-back>‹ 设置</button><header class="u-header"><div><h1>使用情况</h1><p class="u-scope"></p></div><div class="u-range"><div class="u-range-toggle" aria-label="统计范围">'+[7,30,90].map(n=>`<button data-usage-days="${n}" aria-pressed="${n===days}">${n} 天</button>`).join('')+'</div><button class="wb-action" data-usage-refresh>刷新</button></div></header><div class="u-content"></div></section>';
      host.onclick=event=>{
        const button=event.target.closest('button');if(!button)return;
        if(button.hasAttribute('data-usage-back')){hide();onBack();}
        else if(button.hasAttribute('data-usage-days')){days=+button.dataset.usageDays;void load();}
        else if(button.hasAttribute('data-usage-refresh'))void load();
        else if(button.hasAttribute('data-usage-view')){view=button.dataset.usageView;draw();host.querySelector(`[data-usage-view="${view}"]`)?.focus();}
      };
      host.onchange=event=>{if(event.target.hasAttribute('data-usage-cache')){includeCache=event.target.checked;draw();host.querySelector('[data-usage-cache]')?.focus();}};
      void load();
    }
    function hide(){clearTimeout(resumeTimer);active=false;serial++;if(host){host.onclick=null;host.onchange=null;}host=null;}
    return {show,hide};
  }
  window.PokeCodeUsage={create};
})();
