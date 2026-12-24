/* Display-only projection of persisted workbench events. */
(() => {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const count = n => !Number.isFinite(n) ? '—' : n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${+(n / 1000).toFixed(1)}K` : String(n);
  const basename = path => String(path || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '未选择项目';
  const textContent = content => typeof content === 'string' ? content : Array.isArray(content) ? content.filter(x => x?.type === 'text').map(x => x.text).join('\n') : '';
  function project(events, lastRun=null) {
    const blocks = [], tools = new Map(), runs = new Map(), approvals = new Map(), resumed = new Map(), intents = new Set();
    function prose(kind, text, run) {
      const tail = blocks.at(-1);
      if (tail?.kind === kind && tail.run === run) tail.text += text;
      else blocks.push({kind, text, run, id: `${kind}-${blocks.length}`});
    }
    for (const item of events) {
      if(item.kind==='intent'){intents.add(item.run);blocks.push({kind:'user',text:item.text||'',run:item.run,id:`intent-${item.seq}`,attachments:item.attachments||[]});}
      if (item.kind === 'user') {
        for (const result of Array.isArray(item.content)?item.content:[]) if(result.type==='tool_result') {
          const question=blocks.find(b=>b.kind==='question'&&b.id===result.tool_use_id);
          if(question){Object.assign(question,{answered:true,declined:result.is_error===true});resumed.set(item.run,question.run);runs.set(question.run,{status:'running'});}
        }
        const text=textContent(item.content);
        if((text || item.attachments?.length)&&!intents.has(item.run))blocks.push({kind:'user',text,run:item.run,id:`user-${item.seq}`,attachments:item.attachments || []});
      }
      if (item.kind === 'running') runs.set(item.run, {status: 'running'});
      if (item.kind === 'delta' || item.kind === 'thinking') prose(item.kind, item.text || '', item.run);
      if (item.kind === 'activity') {
        const e = item.event || {};
        if(e.kind==='approval_context')approvals.set(e.cardId,e);
        if (e.kind === 'tool_use' && typeof e.toolId === 'string' && !tools.has(e.toolId)) {
          const tool = {kind: 'tool', id: e.toolId, run: item.run, name: e.toolName || '工具', input: e.toolInput || {}, status: 'running', started: item.at, parent: e.parentToolUseId};
          tools.set(e.toolId, tool); blocks.push(tool);
        }
        if (e.kind === 'tool_result' && typeof e.toolId === 'string') {
          let tool = tools.get(e.toolId);
          if (!tool) { tool = {kind: 'tool', id: e.toolId, run: item.run, name: '工具', input: {}}; tools.set(e.toolId, tool); blocks.push(tool); }
          tool.status = e.isError || e.is_error || e.toolResult?.isError || e.toolResult?.is_error ? 'failed' : 'completed';
          tool.output = typeof e.content === 'string' ? e.content : e.toolResult;
          tool.ended = item.at;
        }
        if (e.kind === 'permission_request') blocks.push({kind:'permission',id:e.requestId,run:item.run,name:e.toolName || '操作确认',input:e.input || {},status:'waiting'});
        if (e.kind === 'permission_resolved' || e.kind === 'permission_cancelled') {
          const block = blocks.find(x => x.kind === 'permission' && x.id === e.requestId);
          if (block) block.status = e.kind === 'permission_resolved' ? 'completed' : 'canceled';
        }
        if (e.kind === 'task_status' || e.kind === 'task_notification') {
          const id = `task-${e.taskId || item.seq}`;
          let block = blocks.find(x => x.id === id);
          if (!block) { block = {kind:'task',id,run:item.run}; blocks.push(block); }
          Object.assign(block, {name:e.description || e.title || '后台任务',status:e.status || e.event,output:e.content});
        }
      }
      if (item.kind === 'completed') {
        runs.set(item.run, {status:item.status || 'completed'});
        if(resumed.has(item.run))runs.set(resumed.get(item.run),{status:item.status || 'completed'});
        if(!blocks.some(b=>b.kind==='delta'&&b.run===item.run)){
          const text=textContent(item.response?.content);if(text)prose('delta',text,item.run);
        }
        for (const b of item.response?.content || []) if (b.type === 'tool_use') {
          const approval=approvals.get(b.id);
          blocks.push({kind:'question',id:b.id,name:b.name,input:{...b.input,...(approval?.plan?{plan:approval.plan}:{})},approval,run:item.run});
        }
      }
      if (item.kind === 'failed') { const status=item.canceled?'canceled':'failed';runs.set(item.run,{status});if(resumed.has(item.run))runs.set(resumed.get(item.run),{status});blocks.push({kind:'error',id:`error-${item.seq}`,run:item.run,text:item.message,canceled:item.canceled}); }
    }
    if(lastRun?.id)runs.set(lastRun.id,{status:lastRun.status});
    for(const b of blocks)if(b.kind==='task'&&['started','pending','queued','running'].includes(b.status)){
      const run=runs.get(b.run);if(run&&!['running','waiting','queued'].includes(run.status))b.status=run.status==='completed'?'unknown':run.status;
    }
    for (const b of blocks) if (b.kind === 'tool' && b.status === 'running') {
      const run = runs.get(b.run);
      if (run && !['running','waiting'].includes(run.status)) b.status = run.status === 'completed' ? 'unknown' : run.status;
    }
    return blocks;
  }
  function markdown(text) {
    const parts = String(text || '').split(/```([^\n]*)\n([\s\S]*?)(?:```|$)/g);
    return parts.map((part, i) => {
      if (i % 3 === 1) return '';
      if (i % 3 === 2) return `<pre class="wb-code"><code>${escape(part)}</code></pre>`;
      return escape(part).split(/\n{2,}/).map(p => {
        p = p.replace(/`([^`\n]+)`/g,'<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>');
        if (/^#{1,3} /.test(p)) return `<h3>${p.replace(/^#{1,3} /,'')}</h3>`;
        if (/^(?:[-*] |\d+\. )/.test(p)) return `<ul>${p.split('\n').map(l => `<li>${l.replace(/^(?:[-*] |\d+\. )/,'')}</li>`).join('')}</ul>`;
        return `<p>${p.replace(/\n/g,'<br>')}</p>`;
      }).join('');
    }).join('');
  }
  window.PokeCodeWorkbenchModel = {escape,count,basename,textContent,project,markdown};
})();
