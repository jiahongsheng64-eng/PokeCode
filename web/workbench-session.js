/* Local, per-server workspace state. Restoring a snapshot never submits a task. */
(() => {
  'use strict';
  let opening;
  function database() {
    if (!opening) opening = new Promise((resolve, reject) => {
      const request = indexedDB.open('safecode-workspace', 2);
      request.onupgradeneeded = () => {
        if(!request.result.objectStoreNames.contains('sessions'))request.result.createObjectStore('sessions');
        if(!request.result.objectStoreNames.contains('attachments'))request.result.createObjectStore('attachments');
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); opening = null; };
        resolve(db);
      };
      request.onerror = () => { opening = null; reject(request.error); };
    });
    return opening;
  }
  async function read(scope) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['sessions', 'attachments']);
      let value = null;
      const request = tx.objectStore('sessions').get(scope);
      request.onsuccess = () => {
        if(request.result?.version !== 1)return;
        value = request.result.value;
        for(const key of ['drafts', 'unconfirmed']){
          for(const [, draft] of value[key] || []){
            if(!Array.isArray(draft.attachmentKeys))continue;
            draft.attachments = new Array(draft.attachmentKeys.length);
            draft.attachmentKeys.forEach((id, index)=>{
              const item=tx.objectStore('attachments').get([scope,id]);
              item.onsuccess=()=>{if(!item.result){reject(Error('附件未完整保存'));return;}draft.attachments[index]=item.result;};
            });
            delete draft.attachmentKeys;
          }
        }
      };
      tx.oncomplete = () => resolve(value);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  async function write(scope, value, attachments) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['sessions', 'attachments'], 'readwrite');
      tx.objectStore('sessions').put({ version: 1, savedAt: Date.now(), value }, scope);
      const files=tx.objectStore('attachments');
      const keys=files.getAllKeys(IDBKeyRange.bound([scope,''],[scope,'￿']));
      keys.onsuccess=()=>{
        const existing=new Set(keys.result.map(key=>key[1]));
        for(const [id, item] of attachments)if(!existing.has(id))files.put(item,[scope,id]);
        for(const key of keys.result)if(!attachments.has(key[1]))files.delete(key);
      };
      tx.oncomplete = () => resolve(true);
      tx.onabort = () => reject(tx.error || Error('保存现场失败'));
      tx.onerror = () => reject(tx.error);
    });
  }
  function create({ scope, capture, notify }) {
    const attachmentIds=new WeakMap();
    let timer, deadline, writing = Promise.resolve(), warned = false;
    const failures=new Map();
    // A cleared draft must also reach storage, or it could reappear after a send.
    const hasInput=value=>!!(value?.drafts?.length||value?.unconfirmed?.length);
    const inputScopes=new Set();
    function save() {
      clearTimeout(timer);clearTimeout(deadline);deadline=undefined;
      const key = scope();
      if (!key) return writing;
      const snapshot = capture();
      if (!snapshot) return writing;
      // Snapshot synchronously so later navigation cannot change queued data.
      const attachments=new Map();
      for(const key of ['drafts', 'unconfirmed']){
        snapshot[key]=(snapshot[key]||[]).map(([id,draft])=>{
          const attachmentKeys=(draft.attachments||[]).map(item=>{
            if(!attachmentIds.has(item))attachmentIds.set(item,crypto.randomUUID());
            const key=attachmentIds.get(item);attachments.set(key,item);return key;
          });
          const value={...draft,attachmentKeys};delete value.attachments;
          return [id,value];
        });
      }
      const value = structuredClone(snapshot);
      const critical=hasInput(value);
      if(critical)inputScopes.add(key);
      writing = writing.catch(() => {}).then(() => write(key, value, attachments)).then(() => {
        if(critical)inputScopes.add(key);else inputScopes.delete(key);
        failures.delete(key); warned = false;
      }).catch(error => {
        if(critical)inputScopes.add(key);
        failures.set(key,error);
        if (!warned) {
          warned = true;
          notify(inputScopes.has(key)?'草稿或发送状态未保存，请检查本机存储。':'阅读位置暂未保存，下次会重新同步会话。');
        }
      });
      return writing;
    }
    return {
      async read(key){
        const value=await read(key);
        if(hasInput(value))inputScopes.add(key);
        return value;
      },
      async legacy(){
        const db=await database();const keys=await new Promise((resolve,reject)=>{const q=db.transaction('sessions').objectStore('sessions').getAllKeys();q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);});
        const values=[];for(const key of keys.filter(k=>typeof k==='string'&&k.startsWith('[')).slice(0,32)){let identity;try{identity=JSON.parse(key);}catch{continue;}if(!Array.isArray(identity)||typeof identity[0]!=='string')continue;const value=await read(key);if(value)values.push({server:identity[0],value});}return values;
      },
      schedule() {
        clearTimeout(timer);
        timer=setTimeout(save,250);
        // Continuous typing or scrolling must not postpone autosave forever.
        deadline??=setTimeout(save,2000);
      },
      save,
      async flush({exiting=false}={}) {
        const key=scope(),pending=save();
        if(exiting&&!inputScopes.has(key)&&![...failures.keys()].some(id=>inputScopes.has(id))){
          // Allow a short best-effort write for pane layout and reading position.
          let timeout;
          try{await Promise.race([pending,new Promise(resolve=>{timeout=setTimeout(resolve,350);})]);}
          finally{clearTimeout(timeout);}
          return;
        }
        await pending;
        for(const [id,error] of failures){
          if(exiting?inputScopes.has(id):id===key)throw error;
        }
      }
    };
  }
  window.PokeCodeWorkspaceSession = { create };
})();
