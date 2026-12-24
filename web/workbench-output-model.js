/* Typed presentation of real execution events. No tool is executed by this module. */
(() => {
  'use strict';
  const text = value => typeof value==='string'?value:Array.isArray(value)?value.filter(x=>x?.type==='text').map(x=>x.text||'').join('\n'):'';
  // Older desktop snapshots saved compaction records as ordinary assistant text.
  const compactPrefix='This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.';
  function compactText(value){
    if(typeof value!=='string')return false;
    const body=value.trimStart();
    return body.startsWith(compactPrefix)&&/^\s*(?:<system-reminder>\s*<tools-used-before-summary>|Summary:)/.test(body.slice(compactPrefix.length));
  }
  const states={in_progress:'running',inProgress:'running',started:'running',pending:'pending',queued:'queued',completed:'completed',done:'completed',failed:'failed',error:'failed',cancelled:'canceled',canceled:'canceled',stopped:'canceled'};
  const status=value=>states[value]||value||'unknown';
  function category(name) {
    const n=String(name||'').replace(/^.*\./,'').toLowerCase();
    if(/^(bash|shell|exec_command|execute|command|terminal|write_stdin)$/.test(n))return 'command';
    if(/^(read|read_file|readfile|view_image|open_file)$/.test(n))return 'read';
    if(/^(glob|grep|search|find|list_files|list_directory)$/.test(n))return 'search';
    if(/^(write|edit|multiedit|apply_patch|write_file|edit_file|notebookedit)$/.test(n))return 'edit';
    if(/^(agent|task|spawn_agent|delegate)$/.test(n))return 'agent';
    if(/^(todowrite|taskcreate|taskupdate|tasklist|taskget|update_plan)$/.test(n))return 'plan';
    if(/webfetch|websearch|browse|fetch_url/.test(n))return 'web';
    if(/^mcp[_._]/i.test(name||''))return 'mcp';
    return 'tool';
  }
  function resources(content, context={}) {
    const list=Array.isArray(content)?content:content&&typeof content==='object'?[content]:[];
    return list.flatMap((item,index)=>{
      if(!item||typeof item!=='object')return [];
      const type=item.type,source=item.source||(type==='image'&&item.data?{type:'base64',data:item.data,media_type:item.mimeType}:{}),embedded=item.resource||{};
      if(type==='image'||type==='document')return [{kind:type==='image'?'image':'file',name:item.title||item.name||(type==='image'?'图片':'附件'),mediaType:source.media_type||item.mimeType||'',source, ...context,index}];
      if(type==='resource_link'||type==='resource'||type==='file')return [{kind:'file',name:item.name||item.title||embedded.name||'文件',uri:item.uri||embedded.uri||item.path,mediaType:item.mimeType||embedded.mimeType,source:embedded.blob?{type:'base64',data:embedded.blob,media_type:embedded.mimeType}:embedded.text?{type:'text',data:embedded.text,media_type:embedded.mimeType}:null,...context,index}];
      return [];
    });
  }
  function result(value) {
    if(typeof value==='string')return {text:value,resources:[]};
    if(Array.isArray(value))return {text:text(value),resources:resources(value),raw:value};
    if(value&&typeof value==='object') {
      const body=value.content??value.output??value.stdout??value.text;
      return {text:typeof body==='string'?body:Array.isArray(body)?text(body):JSON.stringify(value,null,2),
        stderr:typeof value.stderr==='string'?value.stderr:'',exitCode:value.exitCode??value.exit_code,
        resources:resources(Array.isArray(body)?body:value),raw:value};
    }
    return {text:value==null?'':String(value),resources:[]};
  }
  // CloudCLI may serialize the entire content array into a string. Only
  // interpret image envelopes for read tools, never arbitrary command output.
  function readResult(value){
    let body=value;
    if(typeof body==='string'&&/^\s*[\[{]/.test(body)&&body.includes('"image"')){
      try{body=JSON.parse(body);}catch{return result(value);}
    }
    const parts=Array.isArray(body)?body:body?.type==='image'?[body]:body?.content;
    if(Array.isArray(parts)&&parts.some(p=>p?.type==='image')){
      return {text:text(parts),resources:resources(parts)};
    }
    return result(value);
  }
  function project(events, lastRun=null, metadata={}) {
    const blocks=[],tools=new Map(),users=new Map(),questions=new Map(),approvals=new Map(),tasks=new Map(),plans=new Map(),taskSteps=new Map(),runs=new Map(),resumed=new Map();
    const lastDelta=new Map(),permissions=new Map();
    const add=block=>{
      blocks.push(block);
      if(block.kind==='delta')lastDelta.set(block.run,block);
      if(block.kind==='permission'&&!permissions.has(block.id))permissions.set(block.id,block);
      return block;
    };
    const prose=(kind,value,item,extra={})=>{
      if(typeof value!=='string'||!value)return;
      const previous=blocks.at(-1);
      if(previous?.kind===kind&&previous.run===item.run&&!previous.replayed&&!extra.replayed)previous.text+=value;
      else add({kind,id:`${kind}-${item.run}-${item.seq}`,run:item.run,text:value,at:item.at,...extra});
    };
    const tool=(id,item,name)=>{
      if(!tools.has(id))tools.set(id,add({kind:'tool',id,run:item.run,name:name||'工具',category:category(name),input:{},status:'running',started:item.at,output:'',streams:{stdout:'',stderr:''},resources:[]}));
      return tools.get(id);
    };
    const plan=(run,values,origin)=>{
      if(!Array.isArray(values))return;
      const steps=values.filter(v=>v&&typeof v==='object').map((v,i)=>({id:String(v.id??i),text:String(v.content??v.step??v.subject??v.text??v.description??''),status:status(v.status||'pending')})).filter(v=>v.text);
      if(!steps.length)return;
      let block=plans.get(run);
      if(!block){block=add({kind:'plan',id:`plan-${run}`,run,steps:[]});plans.set(run,block);}
      block.steps=steps;block.origin=origin;
    };
    for(const item of events||[]) {
      if(item.kind==='activity'&&item.event?.kind==='compact'||item.kind==='history'&&item.role==='assistant'&&
         (item.isCompactSummary||item.is_compact_summary||compactText(text(item.content)))){
        add({kind:'compact',id:'compact-'+item.seq,run:item.run,at:item.at});
        continue;
      }
      if(item.kind==='notice')add({kind:'notice',id:`notice-${item.seq}`,run:item.run,text:item.text||'',sourceThread:item.sourceThread,at:item.at});
      if(item.kind==='intent') {
        const user=add({kind:'user',id:`user-${item.run}`,run:item.run,text:item.text||'',attachments:item.attachments||[],resources:[],at:item.at});users.set(item.run,user);
      }
      if(item.kind==='history') {
        const historyText=text(item.content),extra={messageIndex:item.messageIndex,replayed:true,proactive:!!item.proactive,at:item.at};
        if(item.role==='user'&&Array.isArray(item.content)&&item.content.some(v=>v.type==='tool_result')) {
          for(const reply of item.content.filter(v=>v.type==='tool_result')) {const q=questions.get(reply.tool_use_id);if(q){q.answered=true;q.answer=parseAnswer(reply.content);q.note=q.answer?.note||'';q.declined=reply.is_error===true||q.answer?.approved===false;}}
        } else if(item.role==='user')add({kind:'user',id:`history-user-${item.seq}`,run:item.run,text:historyText,resources:resources(item.content),attachments:item.attachments||[],...extra});
        else {
          if(historyText)add({kind:'delta',id:`history-assistant-${item.seq}`,run:item.run,text:historyText,final:true,...extra});
          for(const call of Array.isArray(item.content)?item.content:[])if(call.type==='tool_use') {const q=add({kind:'question',id:call.id,run:item.run,name:call.name,input:call.input||{},answered:true,replayed:true});questions.set(call.id,q);}
        }
      }
      if(item.kind==='user') {
        let interaction=false;
        for(const reply of Array.isArray(item.content)?item.content:[])if(reply.type==='tool_result') {
          interaction=true;const q=questions.get(reply.tool_use_id);
          if(q){q.answered=true;q.answer=parseAnswer(reply.content);q.note=item.answer?.note||'';q.declined=reply.is_error===true||q.answer?.approved===false;q.resumedRun=item.run;resumed.set(item.run,q.run);runs.set(q.run,{status:'running'});}
        }
        if(!interaction) {
          const value={text:text(item.content),resources:resources(item.content),attachments:item.attachments||[],messageIndex:item.messageIndex};
          const user=users.get(item.run);
          if(user)Object.assign(user,value);else users.set(item.run,add({kind:'user',id:`user-${item.run}`,run:item.run,at:item.at,...value}));
        }
      }
      if(item.kind==='running')runs.set(item.run,{status:'running'});
      if(item.kind==='delta'||item.kind==='thinking')prose(item.kind,item.text,item);
      if(item.kind==='activity') {
        const e=item.event||{},kind=e.kind,id=e.toolId||e.tool_use_id;
        if(kind==='approval_context') {approvals.set(e.cardId,e);const q=questions.get(e.cardId);if(q){q.approval=e;if(e.plan)q.input.plan=e.plan;}}
        if(kind==='tool_use'&&typeof id==='string') {
          const t=tool(id,item,e.toolName);Object.assign(t,{input:e.toolInput||{},inputRef:e.inputRef,parent:e.parentToolUseId,target:e.target||e.executionTarget,cwd:e.cwd||e.toolInput?.cwd});
          if(t.name==='TodoWrite'||t.name==='update_plan')plan(item.run,t.input.todos||t.input.plan,t.id);
          if(t.name==='TaskUpdate'&&t.input.taskId) {const taskId=String(t.input.taskId),step=taskSteps.get(taskId)||{id:taskId,text:t.input.subject||`任务 #${taskId}`,status:'pending'};Object.assign(step,{status:status(t.input.status||step.status),...(t.input.subject?{text:t.input.subject}:{})});taskSteps.set(taskId,step);plan(item.run,[...taskSteps.values()],t.id);}
        }
        if(kind==='tool_result'&&typeof id==='string') {
          const t=tool(id,item,e.toolName),raw=e.content??e.toolResult??e.output;
          const output=t.category==='read'?readResult(raw):result(raw);
          if(t.category==='read'){
            const file=e.toolUseResult?.file;
            const imageFile=typeof file?.type==='string'&&file.type.startsWith('image/');
            const hasImage=output.resources.some(r=>r.kind==='image');
            if(!hasImage&&!e.contentRef&&imageFile&&typeof file.base64==='string'&&!file.base64.includes('…')){
              output.resources.push({kind:'image',source:{type:'base64',media_type:file.type,data:file.base64}});
            }
            t.imageOutput=!!e.contentRef?.id&&(imageFile||hasImage||
              /\.(png|jpe?g|gif|webp|bmp|ico)$/i.test(t.input?.file_path||t.input?.path||'')||
              typeof raw==='string'&&(/^\s*\[\s*\{\s*"type"\s*:\s*"image"/.test(raw)||raw.startsWith('此工具返回了图片或文件')));
            if(t.imageOutput&&typeof raw==='string'&&raw.includes('"base64"'))output.text='';
          }
          Object.assign(t,{output:output.text,resources:output.resources,stderr:output.stderr||t.streams.stderr,exitCode:e.exitCode??output.exitCode,outputRef:e.contentRef,previewTruncated:e.previewTruncated,fullOutputUnavailable:e.fullOutputUnavailable,ended:item.at});
          t.status=e.isError||e.is_error||e.toolResult?.isError||e.toolResult?.is_error||Number.isFinite(t.exitCode)&&t.exitCode!==0?'failed':'completed';
          if(t.name==='TaskCreate') {
            const taskId=e.taskId||output.raw?.taskId||output.raw?.id||output.text.match(/Task\s*#(\d+)/i)?.[1];
            if(taskId){taskSteps.set(String(taskId),{id:String(taskId),text:t.input.subject||t.input.description||'任务',status:'pending'});plan(item.run,[...taskSteps.values()],t.id);}
          }
        }
        if(['tool_output','tool_output_delta','tool_update','tool_progress'].includes(kind)&&typeof id==='string') {
          const t=tool(id,item,e.toolName),value=e.delta??e.text??e.content;
          if(typeof value==='string') {const channel=e.stream==='stderr'?'stderr':'stdout';t.streams[channel]=(t.streams[channel]+value).slice(-250000);t.output=(t.streams.stdout+t.streams.stderr);t.previewTruncated||=t.output.length>=250000;}
          if(e.elapsedSeconds!=null)t.elapsedSeconds=e.elapsedSeconds;
        }
        if(['plan','plan_update'].includes(kind))plan(item.run,e.plan||e.steps,id);
        if(kind==='permission_request')add({kind:'permission',id:e.requestId||`permission-${item.seq}`,run:item.run,name:e.toolName||'操作确认',input:e.input||{},reason:e.reason||e.description||'',options:Array.isArray(e.options)?e.options:[],status:'waiting'});
        if(kind==='permission_resolved'||kind==='permission_cancelled') {const p=permissions.get(e.requestId);if(p){p.status=kind==='permission_resolved'?'completed':'canceled';p.decision=e.decision;p.ended=item.at;}}
        if(['task_started','task_status','task_notification','task_progress'].includes(kind)) {
          const key=String(e.taskId||e.toolId||item.seq);let t=tasks.get(key);
          if(!t){t=add({kind:'task',id:`task-${key}`,taskId:key,run:item.run,started:item.at});tasks.set(key,t);}
          Object.assign(t,{name:e.description||e.title||t.name||'后台任务',status:status(e.status||e.event||(kind==='task_started'?'running':t.status)),output:e.content||e.output||t.output,outputRef:e.contentRef||t.outputRef,fullOutputUnavailable:e.fullOutputUnavailable||t.fullOutputUnavailable,taskType:e.taskType||t.taskType,toolUseId:e.toolUseId||t.toolUseId,parent:e.parentToolUseId||e.toolUseId||t.parent,sessionId:e.sessionId||t.sessionId});
          if(!['running','pending','queued'].includes(t.status)){t.ended=item.at;t.control=null;}
        }
        if(kind==='task_control'){const t=tasks.get(String(e.taskId));if(t&&['running','pending','queued','unknown'].includes(t.status))t.control=e.status;}
        if(kind==='history_truncated'||kind==='status'&&e.text!=='token_budget') {
          const value=e.summary||e.text||e.content||e.status;
          if(value||kind==='history_truncated')add({kind:'notice',id:`notice-${item.seq}`,run:item.run,at:item.at,text:typeof value==='string'?value:JSON.stringify(value||''),title:kind==='history_truncated'?'执行端调整了上下文':'执行状态'});
        }
        if(kind==='file_change')add({kind:'changes',id:`changes-${item.seq}`,run:item.run,changes:e.changes||e.files||[],at:item.at});
        if(kind==='artifact')add({kind:'resources',id:`resources-${item.seq}`,run:item.run,resources:resources(e.items||e.content||e),at:item.at});
        if(kind==='citation')add({kind:'citation',id:`citation-${item.seq}`,run:item.run,title:e.title||e.url||e.path,url:e.url,path:e.path,line:e.line,at:item.at});
      }
      if(item.kind==='completed') {
        const runStatus=item.status||'completed';runs.set(item.run,{status:runStatus});if(resumed.has(item.run))runs.set(resumed.get(item.run),{status:runStatus});
        if(!lastDelta.has(item.run))prose('delta',text(item.response?.content),item);
        const replyResources=resources(item.response?.content);if(replyResources.length)add({kind:'resources',id:`resources-${item.seq}`,run:item.run,resources:replyResources});
        for(const call of item.response?.content||[])if(call.type==='tool_use') {
          const approval=approvals.get(call.id),q={kind:'question',id:call.id,name:call.name,input:{...call.input,...(approval?.plan?{plan:approval.plan}:{})},approval,run:item.run,at:item.at};
          questions.set(call.id,add(q));
        }
        if(runStatus==='completed'){const answer=lastDelta.get(item.run);if(answer)answer.final=true;}
      }
      if(item.kind==='failed') {
        const runStatus=item.canceled?'canceled':'failed';runs.set(item.run,{status:runStatus});if(resumed.has(item.run))runs.set(resumed.get(item.run),{status:runStatus});
        add({kind:'error',id:`error-${item.seq}`,run:item.run,text:item.message||'任务未确认完成',canceled:item.canceled,at:item.at});
      }
    }
    if(lastRun?.id)runs.set(lastRun.id,{status:lastRun.status});
    for(const block of blocks) {
      const run=runs.get(block.run),meta=metadata[block.run]||{};block.meta=meta;
      if(resumed.has(block.run)){
        let origin=block.run;const seen=new Set();
        while(resumed.has(origin)&&!seen.has(origin)){seen.add(origin);origin=resumed.get(origin);}
        if(origin!==block.run)block.originRun=origin;
      }
      if(block.kind==='user'&&Number.isInteger(meta.beforeCount))block.messageIndex=meta.beforeCount;
      if(block.kind==='delta'&&block.final&&Number.isInteger(meta.afterCount))block.messageIndex=meta.afterCount-1;
      if((block.kind==='tool'||block.kind==='task'&&!block.sessionId&&!meta.nativeSession)&&['running','pending','queued'].includes(block.status)&&run&&!['running','waiting','queued'].includes(run.status))block.status=run.status==='completed'?'unknown':run.status;
      if(block.kind==='question'&&!block.answered&&run&&['failed','canceled','interrupted'].includes(run.status)){block.closed=true;block.closedReason=run.status;}
    }
    for(const q of blocks.filter(b=>b.kind==='question'&&b.approval&&!b.answered&&!b.closed)){
      const t=blocks.findLast(b=>b.kind==='tool'&&b.run===q.run&&b.name===q.approval.toolName&&JSON.stringify(b.input)===JSON.stringify(q.approval.input));
      if(t?.status==='running')t.status='waiting';
    }
    // Also cover older streamed replies split across multiple deltas. Never
    // classify user quotes or tool results by their contents.
    const visible=[];
    for(const block of blocks){
      const item=block.kind==='delta'&&compactText(block.text)
        ?{kind:'compact',id:block.id,run:block.run,at:block.at}:block;
      const previous=visible.at(-1);
      if(item.kind==='compact'&&previous?.kind==='compact'&&item.run===previous.run)continue;
      visible.push(item);
    }
    return visible;
  }
  function parseAnswer(content) {try{return typeof content==='string'?JSON.parse(content):content;}catch{return {text:String(content||'')};}}
  function group(blocks) {
    const output=[],agents=new Map(),parents=new Set();
    for(const block of blocks)if(block.parent)parents.add(block.parent);
    for(const block of blocks) {
      if(block.kind==='tool'&&(block.category==='agent'||parents.has(block.id))){const agent={...block,children:[]};agents.set(block.id,agent);if(block.parent&&agents.has(block.parent)&&block.parent!==block.id)agents.get(block.parent).children.push(agent);else output.push(agent);continue;}
      if(block.parent&&agents.has(block.parent)){agents.get(block.parent).children.push(block);continue;}
      const last=output.at(-1);
      if(block.kind==='tool') {
        if(last?.kind==='toolgroup'&&last.run===block.run&&last.parent===block.parent)last.tools.push(block);
        else output.push({kind:'toolgroup',id:`group-${block.id}`,run:block.run,parent:block.parent,tools:[block]});
      } else output.push(block);
    }
    return output;
  }
  function toolSummary(tools) {
    const categories=new Map();
    for(const tool of tools){const key=tool.category||'tool';if(!categories.has(key))categories.set(key,[]);categories.get(key).push(tool);}
    const verbs={command:['运行','条命令'],read:['读取','次'],search:['搜索','次'],edit:['编辑','次'],web:['查询','次网页'],mcp:['调用','次外部工具'],plan:['更新','次计划'],tool:['调用','次工具']};
    const parts=[...categories].map(([category,items])=>{
      const [verb,unit]=verbs[category]||verbs.tool,done=items.every(t=>t.status==='completed'),prefix=verb+(done?'了':'');
      if(['read','edit'].includes(category)){
        const paths=items.map(t=>t.input?.file_path||t.input?.path||t.input?.notebook_path);
        if(paths.every(p=>typeof p==='string'&&p.trim())){
          const unique=[...new Set(paths.map(p=>p.replace(/\\/g,'/')))];
          return `${prefix} ${unique.length===1?unique[0].split('/').at(-1):unique.length+' 个文件'}`;
        }
      }
      return `${prefix} ${items.length} ${unit}`;
    });
    const issues=new Map();
    for(const tool of tools){const label={failed:'失败',blocked:'被阻止',denied:'被拒绝',canceled:'已取消',interrupted:'已中断',waiting:'待确认',unknown:'结果未确认',not_running:'结果未确认'}[tool.status];if(label)issues.set(label,(issues.get(label)||0)+1);}
    return parts.join('、')+(issues.size?'（'+[...issues].map(([label,count])=>`${count} 项${label}`).join('、')+'）':'');
  }
  window.PokeCodeOutputModel={project,group,toolSummary,result,readResult,resources,category,text,status};
})();
