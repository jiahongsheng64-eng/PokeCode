/* One scheduler for foreground events, cached conversations and reconnects. */
(() => {
  'use strict';
  const activeHistoryStatus=status=>['pending','queued','running'].includes(status);
  const settledHistoryStatus=status=>['completed','failed','canceled','interrupted'].includes(status);

  function create({state,rpc,historyScope,historyKey,queue,readingPositions,rememberReading,$}){
    const {outboxes,confirmSubmission,overlayReceipts}=queue;
    const historyCache=new Map(),historyRequests=new Map(),historySyncing=new Map(),savedAt=new Map();
    const saveDue=key=>Date.now()-(savedAt.get(key)||0)>5000;
    function remember(key,snapshot){
      historyCache.delete(key);
      historyCache.set(key,snapshot);
      while(historyCache.size>6){
        const oldest=historyCache.keys().next().value;
        historyCache.delete(oldest);
        savedAt.delete(oldest);
      }
    }
    function cacheHistory(force=false){
      rememberReading();
      if(!state.thread||state.hydrating)return;
      const key=historyKey(state.thread.id),scope=historyScope();
      const snapshot=historySnapshot();
      remember(key,snapshot);
      if(scope&&(force||saveDue(key))){void window.PokeCodeHistoryCache?.write(scope,state.thread.id,snapshot);savedAt.set(key,Date.now());}
    }
    function historySnapshot(){
      return {thread:{...state.thread},historyEpoch:state.historyEpoch,events:state.events.slice(),cursor:state.cursor,run:state.run,context:state.context,metadata:{...state.runMetadata},queue:state.queue.slice(),queuePaused:state.queuePaused,queueReason:state.queueReason,pendingQuestions:state.pendingQuestions,reading:readingPositions.get(state.thread.id),scroll:$('#wb-chat-scroll').scrollTop,complete:!state.hydrating,syncedAt:Date.now()};
    }
    function cacheHistoryPage(key,scope,base,after,data,contextEpoch){
      if(state.contextEpoch!==contextEpoch||scope!==historyScope())return;
      const prior=historyCache.get(key)||base;
      // A late response may only extend the cursor it requested. Never rewind newer data.
      if(prior.cursor!==after||!Number.isSafeInteger(data.cursor)||!data.reset&&data.cursor<after)return;
      confirmSubmission(key,data);
      const events=data.reset?[]:prior.events;
      const snapshot={...prior,historyEpoch:data.historyEpoch||prior.historyEpoch,events:data.events?.length?[...events,...data.events]:events,cursor:data.cursor,run:data.run,context:data.context,
        metadata:{...(data.reset?{}:prior.metadata),...(data.runs||{})},queue:data.queue||[],queuePaused:!!data.queuePaused,queueReason:data.queueReason||'',pendingQuestions:data.pendingQuestions??null,complete:!data.hasMore,syncedAt:Date.now(),observedStatus:data.run?data.run.id+':'+data.run.status:''};
      overlayReceipts(snapshot,outboxes.get(key));
      remember(key,snapshot);
      if(scope&&snapshot.complete&&(!activeHistoryStatus(snapshot.run?.status)||saveDue(key))){
        void window.PokeCodeHistoryCache?.write(scope,snapshot.thread.id,snapshot,{poll:true});savedAt.set(key,Date.now());
      }
      return snapshot;
    }
    function readHistoryPage(id,after,snapshot,base){
      const key=historyKey(id),scope=historyScope(),contextEpoch=state.contextEpoch,serverId=state.connection.serverId;
      const prior=historyRequests.get(key);
      if(prior&&prior.after===after&&prior.contextEpoch===contextEpoch)return prior.promise;
      const entry={after,contextEpoch,promise:null};
      entry.promise=rpc('workbench.events',{thread:id,after,...(base?.historyEpoch?{historyEpoch:base.historyEpoch}:id===state.thread?.id&&state.historyEpoch?{historyEpoch:state.historyEpoch}:{}),...(snapshot?{snapshot:true}:{}),...(serverId?{_server:serverId}:{})}).then(data=>{
        cacheHistoryPage(key,scope,base,after,data,contextEpoch);return data;
      }).finally(()=>{if(historyRequests.get(key)===entry)historyRequests.delete(key);});
      historyRequests.set(key,entry);return entry.promise;
    }
    function needsHistorySync(snapshot,watched){
      if(snapshot.complete===false||activeHistoryStatus(snapshot.run?.status)||snapshot.queue?.length&&!snapshot.queuePaused)return true;
      if(settledHistoryStatus(snapshot.run?.status)&&snapshot.run?.id&&!snapshot.events.findLast(e=>e.run===snapshot.run.id&&['completed','failed'].includes(e.kind)))return true;
      return watched&&(watched.run!==snapshot.run?.id||watched.status!==snapshot.run?.status);
    }
    async function syncInactiveHistory(key){
      const scope=historyScope(),contextEpoch=state.contextEpoch;let snapshot=historyCache.get(key);
      if(!snapshot||snapshot.thread.local||historySyncing.get(key)?.contextEpoch===contextEpoch||[...historySyncing.values()].filter(v=>v.contextEpoch===contextEpoch).length>=2||key!==historyKey(snapshot.thread.id))return;
      const owner={contextEpoch};historySyncing.set(key,owner);
      try{
        for(let page=0;page<4;page++){
          const data=await readHistoryPage(snapshot.thread.id,snapshot.cursor,true,snapshot);
          if(contextEpoch!==state.contextEpoch||scope!==historyScope())return;
          snapshot=historyCache.get(key);if(!snapshot||!data.hasMore||snapshot.thread.id===state.thread?.id)break;
        }
      }catch{
        const current=historyCache.get(key);if(current&&contextEpoch===state.contextEpoch)current.retryAt=Date.now()+5000;
      }finally{if(historySyncing.get(key)===owner)historySyncing.delete(key);}
    }
    function warmInactiveHistory(immediate=false){
      if(document.hidden||state.switching||!state.online)return;
      if(!historyCache.size)return;
      const watch=new Map((state.watch||[]).map(item=>[item.id,item]));
      for(const [key,snapshot] of [...historyCache].sort((a,b)=>(a[1].syncedAt||0)-(b[1].syncedAt||0))){
        if([...historySyncing.values()].filter(v=>v.contextEpoch===state.contextEpoch).length>=2)break;
        if(snapshot.thread.id===state.thread?.id||key!==historyKey(snapshot.thread.id)||snapshot.retryAt>Date.now())continue;
        const observed=watch.get(snapshot.thread.id),watchKey=observed?observed.run+':'+observed.status:'';
        const watchChanged=watchKey&&watchKey!==snapshot.observedStatus;
        if((outboxes.get(key)?.pending||outboxes.get(key)?.receipts.size||needsHistorySync(snapshot,watchChanged?observed:null))&&(immediate==='switch'||immediate&&watchChanged||Date.now()-(snapshot.syncedAt||0)>=1200)){
          void syncInactiveHistory(key);
        }
      }
    }
    return {get:key=>historyCache.get(key),remember,saveDue,cacheHistory,historySnapshot,
      readHistoryPage,syncInactiveHistory,warmInactiveHistory};
  }

  function start({state,preview,busy,outbox,poll,refresh,warmInactiveHistory}){
    const startTime=performance.now();
    let nextPoll=startTime+300,nextWarm=startTime+1200,nextRecovery=startTime+5000;
    let startup=!preview;
    function focus(){
      void refresh();
      void poll();
      warmInactiveHistory(true);
    }
    function tick(){
      try{runDue(performance.now());}
      finally{
        const deadline=preview?nextPoll:Math.min(nextPoll,nextWarm,nextRecovery);
        setTimeout(tick,Math.max(0,Math.ceil(deadline-performance.now())));
      }
    }
    function runDue(now){
      if(now>=nextPoll){
        nextPoll=now+300;
        // Let active streams request a trailing poll on slow connections.
        // Idle ticks can share the read already in progress.
        if(state.thread&&!document.hidden){
          const time=Date.now(),elapsed=time-state.lastPoll,pending=outbox()?.pending;
          const inFlight=state.polling&&state.pollingEpoch===state.epoch;
          if(busy()||(state.nativeActiveThread===state.thread.id&&!inFlight&&elapsed>1000)||pending&&!pending.confirmed&&elapsed>500||!inFlight&&elapsed>5000||
             state.terminalRefreshUntil>time&&elapsed>250)void poll();
        }
      }
      if(!preview&&now>=nextWarm){
        nextWarm=now+1200;
        warmInactiveHistory();
      }
      const recover=!preview&&now>=nextRecovery;
      if(recover)nextRecovery=now+5000;
      const initial=startup&&now>=startTime+1200;
      if(initial)startup=false;
      const needsMetadata=!state.online||state.connection.connecting||state.metadataLoadedEpoch!==state.contextEpoch;
      if((initial||recover&&!document.hidden)&&needsMetadata&&!state.switching)void refresh();
    }
    window.addEventListener('focus',focus);
    setTimeout(tick,300);
  }
  window.PokeCodeSync={create,start,activeHistoryStatus,settledHistoryStatus};
})();
