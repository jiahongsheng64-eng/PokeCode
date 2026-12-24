/* Local sends stay pending until a server event or receipt confirms their run. */
(() => {
  'use strict';
  function create({state,historyKey,historyScope,activeHistoryStatus,settledHistoryStatus,error,$,h,icon,executor:EXECUTOR}){
    const outboxes=new Map(),submissionRequests=new Set(),stopRequests=new Map();
    function outbox(id=state.thread?.id,create=false){
      if(!id)return null;const key=historyKey(id);let value=outboxes.get(key);
      if(!value&&create){value={key,id,pending:null,echo:null,answers:new Set(),receipts:new Map(),error:''};outboxes.set(key,value);}return value;
    }
    function pendingOnServer(){return [...submissionRequests].some(item=>item.serverId===state.connection.serverId);}
    function localThreadRows(){
      return [...state.unconfirmed.values()].filter(item=>item.thread?.local).map(item=>item.thread);
    }
    function mergeLocalThreads(rows){const ids=new Set(rows.map(t=>t.id));return [...localThreadRows().filter(t=>!ids.has(t.id)),...rows];}
    function submissionVisible(entry){return state.connection.serverId===entry.serverId&&historyScope()===entry.scope&&state.thread?.id===entry.thread.id;}
    function overlayReceipts(target,box){
      if(!box)return target;
      for(const receipt of box.receipts.values()){
        if(target.run?.id===receipt.run||target.queue?.some(item=>item.id===receipt.run))continue;
        if(receipt.queued||activeHistoryStatus(target.run?.status)||target.run?.status==='waiting')
          target.queue=[...(target.queue||[]),{id:receipt.run,created:receipt.at,text:receipt.text,attachments:receipt.attachments.map(a=>a.name),model:receipt.model,effort:receipt.effort,permission:receipt.permission,localReceipt:true}];
        else target.run={id:receipt.run,status:'pending'};
      }
      return target;
    }
    function syncSubmissionView(){
      const box=outbox();state.sending=!!box?.pending&&!box.pending.confirmed&&!box.pending.cancelRequested;state.stopping=state.thread?stopRequests.get(historyKey(state.thread.id))||null:null;if(state.stopping&&state.stopping.run!==state.run?.id&&state.stopping.run!==box?.pending?.run)state.stopping=null;
      state.pendingPresentation=state.sending&&box.pending.optimistic?box.echo:null;state.awaitingReply=box?.echo||null;
      state.answering=new Set(box?.answers||[]);
      overlayReceipts(state,box);
    }
    function confirmSubmission(key,data){
      const stopping=stopRequests.get(key);if(stopping&&(data.run?.id===stopping.run&&settledHistoryStatus(data.run.status)||(data.events||[]).some(e=>e.run===stopping.run&&['completed','failed'].includes(e.kind))))stopRequests.delete(key);
      let box=outboxes.get(key);
      if(!box){const id=[...state.unconfirmed.keys()].find(id=>historyKey(id)===key);if(id)box=outbox(id,true);}
      if(!box)return;
      const known=run=>!!run&&(data.run?.id===run||Object.hasOwn(data.runs||data.metadata||{},run)||(data.queue||[]).some(q=>q.id===run)||(data.events||[]).some(e=>e.run===run));
      const entry=box.pending;
      if(entry&&known(entry.run))entry.confirmed=true;
      for(const [run] of box.receipts)if(known(run))box.receipts.delete(run);
      if(box.echo&&((data.events||[]).some(e=>e.run===box.echo.run&&e.kind==='user')||data.run?.id===box.echo.run&&settledHistoryStatus(data.run.status)))box.echo=null;
      if(Array.isArray(data.pendingQuestions))for(const id of box.answers)if(!data.pendingQuestions.includes(id)&&id!==box.pending?.answer?.id)box.answers.delete(id);
      const uncertain=state.unconfirmed.get(box.id);
      if(key===historyKey(box.id)&&uncertain&&known(uncertain.run)){
        state.unconfirmed.delete(box.id);box.error='';
        if(state.thread?.id===box.id&&state.error===uncertain.error)error('');
        if(state.drafts.get(box.id)?.unconfirmedRun===uncertain.run)state.drafts.delete(box.id);
        if(state.thread?.id===box.id&&state.loadedSubmissionDraft===uncertain.run){$('#wb-input').value='';$('#wb-input').style.height='auto';state.attachments=[];state.loadedSubmissionDraft=null;}
      }
      if(!box.pending&&!box.echo&&!box.receipts.size&&!box.answers.size&&!box.error)outboxes.delete(key);
    }
    function canGuide(){
      return !!state.capabilities.interrupt_queue&&(EXECUTOR!=='claude'||state.capabilities.stream_followup===true);
    }
    function guideNote(){
      return EXECUTOR==='claude'?'不中断当前任务，暂时无法追加时自动排队':'结束当前生成，优先续聊这条消息';
    }
    function renderQueue(){
      const queued=new Map(state.queue.map(item=>[item.id,item]));
      const box=outbox();
      for(const receipt of box?.receipts.values()||[])if(receipt.queued&&!queued.has(receipt.run))queued.set(receipt.run,{id:receipt.run,text:receipt.text});
      const pending=box?.pending;
      if(pending?.queued&&!pending.confirmed&&!queued.has(pending.run))queued.set(pending.run,{id:pending.run,text:pending.text,submitting:true});
      const queue=[...queued.values()];
      const node=$('#wb-queue');node.hidden=!queue.length;
      if(node.hidden)return;
      const key=JSON.stringify([queue,state.queueExpanded,state.queuePaused,state.queueReason,state.pendingQuestions,canGuide(),!!state.capabilities.output_protocol]);if(state.queueRenderKey===key)return;state.queueRenderKey=key;
      const items=queue.map((item,i)=>{
        const run=h(item.id),disabled=item.submitting;
        const immediate=canGuide()&&!state.pendingQuestions?.length?`<button data-queue-now="${run}" title="${guideNote()}">${EXECUTOR==='claude'?'追加':'立即处理'}</button>`:'';
        const edit=state.capabilities.output_protocol?`<button data-queue-edit="${run}" aria-label="编辑排队消息 ${i+1}" title="编辑">${icon('edit')}</button>`:'';
        const reorder=state.capabilities.output_protocol&&queue.length>1?`<button data-queue-move="${run}" data-direction="-1" aria-label="上移排队消息 ${i+1}" title="上移" ${i?'':'disabled'}>↑</button><button data-queue-move="${run}" data-direction="1" aria-label="下移排队消息 ${i+1}" title="下移" ${i<queue.length-1?'':'disabled'}>↓</button>`:'';
        const cancel=`<button data-queue-cancel="${run}" aria-label="取消排队消息 ${i+1}" title="移除此消息">${icon('close')}</button>`;
        const actions=disabled?'<span class="wb-queue-submitting" role="status">发送中…</span>':immediate+edit+reorder+cancel;
        return `<div class="wb-queue-item"><span class="wb-queue-number">${i+1}</span><span class="wb-queue-text" title="${h(item.text)}">${h(item.text||item.attachments?.join('、')||'附件消息')}</span><div class="wb-queue-actions">${actions}</div></div>`;
      }).join('');
      node.innerHTML=`<div class="wb-queue-heading"><button id="wb-toggle-queue" aria-expanded="${state.queueExpanded}">${icon('chevron')}<span>${state.queuePaused?'已暂停':'待处理'} · ${queue.length}</span></button>${state.queuePaused?'<button class="wb-queue-resume" data-queue-resume>继续队列</button>':state.capabilities.output_protocol?'<button class="wb-queue-resume" data-queue-pause>暂停队列</button>':''}</div>${state.queueExpanded?`<div class="wb-queue-items">${items}</div>`:''}${state.queuePaused?`<p>${h(state.queueReason||'核对当前任务后，继续处理排队消息。')}</p>`:state.pendingQuestions?.length?'<p>完成当前确认后继续处理。</p>':''}`;
    }
    return {outboxes,submissionRequests,stopRequests,outbox,pendingOnServer,mergeLocalThreads,
      submissionVisible,overlayReceipts,syncSubmissionView,confirmSubmission,canGuide,guideNote,renderQueue};
  }
  window.PokeCodeQueue={create};
})();
