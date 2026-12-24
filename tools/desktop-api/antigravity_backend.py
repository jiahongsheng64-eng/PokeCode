"""Workbench adapter for the unmodified official Antigravity ACP executable."""
import base64
import hashlib
import json
import os
import subprocess
from pathlib import Path,PureWindowsPath
import tempfile
import threading
import time
import uuid

from antigravity_runtime import Client,AcpError,catalog
from workbench_api import Service,Events,identifier,MAX_PENDING


class AntigravityService(Service):
    def __init__(self, handler):
        super().__init__(handler,executor='antigravity')
        self.catalog_lock=threading.Lock();self.catalog_value=None;self.catalog_error='';self.slots=threading.Semaphore(1)
        self.catalog_retry_at=0
        self.approvals={};self.clients={};self.engine_state='unknown'
        self.clients_lock=threading.Lock()
        self.clients_revision=0
        self.pinned=set()
        self.idle_seconds=300;self.max_idle=2
        threading.Thread(target=self._reap_clients,daemon=True,name='agy-idle-clients').start()
        self.config_lock=threading.Lock()
        from antigravity_management import Management
        self.management=Management(self)
        self.config_lock=self.management.lock
        self.install_state={'state':'idle','message':''}
        self.quota_lock=threading.Lock();self.quota_value=None;self.quota_at=0
        with self.store.connect() as db:
            db.execute('CREATE TABLE IF NOT EXISTS agy_sessions (thread TEXT PRIMARY KEY,session TEXT NOT NULL,local_initialized INTEGER NOT NULL DEFAULT 0)')
            db.execute('CREATE TABLE IF NOT EXISTS agy_routes (thread TEXT PRIMARY KEY,route TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS agy_process_pins (thread TEXT PRIMARY KEY,pinned INTEGER NOT NULL)')
            self.pinned={row['thread'] for row in db.execute('SELECT thread FROM agy_process_pins WHERE pinned=1')}
            db.execute('CREATE TABLE IF NOT EXISTS agy_operation_usage (id TEXT PRIMARY KEY,data TEXT NOT NULL)')
            if 'route' in {row['name'] for row in db.execute('PRAGMA table_info(agy_sessions)')}:db.execute('INSERT OR IGNORE INTO agy_routes SELECT thread,route FROM agy_sessions WHERE route IS NOT NULL')

    @staticmethod
    def _alive(client):
        return not client.closed and getattr(client.process,'poll',lambda:None)() is None

    def _signature(self,cwd,full,options):
        binary=Path.home()/'.local/bin/agy'
        info=binary.stat() if binary.exists() else None
        settings=Path.home()/'.gemini/antigravity-cli/settings.json'
        config=hashlib.sha256(settings.read_bytes()).hexdigest() if settings.is_file() and settings.stat().st_size<=1024*1024 else ''
        return (str(cwd),full,json.dumps(options,sort_keys=True),config,(info.st_mtime_ns,info.st_size) if info else None)

    def invalidate_clients(self,thread=None):
        closing=[]
        with self.clients_lock:
            self.clients_revision+=1
            for key,entry in list(self.clients.items()):
                if thread is not None and key!=thread:continue
                entry['invalid']=True
                if not entry['busy']:closing.append(entry['client']);self.clients.pop(key,None)
        for client in closing:client.close()

    def _reap_clients(self):
        while True:
            time.sleep(20);self._prune_clients()

    def _prune_clients(self):
        closing=[]
        with self.clients_lock:
            idle=sorted([(key,entry) for key,entry in self.clients.items() if not entry['busy']],key=lambda v:v[1]['idle'],reverse=True);count=0
            for key,entry in idle:
                unpinned=key not in self.pinned
                if not self._alive(entry['client']) or unpinned and (count>=self.max_idle or time.monotonic()-entry['idle']>self.idle_seconds):closing.append(entry['client']);self.clients.pop(key,None)
                if unpinned:count+=1
        for client in closing:client.close()

    def pin_action(self,body):
        thread=identifier(body.get('thread'));record=self.store.get(thread);value=body.get('pinned')
        if type(value) is not bool or record['archived']:raise ValueError('请在有效会话中设置 CLI 常驻。')
        with self.clients_lock:
            with self.store.connect() as db:db.execute('INSERT OR REPLACE INTO agy_process_pins VALUES (?,?)',(thread,int(value)))
            if value:self.pinned.add(thread)
            else:self.pinned.discard(thread)
            entry=self.clients.get(thread);client=entry['client'] if entry and not entry['invalid'] and self._alive(entry['client']) else None
        return {'pinned':value,'state':'available' if client else 'unknown','suffix':str(client.process.pid)[-2:] if client else ''}

    def _take_client(self,thread,cwd,full,options,session,update,permission):
        revision=self.clients_revision;signature=self._signature(cwd,full,options);closing=None
        with self.clients_lock:
            entry=self.clients.get(thread)
            if entry and (entry['busy'] or entry['invalid'] or entry['signature']!=signature or entry['session']!=session or not self._alive(entry['client'])):
                if entry['busy']:raise AcpError('该会话执行器仍在使用，请稍后重试。')
                closing=entry['client'];self.clients.pop(thread,None);entry=None
            if entry:
                entry['busy']=True;entry['client'].update=update;entry['client'].permission=permission
        if closing:closing.close()
        return entry,signature,revision

    def _release_client(self,thread,entry,healthy):
        client=entry['client'];closing=[]
        with self.clients_lock:
            if healthy and not entry['invalid'] and self._alive(client):
                entry['busy']=False;entry['idle']=time.monotonic()
                client.update=lambda _:None;client.permission=lambda _:{'outcome':{'outcome':'cancelled'}}
                idle=sorted([(key,value) for key,value in self.clients.items() if not value['busy'] and key not in self.pinned],key=lambda v:v[1]['idle'],reverse=True)
                for key,value in idle[self.max_idle:]:self.clients.pop(key,None);closing.append(value['client'])
            else:
                if self.clients.get(thread) is entry:self.clients.pop(thread,None)
                closing.append(client)
        for value in closing:value.close()

    def model_options(self, refresh=False):
        with self.catalog_lock:
            if self.catalog_value is not None and not refresh:return self.catalog_value
            empty={'catalog':{'data':[]},'permission_modes':[],'permission_labels':{},'default_model':None,'default_permission':None}
            if not refresh and time.monotonic()<self.catalog_retry_at:return empty
            client=None
            try:
                saved=self.directory/'capabilities-session'
                session=saved.read_text().strip() if saved.is_file() else None
                client=Client(self.directory,launch_options=self.management.launch_options());result=client.open(session);self.catalog_value=catalog(result)
                if not session:saved.write_text(client.session);saved.chmod(0o600)
                if not self.catalog_value['catalog']['data']:raise AcpError('Antigravity 尚未返回可用模型，请在云端完成登录或账号验证。')
                self.catalog_value['native_permission_modes']=list(self.catalog_value['permission_modes'])
                labels={'default':['默认确认','遵循原生全局工具策略'],'accept-edits':['自动编辑','自动批准项目内文件编辑；命令仍按工具策略审核'],'plan':['计划模式','先分析和规划'],'auto':['自动模式','由原生沙箱与自动审核决定是否放行']}
                self.catalog_value['permission_labels'].update({k:v for k,v in labels.items() if k in self.catalog_value['permission_modes']})
                if self.management.features()['fullAccess']:
                    self.catalog_value['permission_modes'].append('bypassPermissions')
                    self.catalog_value['permission_labels']['bypassPermissions']=['完全访问','使用原生跳过审批开关；保留原生明确的权限规则']
                self.catalog_error='';self.engine_state='connected';return self.catalog_value
            except (OSError,ValueError) as error:
                self.catalog_error=str(error)[:2400];self.catalog_retry_at=time.monotonic()+30
                return empty
            finally:
                if client:client.close()

    def snapshot(self, refresh=False):
        value=self.model_options(refresh)
        return {**self.store.overview(),'catalog':value['catalog'],
                'capabilities':{'permission_modes':value['permission_modes'],'permission_labels':value['permission_labels'],'default_permission':value['default_permission'],
                    'default_model':value['default_model'],'cli_version':'Antigravity ACP','queue_limit':MAX_PENDING,'claude_accounts':False,'output_protocol':1,
                    'interrupt_queue':True,'history_actions':False,'cli_pinning':True,'native_fork':True,'native_compact':self.management.features().get('compactContext',False),'resources':True,'watch':True,'file_checkpoints':False,'child_task_stop':False,'executor':'antigravity','executor_management':True},
                'executorStatus':{'name':'Antigravity','state':self.engine_state,'message':self.catalog_error,'account':'Google 账号','installed':(Path.home()/'.local/bin/agy').is_file()},
                'subscription':{'state':'unknown','windows':{},'message':'额度以 Antigravity 原生账号信息为准。'},'device':{'hostname':self.device['hostname'],'alias':self.device['alias']}}

    def event_state(self, thread, after, snapshot=False):
        result=self.store.events(thread,after,snapshot=snapshot)
        with self.lock:
            pending=[k for k,v in self.approvals.items() if v['thread']==thread and not v['done'].is_set()]
            active=self.running.get(thread);client=active.get('client') if active else None
        if client is None:
            with self.clients_lock:
                entry=self.clients.get(thread);client=entry['client'] if entry and not entry['invalid'] and self._alive(entry['client']) else None
        context=(result.get('run') or {}).get('metadata',{}).get('context',{'state':'unknown'})
        with self.clients_lock:pinned=thread in self.pinned
        result.update(context=context,subscription={'state':'unknown','windows':{}},pendingQuestions=pending,
                      cliProcess={'state':'available','suffix':str(client.process.pid)[-2:],'pinned':pinned} if client and not client.closed else {'state':'unknown','pinned':pinned})
        return result

    def accounts_action(self, body):
        if body.get('action')=='usage':return self.quota()
        return {'default':'default','accounts':[{'id':'default','name':'Google 账号'}],'message':'账号由当前服务器的 Antigravity CLI 管理。'}

    def quota(self):
        if self.quota_value and time.monotonic()-self.quota_at<60:return self.quota_value
        if not self.quota_lock.acquire(blocking=False):return self.quota_value or {'state':'unknown','groups':[],'windows':{},'message':'正在读取 Antigravity 额度…'}
        try:
            if self.quota_value and time.monotonic()-self.quota_at<60:return self.quota_value
            result=subprocess.run([str(Path.home()/'.local/bin/agy'),'usage','--json'],capture_output=True,timeout=20)
            if result.returncode or len(result.stdout)>1024*1024:raise ValueError('quota unavailable')
            raw=json.loads(result.stdout)
            if raw.get('status')!='SUCCESS':raise ValueError('quota unavailable')
            from datetime import datetime
            import math
            groups=[]
            for group in raw.get('command',{}).get('data',{}).get('groups',[])[:16]:
                buckets=[]
                for item in group.get('buckets',[])[:8]:
                    fraction=item.get('remaining_fraction')
                    if type(fraction) not in (int,float) or not math.isfinite(fraction) or not 0<=fraction<=1:continue
                    reset=None
                    try:
                        value=datetime.fromisoformat(item.get('reset_time','').replace('Z','+00:00'))
                        if value.tzinfo and value.timestamp()>0:reset=value.timestamp()
                    except (ValueError,AttributeError,TypeError):pass
                    buckets.append({'id':str(item.get('id',''))[:80],'name':str(item.get('name') or item.get('window') or '额度')[:120],'window':str(item.get('window',''))[:40],'remaining_percent':fraction*100,'resets_at':reset})
                if buckets:groups.append({'name':str(group.get('name') or '模型额度')[:120],'description':str(group.get('description',''))[:800],'buckets':buckets})
            if not groups:raise ValueError('quota unavailable')
            self.quota_value={'state':'available','groups':groups,'windows':{},'source':'antigravity-cli','sampled_at':time.time(),'message':''};self.quota_at=time.monotonic()
            return self.quota_value
        except (OSError,ValueError,subprocess.SubprocessError):
            self.quota_at=time.monotonic()-45
            return {**(self.quota_value or {'groups':[],'windows':{}}),'state':'cached' if self.quota_value else 'unknown','message':'Antigravity 额度暂不可用，稍后自动重试。'}
        finally:self.quota_lock.release()

    def create_thread(self, body):
        options=self.model_options();model=body.get('model') or options['default_model']
        if model not in {m['id'] for m in options['catalog']['data']}:raise ValueError(self.catalog_error or '请先获取可用模型。')
        existed=False
        if body.get('id'):
            with self.store.connect() as db:existed=db.execute('SELECT 1 FROM threads WHERE id=?',(identifier(body['id']),)).fetchone() is not None
        row=self.store.create({**body,'model':model})
        if row['archived']:raise ValueError('会话已归档，请先恢复。')
        if not existed:
            permission=body.get('permission') if body.get('permission') in options['permission_modes'] else options['default_permission']
            self.store.options(row['id'],body.get('effort','default'),permission)
        from workbench_store import Store
        return Store.describe(self.store.get(row['id']))

    def config_action(self, body):
        root=Path.home()/'.gemini';folder=root/'antigravity-cli';path=folder/'settings.json'
        with self.config_lock:
            for parent in (root,folder):
                if parent.is_symlink():raise ValueError('原生设置目录不能是符号链接。')
            if path.is_symlink():raise ValueError('原生设置不能是符号链接。')
            if path.exists() and (not path.is_file() or path.stat().st_uid!=os.geteuid() or path.stat().st_size>1024*1024):raise ValueError('原生设置文件不可安全读取。')
            data=path.read_bytes() if path.exists() else None
            version=hashlib.sha256(data).hexdigest() if data is not None else 'missing'
            if body['action']=='executor-config-read':return {'path':str(path),'version':version,'text':data.decode('utf-8-sig') if data else '{}\n'}
            if body.get('version')!=version:raise ValueError('设置已被其他程序修改，请重新读取后再保存。')
            text=body.get('text')
            if not isinstance(text,str) or len(text.encode())>1024*1024 or not isinstance(json.loads(text),dict):raise ValueError('设置必须是有效的 JSON 对象。')
            folder.mkdir(parents=True,exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=folder,delete=False) as out:
                staged=Path(out.name)
                try:out.write(text.encode());out.flush();os.fsync(out.fileno());os.chmod(staged,0o600);os.replace(staged,path)
                finally:staged.unlink(missing_ok=True)
            self.management.invalidate()
            return {'saved':True,'version':hashlib.sha256(text.encode()).hexdigest()}

    def install_action(self, body):
        with self.config_lock:
            if self.install_state['state']=='installing':return dict(self.install_state)
            if body['action']=='executor-install-status' and self.install_state['state'] in ('installed','error'):return dict(self.install_state)
            if body['action']=='executor-install-status' and (Path.home()/'.local/bin/agy').is_file():return {'state':'installed','message':'已检测到 Antigravity CLI。'}
            if body['action']=='executor-install-status':return dict(self.install_state)
            if self.workers:raise ValueError('请先等待当前执行任务完成。')
            self.install_state={'state':'installing','message':'正在准备安装…'}
            def run():
                from antigravity_runtime import install_cli
                def progress(text):
                    with self.config_lock:self.install_state['message']=text
                try:
                    version=install_cli(progress)
                    with self.config_lock:self.install_state={'state':'installed','message':'Antigravity '+version+' 安装完成，请完成云端登录。'};self.management.features_cache=None;self.management.invalidate()
                except Exception as error:
                    with self.config_lock:self.install_state={'state':'error','message':str(error)[:600]}
            threading.Thread(target=run,daemon=True,name='agy-install').start()
            return dict(self.install_state)

    def usage_report(self, days, zone):
        from datetime import datetime,timedelta,timezone
        from zoneinfo import ZoneInfo,ZoneInfoNotFoundError
        from workbench_usage import FIELDS,counters
        if str(days) not in ('7','30','90') or not isinstance(zone,str) or len(zone)>80:raise ValueError('统计参数无效。')
        try:tz=ZoneInfo(zone)
        except (ValueError,ZoneInfoNotFoundError):raise ValueError('统计时区无效。') from None
        now=datetime.now(timezone.utc);end=now.astimezone(tz).date();start=end-timedelta(days=int(days)-1)
        blank=lambda:{key:0 for key in FIELDS};total=blank();daily={str(start+timedelta(days=i)):blank() for i in range(int(days))};models={};sessions=set()
        with self.store.connect() as db:rows=db.execute("SELECT data FROM run_metadata WHERE json_type(data,'$.usage')='object' UNION ALL SELECT data FROM agy_operation_usage").fetchall()
        for row in rows:
            value=json.loads(row['data']);stamp=value.get('completedAt')
            if not isinstance(stamp,(int,float)):continue
            date=str(datetime.fromtimestamp(stamp/1000,timezone.utc).astimezone(tz).date())
            if date not in daily:continue
            count=counters(value['usage']);model=models.setdefault(value.get('model','Antigravity'),blank());sessions.add(value.get('nativeSession'))
            for key in FIELDS:
                for target in (total,daily[date],model):target[key]+=count[key]
        return {'days':int(days),'timezone':zone,'start':str(start),'end':str(end),'updatedAt':int(now.timestamp()*1000),'totals':total,'daily':[{'date':date,**v} for date,v in daily.items()],'models':[{'model':name,**v} for name,v in models.items()],'coverage':{'sessions':len(sessions),'missingSessions':0,'skippedRecords':0},'source':'antigravity-acp'}

    def start(self, body):
        thread=self.store.get(identifier(body.get('thread')));run=identifier(body.get('requestId'))
        if thread['target']=='server' and (not thread['workspace'] or not Path(thread['workspace']).is_absolute() or not Path(thread['workspace']).is_dir()):raise ValueError('请先选择有效的云端项目目录。')
        if thread['target']=='local' and thread['workspace'] and self.platform=='windows':
            path=PureWindowsPath(thread['workspace'])
            if not path.is_absolute() or '..' in path.parts:raise ValueError('请选择有效的本机绝对目录。')
        if body.get('answer') is not None:raise ValueError('请在当前 Antigravity 权限卡片上处理批准请求。')
        text=body.get('text','');attachments=body.get('attachments',[])
        if not isinstance(text,str) or len(text)>1000000 or (not text.strip() and not attachments):raise ValueError('请输入消息或添加附件。')
        if not isinstance(attachments,list) or len(attachments)>5:raise ValueError('一次最多添加5个附件。')
        size=0
        for item in attachments:
            if not isinstance(item,dict) or item.get('type') not in ('image','document'):raise ValueError('附件格式无效。')
            source=item.get('source',{})
            if not isinstance(source,dict):raise ValueError('附件来源不受支持。')
            if item['type']=='image' and (source.get('type')!='base64' or not source.get('data')
                    or source.get('media_type') not in ('image/png','image/jpeg','image/gif','image/webp')):
                raise ValueError('图片内容为空或格式不支持，请重新添加 PNG、JPEG、GIF 或 WebP 图片。')
            if source.get('type')=='base64':
                if not isinstance(source.get('data'),str) or len(source['data'])>20*1024*1024:raise ValueError('附件过大。')
                try:size+=len(base64.b64decode(source['data'],validate=True))
                except ValueError:raise ValueError('附件内容无效。') from None
                if item['type']!='image':raise ValueError('当前支持图片和文本附件，其他文件请放入项目目录后让执行器读取。')
            elif source.get('type')!='text':raise ValueError('附件来源不受支持。')
            else:size+=len(str(source.get('data','')).encode())
        if size>14*1024*1024:raise ValueError('附件总大小超过14 MiB。')
        model=str(body.get('model') or thread['model']);options=self.model_options()
        if model not in {m['id'] for m in options['catalog']['data']}:raise ValueError(self.catalog_error or '请选择 Antigravity 的可用模型。')
        self.check_model(model)
        permission=body.get('permission') or options['default_permission']
        if permission not in options['permission_modes']:raise ValueError('请选择 Antigravity 支持的执行模式。')
        effort=body.get('effort','default')
        if effort!='default' and effort not in options.get('native_variants',{}).get(model,{}):raise ValueError('这个模型不支持所选思考强度。')
        delivery=body.get('delivery','queue')
        if delivery not in ('queue','now'):raise ValueError('发送方式无效。')
        payload={'text':text,'attachments':attachments,'model':model,'effort':effort,'permission':permission}
        with self.lock:
            if self.management.job and self.management.job['state']=='running':raise ValueError('原生维护操作尚未完成，请稍后发送。')
            if delivery=='now' and any(v['thread']==thread['id'] and not v['done'].is_set() for v in self.approvals.values()):raise ValueError('请先处理当前权限确认。')
            result=self.store.enqueue(thread['id'],run,payload)
            if delivery=='now' and not result.get('duplicate'):result.update(self.prioritize(thread['id'],run,body.get('interruptRun')))
        self.ensure_worker(thread['id']);return result

    def signal_stop(self, state):
        state['stop'].set();self.store.metadata(state['events'].run,{'stopRequestedAt':int(time.time()*1000)})
        if state.get('client'):
            try:state['client'].cancel()
            except (OSError,ValueError):pass

    def permission_action(self, body):
        thread=identifier(body.get('thread'));request=body.get('request');choice=body.get('option')
        with self.lock:
            pending=self.approvals.get(request)
            if not pending or pending['thread']!=thread or pending['done'].is_set():raise ValueError('此权限请求已结束。')
            if choice not in pending['options']:raise ValueError('权限选项无效。')
            pending['choice']=choice;pending['done'].set()
        return {'ok':True}

    def execute(self, state, body, model):
        thread,events=state['thread'],state['events'];messages=list(thread['messages']);client=None;started=None;acquired=False;entry=None;healthy=False
        events.emit('intent',{'text':body['text'],'attachments':[a.get('title','附件') for a in body['attachments']]})
        setup_clock=time.monotonic();timings={};prior_phase=None;phase_clock=setup_clock
        def phase(name,**extra):
            nonlocal prior_phase,phase_clock
            now=time.monotonic()
            if prior_phase:timings[prior_phase]=round((now-phase_clock)*1000)
            prior_phase=name;phase_clock=now
            self.store.metadata(events.run,{'preparation':{'phase':name,'elapsedMs':round((now-setup_clock)*1000),'timingsMs':dict(timings),**extra}})
        text=[];tools={};sid=None;live=False;environment_sent=False;observed_response=False
        def update(params):
            nonlocal observed_response
            if not live:return
            if sid and params.get('sessionId')!=sid:return
            value=params.get('update',{});kind=value.get('sessionUpdate')
            if kind in ('user_message_chunk','agent_message_chunk','agent_thought_chunk','tool_call','usage_update'):observed_response=True
            content=value.get('content',{})
            if kind in ('agent_message_chunk','agent_thought_chunk') and isinstance(content,dict) and content.get('type')=='text':
                if kind=='agent_message_chunk':text.append(content.get('text',''));events.text(content.get('text',''))
                else:events.thinking(content.get('text',''))
            elif kind in ('tool_call','tool_call_update'):
                key=value.get('toolCallId')
                if not isinstance(key,str):return
                prior=tools.setdefault(key,{});prior.update(value)
                if not prior.get('_started'):
                    raw=prior.get('rawInput');inputs=dict(raw) if isinstance(raw,dict) else {'arguments':raw} if raw is not None else {}
                    locations=prior.get('locations') or []
                    file=next((v.get('path') for v in locations if isinstance(v,dict) and isinstance(v.get('path'),str)),None) or inputs.get('TargetFile') or inputs.get('AbsolutePath') or inputs.get('FilePath')
                    if file:inputs.setdefault('file_path',file)
                    if isinstance(inputs.get('CommandLine'),str):inputs.setdefault('command',inputs['CommandLine'])
                    if prior.get('title'):inputs.setdefault('description',prior['title'])
                    name={'read':'Read','edit':'Edit','execute':'Bash','search':'Grep'}.get(prior.get('kind')) or prior.get('title') or prior.get('kind') or '工具'
                    events.observe({'kind':'tool_use','toolId':key,'toolName':name,'toolInput':inputs});prior['_started']=True
                if prior.get('status') in ('completed','failed') and not prior.get('_ended'):
                    events.observe({'kind':'tool_result','toolId':key,'content':prior.get('rawOutput') or prior.get('content') or '', 'isError':prior['status']=='failed'});prior['_ended']=True
            elif kind=='plan':events.observe({'kind':'plan_update','steps':[{'content':v.get('content',''),'status':v.get('status','pending')} for v in value.get('entries',[])]})
            elif kind=='usage_update':
                used,size=value.get('used'),value.get('size')
                if isinstance(used,int) and isinstance(size,int) and 0<=used<=size and size>0:self.store.metadata(events.run,{'context':{'state':'available','used':used,'limit':size,'model':model,'source':'antigravity-acp'}})
        def permission(params):
            if not live:return {'outcome':{'outcome':'cancelled'}}
            options=[v for v in params.get('options',[]) if isinstance(v,dict) and isinstance(v.get('optionId'),str)]
            if not options:return {'outcome':{'outcome':'cancelled'}}
            request=str(uuid.uuid4());entry={'thread':thread['id'],'options':{v['optionId'] for v in options},'done':threading.Event(),'choice':None}
            with self.lock:self.approvals[request]=entry
            tool=params.get('toolCall',{});self.store.status(events.run,'waiting')
            events.observe({'kind':'permission_request','requestId':request,'toolName':tool.get('title','操作确认'),'input':tool.get('rawInput') or {'locations':tool.get('locations',[]),'content':tool.get('content',[])},'options':[{'id':v['optionId'],'name':v.get('name') or v['optionId'],'kind':v.get('kind')} for v in options]})
            try:
                until=time.monotonic()+900
                while not entry['done'].wait(.2):
                    if state['stop'].is_set() or time.monotonic()>until:return {'outcome':{'outcome':'cancelled'}}
                events.observe({'kind':'permission_resolved','requestId':request,'decision':entry['choice']})
                self.store.status(events.run,'running');return {'outcome':{'outcome':'selected','optionId':entry['choice']}}
            finally:
                with self.lock:self.approvals.pop(request,None)
                if not entry['done'].is_set():events.observe({'kind':'permission_cancelled','requestId':request})
        try:
            if not self.slots.acquire(blocking=False):
                phase('waiting_slot')
                while not self.slots.acquire(timeout=.2):
                    if state['stop'].is_set():raise AcpError('任务已停止。')
            acquired=True
            if state['stop'].is_set():raise AcpError('任务已停止。')
            phase('preparing_device')
            if not self.server.public_enabled or not self.server.registry.enabled(self.digest):raise AcpError('工作空间授权已停用。')
            self.device=self.live_device();manager=self.manager(thread);backend=manager.cloudcli
            with self.store.connect() as db:binding=db.execute('SELECT a.thread,a.session,a.local_initialized,r.route FROM agy_sessions a LEFT JOIN agy_routes r ON r.thread=a.thread WHERE a.thread=?',(thread['id'],)).fetchone()
            route=None
            if thread['target']=='server':cwd=Path(thread['workspace']).resolve();environment=''
            else:
                cwd=self.directory/'native-workspaces'/thread['id'];cwd.mkdir(mode=0o700,parents=True,exist_ok=True)
                route=binding['route'] if binding and binding['route'] else str(uuid.uuid5(uuid.NAMESPACE_URL,'safecode-antigravity:'+thread['id']))
                backend.device=self.device;events.local_prompt_route=route
                environment=backend.workbench_local_instruction(events,str(cwd),thread['workspace'] or None)
            if not cwd.is_dir():raise AcpError('项目目录不存在，请重新选择。')
            if environment and binding and binding['local_initialized']<0:raise AcpError('此本机会话的环境初始化未确认，请新建会话；不会重复拼接环境或冒用云端目录。')
            options=self.management.launch_options();full=body['permission']=='bypassPermissions'
            entry,signature,revision=self._take_client(thread['id'],cwd,full,options,binding['session'] if binding else None,update,permission)
            reused=entry is not None
            if entry:
                phase('reusing_session',reusedProcess=True);client=entry['client'];result=entry['result'];state['client']=client
            else:
                phase('starting_cli',reusedProcess=False)
                client=Client(cwd,update,permission,stop=state['stop'],skip_permissions=full,launch_options=options);state['client']=client
                phase('loading_session' if binding else 'creating_session',reusedProcess=False)
                result=client.open(binding['session'] if binding else None,stop=state['stop'])
                entry={'client':client,'result':result,'session':client.session,'signature':self._signature(cwd,full,options),'busy':True,'invalid':False,'idle':0,'model':None,'mode':None,'effort':None}
                with self.clients_lock:
                    entry['invalid']=revision!=self.clients_revision;self.clients[thread['id']]=entry
            sid=client.session
            if state['stop'].is_set():raise AcpError('任务已停止。')
            with self.store.connect() as db:
                db.execute('INSERT INTO agy_sessions(thread,session,local_initialized) VALUES (?,?,?) ON CONFLICT(thread) DO UPDATE SET session=excluded.session',(thread['id'],sid,binding['local_initialized'] if binding else 0))
                if route:db.execute('INSERT OR REPLACE INTO agy_routes VALUES (?,?)',(thread['id'],route))
            modes=result.get('modes',{});models=result.get('models',{})
            settings=result.get('configOptions',[]);model_setting=next((v for v in settings if v.get('category')=='model' or v.get('id')=='model'),None)
            phase('configuring_model',reusedProcess=reused)
            if model_setting:
                if (entry['model'] or model_setting.get('currentValue'))!=model:
                    client.call('session/set_config_option',{'sessionId':sid,'configId':model_setting['id'],'value':model},timeout=30,stop=state['stop']);entry['effort']=None
                entry['model']=model
                if body.get('effort','default')!='default':
                    thought=next((v for v in settings if v.get('category')=='thought_level' or v.get('id')=='thought_level'),None)
                    if not thought:raise AcpError('当前 Antigravity 未提供独立的思考强度选项。')
                    if entry['effort']!=body['effort']:client.call('session/set_config_option',{'sessionId':sid,'configId':thought['id'],'value':body['effort']},timeout=30,stop=state['stop'])
                    entry['effort']=body['effort']
            elif (entry['model'] or models.get('currentModelId'))!=model:client.call('session/set_model',{'sessionId':sid,'modelId':model},timeout=30,stop=state['stop']);entry['model']=model
            native_mode='default' if body['permission']=='bypassPermissions' else body['permission']
            if (entry['mode'] or modes.get('currentModeId'))!=native_mode:client.call('session/set_mode',{'sessionId':sid,'modeId':native_mode},timeout=30,stop=state['stop'])
            entry['mode']=native_mode
            entry['signature']=self._signature(cwd,full,options)
            if state['stop'].is_set():raise AcpError('任务已停止。')
            phase('inference',reusedProcess=reused)
            self.store.options(thread['id'],body.get('effort','default'),body['permission']);self.store.status(events.run,'running');events.emit('running',{})
            started=time.monotonic();self.store.metadata(events.run,{'beforeCount':len(messages),'model':model,'executor':'antigravity','nativeSession':sid,'permission':body['permission'],'target':thread['target'],'workspace':thread['workspace'],'startedAt':int(time.time()*1000)})
            prompt_text=body['text']
            if environment and not (binding and binding['local_initialized']):prompt_text=environment+'\n\n'+prompt_text
            prompt=[{'type':'text','text':prompt_text}] if prompt_text else []
            saved_content=[{'type':'text','text':body['text']}] if body['text'] else []
            for attachment in body['attachments']:
                source=attachment['source'];saved_content.append(attachment)
                if attachment['type']=='image' and source.get('type')=='base64':prompt.append({'type':'image','data':source['data'],'mimeType':source.get('media_type','image/png')})
                elif source.get('type')=='text':prompt.append({'type':'text','text':source.get('data','')})
                else:raise AcpError('Antigravity 当前仅支持图片和文本附件。')
            messages.append({'role':'user','content':saved_content});self.store.messages(thread['id'],messages,model)
            events.emit('user',{'content':saved_content,'messageIndex':len(messages)-1})
            live=True
            def sent():
                nonlocal environment_sent
                if environment and not (binding and binding['local_initialized']):
                    with self.store.connect() as db:db.execute('UPDATE agy_sessions SET local_initialized=1 WHERE thread=?',(thread['id'],))
                    environment_sent=True
            # A turn can legitimately run longer than fifteen minutes. Transport
            # closure and explicit cancellation still end this request.
            response=client.call('session/prompt',{'sessionId':sid,'prompt':prompt},timeout=None,stop=state['stop'],on_sent=sent)
            if state['stop'].is_set() or response.get('stopReason')=='cancelled':raise AcpError('任务已停止。')
            answer=''.join(text)
            if not answer and not tools:raise AcpError('Antigravity 未返回回复或工具结果，请检查云端账号状态。')
            messages.append({'role':'assistant','content':[{'type':'text','text':answer}]});self.store.messages(thread['id'],messages,model)
            with self.store.connect() as db:db.execute('UPDATE agy_sessions SET local_initialized=1 WHERE thread=?',(thread['id'],))
            self.engine_state='ready'
            usage=response.get('usage') or {};usage_map={source:target for source,target in [('inputTokens','input_tokens'),('outputTokens','output_tokens'),('cachedReadTokens','cache_read_input_tokens'),('cachedWriteTokens','cache_creation_input_tokens'),('thoughtTokens','thinking_tokens')]}
            self.store.metadata(events.run,{'completedAt':int(time.time()*1000),'durationMs':int((time.monotonic()-started)*1000),'afterCount':len(messages),'replyPreview':answer[:512],'outcome':'success','usage':{target:usage[source] for source,target in usage_map.items() if isinstance(usage.get(source),int) and usage[source]>=0}})
            self.store.minimize_input(events.run)
            self.store.append(thread['id'],events.run,'completed',{'status':'completed','response':{'content':[{'type':'text','text':answer}]}},terminal_status='completed')
            healthy=True
        except Exception as error:
            if environment_sent and not observed_response:
                with self.store.connect() as db:db.execute('UPDATE agy_sessions SET local_initialized=-1 WHERE thread=?',(thread['id'],))
            cancelled=state['stop'].is_set();message='任务已停止。' if cancelled else str(error)[:2400] if isinstance(error,(OSError,ValueError)) else 'Antigravity 执行失败，请检查连接后重试。'
            self.store.append(thread['id'],events.run,'failed',{'message':message,'canceled':cancelled},terminal_status='canceled' if cancelled else 'failed',error=message,pause='任务已停止' if cancelled else '当前任务失败，请检查后继续队列')
        finally:
            if entry:self._release_client(thread['id'],entry,healthy and not state['stop'].is_set())
            elif client:client.close()
            if acquired:self.slots.release()
            with self.lock:
                self.running.pop(thread['id'],None)
                priority=self.priority_targets.pop(thread['id'],None)
                if priority and self.store.is_pending(thread['id'],priority['target']):self.store.pause(thread['id'])
