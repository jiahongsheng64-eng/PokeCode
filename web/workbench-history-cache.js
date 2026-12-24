/* Per-device display cache. Server events remain the source of truth. */
(() => {
  'use strict';
  const VERSION=1,MAX_ENTRY=32*1024*1024,MAX_RAW=96*1024*1024,MAX_TOTAL=128*1024*1024,MAX_ENTRIES=32,TTL=30*86400000;
  let opening;
  function db(){
    if(!opening)opening=new Promise((resolve,reject)=>{
      if(!window.indexedDB){reject(Error('IndexedDB unavailable'));return;}
      const request=indexedDB.open('safecode-conversation-cache',VERSION);
      request.onupgradeneeded=()=>request.result.createObjectStore('threads',{keyPath:'key'});
      request.onsuccess=()=>{const value=request.result;value.onversionchange=()=>{value.close();opening=null;};resolve(value);};
      request.onerror=()=>{opening=null;reject(request.error);};request.onblocked=()=>{opening=null;reject(Error('Cache upgrade blocked'));};
    });
    return opening;
  }
  const key=(scope,id)=>JSON.stringify([scope,id]);
  function valid(value,id){return value?.thread?.id===id&&Array.isArray(value.events)&&Number.isSafeInteger(value.cursor)&&value.cursor>=0&&value.events.every(e=>e&&Number.isSafeInteger(e.seq)&&e.seq>0&&e.seq<=value.cursor);}
  async function unpack(record){
    if(record.encoding!=='gzip')return record.value;
    if(!(record.data instanceof Blob)||typeof DecompressionStream!=='function')return null;
    const stream=record.data.stream().pipeThrough(new DecompressionStream('gzip'));
    return JSON.parse(await new Response(stream).text());
  }
  async function read(scope,id){
    if(!scope||!id)return null;
    try{
      const connection=await db();const record=await new Promise((resolve,reject)=>{const r=connection.transaction('threads').objectStore('threads').get(key(scope,id));r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
      if(!record||record.version!==VERSION||Date.now()-record.savedAt>TTL)return null;
      const value=await unpack(record);return valid(value,id)?value:null;
    }catch{return null;}
  }
  // Only poll snapshots reuse an immutable event array. Never skip explicit
  // saves, and refresh even unchanged entries periodically for cache pruning.
  const savedPages=new Map();
  async function writeNow(scope,id,value,poll){
    const entry=key(scope,id),previous=savedPages.get(entry);
    savedPages.delete(entry);
    if(!scope||!valid(value,id))return false;
    try{
      let signature;
      if(poll&&typeof WeakRef==='function'){
        const {events,syncedAt,...details}=value;
        signature=JSON.stringify(details);
        if(previous?.events.deref()===events&&previous.signature===signature&&Date.now()-previous.at<60000){
          savedPages.set(entry,previous);return true;
        }
      }
      // Bound memory separately from the IndexedDB budget. Long text histories
      // can outgrow 32 MiB while their complete gzip snapshot is still small.
      const raw=new Blob([JSON.stringify(value)]);if(raw.size>MAX_RAW)return false;
      let payload={value},bytes=raw.size;
      if(raw.size>=64*1024&&typeof CompressionStream==='function'&&typeof DecompressionStream==='function'){
        const data=await new Response(raw.stream().pipeThrough(new CompressionStream('gzip'))).blob();
        if(data.size<raw.size){payload={encoding:'gzip',data};bytes=data.size;}
      }
      if(bytes>MAX_ENTRY)return false;
      const connection=await db();
      return await new Promise((resolve,reject)=>{
        const tx=connection.transaction('threads','readwrite'),store=tx.objectStore('threads');
        let stored=false;
        tx.oncomplete=()=>{
          if(stored&&signature!==undefined){
            savedPages.set(entry,{events:new WeakRef(value.events),signature,at:Date.now()});
            while(savedPages.size>MAX_ENTRIES)savedPages.delete(savedPages.keys().next().value);
          }
          resolve(true);
        };tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);
        const prior=store.get(key(scope,id));prior.onsuccess=()=>{
          const previous=prior.result,epoch=previous&&Object.hasOwn(previous,'historyEpoch')?previous.historyEpoch:previous?.value?.historyEpoch,cursor=previous?.cursor??previous?.value?.cursor;
          if(epoch===value.historyEpoch&&cursor>value.cursor)return;
          stored=true;
          store.put({key:entry,version:VERSION,savedAt:Date.now(),bytes,cursor:value.cursor,historyEpoch:value.historyEpoch,...payload});
          // Read compact metadata while pruning; compressed bodies stay in Blobs.
          const records=[],request=store.openCursor();request.onsuccess=()=>{
            const cursor=request.result;
            if(cursor){const r=cursor.value;records.push({key:cursor.key,savedAt:r.savedAt,bytes:r.bytes});cursor.continue();return;}
            records.sort((a,b)=>b.savedAt-a.savedAt);let total=0,count=0;
            for(const record of records){total+=record.bytes||0;count++;if(Date.now()-record.savedAt>TTL||count>MAX_ENTRIES||total>MAX_TOTAL){store.delete(record.key);savedPages.delete(record.key);}}
          };
        };
      });
    }catch{return false;}
  }
  // This cache is expendable. A missed write leaves an older cursor that
  // will be reconciled with the server, never an outstanding exit failure.
  const pending=new Map(),chains=new Map();
  let scheduled=false;
  function drain(){
    scheduled=false;
    const batch=[...pending.values()];
    pending.clear();
    for(const item of batch){
      const id=key(item.scope,item.id);
      const task=(chains.get(id)||Promise.resolve())
        .then(()=>writeNow(item.scope,item.id,item.value,item.poll)).catch(()=>false);
      chains.set(id,task);
      task.then(()=>{if(chains.get(id)===task)chains.delete(id);});
    }
  }
  function write(scope,id,value,{poll=false}={}){
    // Serialization and IndexedDB cloning must not run inside a click handler.
    const entry=key(scope,id);
    pending.set(entry,{scope,id,value,poll:poll&&pending.get(entry)?.poll!==false});
    if(!scheduled){scheduled=true;if(window.requestIdleCallback)requestIdleCallback(drain,{timeout:1500});else setTimeout(drain,80);}
    return Promise.resolve(true);
  }
  window.PokeCodeHistoryCache={read,write};
})();
