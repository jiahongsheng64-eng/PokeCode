// Installed beside CloudCLI's provider adapter. One SDK subprocess environment per account.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const home=os.homedir(),root=path.join(home,'.local/state/safe-code-claude-accounts');
const idPattern=/^(default|[a-f0-9]{24})$/;
const defaultConfig=process.env.CLAUDE_CONFIG_DIR||path.join(home,'.claude');
const secretVariables=['ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','CLAUDE_CODE_OAUTH_TOKEN','ANTHROPIC_BASE_URL','CLAUDE_CONFIG_DIR'];
function privateDirectory(directory){
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const st=fs.lstatSync(directory);
  if(!st.isDirectory()||st.isSymbolicLink()||st.uid!==process.getuid()||(st.mode&0o077))throw Error('Account directory is not private');
}
function jsonFile(file,limit=64*1024*1024,expectedHash=null){
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{const st=fs.fstatSync(fd);if(!st.isFile()||st.uid!==process.getuid()||st.size>limit)throw Error('Invalid account data file');const bytes=fs.readFileSync(fd);if(expectedHash&&crypto.createHash('sha256').update(bytes).digest('hex')!==expectedHash)throw Error('Replica checksum mismatch');return JSON.parse(bytes.toString('utf8'));}finally{fs.closeSync(fd);}
}
function atomic(file,value){
  privateDirectory(path.dirname(file));const temporary=file+'.'+crypto.randomBytes(8).toString('hex');
  try{fs.writeFileSync(temporary,JSON.stringify(value),{mode:0o600,flag:'wx'});fs.renameSync(temporary,file);}finally{if(fs.existsSync(temporary))fs.unlinkSync(temporary);}
}
function registry(){
  if(fs.existsSync(root))privateDirectory(root);
  const file=path.join(root,'accounts.json');
  if(!fs.existsSync(file))return {version:1,accounts:[{id:'default'}]};
  const value=jsonFile(file,65536);if(value.version!==1||!Array.isArray(value.accounts))throw Error('Invalid account registry');return value;
}
function accountDirectory(id){
  if(!idPattern.test(id)||!registry().accounts.some(a=>a.id===id))throw Error('Unknown Claude account');
  if(id==='default')return defaultConfig;
  const parent=path.join(root,id),config=path.join(parent,'config');privateDirectory(root);privateDirectory(parent);privateDirectory(config);return config;
}
function validateKey(key){
  if(!key||typeof key.projectKey!=='string'||key.projectKey.length>2048||!key.projectKey||/[\\/\0]/.test(key.projectKey)||key.projectKey==='..'||key.projectKey==='.')throw Error('Invalid transcript project');
  if(!/^[a-zA-Z0-9_-]{1,128}$/.test(key.sessionId))throw Error('Invalid transcript session');
  if(key.subpath!==undefined&&(!/^[a-zA-Z0-9_./-]{1,512}$/.test(key.subpath)||key.subpath.split('/').some(x=>x==='.'||x==='..'||x==='')))throw Error('Invalid transcript subpath');
}
// A transferred transcript deliberately retains its original cwd fields. The
// history index must use the receiving project's directory, not its first row.
export function resolveSessionProject(filePath,sourceProject,currentProject){
  const projects=path.join(defaultConfig,'projects'),managed=path.join(home,'.config/safe-code/cloudcli-projects');
  const file=path.resolve(filePath),relative=path.relative(projects,file),parts=relative.split(path.sep);
  if(parts.length!==2||parts[0]==='..'||!parts[1].endsWith('.jsonl'))return sourceProject;
  const sid=path.basename(file,'.jsonl'),location=path.join(root,'native-locations',sid+'.json');
  if(/^[a-zA-Z0-9_-]{1,128}$/.test(sid)&&fs.existsSync(location)){
    const value=jsonFile(location,65536);
    if(value.sessionId!==sid||projectKey(value.projectPath)!==value.projectKey)throw Error('Invalid native session location');
    if(value.projectKey!==parts[0])return null;
    if(!fs.existsSync(value.projectPath)||!fs.statSync(value.projectPath).isDirectory())throw Error('Native workspace no longer exists');
    return value.projectPath;
  }
  const matches=value=>typeof value==='string'&&path.isAbsolute(value)&&value.startsWith(managed+path.sep)&&
    value.replace(/[^a-zA-Z0-9-]/g,'-')===parts[0]&&fs.existsSync(value)&&fs.statSync(value).isDirectory()&&
    fs.realpathSync(value).startsWith(fs.realpathSync(managed)+path.sep);
  if(matches(currentProject))return currentProject;
  if(matches(sourceProject))return sourceProject;
  // Only repair PokeCode managed projects. Other CloudCLI workspaces retain
  // their original indexing semantics, including missing/archived directories.
  if(!parts[0].startsWith((managed+path.sep).replace(/[^a-zA-Z0-9-]/g,'-')))return sourceProject;
  if(!fs.realpathSync(file).startsWith(fs.realpathSync(projects)+path.sep))throw Error('Transcript index escapes project root');
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{
    const st=fs.fstatSync(fd);if(!st.isFile()||st.uid!==process.getuid()||st.size>64*1024*1024)throw Error('Invalid indexed transcript');
    const lines=fs.readFileSync(fd,'utf8').split('\n');
    for(let i=lines.length-1;i>=0;i--){if(!lines[i].trim())continue;let entry;try{entry=JSON.parse(lines[i]);}catch{continue;}if(matches(entry.cwd))return entry.cwd;}
  }finally{fs.closeSync(fd);}
  return sourceProject;
}

// Native files are the sole live history. Import only during an explicit handoff;
// never attach SessionStore, relocate credentials or run a temporary CLI profile.
function projectKey(cwd){
  if(typeof cwd!=='string'||!path.isAbsolute(cwd))throw Error('Missing native working directory');
  const key=cwd.replace(/[^a-zA-Z0-9-]/g,'-');
  if(key.length>200)throw Error('Native workspace path is too long for portable history');
  return key;
}
function checkedDirectory(directory,base){
  const relative=path.relative(base,directory);if(relative.startsWith('..')||path.isAbsolute(relative))throw Error('Native history escapes config directory');
  fs.mkdirSync(base,{recursive:true,mode:0o700});let current=base;
  for(const part of ['',...relative.split(path.sep).filter(Boolean)]){
    if(part)current=path.join(current,part);
    if(!fs.existsSync(current))fs.mkdirSync(current,{mode:0o700});
    const st=fs.lstatSync(current);if(!st.isDirectory()||st.isSymbolicLink()||st.uid!==process.getuid())throw Error('Invalid native history directory');
  }
}
function nativeEntries(file){
  if(!fs.existsSync(file))return [];
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{const st=fs.fstatSync(fd);if(!st.isFile()||st.uid!==process.getuid()||st.size>64*1024*1024)throw Error('Invalid native transcript');return fs.readFileSync(fd,'utf8').split('\n').filter(Boolean).map(line=>JSON.parse(line));}finally{fs.closeSync(fd);}
}
function samePrefix(a,b){return a.length<=b.length&&a.every((e,i)=>JSON.stringify(e)===JSON.stringify(b[i]));}
function sharedNativeProjects(config){
  const shared=path.join(defaultConfig,'projects');checkedDirectory(shared,defaultConfig);
  if(config===defaultConfig)return shared;
  const target=path.join(config,'projects');
  if(fs.existsSync(target)||fs.lstatSync(config).isSymbolicLink()){
    const st=fs.lstatSync(target);
    if(st.isSymbolicLink()&&fs.realpathSync(target)===fs.realpathSync(shared))return shared;
    if(!st.isDirectory()||st.isSymbolicLink()||fs.readdirSync(target).length)throw Error('Account has independent native history; explicit history merge required');
    fs.rmdirSync(target);
  }
  fs.symlinkSync(shared,target,'dir');return shared;
}
export function importNativeReplica(record,cwd,config=defaultConfig){
  if(!record||!/^[a-zA-Z0-9_-]{1,128}$/.test(record.sessionId)||!Array.isArray(record.records))throw Error('Invalid replica transcript');
  const key=projectKey(cwd),projects=sharedNativeProjects(config),folder=path.join(projects,key),sid=record.sessionId;
  checkedDirectory(folder,projects);privateDirectory(root);const locks=path.join(root,'native-import-locks');privateDirectory(locks);
  const lock=path.join(locks,sid);fs.mkdirSync(lock,{mode:0o700});
  try{
    const seen=new Set(),writes=[];
    for(const row of record.records){
      const sub=row.subpath||'';validateKey({projectKey:key,sessionId:sid,...(sub?{subpath:sub}:{})});
      if(seen.has(sub)||!Array.isArray(row.entries)||row.entries.some(e=>!e||typeof e.type!=='string'))throw Error('Invalid native transcript records');seen.add(sub);
      const file=sub?path.join(folder,sid,sub+'.jsonl'):path.join(folder,sid+'.jsonl');checkedDirectory(path.dirname(file),projects);
      const current=nativeEntries(file),incoming=row.entries;
      if(samePrefix(incoming,current))continue; // An already imported session may have advanced locally.
      if(!samePrefix(current,incoming))throw Error('Native histories diverged; refusing to overwrite');
      const bytes=Buffer.from(incoming.map(e=>JSON.stringify(e)+'\n').join(''));if(bytes.length>64*1024*1024)throw Error('Native transcript exceeds limit');
      writes.push({file,bytes,before:fs.existsSync(file)?fs.readFileSync(file):null});
    }
    if(!seen.has('')||!record.records.find(r=>!r.subpath).entries.length)throw Error('Missing main native transcript');
    for(const {file,bytes,before} of writes){
      const now=fs.existsSync(file)?fs.readFileSync(file):null;if((now===null)!==(before===null)||(now&& !now.equals(before)))throw Error('Native history changed during handoff');
      const temp=file+'.'+crypto.randomBytes(8).toString('hex');try{fs.writeFileSync(temp,bytes,{mode:0o600,flag:'wx'});fs.renameSync(temp,file);}finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
    }
    atomic(path.join(root,'native-locations',sid+'.json'),{sessionId:sid,projectPath:cwd,projectKey:key});
  }finally{fs.rmdirSync(lock);}
}
export function applyAccountOptions(sdkOptions,options){
  const id=options.safecodeAccount||'default',config=accountDirectory(id);
  const environment={...sdkOptions.env};
  if(id!=='default'){
    for(const name of secretVariables)delete environment[name];
    environment.CLAUDE_CONFIG_DIR=config;
  }
  // Default account inherits the unmodified CLI login environment.
  sdkOptions.env=environment;
  const ticket=options.safecodeResume;let record;
  if(ticket!==undefined){
    if(typeof ticket!=='string'||!/^[a-f0-9]{64}$/.test(ticket))throw Error('Invalid replica resume');
    record=jsonFile(path.join(root,'replicas',ticket),128*1024*1024,ticket);
    if(!/^[a-zA-Z0-9_-]{1,128}$/.test(record.sessionId))throw Error('Invalid replica identity');
    sdkOptions.resume=record.sessionId;
  }
  const sid=sdkOptions.resume;
  if(typeof sid==='string'){
    if(!/^[a-zA-Z0-9_-]{1,128}$/.test(sid))throw Error('Invalid native session');
    // Each server now owns its local history independently. Retained handoff
    // fence files are historical records and no longer gate native continuation.
  }
  if(record)importNativeReplica(record,sdkOptions.cwd,config);
  else if(id!=='default')sharedNativeProjects(config);
  if(id!=='default'&&typeof sdkOptions.cwd==='string'){
    const global=path.join(home,'.claude.json');
    if(fs.existsSync(global)){
      const entry=jsonFile(global).claudeProjects?.[sdkOptions.cwd]?.mcpServers?.safecode_host;
      if(entry?.command==='/usr/bin/python3'&&Array.isArray(entry.args)&&entry.args.includes('/opt/safe-code/desktop-api/host_control_mcp.py'))sdkOptions.mcpServers={...sdkOptions.mcpServers,safecode_host:entry};
    }
  }
  return sdkOptions;
}
