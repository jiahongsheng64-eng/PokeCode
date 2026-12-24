"""Personal SSH history catalog: one server's CloudCLI sessions, independent of Claude login."""
import hashlib
import json
from pathlib import PurePosixPath
import re
import sqlite3
import threading
import time
import uuid
import zlib
from contextlib import closing
from datetime import datetime

from workbench_store import Store, compact_summary, identifier, project_values

SESSION=re.compile(r'[A-Za-z0-9_-]{1,128}')
MAX_ROWS=50000
MAX_BYTES=32*1024*1024


def timestamp(value):
    try:
        parsed=datetime.fromisoformat(value.replace('Z','+00:00'))
        return int(parsed.timestamp()*1000) if parsed.tzinfo else 0
    except (ValueError,TypeError,AttributeError,OverflowError):
        return 0


def project_path(value):
    if not isinstance(value,str) or len(value)>4096 or any(ord(c)<32 for c in value):
        raise ValueError('CloudCLI项目目录无效')
    path=PurePosixPath(value)
    if not path.is_absolute() or '..' in path.parts:
        raise ValueError('CloudCLI项目目录必须是服务器上的绝对目录')
    return str(path)


class NativeHistory:
    def __init__(self, service):
        self.service=service
        self.store=service.store
        self.lock=threading.RLock()
        self.catalog_lock=threading.Lock()
        self.reply_lock=threading.Lock()
        self.reply_checks={}
        self.reply_active=set()
        self.reply_queue=set()
        self.reply_scanning=False
        self.next_scan=0
        self.expires=0
        self.status={'state':'pending','count':0}
        with self.store.connect() as db:
            db.execute('CREATE TABLE IF NOT EXISTS cloudcli_sources ('
                       'thread TEXT PRIMARY KEY,session TEXT NOT NULL UNIQUE,project TEXT NOT NULL,'
                       'remote_updated INTEGER NOT NULL,loaded_updated INTEGER,fingerprint TEXT,'
                       'event_floor INTEGER NOT NULL DEFAULT 0,adopted INTEGER NOT NULL DEFAULT 0)')
            db.execute('CREATE TABLE IF NOT EXISTS cloudcli_artifacts ('
                       'id TEXT PRIMARY KEY,thread TEXT NOT NULL,kind TEXT,title TEXT,data BLOB,size INTEGER)')
            db.execute('CREATE TABLE IF NOT EXISTS cloudcli_aliases (session TEXT PRIMARY KEY,provider_session TEXT,project TEXT NOT NULL,thread TEXT NOT NULL)')
            db.execute('CREATE INDEX IF NOT EXISTS cloudcli_provider_identity ON cloudcli_aliases(provider_session,project)')

    def backend(self):
        s=self.service
        return s.server.account(s.digest,s.platform,s.device).cloudcli

    def source(self, thread):
        with self.store.connect() as db:
            row=db.execute('SELECT * FROM cloudcli_sources WHERE thread=?',(identifier(thread),)).fetchone()
            return dict(row) if row else None

    def describe(self, thread):
        source=self.ensure(thread)
        value=self.store.summary(thread)
        if source:value['historySource']='cloudcli'
        return value

    def sync(self):
        if time.monotonic()<self.expires or not self.catalog_lock.acquire(blocking=False):return dict(self.status)
        try:
            if time.monotonic()<self.expires:return dict(self.status)
            self.expires=time.monotonic()+60
            backend=self.backend()
            projects=backend.web_request('GET','/api/projects?skipSync=1&sessionsLimit=0',timeout=4,response_limit=4*1024*1024)
            if not isinstance(projects,list):raise ValueError('CloudCLI项目列表格式无效')
            lookup={p.get('projectId'):p for p in projects if isinstance(p,dict) and not p.get('isArchived')}
            entries=[];offset=0;total=None;deadline=time.monotonic()+8
            while True:
                if time.monotonic()>deadline:raise ValueError('CloudCLI历史目录读取超时，请稍后重试')
                result=backend.web_request('GET',f'/api/providers/sessions/recent?limit=100&offset={offset}',timeout=4,response_limit=2*1024*1024)
                page=result.get('data',{}) if isinstance(result,dict) else {}
                rows=page.get('conversations')
                if not isinstance(rows,list) or type(page.get('total')) is not int:raise ValueError('CloudCLI会话目录格式无效')
                if total is not None and page['total']!=total:raise ValueError('CloudCLI目录正在变化，稍后自动重试')
                total=page['total']
                if total>10000:raise ValueError('CloudCLI历史目录超过单次同步上限')
                entries.extend(rows)
                if page.get('hasMore') is not True:break
                if len(rows)!=100:raise ValueError('CloudCLI历史目录分页不完整')
                offset+=len(rows)
            catalog=[];seen=set()
            for row in entries:
                if not isinstance(row,dict) or row.get('provider')!='claude':continue
                session=row.get('sessionId');project=lookup.get(row.get('projectId'))
                if not isinstance(session,str) or not SESSION.fullmatch(session) or session in seen or not project:continue
                path=project_path(project.get('fullPath') or project.get('path'))
                title=str(row.get('sessionTitle') or 'CloudCLI会话').strip()[:160]
                name=str(project.get('displayName') or PurePosixPath(path).name or path).strip()[:80]
                catalog.append((session,path,title,name,timestamp(row.get('lastActivity'))));seen.add(session)
            with self.store.connect() as db:
                aliases={r['session']:dict(r) for r in db.execute('SELECT * FROM cloudcli_aliases')}
            canonical={};identity_deadline=time.monotonic()+2
            for session,path,_,_,_ in catalog:
                prior=aliases.get(session)
                native=prior.get('provider_session') if prior else None
                if not native and time.monotonic()<identity_deadline:
                    try:
                        response=backend.web_request('GET','/api/providers/sessions/'+session+'/provider-id',timeout=2)
                        value=response.get('data',{}).get('sessionId')
                        if isinstance(value,str) and SESSION.fullmatch(value):native=value
                    except Exception:pass
                canonical[session]=native
            # Fetch the catalog without blocking ensure/attach. Re-read ownership
            # under the import lock and the write transaction before publishing.
            with self.lock, self.store.connect() as db:
                db.execute('BEGIN IMMEDIATE')
                # Actual execution metadata links workbench and native ids; account names never participate.
                known={r['session']:r['thread'] for r in db.execute("SELECT r.thread,json_extract(m.data,'$.nativeSession') AS session FROM run_metadata m JOIN runs r ON r.id=m.run WHERE json_type(m.data,'$.nativeSession')='text' ORDER BY r.rowid")}
                for session,path,title,name,updated in catalog:
                    native=canonical[session]
                    alias=db.execute('SELECT thread FROM cloudcli_aliases WHERE session=?',(session,)).fetchone()
                    prior=db.execute('SELECT * FROM cloudcli_sources WHERE session=?',(session,)).fetchone()
                    matched=known.get(session) or (alias['thread'] if alias else None) or (prior['thread'] if prior else None)
                    if not matched and native:
                        matches=db.execute('SELECT DISTINCT thread FROM cloudcli_aliases WHERE provider_session=? AND project=? LIMIT 2',(native,path)).fetchall()
                        if len(matches)==1:matched=matches[0]['thread']
                        elif len(matches)>1:raise ValueError('CloudCLI原生会话对应多个本地记录，请先核对归档历史')
                    if matched:
                        db.execute('INSERT OR REPLACE INTO cloudcli_aliases VALUES (?,?,?,?)',(session,native,path,matched))
                        # Alias changes never modify local archived flags or custom project identity.
                        if not prior:
                            source=db.execute('SELECT * FROM cloudcli_sources WHERE thread=?',(matched,)).fetchone()
                            if source and not source['adopted']:
                                db.execute('UPDATE cloudcli_sources SET session=?,remote_updated=?,loaded_updated=NULL WHERE thread=?',(session,updated,matched))
                        if not prior:continue
                    if prior:
                        db.execute('UPDATE cloudcli_sources SET remote_updated=? WHERE session=?',(updated,session))
                        if not prior['adopted']:db.execute('UPDATE threads SET updated=? WHERE id=?',(updated//1000,prior['thread']))
                        continue
                    thread=str(uuid.uuid5(uuid.NAMESPACE_URL,'safecode:cloudcli:'+session))
                    _,path_key,_=project_values('server',path,name)
                    project=db.execute('SELECT id FROM projects WHERE target=? AND path_key=?',('server',path_key)).fetchone()
                    pid=project['id'] if project else str(uuid.uuid4())
                    if not project:db.execute('INSERT INTO projects VALUES (?,?,?,?,?,?,0)',(pid,name,path,'server',path_key,updated//1000))
                    db.execute('INSERT OR IGNORE INTO threads(id,title,workspace,target,model,messages,updated,archived,effort,permission,project) VALUES (?,?,?,?,?,?,?,0,?,?,?)',
                               (thread,title,path,'server','opus','[]',updated//1000,'default','default',pid))
                    db.execute('INSERT INTO cloudcli_sources(thread,session,project,remote_updated) VALUES (?,?,?,?)',(thread,session,path,updated))
                    db.execute('INSERT OR REPLACE INTO cloudcli_aliases VALUES (?,?,?,?)',(session,native,path,thread))
            # A catalog change also wakes closed conversations after reconnect.
            with self.reply_lock:
                for sid,_,_,_,updated in catalog:
                    thread=known.get(sid)
                    if thread and updated>self.reply_checks.get(thread,0):
                        self.reply_queue.add(thread)
            self.status={'state':'available','count':len(catalog),'revision':hashlib.sha256(json.dumps(catalog,ensure_ascii=False).encode()).hexdigest(),'sampledAt':int(time.time()*1000)}
        except Exception:
            # Existing workbench history remains available even when the upstream catalog is down.
            self.status={**self.status,'state':'stale','message':'CloudCLI原生历史暂未同步，已有会话仍可使用。'}
            self.expires=time.monotonic()+15
        finally:self.catalog_lock.release()
        return dict(self.status)

    def sync_replies(self, thread):
        """Read only native assistant text beyond this device's last completed turn."""
        from desktop_status import cli_session
        thread=identifier(thread)
        with self.store.connect() as db:
            row=db.execute("SELECT r.id,r.status,json_extract(m.data,'$.nativeSession') AS session,"
                           "json_extract(m.data,'$.completedAt') AS ended FROM runs r JOIN run_metadata m ON m.run=r.id "
                           "JOIN threads t ON t.id=r.thread WHERE r.thread=? AND t.archived=0 "
                           "AND r.status NOT IN ('merged','withdrawn','answered') ORDER BY r.rowid DESC LIMIT 1",
                           (thread,)).fetchone()
            if not row or row['status']!='completed':return
            sid,ended=row['session'],row['ended']
            if not isinstance(sid,str) or not SESSION.fullmatch(sid) or type(ended)!=int:return
            since=db.execute('SELECT MAX(at) FROM native_replies WHERE thread=? AND session=?',(thread,sid)).fetchone()[0]
        backend=self.service.manager(self.store.summary(thread)).cloudcli
        scope=self.service.replication.scope(thread)
        if cli_session(backend,scope)!=sid:return
        floor=max(ended+1,since or 0)
        pages=[];size=0
        for page,more in backend.history_pages(sid,timeout=10):
            if any(not isinstance(a,dict) or a.get('sessionId')!=sid or a.get('provider','claude')!='claude' for a in page):
                raise ValueError('会话来源不匹配')
            pages.append(page)
            size+=sum(len(a.get('content','')) for a in page if isinstance(a.get('content'),str))
            if size>MAX_BYTES or len(pages)>128:raise ValueError('会话增量过大')
            if not more or any(0<timestamp(a.get('timestamp'))<floor for a in page):break
        replies=[]
        for page in reversed(pages):
            for item in page:
                if item.get('kind')!='text' or item.get('parentToolUseId') or item.get('parent_tool_use_id'):continue
                at=timestamp(item.get('timestamp'))
                if at<floor:continue
                if item.get('role')=='user':return
                if item.get('role')!='assistant' or item.get('isApiErrorMessage') or item.get('is_api_error_message'):continue
                key,text=item.get('id'),item.get('content')
                if isinstance(key,str) and 0<len(key)<=256 and isinstance(text,str) and text.strip():
                    replies.append((key,at,text,compact_summary(item)))
        if not replies or cli_session(backend,scope)!=sid:return
        with self.store.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            latest=db.execute("SELECT id,status FROM runs WHERE thread=? AND status NOT IN "
                              "('merged','withdrawn','answered') ORDER BY rowid DESC LIMIT 1",(thread,)).fetchone()
            if not latest or latest['id']!=row['id'] or latest['status']!='completed':return
            if not db.execute('SELECT 1 FROM threads WHERE id=? AND archived=0',(thread,)).fetchone():return
            for key,at,text,compact in replies:
                if db.execute('SELECT 1 FROM native_replies WHERE thread=? AND session=? AND native_id=?',
                              (thread,sid,key)).fetchone():continue
                # Display events only. Changing threads.messages here would invalidate
                # the verified native continuation and could replay a user prompt.
                reply=str(uuid.uuid5(uuid.UUID(thread),sid+':'+key))
                if compact:
                    event=dict(kind='activity',event={'kind':'compact'},run=reply,at=at,replayed=True)
                else:
                    event=dict(kind='history',role='assistant',content=[dict(type='text',text=text)],
                               run=reply,at=at,replayed=True,proactive=True)
                seq=db.execute('INSERT INTO events(thread,run,data) VALUES (?,?,?)',
                               (thread,reply,json.dumps(event,ensure_ascii=False))).lastrowid
                db.execute('INSERT INTO native_replies VALUES (?,?,?,?,?)',(thread,sid,key,seq,at))
                db.execute('UPDATE threads SET updated=MAX(updated,?) WHERE id=?',(at//1000,thread))

    def check_replies(self, thread=None, *, immediate=False):
        """Coalesce watch, history and socket wakeups. Never redirect a live chat socket."""
        now=time.monotonic()
        with self.reply_lock:
            if thread and (immediate or time.time()*1000-self.reply_checks.get(thread,0)>30000):
                self.reply_queue.add(thread)
            if self.reply_scanning or (not self.reply_queue and now<self.next_scan):return
            self.reply_scanning=True
            self.next_scan=now+1
        def scan():
            try:
                try:
                    sessions={r['sessionId'] for r in self.backend().running_sessions() if isinstance(r,dict) and r.get('sessionId')}
                    active=set()
                    if sessions:
                        with self.store.connect() as db:
                            active={r['thread'] for r in db.execute(
                                "SELECT r.thread,json_extract(m.data,'$.nativeSession') AS sid FROM runs r "
                                "JOIN run_metadata m ON m.run=r.id WHERE r.status='completed' ORDER BY r.rowid DESC LIMIT 500")
                                if r['sid'] in sessions}
                except Exception:
                    active=self.reply_active
                with self.reply_lock:
                    self.reply_queue.update(active|self.reply_active)
                    self.reply_active=active
                    batch=sorted(self.reply_queue,key=lambda t:(t not in active,self.reply_checks.get(t,0)))
                    if thread in batch:batch.remove(thread);batch.insert(0,thread)
                    batch=batch[:6]
                    self.reply_queue.difference_update(batch)
                for target in batch:
                    try:
                        checked=int(time.time()*1000)
                        self.sync_replies(target)
                        with self.reply_lock:self.reply_checks[target]=checked
                    except Exception:
                        # Preserve the last committed cursor. Retry on the next
                        # active scan, catalog refresh or conversation open.
                        continue
            finally:
                with self.reply_lock:self.reply_scanning=False
        try:threading.Thread(target=scan,daemon=True,name='workbench-replies').start()
        except RuntimeError:
            with self.reply_lock:self.reply_scanning=False

    def read(self, source):
        backend=self.backend();sid=source['session']
        details=backend.web_request('GET','/api/providers/sessions/'+sid,timeout=5)
        data=details.get('data',{}) if isinstance(details,dict) else {}
        project=data.get('project') or {}
        if (data.get('sessionId')!=sid or data.get('provider')!='claude' or data.get('isArchived')
                or project_path(project.get('fullPath') or project.get('path'))!=source['project']):
            raise ValueError('CloudCLI原会话或项目已变化，请刷新列表后重试')
        rows=[];size=0;seen=set()
        for page,_ in backend.history_pages(sid,timeout=18):
            if any(not isinstance(r,dict) or r.get('sessionId')!=sid or r.get('provider','claude')!='claude' for r in page):
                raise ValueError('CloudCLI返回的历史与原会话不一致')
            for r in page:
                rid=r.get('id')
                if not isinstance(rid,str) or not rid or rid in seen:raise ValueError('CloudCLI历史标识重复或缺失')
                seen.add(rid)
            size+=len(json.dumps(page,ensure_ascii=False).encode())
            if len(rows)+len(page)>MAX_ROWS or size>MAX_BYTES:raise ValueError('该会话历史过大，请在CloudCLI中导出或拆分后打开')
            rows[:0]=page
        return backend,rows

    @staticmethod
    def normalize(thread, rows):
        messages=[];events=[];model='opus';anchor=None;run=thread
        for row in rows:
            kind=row.get('kind');at=timestamp(row.get('timestamp'))
            base={'run':run,'at':at,'replayed':True,'nativeRow':row['id']}
            if kind=='text' and row.get('role') in ('user','assistant'):
                text=row.get('content')
                if not isinstance(text,str):raise ValueError('CloudCLI文字历史格式无效')
                if row['role']=='user':
                    run=str(uuid.uuid5(uuid.UUID(thread),row['id']));base['run']=run
                    anchor=row.get('transcriptAnchorId') or row['id']
                index=len(messages);content=[{'type':'text','text':text}]
                messages.append({'role':row['role'],'content':content})
                # Keep the native message index and fingerprint intact for resuming.
                if compact_summary(row):
                    events.append({**base,'kind':'activity','event':{'kind':'compact'}})
                    continue
                events.append({**base,'kind':'history','role':row['role'],'messageIndex':index,'content':content,
                               'attachments':[str(f.get('name','附件'))[:200] for f in (row.get('files') or []) if isinstance(f,dict)]})
                if isinstance(row.get('model'),str) and re.fullmatch(r'[A-Za-z0-9._:/\[\]-]{1,160}',row['model']):model=row['model']
            elif kind in ('tool_use','tool_result'):
                tool=row.get('toolId')
                if not isinstance(tool,str) or not tool:raise ValueError('CloudCLI工具历史缺少标识')
                event={k:v for k,v in row.items() if k in ('kind','toolId','toolName','toolInput','content','isError','exitCode','parentToolUseId')}
                events.append({**base,'kind':'activity','event':event})
            elif kind=='thinking' and isinstance(row.get('content'),str):events.append({**base,'kind':'thinking','text':row['content']})
            elif kind=='error':events.append({**base,'kind':'notice','text':str(row.get('content') or '原会话记录了一个错误。')})
        return messages,events,model,anchor

    def artifact(self, thread, artifact):
        with self.store.connect() as db:
            row=db.execute('SELECT * FROM cloudcli_artifacts WHERE thread=? AND id=?',(identifier(thread),identifier(artifact))).fetchone()
            if not row:return None
            decoder=zlib.decompressobj();raw=decoder.decompress(row['data'],20*1024*1024+1)
            if len(raw)!=row['size'] or len(raw)>20*1024*1024 or not decoder.eof:raise ValueError('原始工具输出记录无效')
            return {'id':row['id'],'kind':row['kind'],'title':row['title'],'value':json.loads(raw)}

    def bounded_event(self, db, thread, event):
        if event['kind']=='history':return {**event,'content':Store.presentation_content(event['content'],event.get('messageIndex',0))}
        if event['kind']=='thinking':return {**event,'text':event['text'][:64000]}
        if event['kind']!='activity':return event
        data=dict(event['event']);is_input=data['kind']=='tool_use';field='toolInput' if is_input else 'content'
        value=data.get(field);raw=json.dumps(value,ensure_ascii=False).encode()
        if len(raw)>24000 or isinstance(value,list):
            if len(raw)>20*1024*1024:raise ValueError('单条原生工具输出超过20 MiB')
            key=str(uuid.uuid5(uuid.UUID(thread),event['nativeRow']+':'+hashlib.sha256(raw).hexdigest()))
            kind='tool-input' if is_input else 'tool-result';title=str(data.get('toolName') or '原始工具输出')[:200]
            db.execute('INSERT OR REPLACE INTO cloudcli_artifacts VALUES (?,?,?,?,?,?)',(key,thread,kind,title,zlib.compress(raw),len(raw)))
            data['inputRef' if is_input else 'contentRef']={'id':key,'kind':kind,'title':title,'size':len(raw)}
            data[field]=({k:v[:2000] if isinstance(v,str) else v for k,v in value.items() if k in ('command','description','file_path','path','pattern','query') and isinstance(v,(str,int,float,bool))} if is_input and isinstance(value,dict) else raw.decode()[:12000])
            data['previewTruncated']=True
        return {**event,'event':data}

    def ensure(self, thread):
        with self.lock:
            source=self.source(thread)
            if not source or source['adopted'] or source['loaded_updated']==source['remote_updated']:return source
            _,rows=self.read(source)
            messages,events,model,_=self.normalize(thread,rows)
            digest=hashlib.sha256(json.dumps(rows,sort_keys=True,ensure_ascii=False).encode()).hexdigest()
            with self.store.connect() as db:
                db.execute('BEGIN IMMEDIATE')
                # Never replace workbench turns, pending intent, queues, or file checkpoints.
                if (db.execute("SELECT 1 FROM runs WHERE thread=? AND status IN ('pending','queued','running','waiting') LIMIT 1",(thread,)).fetchone()
                        or db.execute("SELECT 1 FROM events WHERE thread=? AND json_extract(data,'$.kind')='user' LIMIT 1",(thread,)).fetchone()):return source
                if digest!=source['fingerprint']:
                    db.execute("DELETE FROM events WHERE thread=? AND json_extract(data,'$.nativeRow') IS NOT NULL",(thread,))
                    db.execute('DELETE FROM cloudcli_artifacts WHERE thread=?',(thread,))
                    floor=None
                    for event in events:
                        event=self.bounded_event(db,thread,event)
                        cursor=db.execute('INSERT INTO events(thread,run,data) VALUES (?,?,?)',(thread,event['run'],json.dumps(event,ensure_ascii=False)))
                        if floor is None:floor=cursor.lastrowid
                    db.execute('UPDATE threads SET messages=?,model=? WHERE id=?',(json.dumps(messages,ensure_ascii=False),model,thread))
                    self.store.index_questions(db,thread,messages)
                    db.execute('UPDATE cloudcli_sources SET fingerprint=?,event_floor=? WHERE thread=?',(digest,floor or 0,thread))
                db.execute('UPDATE cloudcli_sources SET loaded_updated=remote_updated WHERE thread=?',(thread,))

            return self.source(thread)

    def cursor(self, thread, after):
        source=self.ensure(thread)
        reset=bool(source and 0<int(after)<source['event_floor'])
        return (0 if reset else after),reset

    def attach(self, manager, thread):
        with self.lock:
            source=self.source(thread['id'])
            if not source or source['adopted']:return
            backend,rows=self.read(source)
            digest=hashlib.sha256(json.dumps(rows,sort_keys=True,ensure_ascii=False).encode()).hexdigest()
            if digest!=source['fingerprint']:
                with self.store.connect() as db:db.execute('UPDATE cloudcli_sources SET loaded_updated=NULL WHERE thread=?',(thread['id'],))
                raise ValueError('原会话历史刚有更新，请重新打开后再发送；本次没有发给模型。')
            if any(r.get('sessionId')==source['session'] for r in backend.running_sessions()):
                raise ValueError('原CloudCLI会话仍在运行，请等待它结束后继续')
            from desktop_gateway import history_signature,without_desktop_model_commands,split_compact_followup,split_desktop_interruptions
            _,_,model,anchor=self.normalize(thread['id'],rows)
            target=manager.cloudcli;namespace=target.identity+':'+thread['id']
            candidate=[*thread['messages'],{'role':'user','content':[{'type':'text','text':'__safecode_attach__'}]}]
            cleaned,*_=split_desktop_interruptions(without_desktop_model_commands(split_compact_followup(candidate)))
            prefix=history_signature(cleaned[:-1],'cloudcli')
            with target.conversation_slot(namespace),target.configuration_lock(),closing(sqlite3.connect(target.path)) as db,db:
                prior=db.execute('SELECT session FROM sessions WHERE scope=? LIMIT 1',(namespace,)).fetchone()
                if prior and prior[0]!=source['session']:raise ValueError('当前会话已有不同的续聊绑定，请刷新后核对')
                target.save_session(db,namespace,prefix,source['session'],source['project'],None,[prefix])
                db.execute('INSERT OR REPLACE INTO session_state VALUES (?,?,?,?,?)',(namespace,source['session'],model,anchor,time.time()))
            with self.store.connect() as db:db.execute('UPDATE cloudcli_sources SET adopted=1 WHERE thread=?',(thread['id'],))
