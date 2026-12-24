(() => {
  'use strict';
  const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const names={'':'默认确认','default':'原生默认','true':'开启','false':'关闭','request-review':'按需确认','proceed-in-sandbox':'沙箱内自动执行','always-proceed':'始终执行','strict':'严格确认','accept-edits':'自动编辑','auto':'自动模式','plan':'计划模式','asks-for-review':'等待审核','agent-decides':'由执行器决定','queue':'排队','send-immediately':'立即发送'};
  const label=value=>names[value]??value;
  const templates={
    memory:['AGENTS.md','# Project instructions\n\n'],
    rules:['rules/project-rule.md','---\ntrigger: always_on\n---\n\n'],
    skills:['skills/new-skill/SKILL.md','---\nname: new-skill\ndescription: Describe when this skill should be used.\n---\n\n'],
    agents:['agents/new-agent.md','---\nname: new-agent\ndescription: Describe the specialist task.\n---\n\n'],
    workflows:['workflows/new-workflow.md','# Workflow\n\n'],
    hooks:['hooks.json','{\n  "hooks": {}\n}\n'],mcp:['mcp_config.json','{\n  "mcpServers": {}\n}\n']
  };
  const settingsMarkup=()=>`<h2>Antigravity</h2>${[
    ['settings','执行与原生设置','工具审批、沙箱、模型与全部原生设置','管理设置'],
    ['customizations','记忆与自定义能力','全局和项目的规则、Skills、Agents、工作流及 Hooks','管理自定义'],
    ['mcp','MCP 服务器','查看、新增、启停或编辑原生 MCP 配置','管理 MCP'],
    ['plugins','插件','查看、安装、启停、校验或卸载原生插件','管理插件'],
    ['sessions','原生会话','查看云端已有对话，导入后在这里继续','查看会话'],
    ['account','Google 账号','在应用内取得授权链接并提交授权码；浏览器授权在云端完成','登录与账号'],
    ['maintenance','版本与维护','CLI 版本、更新、会话磁盘整理及远程控制','打开维护'],
    ['support','功能与命令','查看原生功能在客户端的位置和可用范围','查看功能']
  ].map(([key,title,note,button])=>`<div class="wb-settings-row"><div><strong>${title}</strong><small>${note}</small></div><button class="wb-action" data-settings="agy-${key}">${button}</button></div>`).join('')}`;

  function create(ctx){
    const {getState,request,showModal,closeModal,modal,notify,refresh,openThread}=ctx;
    const state=()=>getState();
    const scope=()=>{const s=state(),p=s.thread||s.location||{};return{thread:s.thread?.id,projectId:p.projectId,scope:'project'};};
    const ask=(op,args={})=>request('action',{action:'executor-manage',op,...args});
    const current=()=>{const s=state();return JSON.stringify([s.contextEpoch,s.connection.serverId]);};
    const panel=(title,content,buttons='')=>{showModal(`<section class="agy-panel"><header class="agy-heading"><div><h2>${escape(title)}</h2><p>${escape(state().connection.serverName||'当前服务器')} · Antigravity</p></div><button class="wb-icon" data-dismiss aria-label="关闭">×</button></header><div class="agy-content">${content}</div><footer class="agy-footer">${buttons||'<button class="wb-action" data-dismiss>关闭</button>'}</footer></section>`);return modal.querySelector('.agy-panel');};
    const fail=error=>notify(error.message||String(error));
    function settingsControl(field,value){
      const inherited=value===undefined,key=escape(field.key),type=field.type;
      if(type==='unsupported')return '<p class="agy-field-info">当前原生版本不从 settings.json 读取此项。</p>';
      if(field.key==='permissions')return `<div class="agy-rules" role="group" aria-label="原生工具权限规则"><input type="hidden" data-agy-field="permissions" value="${escape(inherited?'__inherit__':JSON.stringify(value))}"><div class="agy-rule-lists">${[['allow','允许'],['ask','每次询问'],['deny','拒绝']].map(([kind,name])=>`<div><strong>${name}</strong><textarea data-rule-list="${kind}" rows="3" aria-label="${name}规则" placeholder="每行一条规则">${escape((value?.[kind]||[]).join('\n'))}</textarea></div>`).join('')}</div><div class="agy-rule-builder"><select data-rule-destination aria-label="规则策略"><option value="allow">允许</option><option value="ask">询问</option><option value="deny">拒绝</option></select><select data-rule-action aria-label="规则动作">${[['command','运行命令'],['read_file','读取文件'],['write_file','修改文件'],['read_url','访问域名'],['execute_url','浏览器操作'],['mcp','MCP 工具'],['unsandboxed','沙箱外命令（企业）']].map(([key,name])=>`<option value="${key}">${name}</option>`).join('')}</select><input data-rule-target aria-label="规则目标" placeholder="命令、云端路径、域名或 *"><button class="wb-action" type="button" data-rule-add>添加规则</button></div><p>例如 command(git)、read_file(/path)、mcp(server/*)。冲突时拒绝优先，其次询问；路径指云端执行器所在文件系统。</p></div>`;
      if(type==='enum'||type==='boolean'){
        const values=type==='boolean'?[true,false]:field.options;
        return `<select data-agy-field="${key}"><option value="__inherit__" ${inherited?'selected':''}>使用原生默认值</option>${!inherited&&!values.includes(value)?`<option selected disabled value="${escape(JSON.stringify(value))}">${escape(value)}（当前不可用）</option>`:''}${values.map(v=>`<option value="${escape(JSON.stringify(v))}" ${!inherited&&value===v?'selected':''}>${escape(label(String(v)))}</option>`).join('')}</select>`;
      }
      if(type==='object'||type==='strings')return `<textarea data-agy-field="${key}" rows="4" spellcheck="false" placeholder="${type==='object'?'留空使用原生默认值':'每行一项，留空使用原生默认值'}">${escape(inherited?'':type==='strings'?value.join('\n'):JSON.stringify(value,null,2))}</textarea>`;
      return `<input data-agy-field="${key}" type="${type==='integer'?'number':'text'}" value="${escape(inherited?'':value)}" ${type==='integer'?'min="0" max="1000000"':''} placeholder="使用原生默认值">`;
    }
    async function settings(initialGroup='execution'){
      const owner=current(),host=panel('Antigravity 设置','<p class="agy-empty" role="status">正在读取原生设置…</p>');
      try{
        const data=await ask('settings-read');if(current()!==owner||!host.isConnected)return;
        host.querySelector('.agy-empty').outerHTML=`<p class="agy-note">保存到当前服务器；执行设置用于后续任务。未修改的字段和扩展配置会保留。</p><div class="agy-toolbar"><input type="search" data-agy-search aria-label="搜索原生设置" placeholder="搜索设置名称或原生键"><button class="wb-action" data-agy-raw>高级 JSON</button></div><div class="agy-settings-layout"><nav class="agy-nav" aria-label="Antigravity 设置分类">${Object.entries(data.groups).map(([key,name])=>`<button type="button" data-agy-group="${escape(key)}" class="${key===initialGroup?'selected':''}">${escape(name)}</button>`).join('')}<button data-agy-group="launch">启动选项</button></nav><form class="agy-settings-fields">${data.fields.map(f=>`<label class="agy-field" data-field-group="${escape(f.group)}" data-search="${escape(f.label+' '+f.key)}"><span><strong>${escape(f.label)}</strong><small>${escape(f.key)}</small></span><p>${escape(f.description)}</p>${settingsControl(f,data.settings[f.key])}</label>`).join('')}<div class="agy-launch" data-field-group="launch"><p class="agy-note">仅用于本应用启动的 AGY；附加目录为云端目录，本机项目仍通过已授权的本机通道访问。</p><label class="agy-field"><strong>指定自定义代理</strong><input data-launch-agent value="${escape(data.launchOptions.agent||'')}" placeholder="原生代理名称，留空使用默认"><button class="wb-action" type="button" data-list-agents>查看可用代理</button></label><label class="agy-field"><strong>附加云端目录</strong><textarea data-launch-dirs rows="4" placeholder="每行一个已有的云端绝对目录">${escape((data.launchOptions.additionalDirectories||[]).join('\n'))}</textarea></label>${[['sandbox','本应用强制请求原生终端沙箱',false],['includeDefaultCustomizations','加载官方默认自定义能力',true],['processPerSession','使用原生隔离工作进程',false]].map(([key,name,def])=>`<label class="agy-check"><input type="checkbox" data-launch="${key}" ${(data.launchOptions[key]??def)?'checked':''}><span>${name}</span></label>`).join('')}</div></form></div><p class="agy-save-status" role="status"></p>`;
        host.querySelector('.agy-footer').innerHTML='<button class="wb-action" data-dismiss>取消</button><button class="wb-action primary" data-agy-save>保存设置</button>';
        let selected=initialGroup;
        const filter=()=>{const term=host.querySelector('[data-agy-search]').value.trim().toLowerCase();for(const node of host.querySelectorAll('[data-field-group]'))node.hidden=term?!String(node.dataset.search||node.textContent).toLowerCase().includes(term):node.dataset.fieldGroup!==selected;for(const button of host.querySelectorAll('[data-agy-group]'))button.classList.toggle('selected',!term&&button.dataset.agyGroup===selected);};
        const launch=host.querySelector('.agy-launch');launch.insertAdjacentHTML('afterbegin',`<label class="agy-field"><strong>自动压缩阈值</strong><p>由原生执行器自动整理上下文，留空遵循原生默认值。</p><input data-launch-compact value="${escape(data.launchOptions.autoCompact||'')}" placeholder="例如 800K、0.5M 或 80%" ${data.features.autoCompact?'':'disabled'}></label>`);
        host.querySelector('form').onsubmit=event=>event.preventDefault();
        host.querySelector('[data-agy-search]').oninput=filter;
        for(const button of host.querySelectorAll('[data-agy-group]'))button.onclick=()=>{selected=button.dataset.agyGroup;host.querySelector('[data-agy-search]').value='';filter();};filter();
        host.querySelector('[data-agy-raw]').onclick=()=>ctx.rawConfig();
        host.querySelector('[data-list-agents]').onclick=()=>void job('可用原生代理','agents');
        const dirty=new Set();for(const control of host.querySelectorAll('[data-agy-field]'))control.oninput=()=>dirty.add(control.dataset.agyField);
        const rules=host.querySelector('.agy-rules');
        if(rules){const syncRules=()=>{const value={};for(const input of rules.querySelectorAll('[data-rule-list]'))value[input.dataset.ruleList]=input.value.split('\n').map(s=>s.trim()).filter(Boolean);const input=rules.querySelector('[data-agy-field]');input.value=JSON.stringify(value);input.dispatchEvent(new Event('input',{bubbles:true}));};for(const input of rules.querySelectorAll('[data-rule-list]'))input.oninput=syncRules;rules.querySelector('[data-rule-add]').onclick=()=>{const target=rules.querySelector('[data-rule-target]').value.trim();if(!target||/[\r\n\0]/.test(target))return notify('请填写单行规则目标。');const destination=rules.querySelector('[data-rule-destination]').value,action=rules.querySelector('[data-rule-action]').value,input=rules.querySelector(`[data-rule-list="${destination}"]`),rule=action+'('+target+')';const values=input.value.split('\n').map(s=>s.trim()).filter(Boolean);if(!values.includes(rule))values.push(rule);input.value=values.join('\n');rules.querySelector('[data-rule-target]').value='';syncRules();};}
        let launchDirty=false;for(const control of host.querySelectorAll('[data-launch],[data-launch-agent],[data-launch-dirs],[data-launch-compact]'))control.oninput=()=>launchDirty=true;
        host.querySelector('[data-agy-save]').onclick=async event=>{
          if(current()!==owner)return fail(new Error('服务器已变化，请重新打开设置。'));
          const button=event.currentTarget,status=host.querySelector('.agy-save-status');button.disabled=true;
          try{
            const patch={},unset=[];
            for(const key of dirty){const f=data.fields.find(f=>f.key===key),control=[...host.querySelectorAll('[data-agy-field]')].find(c=>c.dataset.agyField===key),text=control.value;if(text==='__inherit__'||text===''){unset.push(key);continue;}patch[key]=f.type==='enum'||f.type==='boolean'||f.type==='object'?JSON.parse(text):f.type==='integer'?Number(text):f.type==='strings'?text.split('\n').map(s=>s.trim()).filter(Boolean):text;}
            if(dirty.size){const result=await ask('settings-patch',{version:data.version,patch,unset});data.version=result.version;dirty.clear();}
            if(launchDirty){const options={agent:host.querySelector('[data-launch-agent]').value.trim(),additionalDirectories:host.querySelector('[data-launch-dirs]').value.split('\n').map(v=>v.trim()).filter(Boolean),autoCompact:host.querySelector('[data-launch-compact]').value.trim()};for(const input of host.querySelectorAll('[data-launch]'))options[input.dataset.launch]=input.checked;const result=await ask('launch-write',{version:data.launchVersion,options});data.launchVersion=result.version;launchDirty=false;}
            if(current()===owner&&host.isConnected){status.textContent='已保存。后续任务使用新的原生设置。';notify('AGY 设置已保存。');void refresh().catch(fail);}
          }catch(error){if(host.isConnected)status.textContent=error.message;}finally{if(host.isConnected)button.disabled=false;}
        };
      }catch(error){if(host.isConnected)host.querySelector('.agy-empty').textContent=error.message;}
    }
    async function editFile(which,path,seed){
      const owner=current(),params=which==='project'?scope():{scope:'global'};
      const host=panel(path,'<p class="agy-note" data-file-note>正在读取…</p><textarea class="agy-file-editor" aria-label="原生自定义文件内容" spellcheck="false" disabled></textarea><p class="agy-save-status" role="status"></p>','<button class="wb-action" data-dismiss>取消</button><button class="wb-action" data-file-toggle hidden>停用</button><button class="wb-action primary" data-file-save disabled>保存</button>');
      const input=host.querySelector('textarea'),save=host.querySelector('[data-file-save]');let version;
      try{
        const data=await ask('file-read',{...params,path});if(current()!==owner||!host.isConnected)return;
        version=data.version;input.value=data.exists?data.text:seed||(path.endsWith('hooks.json')?templates.hooks[1]:path.endsWith('mcp_config.json')?templates.mcp[1]:path.endsWith('.json')?'{}\n':'');input.disabled=save.disabled=false;host.querySelector('[data-file-note]').textContent=data.fullPath||data.path;
        const toggle=host.querySelector('[data-file-toggle]');toggle.hidden=!data.exists||!path.match(/\.md(?:\.disabled)?$/);toggle.textContent=path.endsWith('.disabled')?'启用':'停用';
        toggle.onclick=async()=>{if(current()!==owner)return;toggle.disabled=true;try{await ask('file-toggle',{...params,path,version});await files(which);}catch(error){fail(error);toggle.disabled=false;}};
      }catch(error){host.querySelector('.agy-save-status').textContent=error.message;}
      save.onclick=async()=>{if(current()!==owner)return fail(new Error('服务器或项目已变化，请重新打开文件。'));save.disabled=true;try{const result=await ask('file-write',{...params,path,version,text:input.value});version=result.version;if(host.isConnected){host.querySelector('.agy-save-status').textContent='已保存。';notify('原生自定义文件已保存。');}}catch(error){if(host.isConnected)host.querySelector('.agy-save-status').textContent=error.message;}finally{if(host.isConnected)save.disabled=false;}};
    }
    function newFile(which,kind='rules'){
      const [name,text]=templates[kind]||templates.rules,prefix=kind==='memory'?'':which==='global'?'config/':'.agents/';
      const host=panel('新建自定义文件',`<label class="agy-field"><strong>类型</strong><select data-file-kind>${Object.keys(templates).map(key=>`<option value="${key}" ${key===kind?'selected':''}>${{memory:'记忆',rules:'规则',skills:'Skill',agents:'Agent',workflows:'工作流',hooks:'Hooks',mcp:'MCP'}[key]}</option>`).join('')}</select></label><label class="agy-field"><strong>相对路径</strong><input data-new-file value="${escape(prefix+name)}"></label><p class="agy-note">${which==='global'?'当前服务器全部项目共用':'仅当前项目使用'}。文件将保存在原生自定义目录中。</p>`,'<button class="wb-action" data-dismiss>取消</button><button class="wb-action primary" data-new-create>继续编辑</button>');
      host.querySelector('[data-file-kind]').onchange=event=>{const key=event.target.value;host.querySelector('[data-new-file]').value=(key==='memory'?'':which==='global'?'config/':'.agents/')+templates[key][0];};
      host.querySelector('[data-new-create]').onclick=()=>{const key=host.querySelector('[data-file-kind]').value;void editFile(which,host.querySelector('[data-new-file]').value.trim(),templates[key][1]);};
    }
    async function files(which='global',kind=''){
      const owner=current(),params=which==='project'?scope():{scope:'global'},host=panel('记忆与自定义能力',`<div class="agy-toolbar"><select data-file-scope aria-label="自定义范围"><option value="global" ${which==='global'?'selected':''}>全局</option><option value="project" ${which==='project'?'selected':''}>当前项目</option></select><input data-file-search type="search" placeholder="搜索规则、Skills、Agents…" value="${escape(kind)}"><button class="wb-action" data-new-file>新建</button></div><p class="agy-note">原生会合并加载找到的记忆与规则；多个全局文件的内容会累积。</p><div class="agy-file-list"><p class="agy-empty">正在读取…</p></div>`);
      if(which==='project'&&(state().thread||state().location)?.target==='local')host.querySelector('.agy-note').textContent='本机项目文件在本机保存；AGY 的自动加载及 MCP/Hooks 执行以云端全局配置为准。';
      host.querySelector('[data-file-scope]').onchange=event=>void files(event.target.value);
      host.querySelector('[data-new-file]').onclick=()=>newFile(which,kind in templates?kind:'rules');
      try{
        const data=await ask('files-list',params);if(current()!==owner||!host.isConnected)return;
        const list=host.querySelector('.agy-file-list');list.innerHTML=data.files.map(file=>`<button class="agy-file-row" data-path="${escape(file.path)}"><span><strong>${escape(file.path)}</strong><small>${file.disabled?'已停用':file.exists?'已存在':'尚未创建'}</small></span><span aria-hidden="true">›</span></button>`).join('')||'<p class="agy-empty">还没有自定义文件，可以新建。</p>';
        const filter=()=>{const q=host.querySelector('[data-file-search]').value.toLowerCase();for(const row of list.querySelectorAll('[data-path]'))row.hidden=!row.dataset.path.toLowerCase().includes(q);};host.querySelector('[data-file-search]').oninput=filter;filter();
        for(const button of list.querySelectorAll('[data-path]'))button.onclick=()=>void editFile(which,button.dataset.path);
      }catch(error){if(host.isConnected)host.querySelector('.agy-file-list').textContent=error.message;}
    }
    async function job(title,command,args={}){
      const owner=current(),host=panel(title,'<p class="agy-job-state" role="status">正在执行原生操作…</p><pre class="agy-job-output"></pre>','<button class="wb-action" data-job-cancel>停止操作</button><button class="wb-action" data-dismiss>关闭</button>');
      host.querySelector('[data-job-cancel]').onclick=async()=>{try{await ask('job-cancel');}catch(error){fail(error);}};
      try{
        let value=await ask('command',{command,...args});
        while(current()===owner&&host.isConnected){
          host.querySelector('.agy-job-output').textContent=value.output||'';
          host.querySelector('.agy-job-state').textContent=value.state==='running'?'正在执行原生操作…':value.state==='completed'?'已完成':value.state==='canceled'?'已停止':'操作未完成';
          host.querySelector('[data-job-cancel]').hidden=value.state!=='running';
          if(value.state!=='running')return value;
          await new Promise(resolve=>setTimeout(resolve,650));value=await ask('job-status');
        }
      }catch(error){if(host.isConnected){host.querySelector('.agy-job-state').textContent=error.message;host.querySelector('[data-job-cancel]').hidden=true;}}
    }
    function commandForm(kind){
      const plugin=kind==='plugin',host=panel(plugin?'插件管理':'MCP 管理',`<div class="agy-toolbar"><button class="wb-action" data-native-list>查看已安装${plugin?'插件':'MCP'}</button>${plugin?'':'<button class="wb-action" data-mcp-config>编辑 MCP 配置</button>'}</div><label class="agy-field"><strong>${plugin?'插件名称或安装来源':'MCP 名称'}</strong><input data-native-target placeholder="${plugin?'插件名、已下载目录或官方支持的来源':'已配置的 MCP 名称'}"></label><div class="agy-command-grid">${(plugin?[['install','安装'],['enable','启用'],['disable','停用'],['validate','校验'],['uninstall','卸载']]:[['enable','启用'],['disable','停用'],['remove','移除']]).map(([command,name])=>`<button class="wb-action" data-command="${kind+'-'+command}">${name}</button>`).join('')}${plugin?'':'<button class="wb-action" data-mcp-add>新增 MCP</button>'}</div><p class="agy-note">使用当前服务器官方 CLI 管理，执行期间不会结束正在进行的聊天任务。</p>`);
      host.querySelector('[data-native-list]').onclick=()=>void job(plugin?'已安装插件':'MCP 服务器',kind+'-list');
      for(const button of host.querySelectorAll('[data-command]'))button.onclick=()=>{const target=host.querySelector('[data-native-target]').value.trim();if(!target)return notify('请先填写名称或来源。');if(/uninstall|remove/.test(button.dataset.command))return confirm('确认移除 '+target+'？','此操作只移除所选原生扩展配置。',()=>job(button.textContent,button.dataset.command,{target}));void job(button.textContent,button.dataset.command,{target});};
      if(!plugin){host.querySelector('[data-mcp-config]').onclick=()=>void editFile('global','config/mcp_config.json',templates.mcp[1]);host.querySelector('[data-mcp-add]').onclick=mcpAdd;}
    }
    function mcpAdd(){
      const host=panel('新增 MCP',`<div class="agy-fields"><label class="agy-field"><strong>名称</strong><input name="name" required></label><label class="agy-field"><strong>连接类型</strong><select name="transport"><option value="stdio">标准输入输出</option><option value="http">HTTP</option></select></label><label class="agy-field agy-full"><strong>命令或服务地址</strong><input name="target" placeholder="可执行命令或 HTTP 地址"></label>${[['args','命令参数 JSON 数组','[]'],['env','环境变量 JSON 对象','{}'],['headers','HTTP 请求头 JSON 对象','{}']].map(([name,title,value])=>`<label class="agy-field agy-full"><strong>${title}</strong><textarea name="${name}" rows="3" spellcheck="false">${value}</textarea></label>`).join('')}</div>`,'<button class="wb-action" data-dismiss>取消</button><button class="wb-action primary" data-mcp-save>添加</button>');
      host.querySelector('[data-mcp-save]').onclick=()=>{try{const value=name=>host.querySelector(`[name="${name}"]`).value;void job('新增 MCP','mcp-add',{name:value('name'),transport:value('transport'),target:value('target'),args:JSON.parse(value('args')),env:JSON.parse(value('env')),headers:JSON.parse(value('headers'))});}catch(error){fail(error);}};
    }
    function confirm(title,note,action){const host=panel(title,`<p class="agy-note">${escape(note)}</p>`,'<button class="wb-action" data-dismiss>取消</button><button class="wb-action primary" data-confirm>继续</button>');host.querySelector('[data-confirm]').onclick=()=>void action();}
    async function account(){
      const owner=current(),host=panel('Google 账号与登录','<p class="agy-note">授权在云端浏览器完成；这里可以复制链接并提交返回的授权码，不会在本机浏览器打开登录。</p><p class="agy-job-state" role="status">尚未开始登录</p><div class="agy-command-grid"><button class="wb-action primary" data-login-start>登录 / 更换账号</button><button class="wb-action" data-login-desktop>打开服务器页面</button><button class="wb-action" data-login-check>检查模型</button></div><div class="agy-login-link" hidden><label class="agy-field"><strong>云端浏览器授权链接</strong><textarea readonly rows="3" aria-label="Google 授权链接"></textarea></label><button class="wb-action" data-login-copy>复制链接</button></div><div class="agy-login-code" hidden><label class="agy-field"><strong>授权码</strong><input type="password" autocomplete="off" aria-label="Google 授权码"></label><button class="wb-action primary" data-login-submit>提交授权码</button></div>','<button class="wb-action" data-login-cancel>取消登录</button><button class="wb-action" data-dismiss>关闭</button>');
      const update=value=>{host.querySelector('.agy-job-state').textContent=value.output||({idle:'尚未开始登录',running:'等待云端浏览器授权…',completed:'登录已完成',failed:'登录尚未完成',canceled:'已取消登录'}[value.state]||value.state);host.querySelector('[data-login-start]').disabled=value.state==='running';host.querySelector('.agy-login-link').hidden=!value.url;if(value.url)host.querySelector('.agy-login-link textarea').value=value.url;host.querySelector('.agy-login-code').hidden=!value.needsCode;};
      async function poll(){while(current()===owner&&host.isConnected){const value=await ask('job-status');if(value.command==='login'){update(value);if(value.state!=='running')break;}else break;await new Promise(resolve=>setTimeout(resolve,750));}}
      host.querySelector('[data-login-start]').onclick=async()=>{try{update(await ask('login-start'));await poll();}catch(error){fail(error);}};
      host.querySelector('[data-login-submit]').onclick=async()=>{const input=host.querySelector('.agy-login-code input'),code=input.value;input.value='';try{await ask('login-code',{code});}catch(error){fail(error);}};
      host.querySelector('[data-login-copy]').onclick=()=>void ctx.copy(host.querySelector('.agy-login-link textarea').value).then(()=>notify('已复制，请在云端浏览器打开。')).catch(fail);
      host.querySelector('[data-login-cancel]').onclick=()=>void ask('job-cancel').then(poll).catch(fail);
      host.querySelector('[data-login-desktop]').onclick=()=>{closeModal();ctx.desktop();};
      host.querySelector('[data-login-check]').onclick=async()=>{try{await refresh(true);notify('已重新检查模型。');}catch(error){fail(error);}};
      try{await poll();}catch(error){fail(error);}
    }
    async function branch(){
      const owner=current(),thread=state().thread?.id,epoch=state().epoch;if(!thread)return notify('请先打开会话。');
      if(state().workflowBusy||state().sending||['queued','running','waiting'].includes(state().run?.status))return notify('请先结束当前任务。');
      state().workflowBusy=true;ctx.renderComposer?.();
      try{const result=await ask('session-fork',{thread});if(current()!==owner||state().epoch!==epoch||state().thread?.id!==thread)return;await refresh();await openThread(result.id);}catch(error){fail(error);}finally{state().workflowBusy=false;ctx.renderComposer?.();}
    }
    async function sessions(){
      const owner=current(),host=panel('原生会话','<p class="agy-note">会话按当前服务器隔离。已归档的工作台记录不会自动重新出现。</p><div class="agy-native-sessions"><p class="agy-empty">正在读取…</p></div>');
      try{const value=await ask('sessions-list');if(current()!==owner||!host.isConnected)return;const list=host.querySelector('.agy-native-sessions');list.innerHTML=(value.sessions||[]).map(row=>`<button class="agy-file-row" data-native-session="${escape(row.sessionId)}" ${row.archived||row.importable===false?'disabled':''}><span><strong>${escape(row.title||'未命名原生会话')}</strong><small>${escape(row.cwd||'')} · ${row.archived?'已归档':row.importable===false?'请在原本机工作台恢复':row.thread?'已在工作台':'可导入'}</small></span><span>${row.thread?'打开':'导入'}</span></button>`).join('')||'<p class="agy-empty">还没有原生会话。</p>';for(const button of list.querySelectorAll('[data-native-session]'))button.onclick=async()=>{button.disabled=true;try{const row=value.sessions.find(r=>r.sessionId===button.dataset.nativeSession);const result=row.thread?{id:row.thread}:await ask('session-import',{session:row.sessionId});if(current()!==owner)return;closeModal();await refresh();await openThread(result.id);}catch(error){fail(error);button.disabled=false;}};}catch(error){if(host.isConnected)host.querySelector('.agy-native-sessions').textContent=error.message;}
    }
    async function compact(){
      const thread=state().thread?.id;if(!thread)return notify('请先打开会话。');
      return job('整理当前会话上下文','compact-context',{thread});
    }
    function maintenance(){
      const host=panel('Antigravity 维护',`<div class="agy-command-grid">${[['version','CLI 版本'],['agents','可用原生代理'],['changelog','原生更新日志'],['conversations-storage','会话磁盘占用'],['remote-status','远程控制状态']].map(([command,title])=>`<button class="wb-action" data-native-command="${command}">${title}</button>`).join('')}<button class="wb-action" data-native-update>更新官方 CLI</button><button class="wb-action" data-remote-start>开启原生远程控制</button><button class="wb-action" data-remote-stop>关闭原生远程控制</button></div><hr><label class="agy-field"><strong>原生会话 ID</strong><input data-storage-id placeholder="填写从会话磁盘占用中取得的完整 ID"></label><p class="agy-note">磁盘整理只清理重复元数据和空闲页，不等于压缩模型上下文。整理保留原生可恢复副本。</p><div class="agy-command-grid"><button class="wb-action" data-storage="compact-storage-preview">预览整理范围</button><button class="wb-action" data-storage="compact-storage">整理磁盘</button><button class="wb-action" data-storage="restore-storage">恢复整理前副本</button></div>`);
      host.querySelector('.agy-command-grid').insertAdjacentHTML('afterbegin','<button class="wb-action" data-compact-context>整理当前会话上下文</button>');host.querySelector('[data-compact-context]').onclick=()=>void compact();
      for(const button of host.querySelectorAll('[data-native-command]'))button.onclick=()=>void job(button.textContent,button.dataset.nativeCommand);
      host.querySelector('[data-native-update]').onclick=()=>confirm('更新 Antigravity CLI？','使用官方更新器，须等待正在运行及排队的任务结束。',()=>job('更新 Antigravity CLI','update'));
      host.querySelector('[data-remote-start]').onclick=()=>confirm('开启原生远程控制？','将启动当前服务器的官方 Remote Control 服务。',()=>job('开启远程控制','remote-start'));
      host.querySelector('[data-remote-stop]').onclick=()=>void job('关闭远程控制','remote-stop');
      for(const button of host.querySelectorAll('[data-storage]'))button.onclick=()=>{const target=host.querySelector('[data-storage-id]').value.trim();if(!target)return notify('请先填写完整的原生会话 ID。');void job(button.textContent,button.dataset.storage,{target});};
    }
    function support(){
      const rows=[['模型与思考强度','输入框模型菜单','已接入'],['默认 / 自动编辑 / 计划 / 完全访问','输入框权限菜单；原生 Auto 按能力显示','已接入'],['工具策略、沙箱、目录边界','执行与原生设置','已接入'],['记忆、规则、Skills、Agents、Hooks、工作流文件','自定义能力，可创建、编辑、启停','已接入'],['MCP 与插件管理','独立管理入口，使用官方命令','已接入'],['Google 登录','在应用取链接、交授权码，浏览器授权在云端','已接入'],['原生会话与分支','会话入口；分支依当前原生能力','按能力开放'],['CLI 更新、磁盘整理、Remote Control','维护入口','已接入'],['/compact 在线上下文压缩','使用官方原生压缩命令；与磁盘整理分开','已接入'],['语音与麦克风','当前原生 ACP 报告 audio=false','暂不可用'],['原生终端主题、快捷键、状态行','原生设置，仅影响云端终端','可编辑'],['Swarm / Teamwork / Schedule 等终端专属面板','执行器仍可返回其任务过程；控制面板未开放','接口未提供']];
      panel('AGY 功能与命令',`<div class="agy-support-list">${rows.map(([name,place,status])=>`<div><strong>${escape(name)}</strong><small>${escape(place)}</small><span>${escape(status)}</span></div>`).join('')}</div><p class="agy-note">常用入口也可通过 /config、/permissions、/memory、/rules、/skills、/agents、/hooks、/mcp、/plugin、/login、/native-history、/maintenance 找到。</p>`);
    }
    function open(name){const routes={settings:()=>settings(),customizations:()=>files(),mcp:()=>commandForm('mcp'),plugins:()=>commandForm('plugin'),sessions,account,maintenance,support};return routes[name]?.();}
    return {open,settings,files,editFile,account,sessions,branch,compact,maintenance,support,mcp:()=>commandForm('mcp'),plugins:()=>commandForm('plugin'),settingsMarkup};
  }
  window.PokeCodeAntigravity={create,settingsMarkup};
})();
