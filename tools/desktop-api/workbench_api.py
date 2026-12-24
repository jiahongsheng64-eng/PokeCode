"""Native PokeCode workbench API. Commands stay in CloudCLI; events are display-only."""
import json
from pathlib import Path, PureWindowsPath
import re
import os
import socket
import stat
import sqlite3
import subprocess
import threading
import time
import uuid
from urllib.parse import parse_qs,urlsplit

from desktop_status import context_status,subscription_status,cli_process_status
from device_bridge import DeviceError,SSH_DEVICE,device_binding,PersonalDevices
from workbench_store import Store,identifier,MAX_PENDING

_lock = threading.Lock()
_services = {}
_capability_lock = threading.Lock()
_capability_cache = {}
_account_logins=None
_account_lock=threading.Lock()

def account_logins():
    global _account_logins
    with _account_lock:
        if _account_logins is None:
            from claude_accounts import Accounts,AccountLogins
            _account_logins=AccountLogins(Accounts())
        return _account_logins


def previous_local_prompt(store, thread):
    """Find the latest confirmed environment included in this branch's history."""
    current, cutoff = thread, None
    seen = set()
    with store.connect() as db:
        for _ in range(100):
            if current in seen:
                raise ValueError('会话分支关系无效')
            seen.add(current)
            row = db.execute(
                "SELECT json_extract(m.data,'$.localPrompt') FROM run_metadata m "
                "JOIN runs r ON r.id=m.run WHERE r.thread=? "
                "AND json_type(m.data,'$.localPrompt')='object' "
                "AND (? IS NULL OR json_type(m.data,'$.beforeCount')='integer' "
                "AND json_extract(m.data,'$.beforeCount')>=0 "
                "AND json_extract(m.data,'$.beforeCount')<?) "
                "ORDER BY r.rowid DESC LIMIT 1", (current, cutoff, cutoff)).fetchone()
            if row:
                return json.loads(row[0])
            branch = db.execute('SELECT source,cut FROM thread_branches WHERE thread=?',
                                (current,)).fetchone()
            if branch is None:
                return {}
            source, cut = branch
            if type(cut) is not int or cut < 0:
                raise ValueError('会话分支位置无效')
            cutoff = cut if cutoff is None else min(cutoff, cut)
            current = source
    raise ValueError('会话分支层级过深')

def native_capabilities(refresh=False):
    """Read only native CLI capabilities, never account credentials or identity."""
    from desktop_gateway import native_cloudcli_options,GatewayError
    with _capability_lock:
        if refresh:
            _capability_cache['expires']=0
        if time.monotonic() >= _capability_cache.get('expires',0):
            modes,version = [],''
            binary = Path.home()/'.local/bin/claude'
            try:
                help_text = subprocess.run([str(binary),'--help'],capture_output=True,text=True,timeout=8,check=True).stdout
                section = re.search(r'--permission-mode\s+<[^>]+>(.*?)(?=\n\s{2,}--?|\Z)',help_text,re.S)
                if section:
                    modes = list(dict.fromkeys(re.findall(r'"([A-Za-z][A-Za-z0-9]{1,39})"',section[1])))
                version = subprocess.run([str(binary),'--version'],capture_output=True,text=True,timeout=8,check=True).stdout.strip()[:80]
            except (OSError,subprocess.SubprocessError):
                pass
            _capability_cache.update(expires=time.monotonic()+(600 if modes else 60),permission_modes=modes,version=version)
        try:
            options=native_cloudcli_options(force=True) if refresh else native_cloudcli_options()
        except (GatewayError,OSError,ValueError,TypeError,AttributeError,KeyError) as error:
            if refresh:
                raise ValueError('更新模型失败，请检查云端 CLI 或稍后重试') from error
            raise
        return {'permission_modes':list(_capability_cache['permission_modes']),
                'cli_version':_capability_cache['version'],'options':options}


def workbench_catalog(catalog, capabilities):
    """Deduplicate aliases using the installed CLI's resolved model identities."""
    rows,seen = [],{}
    options = capabilities['options']
    choices = sorted(catalog.get('data',[]),key=lambda row:0 if row['id'].startswith('claude-') else 2 if row['id'] in ('default','best','opusplan') else 1)
    for row in choices:
        option = options.get(row['id'],{})
        resolved = option.get('behaves_as') or row.get('behaves_as') or row['id']
        if not resolved.startswith('claude-') or (options and resolved not in options):
            continue
        if resolved in seen:
            seen[resolved]['aliases'].append(row['id'])
            continue
        native = options.get(resolved,option)
        label = native.get('label') or row.get('display_name') or row['id']
        entry={**row,'display_name':label,'native_model':resolved,'aliases':[row['id']],
               'description':native.get('description') or row.get('description','')}
        native_levels=[v.get('value') for v in native.get('effort',{}).get('values',[]) if isinstance(v,dict)]
        if native_levels:
            entry['supported_effort_levels']=[v for v in row.get('supported_effort_levels',[]) if v in native_levels]
        rows.append(entry);seen[resolved]=entry
    # A non-native/custom provider still uses its authenticated provider catalog.
    return {'data':rows or catalog.get('data',[]),'has_more':False}


class Events:
    is_workbench = True
    started = True
    send_events = True

    def __init__(self, service, thread, run):
        self.service,self.thread,self.run = service,thread,run
        self.message_id = 'msg_'+uuid.uuid4().hex
        self.wire_lock = threading.Lock()
        self.native_session=None
        self.steering=None
        self.guidance=[]
        self.background_tasks={value['task']:value['status'] for value in service.store.running_tasks(thread)} if hasattr(service.store,'running_tasks') else {}

    def emit(self, kind, payload):
        self.service.store.append(self.thread,self.run,kind,payload)

    def begin_steering(self):
        self.steering=uuid.uuid4().hex
        return self.steering

    def end_steering(self):
        # Serialize the final history fingerprint with an in-flight submission.
        with self.service.lock:
            self.steering=None
            return list(self.guidance)

    def steer(self, run, body):
        token=self.steering
        text=body.get('text','')
        if (not token or self.stop_requested.is_set() or body.get('attachments') or body.get('answer')
                or not isinstance(text,str) or not text.strip() or text.lstrip().startswith(('/', '!'))
                or len(text.encode())>65536 or len(self.guidance)>=63):
            return False
        if any(body.get(k)!=self.initial_options.get(k) for k in ('permission','model','effort','claudeAccount')):
            return False
        directory=Path.home()/'.local/state/safe-code-steer'
        path=directory/token
        with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as conn:
            conn.settimeout(0.8)
            try:
                info=directory.lstat()
                if not stat.S_ISDIR(info.st_mode) or info.st_uid!=os.getuid() or info.st_mode&0o077:return False
                node=path.lstat()
                if not stat.S_ISSOCK(node.st_mode) or node.st_uid!=os.getuid():return False
                conn.connect(str(path))
            except OSError:
                return False
            packet=json.dumps({'id':run,'text':text},ensure_ascii=False).encode()+b'\n'
            if len(packet)>256*1024:return False
            # Never let a lost acknowledgement turn into an automatic second send.
            self.service.store.reserve_steering(self.thread,run)
            try:
                conn.sendall(packet)
                with conn.makefile('rb') as wire:ack=wire.readline(8)
                if ack==b'no\n':
                    self.service.store.status(run,'pending')
                    return False
                if ack!=b'ok\n':raise OSError('Missing acknowledgement')
            except OSError:
                reason='追加消息的接收状态未确认，未自动重发。请先核对当前回复。'
                self.service.store.append(self.thread,run,'failed',{'message':reason},terminal_status='failed',error=reason)
                raise ValueError(reason) from None
        content=[{'type':'text','text':text}]
        self.guidance.append({'role':'user','content':content})
        self.service.store.commit_steering(self.thread,run,self.run,content)
        return True

    def text(self, text):
        self.emit('delta',{'text':text})

    def thinking(self, text):
        self.emit('thinking',{'text':text})

    def observe(self, event):
        session=event.get('sessionId')
        if isinstance(session,str) and re.fullmatch(r'[A-Za-z0-9_-]{1,128}',session) and session!=self.native_session and hasattr(self.service.store,'metadata'):
            self.native_session=session;self.service.store.metadata(self.run,{'nativeSession':session})
        kind = event.get('kind')
        if kind in ('task_started','task_status','task_notification','task_progress') and isinstance(event.get('taskId'),str):
            self.background_tasks[event['taskId']]=event.get('status') or event.get('event') or ('running' if kind=='task_started' else self.background_tasks.get(event['taskId'],'unknown'))
        if kind in ('tool_use','tool_result','task_status','task_notification','permission_request',
                    'permission_resolved','permission_cancelled','status','history_truncated','approval_context',
                    'tool_output','tool_output_delta','tool_progress','tool_update','task_started','task_progress',
                    'plan','plan_update','file_change','artifact','citation','compact'):
            value=dict(event)
            if kind in ('tool_result','tool_use','task_notification','approval_context') and hasattr(self.service.store,'put_artifact'):
                is_input=kind in ('tool_use','approval_context')
                field='toolInput' if kind=='tool_use' else 'input' if kind=='approval_context' else 'content' if value.get('content') is not None else 'output' if 'output' in value else 'toolResult'
                content=value.get(field)
                encoded=json.dumps(content,ensure_ascii=False,default=str)
                media=isinstance(content,list) and any(isinstance(v,dict) and v.get('type') in ('image','document','resource','resource_link') for v in content)
                if len(encoded)>24000 or media:
                    try:
                        value['inputRef' if is_input else 'contentRef']=self.service.store.put_artifact(self.run,'tool-input' if is_input else 'tool-result',content,value.get('toolName') or '完整输出')
                        if is_input and isinstance(content,dict):
                            summary_fields=('command','description','file_path','path','pattern','query','taskId','subject','status','cwd')
                            value[field]={k:v[:2000] if isinstance(v,str) else v for k,v in content.items() if k in summary_fields and isinstance(v,(str,int,float,bool))}
                        else:
                            value[field]=encoded[:12000] if not media else '此工具返回了图片或文件，请展开查看。'
                        value['previewTruncated']=True
                    except (ValueError,OSError,sqlite3.Error):
                        value['fullOutputUnavailable']=True
                        if is_input:value['inputUnavailable']=True
            self.emit('activity',{'event':value})

    def disconnected(self):
        return False

    def question_closed(self, card):
        self.service.store.expire_question(self.thread,self.run,card)

    def retain_background_socket(self, socket, session):
        from workbench_tasks import retain_background
        return retain_background(self,socket,session)

    def queue_ping(self):
        pass

    def ping_if_idle(self, finished):
        return True


class Service:
    def __init__(self, handler, executor='claude'):
        self.server = handler.server
        self.digest,self.platform,self.device = handler.digest,handler.platform,handler.device
        self.proof = handler.headers.get('X-SafeCode-Device-Proof','')
        self.directory = self.server.root/'sessions'/(self.digest+'-'+self.platform+'-'+self.device['id'])
        self.executor=executor
        if executor=='antigravity':self.directory=self.directory/'antigravity'
        self.directory.mkdir(mode=0o700,parents=True,exist_ok=True)
        self.store = Store(self.directory)
        self.native_history=None
        personal=PersonalDevices(self.server.root).record(self.digest,missing_ok=True)
        if executor=='claude' and personal and personal['id']==self.device['id']:
            from workbench_cloudcli import NativeHistory
            self.native_history=NativeHistory(self)
        self.running = {}
        self.workers = set()
        self.server_managers = {}
        self.background_controls=set()
        self.background_watchers={}
        self.priority_targets={}
        self.lock = threading.Lock()
        from workbench_replication import Replication
        self.replication=Replication(self)
        with self.store.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS thread_accounts (thread TEXT PRIMARY KEY, account TEXT NOT NULL)")
        from workbench_tasks import shell_outputs
        live_shells=shell_outputs() if executor=='claude' else {}
        # A restart leaves intent visible and never re-executes an unconfirmed run.
        with self.store.connect() as db:
            threads=[r[0] for r in db.execute("SELECT DISTINCT thread FROM runs WHERE status IN ('pending','queued','running','waiting')")]
            for thread in threads:
                db.execute('INSERT OR REPLACE INTO queue_state VALUES (?,1,?)',(thread,'服务已重启，请核对后继续队列'))
            db.execute("UPDATE runs SET status='interrupted',error='服务已重启，请检查后继续；未自动重发任务。' "
                       "WHERE status IN ('queued','running','waiting','steering')")
            for row in db.execute("SELECT * FROM task_state WHERE status IN ('running','started','task_started','pending','queued') OR (status='unknown' AND COALESCE(json_extract(data,'$.status'),json_extract(data,'$.event'),'unknown')<>'unknown')").fetchall():
                event=json.loads(row['data'])
                if event.get('taskType')=='local_bash' and row['task'] in live_shells.get(event.get('sessionId'),()):
                    continue
                event.update(kind='task_status',status='unknown',content='状态服务已重启，后台结果未确认。')
                db.execute('UPDATE task_state SET status=?,data=? WHERE thread=? AND task=?',('unknown',json.dumps(event,ensure_ascii=False),row['thread'],row['task']))
                db.execute('INSERT INTO events(thread,run,data) VALUES (?,?,?)',(row['thread'],row['run'],json.dumps({'kind':'activity','run':row['run'],'at':int(time.time()*1000),'event':event},ensure_ascii=False)))
            for row in db.execute("SELECT run,data FROM run_metadata WHERE json_extract(data,'$.checkpoint.state')='captured'").fetchall():
                value=json.loads(row['data']);value['checkpoint']={'state':'unavailable','count':0,'reason':'状态服务重启后未能核实执行结束时的文件状态'}
                db.execute('UPDATE run_metadata SET data=? WHERE run=?',(json.dumps(value,ensure_ascii=False),row['run']))

    def live_device(self):
        binding=device_binding(self.server,self.digest,self.device['id'])
        return binding.chat_binding(self.digest,self.platform,self.device['id'],self.proof)

    def browse_directory(self, body):
        from workbench_files import directories
        try:
            device=self.live_device() if body.get('target')=='local' else self.device
        except DeviceError:
            raise ValueError('本机设备连接暂不可用，请恢复连接后重试') from None
        home=self.server.config['cloudcli']['projectPath']
        return directories(device,body,home)

    def project_action(self, body):
        action=body.get('action')
        if action=='create':
            # Names and directories are validated before any project record is saved.
            from workbench_store import project_values
            project_values(body.get('target'),body.get('workspace'),body.get('name',''))
            folder=self.browse_directory({'target':body['target'],'path':body['workspace'],'action':'validate'})
            return self.store.create_project({**body,'workspace':folder['path']})
        return self.store.update_project(body.get('projectId'),body)

    def manager(self, thread):
        if thread['target']=='local':
            return self.server.account(self.digest,self.platform,self.device)
        from server import PublicManager
        workspace = Path(thread['workspace']).expanduser()
        if not workspace.is_absolute() or not workspace.is_dir():
            raise ValueError('云端项目目录不存在，请重新选择')
        root=self.store.branch_root(thread['id']) if hasattr(self.store,'branch_root') else thread['id']
        with self.lock:
            if root not in self.server_managers:
                folder = self.directory/'workbench-server'/root
                folder.mkdir(mode=0o700,parents=True,exist_ok=True)
                cfg = {**self.server.config,'instance':uuid.uuid4().hex,'clientPlatform':self.platform,'pairedDevice':None,
                       'cloudcli':{**self.server.config['cloudcli'],'projectPath':str(workspace.resolve()),'hostControl':None}}
                manager = PublicManager(folder,cfg,review_prompt=self.server.review_prompt)
                manager.cloudcli.parallel = True
                self.server_managers[root] = manager
            return self.server_managers[root]

    def start(self, body):
        if getattr(self,'native_history',None):self.native_history.ensure(identifier(body.get('thread')))
        thread = self.store.get(identifier(body.get('thread')))
        run = identifier(body.get('requestId'))
        model = str(body.get('model') or thread['model'])
        answer = body.get('answer')
        delivery=body.get('delivery','queue')
        if delivery not in ('queue','now') or delivery=='now' and answer is not None:
            raise ValueError('发送方式无效')
        if delivery=='now':
            last=thread['messages'][-1] if thread['messages'] else {}
            if last.get('role')=='assistant' and any(c.get('type')=='tool_use' for c in last.get('content',[]) if isinstance(c,dict)):
                raise ValueError('请先处理当前确认，再立即发送')
        if answer is not None and not isinstance(answer,dict):
            raise ValueError('确认格式无效')
        if isinstance(answer,dict):
            previous=thread['messages'][-1] if thread['messages'] else {}
            cards={c.get('id'):c for c in previous.get('content',[]) if isinstance(c,dict) and c.get('type')=='tool_use'}
            if previous.get('role')!='assistant' or answer.get('id') not in cards:
                raise ValueError('原交互已结束，请刷新后继续')
            if self.store.question_closed(thread['id'],answer['id']):
                raise ValueError('此操作确认已在执行端结束，请重新执行该轮任务')
            value=answer.get('value')
            card=cards[answer['id']]
            if not isinstance(value,dict) or not isinstance(value.get('note',''),str) or len(value.get('note',''))>4096:
                raise ValueError('确认内容或拒绝说明格式无效')
            if answer.get('declined') is not True:
                if not isinstance(value,dict):
                    raise ValueError('确认格式无效')
                if card.get('name')=='ExitPlanMode':
                    if type(value.get('approved')) is not bool:
                        raise ValueError('请明确批准或拒绝当前计划')
                else:
                    expected={q['question'] for q in card.get('input',{}).get('questions',[])}
                    values=value.get('answers')
                    if not isinstance(values,dict) or set(values)!=expected or any(not isinstance(v,str) or not v.strip() or len(v)>4096 for v in values.values()):
                        raise ValueError('请完整回答当前卡片中的问题')
            model=thread['model']
            body={**body,'model':model,'effort':thread.get('effort','default'),'permission':thread.get('permission','bypassPermissions')}
            if cards[answer['id']].get('name')=='ExitPlanMode' and isinstance(value,dict) and value.get('approved') is True:
                body['permission']='manual' if 'manual' in native_capabilities()['permission_modes'] else 'default'
        allowed = self.server.registry.model_policy(self.digest)
        if allowed is not None and model not in allowed:
            resolved,_ = self.server.account(self.digest,self.platform,self.device).cloudcli.resolve_model(model)
            if resolved not in allowed:
                raise ValueError('当前 Key 不允许使用该模型')
        text = body.get('text','')
        if not isinstance(text,str) or len(text)>1000000:
            raise ValueError('消息格式无效或过长')
        if not text.strip() and not isinstance(answer,dict) and not body.get('attachments'):
            raise ValueError('请输入消息或添加附件')
        attachments=body.get('attachments',[])
        if not isinstance(attachments,list) or len(attachments)>5 or any(not isinstance(a,dict) or a.get('type') not in ('image','document') for a in attachments):
            raise ValueError('附件格式无效或数量超过5个')
        # Validate the explicit project root before recording any side-effect intent.
        if thread['workspace']:
            if thread['target']=='local' and self.platform=='windows':
                path = PureWindowsPath(thread['workspace'])
                if not path.is_absolute() or '..' in path.parts:
                    raise ValueError('请选择有效的本机绝对目录')
            elif thread['target']=='server' and not Path(thread['workspace']).is_dir():
                raise ValueError('云端目录不存在')
        elif thread['target']=='server':
            raise ValueError('请先填写云端项目目录')
        capability = native_capabilities()
        permission = body.get('permission',thread.get('permission','bypassPermissions'))
        if not isinstance(permission,str) or permission not in capability['permission_modes']:
            raise ValueError('当前 Claude CLI 不支持这个权限模式，请刷新后选择')
        effort = body.get('effort',thread.get('effort','default'))
        if not isinstance(effort,str):
            raise ValueError('模型强度无效')
        if effort!='default':
            catalog = self.server.account(self.digest,self.platform,self.device).catalog()
            choice = next((r for r in catalog.get('data',[]) if r['id']==model),None)
            if choice is None or effort not in choice.get('supported_effort_levels',[]):
                raise ValueError('这个模型不支持所选强度，请重新选择')
        payload={name:body[name] for name in ('text','attachments','answer') if name in body}
        if isinstance(body.get('clientCheckpointRoot'),str):
            payload['clientCheckpointRoot']=body['clientCheckpointRoot']
        payload.update(model=model,effort=effort,permission=permission)
        with self.lock:
            account=self.execution_account(thread['id'],body.get('claudeAccount'))
            self.replication.assert_owner(thread['id'])
            payload['claudeAccount']=account
            result=self.store.enqueue(thread['id'],run,payload)
            if self.native_history is not None and not result.get('duplicate'):
                with self.store.connect() as db:db.execute('INSERT OR REPLACE INTO thread_accounts VALUES (?,?)',(thread['id'],account))
            if delivery=='now' and not result.get('duplicate'):
                result.update(self.prioritize(thread['id'],run,body.get('interruptRun'),new_input=True))
        self.ensure_worker(thread['id'])
        return result

    def execution_account(self,thread,selected=None):
        if self.native_history is None:
            if selected not in (None,'default'):raise ValueError('多账号仅在个人SSH工作空间开放')
            return 'default'
        from claude_accounts import Accounts
        accounts=Accounts()
        with self.store.connect() as db:
            saved=db.execute('SELECT account FROM thread_accounts WHERE thread=?',(thread,)).fetchone()
            account=selected or (saved['account'] if saved else accounts.read()['default']);accounts.get(account)
            if account!=(saved['account'] if saved else 'default'):
                active=db.execute("SELECT 1 FROM runs WHERE thread=? AND status IN ('pending','queued','running','waiting')",(thread,)).fetchone()
                tasks=db.execute("SELECT 1 FROM task_state WHERE thread=? AND status IN ('running','started','task_started','pending','queued','unknown','stopping')",(thread,)).fetchone()
                if active or tasks:raise ValueError('请等待当前会话及子任务结束后再更换账号')
            if account!='default' and not accounts.runtime_ready():raise ValueError('多账号执行组件需要更新，未切换执行账号')
            if account!='default' and not accounts.auth_status(account)['loggedIn']:raise ValueError('所选Claude账号尚未登录，请先在账号管理完成授权')
        return account

    def accounts_action(self,body):
        if self.native_history is None:raise ValueError('多账号仅在个人SSH工作空间开放')
        login=account_logins();accounts=login.accounts;action=body.get('action','list');account=body.get('account','default')
        if action=='list':return accounts.read()
        if action=='usage':
            accounts.get(account)
            from claude_usage import quota_status
            # Only the current automatic mode or an explicit manual refresh can sample.
            manual = body.get('refresh') is True and body.get('manual') is True
            automatic = body.get('mode') == 'automatic' and not manual
            return quota_status(account, refresh=manual or automatic, automatic=automatic)
        if action=='create':return accounts.create(body.get('name'))
        if action=='status':return accounts.auth_status(account)
        if action=='rename':accounts.rename(account,body.get('name'));return {'ok':True}
        if action=='default':accounts.choose_default(account);return {'ok':True}
        if action=='login-status':return login.snapshot(account)
        if action=='login-code':return login.code(account,body.get('code'))
        if action=='login-cancel':return login.cancel(account)
        if action=='login':
            # Reauthentication must not race tasks using the same credentials.
            with self.store.connect() as db:
                active=db.execute("SELECT 1 FROM runs r JOIN run_inputs i ON i.id=r.id WHERE r.status IN ('pending','queued','running','waiting') AND COALESCE(json_extract(i.body,'$.claudeAccount'),'default')=? LIMIT 1",(account,)).fetchone()
                if active:raise ValueError('此账号仍有任务，请结束后再重新登录')
            return login.start(account)
        raise ValueError('未知Claude账号操作')

    def ensure_worker(self, thread):
        with self.lock:
            if thread in self.workers or thread in self.background_controls:
                return
            self.workers.add(thread)
        threading.Thread(target=self.drain,args=(thread,),daemon=True,name='workbench-queue').start()

    def drain(self, thread_id):
        while True:
            with self.lock:
                if thread_id in self.background_controls:
                    self.workers.discard(thread_id);return
                try:
                    item=self.store.claim(thread_id)
                except (OSError,sqlite3.Error,ValueError):
                    self.workers.discard(thread_id)
                    return
                if item is None:
                    self.workers.discard(thread_id)
                    return
                previous=self.background_watchers.pop(thread_id,None)
                if previous:
                    previous['stop'].set()
                    try:previous['socket'].close(timeout=1)
                    except Exception:pass
                self.store.supersede_checkpoints(thread_id,item['id'])
                thread=self.store.get(thread_id)
                events=Events(self,thread_id,item['id'])
                events.permission_mode=item['body']['permission']
                events.claude_account=item['body'].get('claudeAccount','default')
                state={'events':events,'thread':thread,'stop':threading.Event(),'manager':None,'created':item['created']}
                events.stop_requested=state['stop']
                self.running[thread_id]=state
            try:
                self.execute(state,item['body'],item['body']['model'])
            except Exception:
                try:
                    self.store.status(events.run,'interrupted','任务状态未确认，待处理队列已暂停。')
                    self.store.pause(thread_id,'任务状态未确认，请核对后继续')
                    events.emit('failed',{'message':'任务状态未确认，待处理队列已暂停。'})
                finally:
                    with self.lock:
                        self.running.pop(thread_id,None)
                        self.workers.discard(thread_id)
                return

    def execute(self, state, body, model):
        thread,events = state['thread'],state['events']
        events.initial_options=body
        events.workbench_target = thread['target']
        manager = None
        messages = list(thread['messages'])
        record = {'model':model,'outcome':'success','status':200,'wait_ms':0,'duration_ms':None}
        enqueued = time.monotonic()
        started = None
        saved=False
        staged=False
        file_checkpoint=None
        if not isinstance(body.get('answer'),dict):
            events.emit('intent',{'text':body.get('text',''),'attachments':[a.get('title','附件') for a in body.get('attachments',[]) if isinstance(a,dict)]})
        try:
            if thread['target'] == 'local':
                events.previous_local_prompt = previous_local_prompt(self.store, thread['id'])

                events.local_prompt_route = events.previous_local_prompt.get('route') or thread['id']
            if hasattr(self.store,'metadata'):
                self.store.metadata(events.run,{'beforeCount':len(messages),'model':model,'effort':body.get('effort','default'),
                    'permission':events.permission_mode,'target':thread['target'],'workspace':thread['workspace'],
                    'createdAt':int(state.get('created',time.time())*1000),'claudeAccount':body.get('claudeAccount','default')})
            with self.server.queue.slot(self.digest,state['stop'].is_set):
                if not self.server.public_enabled or not self.server.registry.enabled(self.digest):
                    raise ValueError('Key 已停用或额度不足')
                self.device=self.live_device()
                manager = state['manager'] = self.manager(thread)
                if getattr(self,'native_history',None):self.native_history.attach(manager,thread)
                events.replica_resume=self.replication.resume(thread)
                events.replica_project=self.replication.execution_project(thread)
                events.unified_history=bool(self.replication.row(thread['id']))
                started = time.monotonic()
                self.store.status(events.run,'running')
                if hasattr(self.store,'metadata'):
                    self.store.metadata(events.run,{'startedAt':int(time.time()*1000)})
                    from workbench_checkpoints import capture
                    file_checkpoint=capture(self,thread,events.run,body)
                events.emit('running',{})
                self.store.options(thread['id'],body.get('effort','default'),events.permission_mode)
                content = [{'type':'text','text':body.get('text','')}]
                answer = body.get('answer')
                if isinstance(answer,dict):
                    prior = messages[-1] if messages else {}
                    calls = {x.get('id') for x in prior.get('content',[]) if isinstance(x,dict) and x.get('type')=='tool_use'}
                    if answer.get('id') not in calls:
                        raise ValueError('原交互已失效，请刷新后重试')
                    content = [{'type':'tool_result','tool_use_id':answer['id'],'content':json.dumps(answer.get('value'),ensure_ascii=False),
                                **({'is_error':True} if answer.get('declined') is True else {})}]
                attachments = body.get('attachments',[])
                if not isinstance(attachments,list) or len(attachments)>5:
                    raise ValueError('一次最多添加5个附件')
                for attachment in attachments:
                    if not isinstance(attachment,dict) or attachment.get('type') not in ('image','document'):
                        raise ValueError('不支持的附件格式')
                    content.append(attachment)
                messages.append({'role':'user','content':content})
                system = ''
                if thread['target']=='local' and thread['workspace']:
                    system = '# Environment\nYou have been invoked in the following environment:\n- Primary working directory: '+thread['workspace']+'\n'
                tools = [{'name':name,'description':'Interactive confirmation from the original run','input_schema':{'type':'object','additionalProperties':True}}
                         for name in ('AskUserQuestion','ExitPlanMode')]
                data = {'model':model,'max_tokens':32000,'stream':True,'messages':messages,'system':system,'tools':tools}
                branch=self.store.branch(thread['id']) if hasattr(self.store,'branch') else None
                if branch:
                    data['_workbench_source']=self.replication.scope(branch['source'])
                    sources=[];seen={thread['id']}
                    while branch:
                        source=branch['source']
                        if source in seen or len(sources)>=100:raise ValueError('会话分支关系无效')
                        seen.add(source);sources.append(self.replication.scope(source));branch=self.store.branch(source)
                    data['_workbench_sources']=sources
                if body.get('effort',thread.get('effort','default'))!='default':
                    data['output_config']={'effort':body.get('effort',thread.get('effort'))}
                if not isinstance(answer,dict):
                    self.store.messages(thread['id'],messages,model)
                    staged=True
                events.emit('user',{'content':Store.presentation_content(content,len(messages)-1),'messageIndex':len(messages)-1,
                                    'attachments':[a.get('title','附件') for a in attachments],
                                    'answer':{'note':answer.get('value',{}).get('note','')} if isinstance(answer,dict) and isinstance(answer.get('value'),dict) else None})
                manager.accounting.before = {}
                manager.accounting.model = model
                manager.accounting.finished = None
                if state['stop'].is_set():
                    from desktop_gateway import CloudCliStopped
                    raise CloudCliStopped('任务在发送前已停止')
                result = manager.run(data,context_1m=False,session_header=self.replication.scope(thread['id']),stream=events,
                                     check_model=lambda name:self.check_model(name))
                messages.extend(events.guidance)
                messages.append({'role':'assistant','content':result['content']})
                self.store.messages(thread['id'],messages,model)
                saved=True
                state_name = 'waiting' if result.get('stop_reason')=='tool_use' else 'completed'
                if result.get('_workbench_question_closed'):
                    state_name='interrupted';self.store.pause(thread['id'],'上次确认已结束，请核对后继续队列')
                self.store.status(events.run,state_name)
                events.emit('completed',{'response':result,'status':state_name})
        except Exception as error:
            from desktop_gateway import CloudCliStopped,CloudCliNativeStop,GatewayError
            canceled = state['stop'].is_set() or isinstance(error,(CloudCliStopped,CloudCliNativeStop))
            record.update(outcome='canceled' if canceled else 'failed',status=getattr(error,'status',500))
            message = ('任务已停止。' if canceled else '本机设备授权或连接不可用，队列已暂停。' if isinstance(error,DeviceError)
                       else str(error) if isinstance(error,(ValueError,GatewayError)) else '云端任务未确认完成，请检查连接后重试。')
            from desktop_gateway import CloudCliRejected,CloudCliHistoryMismatch,WORKBENCH_HISTORY_UNVERIFIED
            refused=isinstance(error,CloudCliRejected) or (
                isinstance(error,CloudCliHistoryMismatch) and str(error)==WORKBENCH_HISTORY_UNVERIFIED)
            if staged and not saved and refused:
                # Keep the run, failed event and retry input. Only the verified
                # conversation prefix may be used to bind a future native turn.
                self.store.unstage_user(thread['id'],messages)
            self.store.status(events.run,'canceled' if canceled else 'failed',message)
            self.store.pause(thread['id'],'当前任务已停止' if canceled else '当前任务失败，请核对后继续队列')
            events.emit('failed',{'message':message,'canceled':canceled})
        finally:
            if file_checkpoint:
                from workbench_checkpoints import finish
                finish(self,thread,file_checkpoint)
            if manager is not None and started is not None:
                usage = manager.accounting.finished or manager.take_usage()
                record['wait_ms'] = max(0,round((time.time()-state.get('created',time.time())-(time.monotonic()-started))*1000))
                record['duration_ms'] = round((time.monotonic()-started)*1000)
                try:
                    self.server.registry.record(self.digest,getattr(manager.accounting,'model',model),
                                                record['outcome']!='success',usage,request=record)
                except sqlite3.Error:
                    pass
                if hasattr(manager.accounting,'before'):
                    del manager.accounting.before
            if hasattr(self.store,'metadata'):
                try:
                    details={'completedAt':int(time.time()*1000),'durationMs':round((time.monotonic()-started)*1000) if started else 0,
                             'outcome':record['outcome'],'afterCount':len(messages) if saved else None}
                    if saved and state_name == 'completed':
                        from workbench_actions import text_content
                        reply = text_content(result.get('content')).strip()
                        details['replyPreview'] = reply[:512]
                    if saved and getattr(events, 'confirmed_local_prompt', None):
                        details['localPrompt'] = events.confirmed_local_prompt
                    if manager is not None and isinstance(locals().get('usage'),dict):
                        details['usage']={k:v for k,v in usage.items() if isinstance(v,(int,float))}
                    self.store.metadata(events.run,details)
                except (ValueError,OSError,sqlite3.Error):
                    pass
            with self.lock:
                self.running.pop(thread['id'],None)
                priority=self.priority_targets.get(thread['id'])
                if priority and priority['stopped']==events.run:
                    self.priority_targets.pop(thread['id'],None)
                    if (saved or state['stop'].is_set()) and self.store.is_pending(thread['id'],priority['target']):
                        self.store.pause(thread['id'])
            if saved:
                try:
                    self.store.minimize_input(events.run)
                except (OSError,sqlite3.Error,ValueError):
                    pass

    def check_model(self, name):
        allowed = self.server.registry.model_policy(self.digest)
        if allowed is not None and name not in allowed:
            from desktop_gateway import GatewayError
            raise GatewayError('当前 Key 不允许使用该模型',403)

    def stop(self, thread, run=None):
        thread = identifier(thread)
        with self.lock:
            state = self.running.get(thread)
            if run is None:
                if state is None:return {'stopping':False}
                run=state['events'].run
            run=identifier(run)
            if state and run!=state['events'].run:
                # A delayed click can cancel only its own pending request, never a replacement run.
                return self.store.request_stop(thread,run)
            result=self.store.request_stop(thread,run)
            if not result.get('stopping') and not result.get('pendingCanceled'):return result
            self.priority_targets.pop(thread,None)
            self.store.pause(thread,'你已停止当前任务，待处理消息保持暂停')
            if state:
                self.signal_stop(state)
                result['stopping']=True
            return result

    def signal_stop(self, state):
        if state['stop'].is_set():return
        state['stop'].set()
        self.store.metadata(state['events'].run,{'stopRequestedAt':int(time.time()*1000)})
        manager=state['manager']
        if manager:
            backend=manager.cloudcli
            with backend.active_lock:
                turn=backend.active_conversations.get(backend.identity+':'+state['thread']['id'])
                if turn:turn.stop_requested.set()

    def prioritize(self, thread, run, expected, *, new_input=False):
        # Caller holds the service lock; claim() cannot race this ordering change.
        with self.store.connect() as db:
            waiting=db.execute("SELECT 1 FROM runs WHERE thread=? AND status='waiting'",(thread,)).fetchone()
        if waiting:raise ValueError('请先处理当前确认，再立即发送')
        state=self.running.get(thread)
        if self.executor=='claude':
            # Never abort Claude to deliver a follow-up. If the native input
            # stream isn't ready, leave the existing durable queue in charge.
            if state and expected and identifier(expected)==state['events'].run:
                if state['events'].steer(run,self.store.run_input(thread,run)):
                    return {'steered':True,'stopping':False,'parentRun':state['events'].run}
            if not new_input:self.store.promote_pending(thread,run)
            if not state:self.store.pause(thread)
            return {'prioritized':True,'stopping':False,'deferred':bool(state)}
        self.store.promote_pending(thread,run)
        if state and expected and identifier(expected)!=state['events'].run:
            return {'prioritized':True,'stopping':False,'activeChanged':True}
        if state:
            self.priority_targets[thread]={'target':run,'stopped':state['events'].run}
            self.store.pause(thread,'正在停止当前任务，随后执行指定消息')
            self.signal_stop(state)
            return {'prioritized':True,'stopping':True}
        self.store.pause(thread)
        return {'prioritized':True,'stopping':False}

    def queue_action(self, body):
        thread=identifier(body.get('thread'))
        record=self.store.get(thread)
        if body.get('action')=='cancel':
            with self.lock:
                run=identifier(body.get('run'));self.store.cancel_pending(thread,run)
                if self.priority_targets.get(thread,{}).get('target')==run:self.priority_targets.pop(thread,None)
        elif body.get('action')=='now':
            last=record['messages'][-1] if record['messages'] else {}
            if last.get('role')=='assistant' and any(c.get('type')=='tool_use' for c in last.get('content',[]) if isinstance(c,dict)):
                raise ValueError('请先处理当前确认，再立即发送')
            with self.lock:result=self.prioritize(thread,identifier(body.get('run')),body.get('interruptRun'))
            self.ensure_worker(thread)
            return {'ok':True,**result}
        elif body.get('action')=='edit':
            self.store.edit_pending(thread,body.get('run'),body.get('text'),body.get('version'))
        elif body.get('action')=='reorder':
            self.store.reorder_pending(thread,body.get('order'))
        elif body.get('action')=='pause':
            with self.lock:
                self.priority_targets.pop(thread,None);self.store.pause(thread,'你已暂停待处理消息')
        elif body.get('action')=='resume':
            last=record['messages'][-1] if record['messages'] else {}
            if last.get('role')=='assistant' and any(c.get('type')=='tool_use' for c in last.get('content',[]) if isinstance(c,dict)):
                raise ValueError('请先完成或取消当前确认，再继续队列')
            try:
                self.live_device()
            except DeviceError:
                raise ValueError('请先恢复本机设备连接，再继续队列') from None
            self.store.pause(thread)
            self.ensure_worker(thread)
        else:
            raise ValueError('无效的队列操作')
        return {'ok':True}


def authenticate(handler):
    reject=handler.reject_device_message if handler.command=='POST' else handler.device_error
    if not handler.server.public_enabled or not handler.authorized():
        reject(401,'请先连接所选服务器')
        return False
    if handler.server.config['cloudcli'] is None:
        handler.backend_required()
        return False
    device,proof = handler.headers.get('X-SafeCode-Device',''),handler.headers.get('X-SafeCode-Device-Proof','')
    binding = device_binding(handler.server,handler.digest,device)
    if not binding:
        reject(403,'需要已授权的本机设备')
        return False
    try:
        live=handler.command=='POST' and urlsplit(handler.path).path.rsplit('/',1)[-1] in ('turn','files')
        if not live and hasattr(binding,'enrolled'):
            row=binding.enrolled(handler.digest,handler.platform,device,proof)
            handler.device={name:row[name] for name in ('id','platform','hostname','username','alias')}
            handler.device['command']=binding.command(row)
        else:
            handler.device = binding.chat_binding(handler.digest,handler.platform,device,proof)
        return True
    except DeviceError:
        reject(403,'本机设备连接不可用，请恢复连接后重试')
        return False


def handle(handler):
    if not authenticate(handler):
        return
    executor=handler.headers.get('X-SafeCode-Executor','claude')
    if executor not in ('claude','antigravity'):return handler.device_error(400,'未知工作模式')
    if executor=='antigravity':
        import os
        if os.environ.get('SAFECODE_ANTIGRAVITY')!='1':return handler.device_error(403,'此服务器尚未启用 Antigravity 接入。')
        personal=PersonalDevices(handler.server.root).record(handler.digest,missing_ok=True)
        if not personal or personal['id']!=handler.device['id']:return handler.device_error(403,'Antigravity 仅向当前用户的个人 SSH 连接开放。')
    key = (str(handler.server.root),handler.digest,handler.platform,handler.device['id'],executor)
    with _lock:
        service = _services.get(key)
        if service is None:
            if executor=='antigravity':
                from antigravity_backend import AntigravityService
                service=_services[key]=AntigravityService(handler)
            else:service = _services[key] = Service(handler)
        service.device=handler.device
        service.proof=handler.headers.get('X-SafeCode-Device-Proof','')
    try:
        route = urlsplit(handler.path)
        action = route.path.removeprefix('/v1/workbench/')
        query = parse_qs(route.query,max_num_fields=5)
        if handler.command=='GET':
            if executor=='claude' and action in ('watch','events'):
                from workbench_tasks import reconcile_shells
                reconcile_shells(service,handler.manager.cloudcli)
            if action=='usage':
                if executor=='antigravity':return handler.reply(200,service.usage_report(query.get('days',['30'])[0],query.get('timezone',['UTC'])[0]))
                from workbench_usage import report
                return handler.reply(200,report(service.store,query.get('days',['30'])[0],query.get('timezone',['UTC'])[0]))
            if action=='watch':
                native=service.native_history.sync() if service.native_history else None
                if service.native_history:service.native_history.check_replies()
                return handler.reply(200,{**service.store.watch(),'nativeHistory':native})
            if action=='accounts':return handler.reply(200,service.accounts_action({'action':'list'}))
            if action=='state':
                if executor=='antigravity':return handler.reply(200,service.snapshot(query.get('refreshModels',[''])[0].lower()=='true'))
                from workbench_tasks import supports as supports_task_control
                native_history=service.native_history.sync() if service.native_history else None
                refresh_models=query.get('refreshModels',[''])[0].lower()=='true'
                capability=native_capabilities(refresh=True) if refresh_models else native_capabilities()
                if refresh_models:
                    backend=handler.manager.cloudcli
                    with backend.model_options_lock:
                        backend.model_options_expires=0
                allowed = handler.server.registry.model_policy(handler.digest)
                catalog = handler.manager.catalog() if allowed is None else handler.manager.cloudcli.catalog(allowed)
                return handler.reply(200,{**service.store.overview(accounts=True),'catalog':workbench_catalog(catalog,capability),
                    'capabilities':{**{k:v for k,v in capability.items() if k!='options'},'queue_limit':MAX_PENDING,
                                    'claude_accounts':service.native_history is not None and account_logins().accounts.runtime_ready(),'output_protocol':1,'interrupt_queue':True,'stream_followup':True,'history_actions':True,'resources':True,'watch':True,'file_checkpoints':True,
                                    'child_task_stop':supports_task_control(handler.manager.cloudcli)},
                    'subscription':subscription_status(handler.server),'nativeHistory':native_history,'device':{'hostname':handler.device['hostname'],'alias':handler.device['alias']}})
            thread = identifier(query.get('thread',[''])[0])
            if action=='artifact':
                artifact=query.get('artifact',[''])[0]
                value=service.native_history.artifact(thread,artifact) if service.native_history else None
                return handler.reply(200,value if value is not None else service.store.artifact(thread,artifact))
            if action=='resource':
                from workbench_actions import message_resource
                return handler.reply(200,message_resource(service.store,thread,query.get('message',[''])[0],query.get('content',[''])[0]))
            if action=='history':
                from workbench_actions import history
                return handler.reply(200,history(service.store,thread,query.get('after',['0'])[0]))
            if action=='queueItem':
                return handler.reply(200,service.store.pending(thread,query.get('run',[''])[0]))
            if action=='receipt':
                return handler.reply(200,service.store.receipt(thread,query.get('run',[''])[0]))
            if action=='thread':
                value=service.native_history.describe(thread) if service.native_history else service.store.summary(thread)
                with service.store.connect() as db:choice=db.execute('SELECT account FROM thread_accounts WHERE thread=?',(thread,)).fetchone()
                return handler.reply(200,{**value,'claudeAccount':choice['account'] if choice else 'default'})
            if action=='events':
                if executor=='antigravity':return handler.reply(200,service.event_state(thread,query.get('after',['0'])[0],query.get('snapshot',[''])[0]=='true'))
                after=query.get('after',['0'])[0];reset=False
                if service.native_history:
                    after,reset=service.native_history.cursor(thread,after)
                    service.native_history.check_replies(thread,immediate=query.get('snapshot',[''])[0]=='true' and int(after)==0)
                result = service.store.events(thread,after,snapshot=reset or query.get('snapshot',[''])[0]=='true')
                if reset:result['reset']=True
                if service.native_history:
                    result['nativeActive']=thread in service.native_history.reply_active
                record,pending_questions = service.store.poll_context(thread)
                context_root=service.directory/'workbench-server'/service.store.branch_root(thread) if record['target']=='server' else handler.manager.cloudcli.path.parent
                scope=service.replication.scope(thread)
                result['context'] = context_status(context_root,scope)
                result['subscription'] = subscription_status(handler.server)
                result['cliProcess'] = cli_process_status(lambda:service.manager(record).cloudcli,scope)
                runtime_context=result['cliProcess'].pop('context',None)
                if runtime_context and result['context'].get('model')==runtime_context['model']:
                    result['context']['runtime']=runtime_context
                result['pendingQuestions']=pending_questions
                return handler.reply(200,result)
        if handler.command=='POST':
            size = int(handler.headers.get('Content-Length','0'))
            if handler.headers.get('Transfer-Encoding') or not 0<size<=24*1024*1024:
                raise ValueError('请求大小无效')
            handler.connection.settimeout(30)
            body = json.loads(handler.rfile.read(size))
            if not isinstance(body,dict):
                raise ValueError('请求格式无效')
            if action=='sync':
                value=service.replication.action(body)
                if handler.request_version=='HTTP/1.1' and handler.headers.get('Connection','').lower()!='close':handler.protocol_version='HTTP/1.1';handler.close_connection=False
                return handler.reply(200,value)
            if action=='create':
                if executor=='antigravity':return handler.reply(200,service.create_thread(body))
                return handler.reply(200,Store.describe(service.store.create(body)))
            if action=='accounts':return handler.reply(200,service.accounts_action(body))
            if action=='action':
                if executor=='antigravity' and body.get('action')=='executor-manage':return handler.reply(200,service.management.action(body))
                if executor=='antigravity' and body.get('action') in ('executor-install','executor-install-status'):return handler.reply(200,service.install_action(body))
                if executor=='antigravity' and body.get('action') in ('executor-config-read','executor-config-write'):return handler.reply(200,service.config_action(body))
                if executor=='antigravity' and body.get('action')=='executor-permission':return handler.reply(200,service.permission_action(body))
                if executor=='antigravity' and body.get('action')=='cli-pin':return handler.reply(200,service.pin_action(body))
                if executor=='antigravity' and body.get('action') in ('fork','branch','edit','regenerate','retry','rewind','stop-task'):raise ValueError('当前 Antigravity 接入尚未开放此操作。')
                from workbench_actions import action as history_action
                return handler.reply(200,history_action(service,body))
            if action=='projects':
                return handler.reply(200,service.project_action(body))
            if action=='directories':
                return handler.reply(200,service.browse_directory(body))
            if action=='update':
                return handler.reply(200,Store.describe(service.store.update(identifier(body.get('thread')),body)))
            if action=='turn':
                return handler.reply(200,service.start(body))
            if action=='stop':
                return handler.reply(200,service.stop(body.get('thread'),body.get('run')))
            if action=='queue':
                return handler.reply(200,service.queue_action(body))
            if action=='files':
                from workbench_files import read_files
                if body.get('thread'):
                    thread = service.store.get(identifier(body.get('thread')))
                    if body.get('projectId') and body['projectId']!=thread.get('projectId'):
                        raise ValueError('会话与项目不匹配')
                else:
                    thread = service.store.project(identifier(body.get('projectId')))
                    if thread.get('archived'):
                        raise ValueError('项目已移出列表，请重新选择项目')
                return handler.reply(200,read_files(handler.device,thread,body))
        return handler.device_error(404,'未知工作台操作')
    except (ValueError,TypeError,KeyError) as error:
        return handler.device_error(400,str(error) or '请求无效')
    except (OSError,sqlite3.Error):
        return handler.device_error(503,'暂时无法读取工作台状态，请检查连接')
