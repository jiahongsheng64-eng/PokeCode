// A bounded pool of official SDK streaming queries. It never owns login files or transcripts.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';

const done={done:true,value:undefined};
function processStamp(pid){
  try{const text=fs.readFileSync('/proc/'+pid+'/stat','utf8');return text.slice(text.lastIndexOf(')')+2).split(' ')[19];}catch{return null;}
}
const registryPath=path.join(os.homedir(),'.local/state/safe-code-cli-workers.json');

function positive(value,fallback,min,max){const n=Number(value);return Number.isInteger(n)&&n>=min&&n<=max?n:fallback;}

class Events {
  constructor(){this.items=[];this.bytes=0;this.readers=[];this.writers=[];this.closed=false;this.error=null;}
  async put(value){
    const bytes=Buffer.byteLength(JSON.stringify(value));
    if(bytes>32*1024*1024)throw Error('CLI event exceeds the session buffer limit');
    while(!this.closed&&this.items.length&&(this.items.length>=128||this.bytes+bytes>4*1024*1024))await new Promise(resolve=>this.writers.push(resolve));
    if(this.closed)return false;
    const reader=this.readers.shift();
    if(reader)reader.resolve({done:false,value});else{this.items.push({value,bytes});this.bytes+=bytes;}
    return true;
  }
  next(){
    if(this.items.length){const item=this.items.shift();this.bytes-=item.bytes;this.writers.splice(0).forEach(w=>w());return Promise.resolve({done:false,value:item.value});}
    if(this.closed)return this.error?Promise.reject(this.error):Promise.resolve(done);
    return new Promise((resolve,reject)=>this.readers.push({resolve,reject}));
  }
  close(error=null){
    this.closed=true;this.error=error;
    this.readers.splice(0).forEach(r=>error?r.reject(error):r.resolve(done));
    this.writers.splice(0).forEach(w=>w());
  }
  drain(){const values=this.items.splice(0).map(x=>x.value);this.bytes=0;this.writers.splice(0).forEach(w=>w());return values;}
}

class Input {
  constructor(){this.queue=[];this.wake=null;this.closed=false;}
  push(messages){if(this.closed)throw Error('CLI input is closed');if(this.queue.length+messages.length>64)throw Error('Too many pending CLI messages');this.queue.push(...messages);this.wake?.();this.wake=null;}
  close(){this.closed=true;this.queue=[];this.wake?.();this.wake=null;}
  async *[Symbol.asyncIterator](){
    while(true){if(this.queue.length)yield this.queue.shift();else if(this.closed)return;else await new Promise(resolve=>{this.wake=resolve;});}
  }
}

// One private local socket per live workbench dispatch. The random name is
// supplied over the authenticated chat channel, never by a chat message.
function listenForSteering(lease,token){
  if(process.platform!=='linux'||typeof token!=='string'||!/^[a-f0-9]{32}$/.test(token))return;
  const dir=path.join(os.homedir(),'.local/state/safe-code-steer');
  const file=path.join(dir,token);
  try{
    fs.mkdirSync(dir,{mode:0o700,recursive:true});
    const info=fs.lstatSync(dir);
    if(!info.isDirectory()||info.uid!==process.getuid()||(info.mode&0o077)||Buffer.byteLength(file)>106)return;
    const server=net.createServer(socket=>{
      socket.on('error',()=>socket.destroy());
      socket.setTimeout(1500,()=>socket.destroy());
      let line='';
      socket.setEncoding('utf8');
      socket.on('data',function receive(chunk){
        line+=chunk;
        if(line.length>256*1024){socket.destroy();return;}
        if(!line.includes('\n'))return;
        socket.off('data',receive);
        try{
          const {id,text}=JSON.parse(line);
          const {cell}=lease;
          if(!lease.accepting||cell.active!==lease||lease.closed||cell.dead||cell.stopping||
             typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id)||typeof text!=='string'||!text.trim()||
             Buffer.byteLength(text)>65536||lease.seen.size>=64)return socket.end('no\n');
          if(!lease.seen.has(id)){
            cell.input.push([{type:'user',uuid:id,message:{role:'user',content:text},
              parent_tool_use_id:null,timestamp:new Date().toISOString()}]);
            lease.seen.add(id);lease.awaiting.add(id);
          }
          socket.end('ok\n');
        }catch{socket.end('no\n');}
      });
    });
    server.on('error',()=>{lease.accepting=false;});
    server.listen(file);
    server.unref();
    lease.endSteering=()=>{lease.accepting=false;server.close();lease.endSteering=null;};
  }catch{ /* No local channel: the workbench retains its durable queue. */ }
}

function belongsToTurn(cell,message){
  const lease=cell.active;
  if(!lease?.awaiting||message.parent_tool_use_id||cell.stopping)return true;
  const ids=new Set(Array.isArray(message.user_message_uuids)?message.user_message_uuids:[]);
  if(message.user_message_uuid)ids.add(message.user_message_uuid);
  if(message.type!=='result'){
    if(message.type==='system'&&message.subtype==='task_notification'&&message.status==='stopped')lease.lateStop=true;
    if(message.type==='assistant')lease.hasAssistant=true;
    if(!lease.started&&ids.has(lease.first)){
      lease.started=true;lease.accepting=true;
    }
    return true;
  }
  // A tool notification, a previous turn or a partial batch can finish
  // before the CLI consumes the newly queued user message.
  if(message.is_error||message.subtype!=='success')return true;
  if(!ids.size&&lease.lateStop&&!lease.hasAssistant)return false;
  if(!ids.size&&!lease.started&&lease.seen.size===1){
    // Older CLIs without correlation IDs can only use ordinary queuing.
    lease.endSteering?.();return true;
  }
  for(const id of ids)lease.awaiting.delete(id);
  if(lease.awaiting.size)return false;
  lease.endSteering?.();
  return true;
}

function stable(value,seen=new Set()){
  if(typeof value==='function')return '[callback]';
  if(value===undefined)return null;
  if(!value||typeof value!=='object')return value;
  if(seen.has(value))throw Error('Unsupported cyclic CLI options');seen.add(value);
  try{return Array.isArray(value)?value.map(v=>stable(v,seen)):Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k],seen)]));}
  finally{seen.delete(value);}
}
function fileStamp(file){
  try{const stat=fs.statSync(file);return [fs.realpathSync(file),stat.ino,stat.size,stat.mtimeMs,stat.isFile()&&stat.size<=4*1024*1024?crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'):null];}
  catch(error){if(error.code==='ENOENT'||error.code==='ENOTDIR')return null;throw error;}
}
function accountStamp(config,custom){
  const metadata=custom?path.join(config,'.claude.json'):path.join(os.homedir(),'.claude.json');
  let identity=null;
  try{
    const stat=fs.statSync(metadata);
    if(stat.isFile()&&stat.size<=4*1024*1024){const value=JSON.parse(fs.readFileSync(metadata,'utf8').replace(/^\uFEFF/,'')),account=value.oauthAccount||{};identity=[account.accountUuid??null,account.organizationUuid??null,account.emailAddress??null];}
  }catch(error){if(!['ENOENT','ENOTDIR'].includes(error.code))identity=['unreadable'];}
  // Credential existence / account identity change invalidates a warm process;
  // the tokens themselves are neither read nor copied, so normal refreshes reuse it.
  return {credentialPresent:fs.existsSync(path.join(config,'.credentials.json')),identity};
}
export function configurationFingerprint(options){
  const omit=new Set(['resume','resumeSessionAt','forkSession','abortController','canUseTool','hooks','stderr']);
  const fields=Object.fromEntries(Object.entries(options).filter(([k])=>!omit.has(k)));
  // Feature caches and OAuth refreshes in .claude.json are intentionally not startup settings.
  const config=options.env?.CLAUDE_CONFIG_DIR||process.env.CLAUDE_CONFIG_DIR||path.join(os.homedir(),'.claude');
  const files=[path.join(config,'settings.json'),path.join(config,'CLAUDE.md'),'/etc/claude-code/managed-settings.json'];
  let directory=path.resolve(options.cwd||process.cwd());
  for(let i=0;i<64;i++){
    files.push(path.join(directory,'.claude/settings.json'),path.join(directory,'.claude/settings.local.json'),path.join(directory,'CLAUDE.md'),path.join(directory,'CLAUDE.local.md'),path.join(directory,'.claude/CLAUDE.md'),path.join(directory,'.mcp.json'));
    const parent=path.dirname(directory);if(parent===directory)break;directory=parent;
  }
  const executable=options.pathToClaudeCodeExecutable;
  return crypto.createHash('sha256').update(JSON.stringify(stable({fields,account:accountStamp(config,!!(options.env?.CLAUDE_CONFIG_DIR||process.env.CLAUDE_CONFIG_DIR)),files:files.map(f=>[f,fileStamp(f)]),executable:executable?fileStamp(executable):null}))).digest('hex');
}

function callbacks(value,get){
  if(typeof value==='function')return (...args)=>{const fn=get();return typeof fn==='function'?fn(...args):{};};
  if(Array.isArray(value))return value.map((v,i)=>callbacks(v,()=>get()?.[i]));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,callbacks(v,()=>get()?.[k])]));
  return value;
}

export class CliSessionPool {
  prepareAttachments(messages,command,options){
    const expected=options.pokecodeImageCount;
    if(expected===undefined)return;
    const message=messages[0]?.message;
    const content=message?.content;
    const blocks=Array.isArray(content)?content:[];
    if(blocks.filter(b=>b.type==='image'&&b.source?.data).length!==expected)
      throw Error('附件未完整读取，消息未发送。请重新添加附件后重试。');
    if(!command&&blocks[0]?.type==='text'&&blocks[0].text==='')blocks.shift();

    // Remove only CloudCLI's generated instruction. Keep file references and user text.
    if(!options.files?.length)return;
    const text=typeof content==='string'?content:blocks[0]?.text;
    if(!text?.startsWith(command))return;
    const tag=text.slice(command.length).replace(/^(\n\n<files_input>\n)The user attached [^\n]*\n/,'$1');
    if(typeof content==='string')message.content=command+tag;
    else blocks[0].text=command+tag;
  }

  constructor({idleMs=positive(process.env.SAFECODE_CLI_IDLE_MS,300000,1000,86400000),maxIdle=positive(process.env.SAFECODE_CLI_MAX_IDLE,2,0,32),fingerprint=configurationFingerprint,registry=registryPath,pins=path.join(path.dirname(registry||registryPath),'safe-code-cli-pins.json')}={}){
    this.idleMs=idleMs;this.maxIdle=maxIdle;this.fingerprint=fingerprint;this.cells=new Map();this.created=0;this.reused=0;this.registry=registry;this.pins=pins;this.contexts=new Map();
    try{const info=fs.lstatSync(registry);if(info.isFile()&&info.uid===process.getuid?.()&&!(info.mode&0o077)&&info.size<=1024*1024){const saved=JSON.parse(fs.readFileSync(registry,'utf8'));for(const item of (saved.contexts||[]).slice(-256))if(typeof item?.session==='string'&&item.context?.source==='claude-sdk.context-summary')this.contexts.set(item.session,item.context);}}catch{}
  }
  acquire({key,options,messages,createQuery,onDispose=()=>{},forceNew=false,steering}){
    if(!Array.isArray(messages)||!messages.length||messages.length>64||Buffer.byteLength(JSON.stringify(messages))>32*1024*1024)throw Error('Invalid streaming CLI prompt');
    // Effort is session-scoped. Keep model, account, permissions, workflow
    // settings and all other launch inputs in the compatibility check.
    const {effort,...startup}=options;
    const slot=key||'one-shot:'+crypto.randomUUID(),signature=this.fingerprint(startup);
    let cell=this.cells.get(slot);
    if(cell?.changingEffort)throw Error('思考强度正在切换，消息未发送。');
    if(cell?.active&&!cell.active.resultSeen)throw Error('This conversation already has a running CLI turn');
    const reset=forceNew||options.resumeFromScratch||options.resumeSessionAt||options.forkSession;
    const nativeChanged=cell&&options.resume&&cell.nativeId&&options.resume!==cell.nativeId;
    if(cell&&(cell.signature!==signature||reset||nativeChanged)){
      if(cell.hold||cell.tasks.size)throw Error('此对话仍有后台任务，请先完成或停止后台任务，再应用新的启动配置。');
      this.dispose(cell,'configuration-changed');cell=null;
    }
    if(cell?.dead){this.cells.delete(slot);cell=null;}
    if(cell){
      if(cell.effortUnconfirmed||cell.options.effort!==effort){
        return this.switchEffort(cell,{options,messages,onDispose,steering,key});
      }
      if(cell.active)this.finish(cell.active,true);
      clearTimeout(cell.timer);cell.timer=null;this.reused++;
    }else{
      cell={contextId:crypto.randomUUID(),slot,reusable:!!key,signature,input:new Input(),active:null,options,nativeId:options.resume||null,hold:false,tasks:new Set(),pending:[],pendingBytes:0,dead:false,timer:null,lastUsed:Date.now(),startedAt:Date.now(),onDispose,stopping:false};
      const sdkOptions={...options};
      if(typeof options.canUseTool==='function')sdkOptions.canUseTool=(...args)=>{
        const fn=cell.options.canUseTool;return typeof fn==='function'?fn(...args):{behavior:'deny',message:'Permission handler unavailable'};
      };
      if(options.hooks)sdkOptions.hooks=callbacks(options.hooks,()=>cell.options.hooks);
      // The SDK owns command/arguments/environment and cancellation. Observe only
      // its documented spawn callback; never inspect tokens or change login files.
      const originalSpawn=options.spawnClaudeCodeProcess;
      sdkOptions.spawnClaudeCodeProcess=launch=>{
        const child=originalSpawn?originalSpawn(launch):spawn(launch.command,launch.args,{cwd:launch.cwd,env:launch.env,signal:launch.signal,stdio:['pipe','pipe','pipe'],windowsHide:true});
        if(!originalSpawn)child.stderr.on('data',data=>{if(cell.options.stderr)cell.options.stderr(data.toString());else if(launch.env?.DEBUG_CLAUDE_AGENT_SDK)process.stderr.write(data);});
        const publish=()=>{if(!cell.dead){cell.pid=child.pid;cell.pidStart=processStamp(child.pid);this.publish();}};
        if(child.pid)queueMicrotask(publish);else child.once('spawn',publish);
        child.once('exit',()=>{cell.pid=null;this.publish();});
        return child;
      };
      try{cell.query=createQuery({prompt:cell.input,options:sdkOptions});cell.iterator=cell.query[Symbol.asyncIterator]();}
      catch(error){cell.input.close();throw error;}
      this.cells.set(slot,cell);this.created++;
    }
    return this.attach(cell,{options,messages,onDispose,steering,key});
  }
  async switchEffort(cell,turn){
    const level=turn.options.effort??null;
    const refusal='未能确认新的思考强度，消息未发送。请恢复原强度后重试。';
    if(typeof cell.query.applyFlagSettings!=='function'||
       (level!==null&&!['low','medium','high','xhigh','max'].includes(level)))throw Error(refusal);
    cell.changingEffort=true;
    clearTimeout(cell.timer);cell.timer=null;
    let timeout;
    try{
      // Never enqueue the prompt until the streaming SDK acknowledges the
      // change. A late acknowledgement requires reapplying even the old level.
      await Promise.race([
        cell.query.applyFlagSettings({effortLevel:level}),
        new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error(refusal)),10000);})
      ]);
      if(cell.dead||this.cells.get(cell.slot)!==cell||cell.stopping||turn.options.abortController?.signal.aborted)throw Error(refusal);
      cell.effortUnconfirmed=false;
    }catch{
      cell.effortUnconfirmed=true;
      throw Error(refusal);
    }finally{
      clearTimeout(timeout);
      cell.changingEffort=false;
      if(cell.effortUnconfirmed)this.arm(cell);
    }
    if(cell.active)this.finish(cell.active,true);
    this.reused++;
    return this.attach(cell,turn);
  }
  attach(cell,{options,messages,onDispose,steering,key}){
    cell.options=options;cell.onDispose=onDispose;cell.lastUsed=Date.now();cell.contextEpoch=(cell.contextEpoch||0)+1;
    const lease={cell,events:new Events(),closed:false,resultSeen:false};
    if(key&&messages.length===1&&typeof steering==='string'&&/^[a-f0-9]{32}$/.test(steering)){
      const first=crypto.randomUUID();
      messages=[{...messages[0],uuid:first}];
      lease.first=first;lease.seen=new Set([first]);lease.awaiting=new Set([first]);
      listenForSteering(lease,steering);
    }
    const proxy=new Proxy(cell.query,{
      get:(target,name)=>{
        if(name==='safeCodeWorker')return cell;
        if(name==='safeCodeHadBackground')return cell.hold;
        if(name==='safeCodeResultSeen')return lease.resultSeen;
        if(name==='safeCodeSetHold')return value=>{if(cell.active===lease&&!lease.closed)cell.hold=!!value;};
        if(name==='safeCodeRelease')return ()=>this.finish(lease);
        if(name==='interrupt')return async()=>{
          if(lease.closed||cell.dead)return;
          cell.stopping=true;
          try{return await target.interrupt();}finally{this.dispose(cell,'interrupted');}
        };
        if(name==='close')return ()=>this.dispose(cell,'closed');
        if(name===Symbol.asyncIterator)return ()=>({
          next:async()=>{const value=await lease.events.next();if(!value.done&&value.value?.type==='result')lease.resultSeen=true;return value;},
          return:async()=>{if(!lease.closed){if(cell.stopping)this.finish(lease,true);else this.dispose(cell,'consumer-ended');}return done;}
        });
        const value=Reflect.get(target,name,target);return typeof value==='function'?value.bind(target):value;
      }
    });
    lease.proxy=proxy;cell.active=lease;
    const pending=cell.pending.splice(0);cell.pendingBytes=0;
    for(const message of pending){
      if(message.type==='result')continue;
      const bytes=Buffer.byteLength(JSON.stringify(message));lease.events.items.push({value:message,bytes});lease.events.bytes+=bytes;
    }
    cell.input.push(messages);
    if(!cell.pumping){cell.pumping=true;void this.pump(cell);}
    // Normally empty: preserves late SDK status events and background messages across handover.
    return proxy;
  }
  async route(cell,message){
    while(!cell.dead){
      const lease=cell.active;
      if(lease&&!lease.closed){if(await lease.events.put(message))return;continue;}
      const bytes=Buffer.byteLength(JSON.stringify(message));
      if(cell.pending.length>=128||cell.pendingBytes+bytes>4*1024*1024)throw Error('Idle CLI output exceeded the bounded buffer');
      cell.pending.push(message);cell.pendingBytes+=bytes;this.arm(cell);return;
    }
  }
  async pump(cell){
    try{
      while(!cell.dead){
        const next=await cell.iterator.next();if(next.done){this.dispose(cell,'process-ended',cell.active?Error('CLI process ended before the current execution was released'):null);return;}
        const message=next.value;
        if(!belongsToTurn(cell,message))continue;
        if(!cell.stopping&&message?.type==='result'&&(message.is_error===true||typeof message.subtype==='string'&&message.subtype!=='success'))throw Error((Array.isArray(message.errors)?message.errors.join('; '):message.result)||'Claude SDK returned an unsuccessful result');
        if(typeof message?.session_id==='string'&&message.session_id&&!message.parent_tool_use_id&&(!cell.nativeId||message.type==='system'&&message.subtype==='init'))cell.nativeId=message.session_id;
        if(message?.type==='system'&&message.subtype==='task_started'&&typeof message.task_id==='string'&&typeof message.tool_use_id==='string')cell.tasks.add(message.task_id);
        if(message?.type==='system'&&(message.subtype==='task_notification'||message.subtype==='task_updated'&&['completed','failed','killed'].includes(message.patch?.status))){if(cell.tasks.delete(message.task_id)&&!cell.tasks.size&&!cell.active)cell.lastUsed=Date.now();}
        if(!message?.parent_tool_use_id&&(message?.type==='assistant'||message?.type==='result'||message?.type==='system'&&['init','compact_boundary'].includes(message.subtype)))this.measureContext(cell,message.type!=='assistant');
        await this.route(cell,message);
      }
    }catch(error){this.dispose(cell,'process-error',error);}
  }
  measureContext(cell,force=false){
    if(cell.dead||typeof cell.query?.getContextUsage!=='function')return;
    if(cell.contextPending){if(force)cell.contextAgain=true;return;}
    if(!force&&Date.now()-(cell.contextReadAt||0)<2000)return;
    cell.contextReadAt=Date.now();cell.contextPending=true;const epoch=cell.contextEpoch;
    // Official read-only control request. Never use 'full': it issues token-count API calls.
    Promise.resolve().then(()=>cell.query.getContextUsage({detail:'summary'})).then(value=>{
      if(cell.dead)return;
      if(epoch!==cell.contextEpoch){cell.contextAgain=true;return;}
      const window=value?.maxTokens,threshold=value?.autoCompactThreshold,enabled=value?.isAutoCompactEnabled;
      if(!Number.isSafeInteger(window)||window<=0||window>20000000||typeof enabled!=='boolean'||typeof value?.model!=='string'||value.model.length>200)return;
      if(threshold!==undefined&&(!Number.isSafeInteger(threshold)||threshold<=0||threshold>window))return;
      const context={source:'claude-sdk.context-summary',worker:cell.contextId,model:value.model,window,autoCompact:enabled,measuredAt:Date.now()};
      if(enabled&&threshold!==undefined){context.threshold=threshold;context.reserve=window-threshold;}
      let scope;try{scope=JSON.parse(cell.slot);}catch{return;}
      if(!Array.isArray(scope)||scope.length!==2||typeof scope[1]!=='string')return;
      this.contexts.delete(scope[1]);this.contexts.set(scope[1],context);
      while(this.contexts.size>256)this.contexts.delete(this.contexts.keys().next().value);
      this.publish();
    }).catch(()=>{/* Optional telemetry never changes execution or retries a prompt. */}).finally(()=>{
      cell.contextPending=false;
      if(cell.contextAgain&&!cell.dead){cell.contextAgain=false;this.measureContext(cell,true);}
    });
  }
  finish(lease,handover=false){
    if(lease.closed)return;lease.closed=true;
    lease.endSteering?.();
    const cell=lease.cell,remaining=lease.events.drain();lease.events.close();
    if(cell.active!==lease)return;
    cell.active=null;cell.pending.push(...remaining);cell.pendingBytes=cell.pending.reduce((n,v)=>n+Buffer.byteLength(JSON.stringify(v)),0);cell.lastUsed=Date.now();
    if(!handover){if(!cell.reusable)this.dispose(cell,'one-shot-completed');else{this.arm(cell);this.trim();}}
  }
  isPinned(cell){
    let fd;
    try{
      let scope;try{scope=JSON.parse(cell.slot);}catch{return false;}
      if(!Array.isArray(scope)||scope.length!==2||typeof scope[1]!=='string')return false;
      fd=fs.openSync(this.pins,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
      const info=fs.fstatSync(fd);
      if(!info.isFile()||info.uid!==process.getuid?.()||info.mode&0o077||info.size>128*1024)return false;
      const value=JSON.parse(fs.readFileSync(fd,'utf8'));
      return value.version===1&&Array.isArray(value.sessions)&&value.sessions.includes(scope[1]);
    }catch{return false;}
    finally{if(fd!==undefined)fs.closeSync(fd);}
  }
  arm(cell){
    clearTimeout(cell.timer);cell.timer=null;
    if(cell.dead||cell.changingEffort||cell.active||cell.hold||cell.tasks.size)return;
    const pinned=this.isPinned(cell);
    cell.timer=setTimeout(()=>{
      if(cell.changingEffort||cell.active||cell.hold||cell.tasks.size)return;
      if(this.isPinned(cell)){this.arm(cell);return;}
      this.dispose(cell,'idle-timeout');
    },pinned?30000:Math.max(0,this.idleMs-(Date.now()-cell.lastUsed)));cell.timer.unref?.();
  }
  trim(){
    const idle=[...this.cells.values()].filter(c=>!c.changingEffort&&!c.active&&!c.hold&&!c.tasks.size&&!c.dead&&!this.isPinned(c)).sort((a,b)=>a.lastUsed-b.lastUsed);
    while(idle.length>this.maxIdle)this.dispose(idle.shift(),'idle-capacity');
  }
  dispose(cell,reason,error=null){
    if(cell.dead)return;cell.dead=true;clearTimeout(cell.timer);cell.timer=null;
    if(this.cells.get(cell.slot)===cell)this.cells.delete(cell.slot);
    cell.input.close();this.publish();
    if(cell.active){cell.active.endSteering?.();cell.active.closed=true;cell.active.events.close(error||Error('CLI process released: '+reason));cell.active=null;}
    cell.pending=[];cell.pendingBytes=0;
    try{Promise.resolve(cell.query?.close?.()).catch(()=>{});}catch{}
    try{cell.onDispose(cell,reason);}catch{}
  }
  publish(){
    if(!this.registry||process.platform!=='linux')return;
    let temp;
    try{
      const workers=[];
      for(const cell of this.cells.values()){
        let scope;try{scope=JSON.parse(cell.slot);}catch{continue;}
        if(!cell.dead&&Number.isInteger(cell.pid)&&cell.pid>0&&cell.pidStart&&Array.isArray(scope)&&scope.length===2&&typeof scope[1]==='string')workers.push({session:scope[1],pid:cell.pid,start:cell.pidStart,contextId:cell.contextId});
      }
      fs.mkdirSync(path.dirname(this.registry),{recursive:true,mode:0o700});
      temp=this.registry+'.'+process.pid+'.tmp';
      fs.writeFileSync(temp,JSON.stringify({version:1,owner:process.pid,start:processStamp(process.pid),workers,contexts:[...this.contexts].map(([session,context])=>({session,context}))}),{mode:0o600,flag:'wx'});
      fs.renameSync(temp,this.registry);
    }catch{/* Optional telemetry must never fail an execution. */}
    finally{if(temp)try{fs.unlinkSync(temp);}catch{}}
  }
  shutdown(){for(const cell of [...this.cells.values()])this.dispose(cell,'shutdown');}
  stats(){return {created:this.created,reused:this.reused,active:[...this.cells.values()].filter(c=>c.active).length,idle:[...this.cells.values()].filter(c=>!c.active).length};}
}

export const cliSessions=new CliSessionPool();
