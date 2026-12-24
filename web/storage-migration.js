/* One-time origin migration. Structured cloning preserves compressed cache and attachments. */
(() => {
  'use strict';
  const target='https://safe-code.localhost',source='https://safe-code.local',marker='safecode.origin-migrated.v1';
  const definitions=[['safecode-workspace',2,['sessions','attachments']],['safecode-conversation-cache',1,['threads']]];
  const open=(name,version)=>new Promise((resolve,reject)=>{
    const r=indexedDB.open(name,version);
    r.onupgradeneeded=()=>{for(const store of definitions.find(d=>d[0]===name)[2])if(!r.result.objectStoreNames.contains(store))r.result.createObjectStore(store,store==='threads'?{keyPath:'key'}:undefined);};
    r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('blocked'));
  });
  async function copyBatch(name,version,store,rows){
    const db=await open(name,version);
    try{await new Promise((resolve,reject)=>{
      const tx=db.transaction(store,'readwrite'),s=tx.objectStore(store);
      tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
      for(const [key,value] of rows){const r=s.getKey(key);r.onsuccess=()=>{if(r.result===undefined){if(s.keyPath===null)s.add(value,key);else s.add(value);}};}
    });}finally{db.close();}
  }
  async function readBatch(db,store,last){
    return new Promise((resolve,reject)=>{
      const rows=[],tx=db.transaction(store),r=tx.objectStore(store).openCursor(last===undefined?undefined:IDBKeyRange.lowerBound(last,true));
      r.onsuccess=()=>{const c=r.result;if(c){rows.push([c.key,c.value]);if(rows.length<32)c.continue();}};
      tx.oncomplete=()=>resolve(rows);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
    });
  }
  if(location.origin===source&&window.opener){
    const receiver=window.opener;
    const token=new URLSearchParams(location.search).get('token');let started=false;
    addEventListener('message',async e=>{
      if(started||e.origin!==target||e.source!==receiver||e.data?.token!==token||e.data?.kind!=='start')return;
      started=true;let seq=0;
      const send=(kind,payload)=>new Promise((resolve,reject)=>{
        const id=++seq;
        const receive=e=>{if(e.origin!==target||e.source!==receiver||e.data?.token!==token||e.data?.id!==id)return;removeEventListener('message',receive);e.data.ok?resolve():reject(Error('write failed'));};
        addEventListener('message',receive);receiver.postMessage({token,id,kind,...payload},target);
      });
      try{
        const preferences=[];for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(key?.startsWith('safecode.'))preferences.push([key,localStorage.getItem(key)]);}
        await send('preferences',{rows:preferences});
        const existing=new Set((await indexedDB.databases()).map(db=>db.name));
        for(const [name,version,stores] of definitions){
          if(!existing.has(name))continue;
          const db=await open(name,version);
          try{for(const store of stores){let last;while(true){const rows=await readBatch(db,store,last);if(!rows.length)break;await send('batch',{name,version,store,rows});last=rows.at(-1)[0];}}}finally{db.close();}
        }
        await send('done',{});
      }catch{receiver.postMessage({token,kind:'failed'},target);}
    });
    receiver.postMessage({token,kind:'ready'},target);return;
  }
  if(location.origin!==target||parent!==window||!window.__pokeCodeMigrationToken)return;
  const token=window.__pokeCodeMigrationToken;let frame,finished=false;
  const finish=ok=>{if(finished)return;finished=true;window.chrome.webview.postMessage({migration:token,ok});};
  try{
    if(localStorage.getItem(marker)==='1'){finish(true);return;}
    addEventListener('message',async e=>{
      if(finished||e.origin!==source||e.source!==frame||e.data?.token!==token)return;
      const d=e.data;
      if(d.kind==='ready'){frame.postMessage({token,kind:'start'},source);return;}
      try{
        if(d.kind==='preferences'){for(const [key,value] of d.rows)if(key.startsWith('safecode.')&&key!==marker&&localStorage.getItem(key)===null)localStorage.setItem(key,value);}
        else if(d.kind==='batch'){
          if(!definitions.some(([name,version,stores])=>d.name===name&&d.version===version&&stores.includes(d.store)))throw Error('unexpected store');
          await copyBatch(d.name,d.version,d.store,d.rows);
        }else if(d.kind==='done'){localStorage.setItem(marker,'1');finish(true);return;}
        else throw Error('migration failed');
        frame.postMessage({token,id:d.id,ok:true},source);
      }catch{finish(false);}
    });
    frame=window.open(source+'/web/storage-migration.html?token='+encodeURIComponent(token));
    if(!frame)finish(false);
  }catch{finish(false);}
})();
