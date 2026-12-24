"""Native Antigravity settings, customizations and bounded maintenance actions.

All operations belong to the authenticated work account. UI paths are relative
to fixed native roots; credentials and native conversation databases are not
generic editable files. Existing settings and unknown keys survive patches.
"""
import hashlib
import json
import math
import os
from pathlib import Path,PurePosixPath
import re
import signal
import subprocess
import tempfile
import threading
import time

GROUPS={'execution':'执行与权限','models':'模型与上下文','conversation':'会话行为','terminal':'原生终端偏好','advanced':'高级设置'}
# Values are native settings.json keys. Labels are maintained independently of
# terminal UI text so the same controls work in the desktop client.
SETTINGS={
 'agentMode':('execution','默认执行模式','enum',['','accept-edits','auto','plan'],'原生默认值；客户端会话中的权限选择优先'),
 'toolPermission':('execution','工具审批','enum',['request-review','proceed-in-sandbox','always-proceed','strict'],'默认确认、沙箱内自动、始终执行或严格确认'),
 'artifactReviewPolicy':('execution','计划与产物审核','enum',['asks-for-review','agent-decides','always-proceed'],'控制计划等产物是否等待审核'),
 'enableTerminalSandbox':('execution','终端沙箱','boolean',None,'受当前服务器系统和账号支持范围限制'),
 'allowNonWorkspaceAccess':('execution','访问项目外文件','boolean',None,'仍遵循工具审批及明确的权限规则'),
 'permissions':('execution','允许 / 询问 / 拒绝规则','object',None,'allow、ask、deny，冲突时拒绝优先'),
 'trustedWorkspaces':('execution','受信任的云端目录','strings',None,'每行一个原生云端目录'),
 'model':('models','默认模型','string',None,'会话内选择仍可覆盖默认模型'),
 'modelProvider':('models','模型提供方','enum',['','gemini'],'使用原生默认提供方或 Gemini'),
 'customModelsConfig':('models','自定义模型','object',None,'原生自定义模型配置'),
 'gcp':('models','Google Cloud 配置','object',None,'仅使用官方原生配置格式'),
 'useG1Credits':('models','额度用尽后使用 AI 积分','boolean',None,'开启后可能使用账号内的额外积分'),
 'queuedMessages':('conversation','原生后续消息方式','enum',['queue','send-immediately'],'原生终端行为；客户端使用自己的发送设置'),
 'historySize':('conversation','输入历史条数','integer',None,'原生终端的输入历史容量'),
 'pickerGrouping':('conversation','原生会话分组','enum',['none','grouped'],'原生终端会话选择器的分组方式'),
 'disableSlashCommands':('conversation','禁用原生斜杠展开','boolean',None,'影响原生提示词命令及技能展开'),
 'enableTelemetry':('advanced','原生数据收集','unsupported',None,'原生 CLI 不读取此旧键；客户端执行始终关闭遥测'),
 'sandboxProxy':('advanced','沙箱网络代理','object',None,'原生沙箱代理对象'),
 'statusLine':('advanced','原生终端状态行','object',None,'仅控制原生终端显示'),
 'title':('advanced','原生终端标题脚本','object',None,'仅控制原生终端标题'),
 'hooks':('advanced','旧 Hooks 设置（原生不加载）','unsupported',None,'请使用自定义能力中的 hooks.json；保留旧配置以兼容'),
 'colorScheme':('terminal','终端配色','enum',['terminal','light','solarized light','colorblind-friendly light','dark','solarized dark','colorblind-friendly dark','tokyo night','adaptive'],'不改变本客户端主题'),
 'lightColorScheme':('terminal','终端自适应浅色','enum',['terminal','light','solarized light','colorblind-friendly light'],'配合 adaptive 终端配色'),
 'darkColorScheme':('terminal','终端自适应深色','enum',['terminal','dark','solarized dark','colorblind-friendly dark','tokyo night'],'配合 adaptive 终端配色'),
 'altScreenMode':('terminal','终端渲染方式','enum',['default','always','never'],'原生终端缓冲区方式'),
 'runningLightSpeed':('terminal','终端动画速度','enum',['fast','medium','slow','off'],'原生终端运行指示动画'),
 'verbosity':('terminal','终端输出详细程度','enum',['high','medium','low'],'客户端的工具折叠独立控制'),
 'hideActiveItems':('terminal','隐藏终端活动任务','boolean',None,'仅影响原生终端任务区域'),
 'copyOnSelect':('terminal','终端选择即复制','boolean',None,'原生终端的选择复制'),
 'clearScrollbackOnResize':('terminal','终端缩放时清空滚动区','boolean',None,'仅影响原生终端'),
 'editor':('terminal','终端外部编辑器','string',None,'例如 auto、vim、emacs 或原生编辑器命令'),
 'editorMode':('terminal','终端输入编辑模式','enum',['default','vim'],'与本客户端输入框无关'),
 'vimInsertFirst':('terminal','Vim 初始插入模式','boolean',None,'仅在原生 Vim 编辑模式生效'),
 'notifications':('terminal','原生终端通知','boolean',None,'客户端的声音与提醒在任务设置中控制'),
 'showFeedbackSurvey':('terminal','原生反馈调查','boolean',None,'原生终端反馈提示'),
 'showTips':('terminal','原生使用提示','boolean',None,'原生终端提示'),
 'useTerminalCursor':('terminal','使用终端原生光标','boolean',None,'原生终端输入光标'),
}

def json_object(text):
    if not isinstance(text,(str,bytes)):raise ValueError('配置内容必须是 JSON 文本。')
    value=json.loads(text,parse_constant=lambda _:(_ for _ in ()).throw(ValueError('JSON 不能包含非有限数字。')))
    if not isinstance(value,dict):raise ValueError('配置必须是 JSON 对象。')
    return value

def customization_path(relative,project=False):
    if not isinstance(relative,str) or not relative or len(relative)>220 or '\\' in relative:raise ValueError('自定义文件路径无效。')
    path=PurePosixPath(relative)
    if path.is_absolute() or '..' in path.parts or str(path)!=relative or any(not re.fullmatch(r'[A-Za-z0-9_.-]{1,80}',v) for v in path.parts):raise ValueError('自定义文件路径无效。')
    if relative in ('AGENTS.md','GEMINI.md','AGENTS.md.disabled','GEMINI.md.disabled') or not project and relative=='antigravity-cli/keybindings.json':return True
    prefixes=['.agents/','.agent/'] if project else ['config/','antigravity-cli/','']
    for prefix in prefixes:
        if not relative.startswith(prefix):continue
        rest=relative[len(prefix):];parts=rest.split('/')
        if rest in ('AGENTS.md','GEMINI.md','AGENTS.md.disabled','GEMINI.md.disabled','hooks.json','mcp_config.json','rules.json'):return True
        if len(parts)==2 and parts[0] in ('rules','agents','workflows') and parts[1].endswith(('.md','.md.disabled')):return True
        if len(parts)==3 and parts[0]=='skills' and parts[2] in ('SKILL.md','SKILL.md.disabled'):return True
        if len(parts)==3 and parts[0]=='agents' and parts[2] in ('agent.md','agent.md.disabled'):return True
    raise ValueError('仅允许编辑 AGY 原生规则、技能、代理、MCP 与 Hooks 文件。')

class Management:
    def __init__(self,service):
        self.service=service;self.home=Path.home();self.lock=threading.RLock();self.job=None;self.features_cache=None
        self.options_path=service.directory/'execution-options.json'
        self.sessions_gate=threading.Lock()

    def features(self):
        if self.features_cache is not None:return self.features_cache
        binary=self.home/'.local/bin/agy';flags=set();version=''
        try:
            result=subprocess.run([str(binary),'acp','--help'],capture_output=True,text=True,timeout=8)
            flags=set(re.findall(r'--[a-z][a-z0-9-]*',result.stdout+'\n'+result.stderr))
            version=subprocess.run([str(binary),'--version'],capture_output=True,text=True,timeout=8).stdout.strip()[:50]
        except (OSError,subprocess.SubprocessError):pass
        parsed=tuple(map(int,version.split('.'))) if re.fullmatch(r'\d+\.\d+\.\d+',version) else (0,0,0)
        self.features_cache={'version':version,'fullAccess':'--dangerously-skip-permissions' in flags,'sandbox':'--sandbox' in flags,'agent':'--agent' in flags,'additionalDirectories':'--add-dir' in flags,'autoCompact':parsed>=(1,5,15),'compactContext':parsed>=(1,5,25)}
        return self.features_cache

    def launch_options(self):
        data=self._read(self.options_path,self.service.directory)
        return self._validate_options(json_object(data.decode())) if data is not None else {}

    def invalidate(self):
        self.service.catalog_value=None
        if hasattr(self.service,'invalidate_clients'):self.service.invalidate_clients()
        (self.service.directory/'capabilities-session').unlink(missing_ok=True)

    def _validate_options(self,value):
        if not isinstance(value,dict) or set(value)-{'agent','additionalDirectories','sandbox','includeDefaultCustomizations','processPerSession','autoCompact'}:raise ValueError('未知的 AGY 启动设置。')
        agent=value.get('agent','')
        if not isinstance(agent,str) or (agent and not re.fullmatch(r'[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}',agent)):raise ValueError('代理名称无效。')
        dirs=value.get('additionalDirectories',[])
        if not isinstance(dirs,list) or len(dirs)>12 or any(not isinstance(p,str) or not Path(p).is_absolute() or not Path(p).is_dir() for p in dirs):raise ValueError('附加目录必须是已有的云端绝对目录。')
        for key in ('sandbox','includeDefaultCustomizations','processPerSession'):
            if key in value and type(value[key]) is not bool:raise ValueError('启动开关必须为布尔值。')
        threshold=value.get('autoCompact','')
        if not isinstance(threshold,str) or len(threshold)>30 or threshold and (not re.fullmatch(r'(?:\d+(?:\.\d+)?[KMkm%]|[1-9]\d*)',threshold) or float(threshold.rstrip('KMkm%'))<=0 or threshold.endswith('%') and float(threshold[:-1])>100):raise ValueError('自动压缩阈值使用正整数、800K、0.5M 或 80% 等格式。')
        if threshold and not self.features().get('autoCompact'):raise ValueError('当前原生版本未提供已验证的阈值覆盖功能。')
        return value

    def _read(self,path,base):
        path=Path(path);base=Path(base)
        if not path.is_relative_to(base):raise ValueError('路径超出原生配置范围。')
        current=base
        for part in ('.',*path.relative_to(base).parts):
            if part!='.':current/=part
            if current.is_symlink():raise ValueError('原生配置路径不能使用符号链接。')
        if not path.exists():return None
        info=path.stat()
        if not path.is_file() or info.st_uid!=os.geteuid() or info.st_size>1024*1024:raise ValueError('配置文件不可安全读取，或超过1 MiB。')
        return path.read_bytes()

    @staticmethod
    def version(data):return hashlib.sha256(data).hexdigest() if data is not None else 'missing'

    def _save(self,path,base,text,version):
        if not isinstance(text,str) or len(text.encode())>1024*1024:raise ValueError('文件不能超过1 MiB。')
        if self.version(self._read(path,base))!=version:raise ValueError('文件已被其他程序修改，请重新读取后保存。')
        path.parent.mkdir(parents=True,exist_ok=True)
        self._read(path,base)
        with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as out:
            staged=Path(out.name)
            try:
                out.write(text.encode());out.flush();os.fsync(out.fileno());os.chmod(staged,0o600)
                if self.version(self._read(path,base))!=version:raise ValueError('文件已更改，未覆盖原文件。')
                os.replace(staged,path)
            finally:staged.unlink(missing_ok=True)
        return {'saved':True,'version':self.version(text.encode())}

    def settings(self,body):
        root=self.home/'.gemini';path=root/'antigravity-cli/settings.json'
        with self.lock:
            data=self._read(path,root);version=self.version(data);value=json_object(data.decode('utf-8-sig')) if data else {}
            if body['op']=='settings-read':
                native_modes=(self.service.catalog_value or {}).get('native_permission_modes',[])
                fields=[{'key':k,'group':v[0],'label':v[1],'type':v[2],'options':[mode for mode in v[3] if mode!='auto' or 'auto' in native_modes] if k=='agentMode' else v[3],'description':v[4]+('；当前环境没有提供 Auto 模式' if k=='agentMode' and 'auto' not in native_modes else '')} for k,v in SETTINGS.items()]
                launch_data=self._read(self.options_path,self.service.directory)
                return {'path':str(path),'version':version,'settings':value,'groups':GROUPS,'fields':fields,'features':self.features(),'launchOptions':self.launch_options(),'launchVersion':self.version(launch_data)}
            patch,unset=body.get('patch',{}),body.get('unset',[])
            if not isinstance(patch,dict) or not isinstance(unset,list) or len(patch)>60 or len(unset)>60:raise ValueError('设置更改格式无效。')
            for key,v in patch.items():
                if key not in SETTINGS:raise ValueError('未知设置请在高级 JSON 中编辑。')
                kind=SETTINGS[key][2];choices=SETTINGS[key][3]
                valid={'unsupported':lambda:False,'boolean':lambda:type(v) is bool,'integer':lambda:type(v) is int and 0<=v<=1000000,'string':lambda:isinstance(v,str) and len(v)<=4000,'enum':lambda:isinstance(v,str) and v in choices,'strings':lambda:isinstance(v,list) and all(isinstance(p,str) and len(p)<4000 for p in v),'object':lambda:isinstance(v,dict)}[kind]()
                if not valid:raise ValueError('设置值无效：'+key)
            if 'permissions' in patch:
                rules=patch['permissions']
                if set(rules)-{'allow','ask','deny'} or any(not isinstance(v,list) or len(v)>500 or any(not isinstance(s,str) or len(s)>4000 for s in v) for v in rules.values()):raise ValueError('权限规则必须使用 allow、ask、deny 字符串列表。')
                if isinstance(value.get('permissions'),dict):patch={**patch,'permissions':{**value['permissions'],**rules}}
            for key in unset:
                if not isinstance(key,str) or key not in SETTINGS:raise ValueError('只能重置已知设置。')
                value.pop(key,None)
            value.update(patch)
            result=self._save(path,root,json.dumps(value,ensure_ascii=False,indent=2)+'\n',body.get('version'))
            self.invalidate()
            return result

    def files(self,body):
        scope=body.get('scope','global');project=scope=='project'
        if scope not in ('global','project'):raise ValueError('文件范围无效。')
        if project:
            thread=self.service.store.get(body['thread']) if body.get('thread') else self.service.store.project(body.get('projectId'))
            if thread['target']!='server':raise ValueError('本机自定义文件请通过新版客户端直接访问。')
            base=Path(thread['workspace'])
            if not base.is_absolute() or not base.is_dir():raise ValueError('项目目录不可用。')
        else:base=self.home/'.gemini'
        with self.lock:
            if body['op']=='files-list':
                names=['AGENTS.md','GEMINI.md'] if project else ['AGENTS.md','GEMINI.md','config/AGENTS.md','config/GEMINI.md','config/hooks.json','config/mcp_config.json','antigravity-cli/keybindings.json']
                names+=[name+'.disabled' for name in names if name.endswith('.md') and (base/(name+'.disabled')).is_file()]
                for prefix in (['.agents','.agent'] if project else ['config','antigravity-cli','']):
                    folder=base/prefix
                    for group in ('rules','skills','agents','workflows'):
                        target=folder/group
                        if target.is_symlink() or not target.is_dir():continue
                        for path in sorted(target.glob('*'))[:500]:
                            candidates=[path] if path.is_file() else [path/'SKILL.md',path/'SKILL.md.disabled'] if group=='skills' else [path/'agent.md',path/'agent.md.disabled'] if group=='agents' else []
                            for candidate in candidates:
                                if not candidate.is_file():continue
                                relative=candidate.relative_to(base).as_posix()
                                try:customization_path(relative,project);self._read(candidate,base)
                                except (OSError,ValueError):continue
                                names.append(relative)
                return {'scope':scope,'base':str(base),'files':[{'path':name,'exists':(base/name).is_file(),'disabled':name.endswith('.disabled')} for name in dict.fromkeys(names)]}
            relative=body.get('path');customization_path(relative,project);path=base/relative;data=self._read(path,base)
            if body['op']=='file-read':return {'path':relative,'fullPath':str(path),'text':data.decode('utf-8-sig') if data else '', 'exists':data is not None,'version':self.version(data)}
            if body['op']=='file-write':
                if relative.endswith('.json'):json_object(body.get('text',''))
                result=self._save(path,base,body.get('text'),body.get('version'));self.invalidate();return result
            if body['op']=='file-toggle':
                if not relative.endswith(('.md','.md.disabled')) or data is None:raise ValueError('只能启停已有的 Markdown 自定义文件。')
                if self.version(data)!=body.get('version'):raise ValueError('文件已更改，请重新读取。')
                next_name=relative.removesuffix('.disabled') if relative.endswith('.disabled') else relative+'.disabled';customization_path(next_name,project)
                target=base/next_name
                if self._read(target,base) is not None:raise ValueError('已有对应的启用或停用文件，未覆盖。')
                os.rename(path,target);self.invalidate();return {'path':next_name,'disabled':next_name.endswith('.disabled'),'version':self.version(data)}
            raise ValueError('未知自定义文件操作。')

    def idle(self):
        with self.service.lock:
            if self.service.workers:raise ValueError('请先等待当前任务及排队消息结束。')
        if self.job and self.job['state']=='running':raise ValueError('已有原生维护操作正在执行。')

    @staticmethod
    def _argument(value):
        if not isinstance(value,str) or not 1<=len(value)<=1000 or value.startswith('-') or any(ord(c)<32 for c in value):raise ValueError('操作参数无效。')
        return value

    def command(self,body):
        operation=body.get('command')
        compact=None;execution_cwd=self.home
        read={'version':['--version'],'agents':['agents'],'mcp-list':['mcp','list'],'plugin-list':['plugin','list','--json'],'conversations-storage':['conversations','list','--limit','50'],'changelog':['changelog'],'remote-status':['remote-control','status']}
        target=body.get('target');argv=read.get(operation)
        if operation in ('plugin-install','plugin-uninstall','plugin-enable','plugin-disable','plugin-validate'):argv=['plugin',operation[7:],self._argument(target)]
        if operation in ('mcp-remove','mcp-enable','mcp-disable'):argv=['mcp',operation[4:],self._argument(target)]
        if operation=='mcp-add':
            name=self._argument(body.get('name'));transport=body.get('transport','stdio');target=self._argument(target)
            if transport not in ('stdio','http'):raise ValueError('MCP 类型无效。')
            args=body.get('args',[]);env=body.get('env',{});headers=body.get('headers',{})
            if not isinstance(args,list) or len(args)>40 or any(not isinstance(v,str) or len(v)>4000 or '\0' in v for v in args):raise ValueError('MCP 参数列表无效。')
            if not isinstance(env,dict) or not isinstance(headers,dict) or len(env)>40 or len(headers)>40:raise ValueError('MCP 环境或请求头无效。')
            argv=['mcp','add','--type',transport]
            for key,value in env.items():
                if not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]{0,100}',key) or not isinstance(value,str) or len(value)>8000 or '\0' in value:raise ValueError('MCP 环境变量无效。')
                argv+=['--env',key+'='+value]
            for key,value in headers.items():
                if not re.fullmatch(r'[A-Za-z0-9-]{1,100}',key) or not isinstance(value,str) or len(value)>8000 or '\r' in value or '\n' in value:raise ValueError('MCP 请求头无效。')
                argv+=['--header',key+': '+value]
            argv +=[name,'--',target,*args]
        if operation=='update':argv=['update']
        if operation in ('compact-storage','compact-storage-preview','restore-storage','delete-native-session'):
            if not isinstance(target,str) or not re.fullmatch(r'[A-Za-z0-9_-]{8,128}',target):raise ValueError('请选择完整的原生会话标识。')
            argv=['conversations','clean' if operation=='delete-native-session' else 'compact',target]
            argv+=['--dry-run'] if operation=='compact-storage-preview' else ['--undo','--yes'] if operation=='restore-storage' else ['--yes']
        if operation=='remote-start':argv=['remote-control','start']
        if operation=='remote-stop':argv=['remote-control','stop']
        if operation=='compact-context':
            if not self.features().get('compactContext'):raise ValueError('当前版本没有已验证的手动上下文整理入口。')
            thread=self.service.store.get(body.get('thread'))
            if thread['archived']:raise ValueError('请先恢复已归档会话。')
            with self.service.store.connect() as db:binding=db.execute('SELECT session FROM agy_sessions WHERE thread=?',(thread['id'],)).fetchone()
            if not binding:raise ValueError('当前会话还没有可整理的原生上下文。')
            compact={'thread':thread['id'],'session':binding['session'],'model':thread['model']}
            execution_cwd=Path(thread['workspace']) if thread['target']=='server' else self.service.directory/'native-workspaces'/thread['id']
            if not execution_cwd.is_dir():raise ValueError('原会话目录不可用。')
            argv=['--conversation',binding['session'],'--print','/compact','--output-format','stream-json','--print-timeout','90s','--disable-slash-commands=false']
            if thread['permission']=='bypassPermissions':argv.append('--dangerously-skip-permissions')
        if not argv:raise ValueError('未知原生维护操作。')
        with self.service.lock:
            with self.service.store.connect() as db:
                if self.service.workers or db.execute("SELECT 1 FROM runs WHERE status IN ('pending','queued','running','waiting') LIMIT 1").fetchone():raise ValueError('请先等待当前任务及排队消息结束。')
            with self.lock:
                if self.job and self.job['state']=='running':raise ValueError('已有原生维护操作正在执行。')
                job={'id':os.urandom(12).hex(),'state':'running','command':operation,'output':'','exitCode':None,'cancel':threading.Event()};self.job=job
        def run():
            process=None
            try:
                process=subprocess.Popen([str(self.home/'.local/bin/agy'),*argv],cwd=execution_cwd,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,start_new_session=True)
                import selectors
                select=selectors.DefaultSelector();select.register(process.stdout,selectors.EVENT_READ);started=time.monotonic();parts=[];length=0
                while True:
                    if job['cancel'].is_set() or time.monotonic()-started>180:os.killpg(process.pid,signal.SIGTERM);break
                    for key,_ in select.select(.2):
                        block=os.read(key.fd,16384)
                        if block:
                            if length<512000:parts.append(block[:512000-length]);length+=len(block)
                        else:select.unregister(key.fileobj)
                    if process.poll() is not None and not select.get_map():break
                try:process.wait(timeout=3)
                except subprocess.TimeoutExpired:os.killpg(process.pid,signal.SIGKILL);process.wait(timeout=3)
                output=b''.join(parts).decode(errors='replace')
                if compact and process.returncode==0:
                    values=[]
                    for line in output.splitlines():
                        try:value=json.loads(line)
                        except ValueError:continue
                        if isinstance(value,dict):values.append(value)
                    result=next((v.get('result',{}) for v in reversed(values) if v.get('event')=='result'),{})
                    if result.get('status')!='SUCCESS' or result.get('conversation_id')!=compact['session']:raise ValueError('未能确认原生会话的上下文整理成功，请重新检查。')
                    expanded=any(command.get('name')=='compact' and command.get('type')=='system' for value in values if value.get('event')=='init' for command in value.get('init',{}).get('expanded_commands',[]) if isinstance(command,dict))
                    if not expanded:raise ValueError('执行器未确认这是原生压缩命令，未假定整理成功。')
                    checkpoints=[v['step_update'] for v in values if v.get('event')=='step_update' and v.get('step_update',{}).get('step_type')=='checkpoint' and v['step_update'].get('state')=='DONE']
                    if checkpoints:
                        import uuid
                        counters={}
                        for checkpoint in checkpoints:
                            for key,value in checkpoint.get('usage',{}).items():
                                if key in ('input_tokens','output_tokens','thinking_tokens','cache_read_tokens','cache_creation_input_tokens') and type(value) is int and value>=0:
                                    mapped='cache_read_input_tokens' if key=='cache_read_tokens' else key;counters[mapped]=counters.get(mapped,0)+value
                        reported=next((p.get('model') for p in checkpoints if isinstance(p.get('model'),str)),None)
                        metadata={'kind':'context-compact','model':reported or '压缩操作（原生未回报模型）','nativeSession':compact['session'],'completedAt':int(time.time()*1000),'usage':counters}
                        with self.service.store.connect() as db:db.execute('INSERT INTO agy_operation_usage VALUES (?,?)',(str(uuid.uuid4()),json.dumps(metadata)))
                        snapshot=self.service.store.events(compact['thread'],0)
                        if snapshot.get('run'):self.service.store.metadata(snapshot['run']['id'],{'context':{'state':'unknown','source':'antigravity-compact','message':'已整理上下文，等待下一次原生测量。'}})
                        self.service.store.append(compact['thread'],str(uuid.uuid4()),'activity',{'event':{'kind':'compact','text':'已通过 Antigravity 原生机制整理上下文。完整对话记录保留。'}})
                        output='已完成原生上下文压缩，完整对话记录保留。上下文占用等待下一次原生回报。'
                    else:output='原生整理请求已完成，执行器未生成新的压缩检查点。'
                output=re.sub(r'(?i)(bearer\s+)[A-Za-z0-9._~+/-]+',r'\1[redacted]',output)
                with self.lock:job.update(state='canceled' if job['cancel'].is_set() else 'completed' if process.returncode==0 else 'failed',output=output,exitCode=process.returncode);self.features_cache=None;self.invalidate()
            except Exception as error:
                with self.lock:job.update(state='failed',output=str(error)[:2000])
            finally:
                if process and process.poll() is None:
                    try:os.killpg(process.pid,signal.SIGKILL);process.wait(timeout=3)
                    except (OSError,subprocess.TimeoutExpired):pass
        if hasattr(self.service,'invalidate_clients'):self.service.invalidate_clients()
        threading.Thread(target=run,daemon=True,name='agy-maintenance').start()
        return self.job_status()

    def job_status(self):
        fields={'id','state','command','output','exitCode','url','needsCode','phase'}
        with self.lock:return {k:v for k,v in self.job.items() if k in fields} if self.job else {'state':'idle'}

    def login(self,body):
        if body['op']=='login-code':
            code=body.get('code')
            if not isinstance(code,str) or not 1<=len(code.strip())<=4096 or any(ord(v)<32 for v in code.strip()):raise ValueError('授权码格式无效。')
            with self.lock:
                job=self.job
                if not job or job['command']!='login' or job['state']!='running' or not job.get('needsCode'):raise ValueError('当前没有等待授权码的登录。')
                os.write(job['fd'],(code.strip()+'\n').encode());job['needsCode']=False
            return self.job_status()
        import pty
        import select
        from urllib.parse import urlsplit
        with self.service.lock:
            with self.service.store.connect() as db:
                if self.service.workers or db.execute("SELECT 1 FROM runs WHERE status IN ('pending','queued','running','waiting') LIMIT 1").fetchone():raise ValueError('请先结束当前执行及排队消息，再更换账号。')
            with self.lock:
                if self.job and self.job['state']=='running':raise ValueError('已有原生操作正在进行。')
                fd,slave=pty.openpty()
                try:process=subprocess.Popen([str(self.home/'.local/bin/agy'),'acp','--login','--disable-telemetry'],cwd=self.home,env={**os.environ,'BROWSER':'true','TERM':'xterm-256color'},stdin=slave,stdout=slave,stderr=slave,start_new_session=True)
                except Exception:os.close(fd);raise
                finally:os.close(slave)
                job={'id':os.urandom(12).hex(),'command':'login','state':'running','phase':'authorizing','url':'','needsCode':False,'output':'请在云端浏览器完成 Google 授权。','cancel':threading.Event(),'fd':fd};self.job=job
        def run():
            tail='';started=time.monotonic()
            try:
                while process.poll() is None and not job['cancel'].is_set() and time.monotonic()-started<900:
                    if not select.select([fd],[],[],.2)[0]:continue
                    try:block=os.read(fd,8192)
                    except OSError:break
                    if not block:break
                    tail=(tail+block.decode(errors='replace'))[-32768:]
                    clean=re.sub(r'\x1b\[[0-9;?]*[ -/]*[@-~]','',tail)
                    urls=re.findall(r'https://[^\s\x1b<>"\']+',clean)
                    with self.lock:
                        for url in urls:
                            parsed=urlsplit(url)
                            if parsed.hostname=='accounts.google.com' and ('oauth' in parsed.path or 'auth' in parsed.path):job['url']=url
                        job['needsCode']=bool(re.search(r'(?i)(paste|enter|authorization).{0,35}code',clean[-5000:]))
                if process.poll() is None:os.killpg(process.pid,signal.SIGTERM)
                try:process.wait(timeout=3)
                except subprocess.TimeoutExpired:os.killpg(process.pid,signal.SIGKILL);process.wait(timeout=3)
                with self.lock:
                    job.update(state='canceled' if job['cancel'].is_set() else 'completed' if process.returncode==0 else 'failed',exitCode=process.returncode,needsCode=False,output='登录已完成，请更新模型检查账号。' if process.returncode==0 else '登录尚未完成，可以重试。')
                    self.invalidate();self.service.quota_value=None;self.features_cache=None
            except Exception:
                with self.lock:job.update(state='failed',needsCode=False,output='登录进程未能完成，可以重试。')
            finally:
                if process.poll() is None:
                    try:os.killpg(process.pid,signal.SIGKILL);process.wait(timeout=3)
                    except (OSError,subprocess.TimeoutExpired):pass
                try:os.close(fd)
                except OSError:pass
        threading.Thread(target=run,daemon=True,name='agy-login').start()
        return self.job_status()

    def sessions(self,body):
        from antigravity_runtime import Client,catalog
        import uuid
        with self.sessions_gate:
            if body['op']!='sessions-list':self.idle()
            elif self.job and self.job['state']=='running':raise ValueError('请先完成当前账号或维护操作。')
            loaded=[];total=0
            if body['op']=='session-fork' and hasattr(self.service,'invalidate_clients'):self.service.invalidate_clients(body.get('thread'))
            def update(params):
                nonlocal total
                value=params.get('update',{});kind=value.get('sessionUpdate')
                if kind not in ('user_message_chunk','agent_message_chunk'):return
                role='user' if kind=='user_message_chunk' else 'assistant';content=value.get('content',{})
                if content.get('type')=='text':text=content.get('text','')
                elif content.get('type') in ('image','resource','resource_link'):text='[原生附件，上下文由原生会话保留]'
                else:return
                if not isinstance(text,str):return
                total+=len(text.encode())
                if total>16*1024*1024:return
                if not loaded or loaded[-1]['role']!=role:loaded.append({'role':role,'content':[{'type':'text','text':''}]})
                loaded[-1]['content'][0]['text']+=text
            client=Client(self.service.directory,update)
            try:
                rows=client.call('session/list',{},timeout=20).get('sessions',[])
                if not isinstance(rows,list):raise ValueError('原生会话列表格式无效。')
                rows=[row for row in rows[:1000] if isinstance(row,dict) and isinstance(row.get('sessionId'),str) and 0<len(row['sessionId'])<=256]
                with self.service.store.connect() as db:bindings={row['session']:dict(row) for row in db.execute('SELECT a.session,a.thread,t.archived FROM agy_sessions a JOIN threads t ON t.id=a.thread')}
                if body['op']=='sessions-list':return {'sessions':[{**{key:row.get(key) for key in ('sessionId','cwd','title','updatedAt')},'thread':bindings.get(row['sessionId'],{}).get('thread'),'archived':bool(bindings.get(row['sessionId'],{}).get('archived')),'importable':'/native-workspaces/' not in str(row.get('cwd','')) or row['sessionId'] in bindings} for row in rows]}
                if body['op']=='session-import':
                    session=body.get('session');row=next((r for r in rows if r['sessionId']==session),None)
                    if row is None:raise ValueError('原生会话已不可用，请重新读取。')
                    if session in bindings:
                        if bindings[session]['archived']:raise ValueError('此会话已归档，请从归档历史恢复。')
                        return {'id':bindings[session]['thread']}
                    cwd=row.get('cwd')
                    if not isinstance(cwd,str) or not Path(cwd).is_absolute() or not Path(cwd).is_dir():raise ValueError('原会话目录不存在，未猜测其他目录。')
                    if '/native-workspaces/' in cwd:raise ValueError('这是其他本机工作台的会话，请在原客户端恢复本机项目。')
                    client.cwd=cwd;result=client.open(session)
                    if total>16*1024*1024:raise ValueError('原生历史超过16 MiB，未创建不完整副本。')
                    choices=catalog(result);model=choices.get('default_model')
                    if not model:raise ValueError('原生会话没有返回可用模型。')
                    tid=str(uuid.uuid4());record=self.service.store.create({'id':tid,'title':str(row.get('title') or '原生会话')[:160],'target':'server','workspace':cwd,'model':model})
                    self.service.store.options(tid,choices.get('default_effort') or 'default',result.get('modes',{}).get('currentModeId') or 'default')
                    self.service.store.messages(tid,loaded,model)
                    with self.service.store.connect() as db:db.execute('INSERT INTO agy_sessions(thread,session,local_initialized) VALUES (?,?,0)',(tid,session))
                    for index,message in enumerate(loaded):self.service.store.append(tid,tid,'history',{'messageIndex':index,'role':message['role'],'content':message['content']})
                    return {'id':record['id'],'imported':True,'messages':len(loaded)}
                if body['op']=='session-fork':
                    source=self.service.store.get(body.get('thread'))
                    with self.service.store.connect() as db:binding=db.execute('SELECT a.thread,a.session,a.local_initialized,r.route FROM agy_sessions a LEFT JOIN agy_routes r ON r.thread=a.thread WHERE a.thread=?',(source['id'],)).fetchone()
                    if not binding:raise ValueError('当前会话尚未创建原生上下文。')
                    if source['archived']:raise ValueError('请先恢复归档的原会话。')
                    cwd=source['workspace'] if source['target']=='server' else str(self.service.directory/'native-workspaces'/source['id'])
                    result=client.call('session/fork',{'sessionId':binding['session'],'cwd':cwd,'mcpServers':[]},timeout=45)
                    sid=result.get('sessionId')
                    if not isinstance(sid,str) or not 0<len(sid)<=256:raise ValueError('原生接口未返回分支标识。')
                    tid=str(uuid.uuid4());record=self.service.store.fork(source['id'],tid,mode='branch',title=body.get('title'))
                    route=binding['route'] or (str(uuid.uuid5(uuid.NAMESPACE_URL,'safecode-antigravity:'+source['id'])) if source['target']=='local' else None)
                    with self.service.store.connect() as db:
                        db.execute('INSERT INTO agy_sessions(thread,session,local_initialized) VALUES (?,?,?)',(tid,sid,binding['local_initialized']))
                        if route:db.execute('INSERT INTO agy_routes VALUES (?,?)',(tid,route))
                    return {'id':record['id'],'native':True}
                raise ValueError('未知会话操作。')
            finally:client.close()

    def action(self,body):
        op=body.get('op')
        if op in ('settings-read','settings-patch'):return self.settings(body)
        if op in ('files-list','file-read','file-write','file-toggle'):return self.files(body)
        if op=='launch-write':
            with self.lock:
                value=self._validate_options(body.get('options'));data=self.options_path.read_bytes() if self.options_path.exists() else None
                if body.get('version')!=self.version(data):raise ValueError('启动设置已更改，请重新读取。')
                result=self._save(self.options_path,self.service.directory,json.dumps(value,ensure_ascii=False,indent=2)+'\n',body.get('version'));self.invalidate();return result
        if op=='command':return self.command(body)
        if op in ('login-start','login-code'):return self.login(body)
        if op in ('sessions-list','session-import','session-fork'):return self.sessions(body)
        if op=='job-status':return self.job_status()
        if op=='job-cancel':
            with self.lock:
                if self.job and self.job['state']=='running':self.job['cancel'].set()
            return self.job_status()
        raise ValueError('未知 AGY 管理操作。')
