"""Device-scoped workbench history and durable execution events."""
import json
import hashlib
import zlib
import ntpath
import posixpath
import re
from contextlib import contextmanager, nullcontext
from pathlib import Path
import sqlite3
import time
import uuid


def compact_summary(row):
    """Recognize native markers and the exact envelope of older assistant snapshots."""
    if row.get('role')!='assistant':return False
    if row.get('isCompactSummary') is True or row.get('is_compact_summary') is True:return True
    content=row.get('content')
    if isinstance(content,list) and len(content)==1 and isinstance(content[0],dict):
        content=content[0].get('text')
    if not isinstance(content,str):return False
    prefix=('This session is being continued from a previous conversation that ran out of context. '
            'The summary below covers the earlier portion of the conversation.')
    value=content.lstrip()
    return value.startswith(prefix) and bool(re.match(
        r'\s*(?:<system-reminder>\s*<tools-used-before-summary>|Summary:)',value[len(prefix):]))


def project_values(target, workspace, name=None):
    if target not in ('local','server') or not isinstance(workspace,str):
        raise ValueError('项目执行位置或目录无效')
    workspace=workspace.strip()
    if not workspace or len(workspace)>4096 or any(ord(c)<32 for c in workspace):
        raise ValueError('请选择有效的项目目录')
    key=ntpath.normcase(ntpath.normpath(workspace)) if target=='local' else posixpath.normpath(workspace)
    if name is None:
        name=ntpath.basename(workspace.rstrip('\\/')) if target=='local' else Path(workspace).name
        name=(name or workspace).replace('\x7f','')[:80] or '未命名项目'
    if not isinstance(name,str) or not name.strip() or len(name.strip())>80 or any(ord(c)<32 or ord(c)==127 for c in name):
        raise ValueError('项目名称须为1至80个字符，不能包含控制字符')
    return workspace,key,name.strip()

MAX_PENDING=8


def identifier(value):
    if not isinstance(value, str):
        raise ValueError('会话标识无效')
    return str(uuid.UUID(value))


class Store:
    SUMMARY_COLUMNS = ('t.id,t.title,t.workspace,t.target,t.model,t.updated,t.archived,'
                       't.effort,t.permission,t.project,p.name AS project_name')

    def __init__(self, directory):
        self.path = Path(directory)/'workbench.sqlite3'
        with self.connect() as db:
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('CREATE TABLE IF NOT EXISTS threads '
                       '(id TEXT PRIMARY KEY,title TEXT,workspace TEXT,target TEXT,model TEXT,'
                       'messages TEXT,updated INTEGER,archived INTEGER DEFAULT 0)')
            db.execute('CREATE TABLE IF NOT EXISTS native_replies (thread TEXT NOT NULL,session TEXT NOT NULL,'
                       'native_id TEXT NOT NULL,seq INTEGER NOT NULL,at INTEGER NOT NULL,'
                       'PRIMARY KEY(thread,session,native_id))')
            db.execute('CREATE INDEX IF NOT EXISTS native_replies_seq ON native_replies(thread,seq)')
            # Older gateways invalidate this projection on message changes.
            db.execute('CREATE TABLE IF NOT EXISTS thread_questions (thread TEXT PRIMARY KEY,ids TEXT NOT NULL)')
            for operation, row in (('INSERT','NEW'),('UPDATE OF messages','OLD'),('DELETE','OLD')):
                name=operation.split()[0].lower()
                db.execute(f'CREATE TRIGGER IF NOT EXISTS invalidate_questions_{name} AFTER {operation} ON threads '
                           f'BEGIN DELETE FROM thread_questions WHERE thread={row}.id; END')
            columns = {r['name'] for r in db.execute('PRAGMA table_info(threads)')}
            for name,default in (('effort','default'),('permission','bypassPermissions')):
                if name not in columns:
                    db.execute(f"ALTER TABLE threads ADD COLUMN {name} TEXT NOT NULL DEFAULT '{default}'")
            if 'project' not in columns:
                db.execute('ALTER TABLE threads ADD COLUMN project TEXT')
            db.execute('CREATE TABLE IF NOT EXISTS projects '
                       '(id TEXT PRIMARY KEY,name TEXT NOT NULL,workspace TEXT NOT NULL,target TEXT NOT NULL,'
                       'path_key TEXT NOT NULL,updated INTEGER NOT NULL,archived INTEGER NOT NULL DEFAULT 0,UNIQUE(target,path_key))')
            db.execute('CREATE TABLE IF NOT EXISTS archive_state (kind TEXT NOT NULL,id TEXT NOT NULL,archived_at INTEGER NOT NULL,PRIMARY KEY(kind,id))')
            db.execute("INSERT OR IGNORE INTO archive_state SELECT 'thread',id,0 FROM threads WHERE archived=1")
            db.execute("INSERT OR IGNORE INTO archive_state SELECT 'project',id,0 FROM projects WHERE archived=1")
            # Existing conversations acquire metadata without changing paths or history.
            for row in db.execute("SELECT id,target,workspace FROM threads WHERE project IS NULL AND workspace<>''").fetchall():
                _,key,name=project_values(row['target'],row['workspace'])
                prior=db.execute('SELECT id FROM projects WHERE target=? AND path_key=?',(row['target'],key)).fetchone()
                project=prior['id'] if prior else str(uuid.uuid4())
                if not prior:
                    db.execute('INSERT INTO projects VALUES (?,?,?,?,?,?,0)',(project,name,row['workspace'],row['target'],key,int(time.time())))
                db.execute('UPDATE threads SET project=? WHERE id=?',(project,row['id']))
            db.execute('CREATE TABLE IF NOT EXISTS runs '
                       '(id TEXT PRIMARY KEY,thread TEXT,status TEXT,created INTEGER,error TEXT)')
            db.execute('CREATE TABLE IF NOT EXISTS events '
                       '(seq INTEGER PRIMARY KEY AUTOINCREMENT,thread TEXT,run TEXT,data TEXT)')
            db.execute('CREATE INDEX IF NOT EXISTS thread_events ON events(thread,seq)')
            db.execute('CREATE INDEX IF NOT EXISTS thread_runs ON runs(thread,status,created)')
            # Within one thread SQLite can walk rowids backwards for watch and events.
            db.execute('CREATE INDEX IF NOT EXISTS thread_run_order ON runs(thread)')
            db.execute('CREATE INDEX IF NOT EXISTS thread_project ON threads(project)')
            db.execute('CREATE TABLE IF NOT EXISTS run_inputs (id TEXT PRIMARY KEY,body TEXT NOT NULL,is_answer INTEGER NOT NULL DEFAULT 0)')
            db.execute('CREATE TABLE IF NOT EXISTS queue_state (thread TEXT PRIMARY KEY,paused INTEGER NOT NULL DEFAULT 0,reason TEXT)')
            db.execute('CREATE TABLE IF NOT EXISTS run_metadata (run TEXT PRIMARY KEY,data TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS queue_order (run TEXT PRIMARY KEY,position INTEGER NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS stop_requests (run TEXT PRIMARY KEY,thread TEXT NOT NULL,created INTEGER NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS thread_branches (thread TEXT PRIMARY KEY,source TEXT NOT NULL,run TEXT,mode TEXT NOT NULL,cut INTEGER NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS artifacts (id TEXT PRIMARY KEY,run TEXT NOT NULL,kind TEXT NOT NULL,title TEXT NOT NULL,data BLOB NOT NULL,size INTEGER NOT NULL)')
            db.execute('CREATE INDEX IF NOT EXISTS run_artifacts ON artifacts(run)')
            had_tasks=db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='task_state'").fetchone()
            db.execute('CREATE TABLE IF NOT EXISTS task_state (thread TEXT NOT NULL,task TEXT NOT NULL,run TEXT NOT NULL,status TEXT NOT NULL,data TEXT NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(thread,task))')
            db.execute("CREATE INDEX IF NOT EXISTS task_event_lookup ON events(thread,json_extract(data,'$.event.taskId'),seq)")
            if not had_tasks:
                for row in db.execute("SELECT thread,run,data FROM events WHERE json_extract(data,'$.event.taskId') IS NOT NULL AND json_extract(data,'$.event.kind') IN ('task_started','task_status','task_notification','task_progress') ORDER BY seq").fetchall():
                    entry=json.loads(row['data']);event=entry['event'];task=event.get('taskId')
                    if not isinstance(task,str) or not 1<=len(task)<=128:continue
                    status=event.get('status') or event.get('event') or 'unknown'
                    if status in ('running','started','task_started','pending','queued'):status='unknown'
                    db.execute('INSERT OR REPLACE INTO task_state VALUES (?,?,?,?,?,?)',(row['thread'],task,row['run'],status,json.dumps(event,ensure_ascii=False),entry.get('at',0)))
            db.execute("UPDATE runs SET status='interrupted',error='服务已重启，请检查原会话后继续。' "
                       "WHERE status IN ('queued','running') AND created<?", (int(time.time())-86400,))

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=8)
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA busy_timeout=8000')
        try:
            with db:
                yield db
        finally:
            db.close()

    @staticmethod
    def describe(row):
        if row is None:
            raise ValueError('会话不存在')
        result={key: row[key] for key in ('id','title','workspace','target','model','updated','archived','effort','permission')}
        result['projectId']=row['project'] if 'project' in row.keys() else row['projectId'] if 'projectId' in row.keys() else None
        result['projectName']=row['project_name'] if 'project_name' in row.keys() else row['projectName'] if 'projectName' in row.keys() else None
        return result

    def projects(self, db=None):
        with (self.connect() if db is None else nullcontext(db)) as db:
            return [dict(r) for r in db.execute('SELECT id,name,workspace,target,updated FROM projects WHERE archived=0 ORDER BY updated DESC,id LIMIT 300')]

    def project(self, project):
        with self.connect() as db:
            row=db.execute('SELECT * FROM projects WHERE id=?',(identifier(project),)).fetchone()
            if row is None:
                raise ValueError('项目不存在')
            return dict(row)

    def create_project(self, data):
        workspace,key,name=project_values(data.get('target'),data.get('workspace'),data.get('name'))
        project=identifier(data.get('id') or str(uuid.uuid4()))
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            prior=db.execute('SELECT * FROM projects WHERE id=?',(project,)).fetchone()
            if prior and (prior['target']!=data['target'] or prior['path_key']!=key):
                raise ValueError('项目标识已用于另一个目录')
            prior=prior or db.execute('SELECT * FROM projects WHERE target=? AND path_key=?',(data['target'],key)).fetchone()
            existing=bool(prior and not prior['archived'])
            if prior:
                project=prior['id']
                if prior['archived']:
                    db.execute('UPDATE projects SET archived=0,name=?,updated=? WHERE id=?',(name,int(time.time()),project))
                    db.execute("DELETE FROM archive_state WHERE kind='project' AND id=?",(project,))
            else:
                db.execute('INSERT INTO projects VALUES (?,?,?,?,?,?,0)',(project,name,workspace,data['target'],key,int(time.time())))
        return {**self.project(project),'existing':existing}

    def update_project(self, project, data):
        row=self.project(project)
        if data.get('action')=='rename':
            _,_,name=project_values(row['target'],row['workspace'],data.get('name',''))
            with self.connect() as db:
                db.execute('UPDATE projects SET name=?,updated=? WHERE id=?',(name,int(time.time()),row['id']))
        elif data.get('action')=='archive':
            with self.connect() as db:
                db.execute('BEGIN IMMEDIATE')
                if db.execute("SELECT 1 FROM runs r JOIN threads t ON t.id=r.thread WHERE t.project=? AND r.status IN ('pending','queued','running','waiting')",(row['id'],)).fetchone():
                    raise ValueError('项目仍有运行或排队任务，请先处理完再移出列表')
                db.execute('UPDATE projects SET archived=1 WHERE id=?',(row['id'],))
                db.execute("INSERT OR REPLACE INTO archive_state VALUES ('project',?,?)",(row['id'],int(time.time())))
        else:
            raise ValueError('无效的项目操作')
        return self.project(row['id'])

    def archived_history(self, kind, query='', offset=0):
        if kind not in ('thread','project') or not isinstance(query,str) or len(query)>200 or type(offset) is not int or not 0<=offset<=100000:
            raise ValueError('归档查询参数无效')
        query=query.strip().lower()
        with self.connect() as db:
            counts={'threads':db.execute('SELECT COUNT(*) FROM threads WHERE archived=1').fetchone()[0],
                    'projects':db.execute('SELECT COUNT(*) FROM projects WHERE archived=1').fetchone()[0]}
            if kind=='thread':
                rows=db.execute(f"SELECT {self.SUMMARY_COLUMNS},p.archived AS project_archived,a.archived_at FROM threads t "
                    "LEFT JOIN projects p ON p.id=t.project LEFT JOIN archive_state a ON a.kind='thread' AND a.id=t.id "
                    "WHERE t.archived=1 AND (?='' OR instr(lower(t.title||' '||t.workspace||' '||COALESCE(p.name,'')),?)>0) "
                    "ORDER BY COALESCE(a.archived_at,0) DESC,t.updated DESC,t.id LIMIT 51 OFFSET ?",(query,query,offset)).fetchall()
                items=[{**self.describe(r),'archivedAt':r['archived_at'] or None,'projectArchived':bool(r['project_archived'])} for r in rows[:50]]
            else:
                rows=db.execute("SELECT p.*,a.archived_at,(SELECT COUNT(*) FROM threads t WHERE t.project=p.id) AS thread_count "
                    "FROM projects p LEFT JOIN archive_state a ON a.kind='project' AND a.id=p.id "
                    "WHERE p.archived=1 AND (?='' OR instr(lower(p.name||' '||p.workspace),?)>0) "
                    "ORDER BY COALESCE(a.archived_at,0) DESC,p.updated DESC,p.id LIMIT 51 OFFSET ?",(query,query,offset)).fetchall()
                items=[{**dict(r),'archivedAt':r['archived_at'] or None,'threadCount':r['thread_count']} for r in rows[:50]]
        return {'kind':kind,'items':items,'counts':counts,'hasMore':len(rows)>50,'nextOffset':offset+len(items)}

    def restore_archived(self, kind, item, restore_project=False):
        if kind not in ('thread','project'):
            raise ValueError('归档类型无效')
        item=identifier(item)
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            if kind=='thread':
                row=db.execute('SELECT t.id,t.project,p.archived AS project_archived FROM threads t LEFT JOIN projects p ON p.id=t.project WHERE t.id=?',(item,)).fetchone()
                if row is None:raise ValueError('归档会话不存在')
                if row['project_archived']:
                    if restore_project is not True:raise ValueError('所属项目已归档，请同时恢复项目与会话')
                    db.execute('UPDATE projects SET archived=0 WHERE id=?',(row['project'],))
                    db.execute("DELETE FROM archive_state WHERE kind='project' AND id=?",(row['project'],))
                db.execute('UPDATE threads SET archived=0 WHERE id=?',(item,))
            else:
                if db.execute('SELECT 1 FROM projects WHERE id=?',(item,)).fetchone() is None:raise ValueError('归档项目不存在')
                db.execute('UPDATE projects SET archived=0 WHERE id=?',(item,))
            db.execute('DELETE FROM archive_state WHERE kind=? AND id=?',(kind,item))
        return {'restored':True,'kind':kind,'id':item}

    def create(self, data):
        project=None
        if data.get('projectId'):
            project=self.project(data['projectId'])
            if project['archived']:
                raise ValueError('项目已移出列表，请先重新添加此目录')
            for key in ('target','workspace'):
                if key in data and data[key]!=project[key]:
                    raise ValueError('会话目录与所选项目不一致')
            data={**data,'target':project['target'],'workspace':project['workspace']}
        target = data.get('target','local')
        if target not in ('local','server'):
            raise ValueError('执行位置无效')
        workspace = data.get('workspace','')
        if not isinstance(workspace,str):
            raise ValueError('项目目录无效')
        workspace = workspace.strip()
        if len(workspace)>4096 or any(ord(c)<32 for c in workspace):
            raise ValueError('项目目录无效')
        title = str(data.get('title') or '新聊天').strip()[:160]
        model = str(data.get('model') or 'opus')[:120]
        thread = identifier(data.get('id') or str(uuid.uuid4()))
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            if project:
                active=db.execute('SELECT archived FROM projects WHERE id=?',(project['id'],)).fetchone()
                if not active or active['archived']:
                    raise ValueError('项目已移出列表，请先重新添加此目录')
            prior=db.execute('SELECT workspace,target FROM threads WHERE id=?',(thread,)).fetchone()
            if prior and (prior['workspace']!=workspace or prior['target']!=target):
                raise ValueError('会话标识已用于另一个项目')
            if workspace and project is None:
                _,path_key,name=project_values(target,workspace)
                project=db.execute('SELECT * FROM projects WHERE target=? AND path_key=?',(target,path_key)).fetchone()
                if project is None:
                    project={'id':str(uuid.uuid4())}
                    db.execute('INSERT INTO projects VALUES (?,?,?,?,?,?,0)',(project['id'],name,workspace,target,path_key,int(time.time())))
                elif project['archived']:
                    raise ValueError('项目已移出列表，请先重新添加此目录')
            db.execute('INSERT OR IGNORE INTO threads(id,title,workspace,target,model,messages,updated,archived) VALUES (?,?,?,?,?,?,?,0)',
                       (thread,title,workspace,target,model,'[]',int(time.time())))
            if project:
                db.execute('UPDATE threads SET project=? WHERE id=?',(project['id'],thread))
        return self.get(thread)

    def options(self, thread, effort, permission):
        with self.connect() as db:
            db.execute('UPDATE threads SET effort=?,permission=? WHERE id=?',(effort,permission,thread))

    def activity(self, db=None):
        with (self.connect() if db is None else nullcontext(db)) as db:
            rows=db.execute("SELECT r.status,COUNT(*) AS count FROM runs r LEFT JOIN queue_state q ON q.thread=r.thread "
                            "WHERE r.status IN ('queued','running','waiting') OR (r.status='pending' AND COALESCE(q.paused,0)=0) GROUP BY r.status").fetchall()
            value={row['status']:row['count'] for row in rows}
            count=db.execute("SELECT COUNT(*) FROM task_state WHERE status IN ('running','started','task_started','pending','queued','stopping','unknown')").fetchone()[0]
            if count:value['background']=count
            return value

    def overview(self, *, accounts=False):
        # Keep list, account badges, projects and activity on the same SQLite snapshot.
        with self.connect() as db:
            db.execute('BEGIN')
            threads=self.list(db)
            if accounts and threads:
                ids=[t['id'] for t in threads]
                placeholders=','.join('?' for _ in ids)
                choices=dict(db.execute(f'SELECT thread,account FROM thread_accounts WHERE thread IN ({placeholders})',ids))
                for item in threads:
                    item['claudeAccount']=choices.get(item['id'],'default')
            return {'threads':threads,'projects':self.projects(db),'activity':self.activity(db)}

    def list(self, db=None):
        with (self.connect() if db is None else nullcontext(db)) as db:
            return [self.describe(row) for row in db.execute(f'SELECT {self.SUMMARY_COLUMNS} FROM threads t LEFT JOIN projects p ON t.project=p.id '
                         'WHERE t.archived=0 AND (p.id IS NULL OR p.archived=0) ORDER BY t.updated DESC LIMIT 300')]

    def summary(self, thread):
        with self.connect() as db:
            return self.describe(db.execute(
                f'SELECT {self.SUMMARY_COLUMNS} FROM threads t LEFT JOIN projects p ON t.project=p.id WHERE t.id=?',
                (identifier(thread),)).fetchone())

    @staticmethod
    def question_ids(last):
        if not isinstance(last,dict) or last.get('role')!='assistant' or not isinstance(last.get('content'),list):
            return []
        return [c['id'] for c in last['content'] if isinstance(c,dict) and c.get('type')=='tool_use' and isinstance(c.get('id'),str)]

    @classmethod
    def index_questions(cls, db, thread, messages):
        ids=cls.question_ids(messages[-1]) if messages else []
        db.execute('INSERT OR REPLACE INTO thread_questions VALUES (?,?)',(thread,json.dumps(ids)))

    def poll_context(self, thread):
        with self.connect() as db:
            db.execute('BEGIN')
            row=db.execute("SELECT t.id,t.target,t.workspace,q.ids,"
                           "CASE WHEN q.ids IS NULL THEN json_extract(t.messages,'$[#-1]') END AS last "
                           "FROM threads t LEFT JOIN thread_questions q ON q.thread=t.id WHERE t.id=?",
                           (identifier(thread),)).fetchone()
            if row is None:
                raise ValueError('会话不存在')
            ids=json.loads(row['ids']) if row['ids'] is not None else self.question_ids(json.loads(row['last'] or '{}'))
            if ids:
                closed={r[0] for r in db.execute(
                    "SELECT json_extract(m.data,'$.closedQuestionId') FROM run_metadata m "
                    "JOIN runs r ON r.id=m.run WHERE r.thread=? AND json_extract(m.data,'$.closedQuestionId') IS NOT NULL",
                    (thread,))}
                ids=[card for card in ids if card not in closed]
            return {k:row[k] for k in ('id','target','workspace')},ids

    def get(self, thread):
        with self.connect() as db:
            row = db.execute('SELECT t.*,p.name AS project_name FROM threads t LEFT JOIN projects p ON t.project=p.id WHERE t.id=?',(identifier(thread),)).fetchone()
            result = self.describe(row)
            result['messages'] = json.loads(row['messages'])
            return result

    def update(self, thread, data):
        self.summary(thread)
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            if data.get('archived') and db.execute("SELECT 1 FROM runs WHERE thread=? AND status IN ('pending','queued','running','waiting')",(thread,)).fetchone():
                raise ValueError('请先结束当前任务并处理待办队列，再归档')
            if 'title' in data:
                title = str(data['title']).strip()[:160]
                if not title:
                    raise ValueError('名称不能为空')
                db.execute('UPDATE threads SET title=? WHERE id=?',(title,thread))
            if 'archived' in data:
                db.execute('UPDATE threads SET archived=? WHERE id=?',(bool(data['archived']),thread))
                if data['archived']:db.execute("INSERT OR REPLACE INTO archive_state VALUES ('thread',?,?)",(thread,int(time.time())))
                else:db.execute("DELETE FROM archive_state WHERE kind='thread' AND id=?",(thread,))
        return self.get(thread)

    def messages(self, thread, messages, model):
        encoded = json.dumps(messages,ensure_ascii=False)
        if len(encoded.encode()) > 48*1024*1024:
            raise ValueError('会话历史过大，请新建会话')
        with self.connect() as db:
            db.execute('UPDATE threads SET messages=?,model=?,updated=? WHERE id=?',
                       (encoded,model,int(time.time()),thread))
            self.index_questions(db,thread,messages)
            db.execute('UPDATE projects SET updated=? WHERE id=(SELECT project FROM threads WHERE id=?)',(int(time.time()),thread))

    def unstage_user(self, thread, messages):
        if not messages or messages[-1].get('role')!='user':
            return False
        previous=messages[:-1]
        with self.connect() as db:
            changed=db.execute('UPDATE threads SET messages=? WHERE id=? AND messages=?',
                (json.dumps(previous,ensure_ascii=False),thread,json.dumps(messages,ensure_ascii=False))).rowcount
            if changed:self.index_questions(db,thread,previous)
            return bool(changed)

    def append(self, thread, run, kind, payload, *, terminal_status=None, error=None, pause=None):
        data = {'kind':kind,'run':run,'at':int(time.time()*1000),**payload}
        encoded = json.dumps(data,ensure_ascii=False,default=str)
        if len(encoded)>160000:
            remaining = [120000]
            def bounded(value, depth=0):
                if remaining[0]<=0 or depth>12:
                    return '…输出已截断'
                if isinstance(value,str):
                    limit=min(24000,remaining[0]);remaining[0]-=min(len(value),limit)
                    return value if len(value)<=limit else value[:limit]+'\n…输出已截断'
                if isinstance(value,dict):
                    return {k:bounded(v,depth+1) for k,v in list(value.items())[:100]}
                if isinstance(value,list):
                    return [bounded(v,depth+1) for v in value[:100]]
                return value
            data = {**bounded(data),'truncated':True}
            encoded = json.dumps(data,ensure_ascii=False)
        with self.connect() as db:
            if terminal_status is not None:
                if terminal_status not in ('completed','failed','canceled'):raise ValueError('结束状态无效')
                db.execute('BEGIN IMMEDIATE')
                db.execute('UPDATE runs SET status=?,error=? WHERE id=? AND thread=?',(terminal_status,str(error)[:4096] if error is not None else None,run,thread))
                if pause is not None:db.execute('INSERT OR REPLACE INTO queue_state VALUES (?,1,?)',(thread,str(pause)[:4096]))
            db.execute('INSERT INTO events(thread,run,data) VALUES (?,?,?)',(thread,run,encoded))
            event=data.get('event')
            if kind=='activity' and isinstance(event,dict) and event.get('kind') in ('task_started','task_status','task_notification','task_progress') and isinstance(event.get('taskId'),str) and 1<=len(event['taskId'])<=128:
                prior=db.execute('SELECT run,status FROM task_state WHERE thread=? AND task=?',(thread,event['taskId'])).fetchone()
                status=event.get('status') or event.get('event') or ('running' if event['kind']=='task_started' else prior['status'] if prior else 'unknown')
                if not isinstance(status,str) or len(status)>40:status='unknown'
                db.execute('INSERT OR REPLACE INTO task_state VALUES (?,?,?,?,?,?)',(thread,event['taskId'],prior['run'] if prior else run,status,json.dumps(event,ensure_ascii=False),int(time.time()*1000)))

    def events(self, thread, after, snapshot=False):
        identifier(thread)
        with self.connect() as db:
            db.execute('BEGIN')
            if not db.execute('SELECT 1 FROM threads WHERE id=?',(thread,)).fetchone():
                raise ValueError('会话不存在')
            limit=2000 if snapshot else 100
            rows = db.execute('SELECT seq,data FROM events WHERE thread=? AND seq>? ORDER BY seq LIMIT ?',
                              (thread,max(0,int(after)),limit)).fetchall()
            active = db.execute("SELECT * FROM runs WHERE thread=? AND status IN ('queued','running','waiting') ORDER BY rowid DESC LIMIT 1",(thread,)).fetchone()
            latest = active or db.execute("SELECT * FROM runs WHERE thread=? AND status NOT IN ('pending','withdrawn','merged','steering') ORDER BY created DESC,rowid DESC LIMIT 1",(thread,)).fetchone()
            queue=[]
            for row in db.execute("SELECT r.id,r.created,i.body FROM runs r JOIN run_inputs i ON i.id=r.id LEFT JOIN queue_order o ON o.run=r.id WHERE r.thread=? AND r.status='pending' ORDER BY i.is_answer DESC,COALESCE(o.position,r.rowid),r.rowid",(thread,)):
                body=json.loads(row['body'])
                queue.append({'id':row['id'],'created':row['created'],'text':body.get('text','')[:3000],
                              'attachments':[a.get('title','附件') for a in body.get('attachments',[])],
                              'model':body.get('model'),'effort':body.get('effort'),'permission':body.get('permission'),
                              'version':hashlib.sha256(row['body'].encode()).hexdigest()})
            paused=db.execute('SELECT paused,reason FROM queue_state WHERE thread=?',(thread,)).fetchone()
            selected=[];size=0
            for row in rows:
                if selected and size+len(row['data'].encode())>640000:
                    break
                selected.append(row);size+=len(row['data'].encode())
            metadata={};meta_size=0
            for row in db.execute('SELECT m.run,m.data FROM run_metadata m JOIN runs r ON r.id=m.run WHERE r.thread=? ORDER BY r.rowid DESC LIMIT 300',(thread,)):
                value={k:v for k,v in json.loads(row['data']).items() if not k.startswith('_')}
                if isinstance(value.get('checkpoint'),dict):value['checkpoint']={k:v for k,v in value['checkpoint'].items() if k!='files'}
                length=len(json.dumps(value,ensure_ascii=False).encode())
                if metadata and meta_size+length>140000:break
                metadata[row['run']]=value;meta_size+=length
            events=[]
            for row in selected:
                event={'seq':row['seq'],**json.loads(row['data'])}
                if event.get('kind')=='history' and compact_summary(event):
                    event={k:event[k] for k in ('run','at','seq') if k in event}
                    event.update(kind='activity',event={'kind':'compact'},replayed=True)
                if (snapshot and events and event.get('kind') in ('delta','thinking')
                        and events[-1].get('kind')==event.get('kind') and events[-1].get('run')==event.get('run')
                        and isinstance(event.get('text'),str) and isinstance(events[-1].get('text'),str)):
                    events[-1]={**event,'text':events[-1]['text']+event['text']}
                else:
                    events.append(event)
            return {'events':events,
                    'cursor':selected[-1]['seq'] if selected else max(0,int(after)),
                    'hasMore':len(rows)==limit or len(selected)<len(rows),'runs':metadata,
                    'run':{**dict(latest),'metadata':metadata.get(latest['id'],{})} if latest else None,'queue':queue,
                    'queuePaused':bool(paused and paused['paused']),'queueReason':paused['reason'] if paused else None}

    def receipt(self, thread, run):
        thread=identifier(thread);run=identifier(run)
        with self.connect() as db:
            row=db.execute('SELECT id,thread,status,created,error FROM runs WHERE id=?',(run,)).fetchone()
            if row is not None:
                if row['thread']!=thread:
                    raise ValueError('运行标识已被其他会话使用')
                return {'thread':thread,'run':run,'received':True,'status':row['status'],
                        'queued':row['status']=='pending','canceled':row['status'] in ('canceled','withdrawn'),
                        'error':str(row['error'] or '')[:500] or None,'created':row['created']}
            canceled=db.execute('SELECT 1 FROM stop_requests WHERE run=? AND thread=?',(run,thread)).fetchone() is not None
            return {'thread':thread,'run':run,'received':False,'status':'canceled' if canceled else None,
                    'queued':False,'canceled':canceled,'error':None}

    def enqueue(self, thread, run, body):
        answer=isinstance(body.get('answer'),dict)
        encoded=json.dumps(body,ensure_ascii=False)
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            if db.execute('SELECT 1 FROM stop_requests WHERE run=? AND thread=?',(run,thread)).fetchone():
                raise ValueError('这条消息已取消，未重新发送')
            prior=db.execute('SELECT thread,status FROM runs WHERE id=?',(run,)).fetchone()
            if prior:
                if prior['thread']!=thread:
                    raise ValueError('运行标识已被其他会话使用')
                return {'run':run,'status':prior['status'],'duplicate':True}
            record=db.execute('SELECT t.archived,p.archived AS project_archived FROM threads t LEFT JOIN projects p ON t.project=p.id WHERE t.id=?',(thread,)).fetchone()
            if record is None or record['archived'] or record['project_archived']:
                raise ValueError('会话或项目已移出列表，请先恢复后再发送')
            active=db.execute("SELECT 1 FROM runs WHERE thread=? AND status IN ('queued','running')",(thread,)).fetchone()
            count=db.execute("SELECT COUNT(*) FROM runs WHERE thread=? AND status='pending'",(thread,)).fetchone()[0]
            waiting=db.execute("SELECT 1 FROM runs WHERE thread=? AND status='waiting' LIMIT 1",(thread,)).fetchone()
            queued=not answer and bool(active or count or waiting)
            if answer:
                answering=db.execute("SELECT 1 FROM runs r JOIN run_inputs i ON i.id=r.id WHERE r.thread=? AND r.status='pending' AND i.is_answer=1",(thread,)).fetchone()
                if active or answering:
                    raise ValueError('确认正在处理，请等待本轮完成')
                db.execute("UPDATE runs SET status='answered' WHERE thread=? AND status='waiting'",(thread,))
            elif count>=MAX_PENDING:
                raise ValueError(f'当前会话已有{MAX_PENDING}条待处理消息，请等待或取消后再添加')
            elif not active and count==0:
                db.execute('INSERT OR REPLACE INTO queue_state VALUES (?,0,NULL)',(thread,))
            db.execute('INSERT INTO runs VALUES (?,?,?,?,NULL)',(run,thread,'pending',int(time.time())))
            db.execute('INSERT INTO run_inputs VALUES (?,?,?)',(run,encoded,int(answer)))
        return {'run':run,'status':'pending','duplicate':False,'queued':queued}

    def claim(self, thread):
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            if db.execute("SELECT 1 FROM runs WHERE thread=? AND status IN ('queued','running','waiting')",(thread,)).fetchone():
                return None
            paused=db.execute('SELECT paused FROM queue_state WHERE thread=?',(thread,)).fetchone()
            row=db.execute("SELECT r.id,r.created,i.body,i.is_answer FROM runs r JOIN run_inputs i ON i.id=r.id LEFT JOIN queue_order o ON o.run=r.id WHERE r.thread=? AND r.status='pending' ORDER BY i.is_answer DESC,COALESCE(o.position,r.rowid),r.rowid LIMIT 1",(thread,)).fetchone()
            if row is None or (paused and paused['paused'] and not row['is_answer']):
                return None
            if not row['is_answer']:
                record=db.execute('SELECT messages FROM threads WHERE id=?',(thread,)).fetchone()
                messages=json.loads(record['messages']) if record else []
                last=messages[-1] if messages else {}
                if last.get('role')=='assistant' and any(c.get('type')=='tool_use' for c in last.get('content',[]) if isinstance(c,dict)):
                    return None
            db.execute("UPDATE runs SET status='queued' WHERE id=?",(row['id'],))
            return {'id':row['id'],'created':row['created'],'body':json.loads(row['body'])}

    def pause(self, thread, reason=None):
        with self.connect() as db:
            db.execute('INSERT OR REPLACE INTO queue_state VALUES (?,?,?)',(thread,int(reason is not None),reason))

    def cancel_pending(self, thread, run):
        with self.connect() as db:
            changed=db.execute("UPDATE runs SET status='withdrawn',error='已从待处理队列取消' WHERE id=? AND thread=? AND status='pending'",(run,thread)).rowcount
        if not changed:
            raise ValueError('这条消息已开始或已结束，请刷新队列')

    def request_stop(self, thread, run):
        thread,run=identifier(thread),identifier(run)
        self.summary(thread)
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            row=db.execute('SELECT thread,status FROM runs WHERE id=?',(run,)).fetchone()
            if row and row['thread']!=thread:raise ValueError('任务不属于此会话')
            if row and row['status']=='waiting':raise ValueError('请先处理或取消当前确认')
            if row and row['status'] not in ('pending','queued','running','waiting'):
                return {'stopping':False,'status':row['status'],'run':run}
            prior=db.execute('SELECT thread FROM stop_requests WHERE run=?',(run,)).fetchone()
            if prior and prior['thread']!=thread:raise ValueError('停止请求不属于此会话')
            db.execute('INSERT OR IGNORE INTO stop_requests VALUES (?,?,?)',(run,thread,int(time.time())))
            pending=row is None or row['status']=='pending'
            if row and pending:db.execute("UPDATE runs SET status='withdrawn',error='已取消发送' WHERE id=?",(run,))
            return {'stopping':not pending,'pendingCanceled':pending,'duplicate':prior is not None,'run':run}

    def reserve_steering(self, thread, run):
        with self.connect() as db:
            if not db.execute("UPDATE runs SET status='steering' WHERE id=? AND thread=? AND status='pending'",
                              (identifier(run),identifier(thread))).rowcount:
                raise ValueError('这条消息已开始或已结束，请刷新队列')

    def commit_steering(self, thread, run, parent, content):
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            if not db.execute("UPDATE runs SET status='merged' WHERE id=? AND thread=? AND status='steering'",
                              (run,thread)).rowcount:
                raise ValueError('追加消息已处理')
            messages=json.loads(db.execute('SELECT messages FROM threads WHERE id=?',(thread,)).fetchone()[0])
            event={'kind':'user','run':run,'parentRun':parent,'at':int(time.time()*1000),
                   'messageIndex':len(messages),'content':content,'attachments':[]}
            messages.append({'role':'user','content':content})
            db.execute('UPDATE threads SET messages=?,updated=? WHERE id=?',
                       (json.dumps(messages,ensure_ascii=False),int(time.time()),thread))
            self.index_questions(db,thread,messages)
            db.execute('INSERT INTO events(thread,run,data) VALUES (?,?,?)',
                       (thread,run,json.dumps(event,ensure_ascii=False)))

    def promote_pending(self, thread, run):
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            row=db.execute('SELECT r.status,i.is_answer FROM runs r JOIN run_inputs i ON i.id=r.id WHERE r.id=? AND r.thread=?',(identifier(run),identifier(thread))).fetchone()
            if not row or row['status']!='pending':raise ValueError('这条消息已开始或已结束，请刷新队列')
            if row['is_answer']:raise ValueError('请在原确认卡片处理回复')
            position=db.execute('SELECT MIN(COALESCE(o.position,r.rowid)) FROM runs r LEFT JOIN queue_order o ON o.run=r.id WHERE r.thread=? AND r.status=?',(thread,'pending')).fetchone()[0]
            db.execute('INSERT OR REPLACE INTO queue_order VALUES (?,?)',(run,int(position or 0)-1))

    def is_pending(self, thread, run):
        with self.connect() as db:
            return db.execute("SELECT 1 FROM runs WHERE thread=? AND id=? AND status='pending'",(thread,run)).fetchone() is not None

    def minimize_input(self, run):
        # History retains the original message. Do not keep a second binary copy.
        with self.connect() as db:
            row=db.execute('SELECT body FROM run_inputs WHERE id=?',(run,)).fetchone()
            if row:
                body=json.loads(row['body'])
                body['attachments']=[{'title':a.get('title','附件'),'type':a.get('type')} for a in body.get('attachments',[])]
                db.execute('UPDATE run_inputs SET body=? WHERE id=?',(json.dumps(body,ensure_ascii=False),run))

    def begin(self, thread, run):
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            prior = db.execute('SELECT * FROM runs WHERE id=?',(run,)).fetchone()
            if prior is not None:
                if prior['thread']!=thread:
                    raise ValueError('运行标识已被其他会话使用')
                return False
            if db.execute("SELECT 1 FROM runs WHERE thread=? AND status IN ('queued','running')",(thread,)).fetchone():
                raise ValueError('当前会话已有任务，请等待或停止后再发送')
            db.execute('INSERT INTO runs VALUES (?,?,?,?,NULL)',(run,thread,'queued',int(time.time())))
        return True

    def status(self, run, status, error=None):
        with self.connect() as db:
            db.execute('UPDATE runs SET status=?,error=? WHERE id=?',(status,str(error)[:4096] if error is not None else None,run))

    def expire_question(self, thread, run, card):
        message='操作确认已在执行端取消或超时，本次确认未执行。可重新执行这一轮；原队列保留并暂停。'
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            changed=db.execute("UPDATE runs SET status='interrupted',error=? WHERE id=? AND thread=? AND status='waiting'",(message,identifier(run),identifier(thread))).rowcount
            if not changed:return False
            row=db.execute('SELECT data FROM run_metadata WHERE run=?',(run,)).fetchone()
            data=json.loads(row['data']) if row else {};data['closedQuestionId']=card
            db.execute('INSERT OR REPLACE INTO run_metadata VALUES (?,?)',(run,json.dumps(data,ensure_ascii=False)))
            db.execute('INSERT OR REPLACE INTO queue_state VALUES (?,1,?)',(thread,'原操作确认已失效，请核对后重新执行'))
            db.execute('INSERT INTO events(thread,run,data) VALUES (?,?,?)',(thread,run,json.dumps({'kind':'failed','run':run,'at':int(time.time()*1000),'message':message,'questionClosed':card},ensure_ascii=False)))
        return True

    def question_closed(self, thread, card):
        with self.connect() as db:
            return db.execute("SELECT 1 FROM run_metadata m JOIN runs r ON r.id=m.run WHERE r.thread=? AND json_extract(m.data,'$.closedQuestionId')=? LIMIT 1",(identifier(thread),card)).fetchone() is not None

    def metadata(self, run, values=None):
        run=identifier(run)
        with self.connect() as db:
            if values is not None:
                db.execute('BEGIN IMMEDIATE')
            row=db.execute('SELECT data FROM run_metadata WHERE run=?',(run,)).fetchone()
            data=json.loads(row['data']) if row else {}
            if values is not None:
                if db.execute('SELECT 1 FROM runs WHERE id=?',(run,)).fetchone() is None:
                    raise ValueError('任务不存在')
                data.update(values)
                encoded=json.dumps(data,ensure_ascii=False)
                if len(encoded.encode())>65536:
                    raise ValueError('任务信息过大')
                db.execute('INSERT OR REPLACE INTO run_metadata VALUES (?,?)',(run,encoded))
            return data

    def run(self, thread, run):
        with self.connect() as db:
            row=db.execute('SELECT * FROM runs WHERE thread=? AND id=?',(identifier(thread),identifier(run))).fetchone()
            if row is None:
                raise ValueError('任务不存在或不属于当前会话')
            return {**dict(row),'metadata':self.metadata(run)}

    def run_input(self, thread, run):
        with self.connect() as db:
            row=db.execute('SELECT i.body FROM run_inputs i JOIN runs r ON r.id=i.id WHERE r.thread=? AND r.id=?',(identifier(thread),identifier(run))).fetchone()
            if row is None:raise ValueError('原始输入不存在')
            return json.loads(row['body'])

    def edit_pending(self, thread, run, text, version=None):
        if not isinstance(text,str) or len(text)>1000000:
            raise ValueError('消息格式无效或过长')
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            row=db.execute("SELECT i.body,i.is_answer FROM run_inputs i JOIN runs r ON r.id=i.id WHERE r.thread=? AND r.id=? AND r.status='pending'",(identifier(thread),identifier(run))).fetchone()
            if row is None or row['is_answer']:
                raise ValueError('这条消息已开始或不能编辑，请刷新队列')
            if version and version!=hashlib.sha256(row['body'].encode()).hexdigest():
                raise ValueError('排队消息已更新，请刷新后再编辑')
            body=json.loads(row['body'])
            if not text.strip() and not body.get('attachments'):
                raise ValueError('请输入消息或保留附件')
            body['text']=text
            db.execute('UPDATE run_inputs SET body=? WHERE id=?',(json.dumps(body,ensure_ascii=False),run))

    def pending(self, thread, run):
        with self.connect() as db:
            row=db.execute("SELECT i.body FROM run_inputs i JOIN runs r ON r.id=i.id WHERE r.thread=? AND r.id=? AND r.status='pending' AND i.is_answer=0",(identifier(thread),identifier(run))).fetchone()
            if row is None:
                raise ValueError('这条消息已开始或已结束，请刷新队列')
            body=json.loads(row['body'])
            return {'id':run,'text':body.get('text',''),'attachments':[v.get('title','附件') for v in body.get('attachments',[])],
                    'version':hashlib.sha256(row['body'].encode()).hexdigest()}

    def reorder_pending(self, thread, order):
        if not isinstance(order,list) or len(order)>MAX_PENDING or len(set(order))!=len(order):
            raise ValueError('排队顺序无效')
        order=[identifier(value) for value in order]
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            rows=db.execute("SELECT r.id FROM runs r JOIN run_inputs i ON i.id=r.id WHERE r.thread=? AND r.status='pending' AND i.is_answer=0",(identifier(thread),)).fetchall()
            if set(order)!={r['id'] for r in rows}:
                raise ValueError('队列已变化，请刷新后再调整顺序')
            db.executemany('INSERT OR REPLACE INTO queue_order VALUES (?,?)',[(run,index) for index,run in enumerate(order)])

    def watch(self):
        with self.connect() as db:
            rows=db.execute('SELECT t.id,t.title,t.updated,t.project,p.name AS projectName,r.id AS run,r.status,r.created,r.error, '
                "substr(COALESCE(json_extract(m.data,'$.replyPreview'),CASE WHEN json_extract(t.messages,'$[#-1].role')='assistant' THEN COALESCE(json_extract(t.messages,'$[#-1].content[0].text'),CASE WHEN json_type(t.messages,'$[#-1].content')='text' THEN json_extract(t.messages,'$[#-1].content') END) END,''),1,512) AS replyPreview,json_extract(m.data,'$.completedAt') AS completedAt,json_extract(m.data,'$.checkpoint.state') AS checkpointState, "
                "(SELECT n.seq FROM native_replies n JOIN events e ON e.seq=n.seq WHERE n.thread=t.id "
                "AND json_extract(e.data,'$.proactive')=1 ORDER BY n.seq DESC LIMIT 1) AS replySeq, "
                "(SELECT paused FROM queue_state WHERE thread=t.id) AS queuePaused, "
                "(SELECT COUNT(*) FROM runs r3 WHERE r3.thread=t.id AND r3.status IN ('pending','queued','running','waiting')) AS activeRuns, "
                "(SELECT COUNT(*) FROM task_state s WHERE s.thread=t.id AND s.status IN ('running','started','in_progress','pending','queued','unknown','stopping')) AS openTasks "
                'FROM threads t JOIN runs r ON r.rowid=(SELECT r2.rowid FROM runs r2 WHERE r2.thread=t.id '
                "AND r2.status NOT IN ('pending','withdrawn','answered','merged','steering') ORDER BY r2.rowid DESC LIMIT 1) "
                'LEFT JOIN projects p ON p.id=t.project LEFT JOIN run_metadata m ON m.run=r.id WHERE t.archived=0 AND (p.id IS NULL OR p.archived=0) '
                'ORDER BY r.rowid DESC LIMIT 300').fetchall()
            threads=[{**dict(r),'error':str(r['error'] or '')[:500],
                      'completionReady':r['status']=='completed' and bool(r['completedAt']) and not r['activeRuns'] and not r['openTasks'] and r['checkpointState']!='captured'} for r in rows]
            tasks=[]
            for row in db.execute('SELECT s.*,t.title FROM task_state s JOIN threads t ON t.id=s.thread WHERE t.archived=0 ORDER BY s.updated DESC LIMIT 200'):
                event=json.loads(row['data']);tasks.append({'id':row['task'],'thread':row['thread'],'run':row['run'],'status':row['status'],'title':str(event.get('description') or event.get('title') or row['title'])[:200]})
            return {'threads':threads,'tasks':tasks,'observedAt':int(time.time()*1000)}

    def put_artifact(self, run, kind, value, title=''):
        run=identifier(run)
        raw=json.dumps(value,ensure_ascii=False,default=str).encode()
        if len(raw)>20*1024*1024:
            raise ValueError('完整输出超过20 MiB保存限制')
        artifact=str(uuid.uuid5(uuid.NAMESPACE_URL,run+':'+kind+':'+hashlib.sha256(raw).hexdigest()))
        packed=zlib.compress(raw)
        with self.connect() as db:
            if db.execute('SELECT 1 FROM runs WHERE id=?',(run,)).fetchone() is None:
                raise ValueError('任务不存在')
            prior=db.execute('SELECT 1 FROM artifacts WHERE id=?',(artifact,)).fetchone()
            if prior is None:
                usage=db.execute('SELECT COUNT(*),COALESCE(SUM(size),0) FROM artifacts WHERE run=?',(run,)).fetchone()
                if usage[0]>=256 or usage[1]+len(raw)>96*1024*1024:
                    raise ValueError('本轮完整输出保存空间已满')
                db.execute('INSERT INTO artifacts VALUES (?,?,?,?,?,?)',(artifact,run,kind,str(title)[:200],packed,len(raw)))
        return {'id':artifact,'kind':kind,'title':str(title)[:200],'size':len(raw)}

    def artifact(self, thread, artifact):
        with self.connect() as db:
            row=db.execute('SELECT a.* FROM artifacts a JOIN runs r ON r.id=a.run WHERE r.thread=? AND a.id=?',
                           (identifier(thread),identifier(artifact))).fetchone()
            if row is None:
                raise ValueError('输出不存在或不属于当前会话')
            decoder=zlib.decompressobj()
            raw=decoder.decompress(row['data'],20*1024*1024+1)
            if len(raw)>20*1024*1024 or not decoder.eof or len(raw)!=row['size']:
                raise ValueError('输出记录无效')
            return {'id':row['id'],'run':row['run'],'kind':row['kind'],'title':row['title'],'value':json.loads(raw)}

    @staticmethod
    def presentation_content(content, message_index):
        if isinstance(content,str):
            return content if len(content)<=64000 else content[:64000]+'\n…显示已截断，完整内容可通过导出会话查看。'
        result=[];remaining=64000
        for index,item in enumerate(content if isinstance(content,list) else []):
            if remaining<=0 or len(result)>=100:
                result.append({'type':'text','text':'…显示已截断，完整内容可通过导出会话查看。'});break
            if not isinstance(item,dict):
                continue
            if item.get('type')=='text':
                text=str(item.get('text',''));result.append({'type':'text','text':text[:remaining]+('\n…显示已截断，完整内容可通过导出会话查看。' if len(text)>remaining else '')});remaining-=len(text)
            elif item.get('type') in ('image','document'):
                source=item.get('source') or {}
                result.append({'type':item['type'],'title':str(item.get('title') or '附件')[:200],
                    'source':{'type':'reference','media_type':source.get('media_type'),'messageIndex':message_index,'contentIndex':index}})
            elif item.get('type') in ('tool_use','tool_result'):
                # Interaction history remains readable but never becomes an active prompt again.
                result.append(json.loads(json.dumps(item,ensure_ascii=False)) if len(json.dumps(item))<24000 else {'type':'text','text':'交互内容较长，请查看完整历史。'})
                remaining-=len(json.dumps(result[-1],ensure_ascii=False))
        return result

    def message(self, thread, index):
        messages=self.get(thread)['messages']
        if type(index) is not int or not 0<=index<len(messages):
            raise ValueError('消息位置无效')
        return messages[index]

    def branch(self, thread):
        with self.connect() as db:
            row=db.execute('SELECT * FROM thread_branches WHERE thread=?',(identifier(thread),)).fetchone()
            return dict(row) if row else None

    def workspace_runs(self, thread):
        record=self.summary(thread)
        with self.connect() as db:
            return [{'id':r['id'],'status':r['status'],'metadata':json.loads(r['data']) if r['data'] else {}}
                for r in db.execute('SELECT r.id,r.status,m.data FROM runs r JOIN threads t ON t.id=r.thread LEFT JOIN run_metadata m ON m.run=r.id '
                    'WHERE t.target=? AND (t.project=? OR (t.project IS NULL AND t.workspace=?)) ORDER BY r.rowid DESC LIMIT 1000',
                    (record['target'],record['projectId'],record['workspace']))]

    def workspace_overlap(self, thread, run):
        meta=self.metadata(run);start=meta.get('startedAt',0);end=int(time.time()*1000)
        for other in self.workspace_runs(thread):
            if other['id']==run:continue
            value=other['metadata'];began=value.get('startedAt',0)
            if began and began<end and (other['status'] in ('running','queued','waiting') or value.get('completedAt',end)>start):
                return True
        return False

    def running_tasks(self, thread, workspace=False):
        record=self.summary(thread)
        with self.connect() as db:
            if workspace:
                rows=db.execute('SELECT s.* FROM task_state s JOIN threads t ON t.id=s.thread WHERE t.target=? AND (t.project=? OR (t.project IS NULL AND t.workspace=?))',
                    (record['target'],record['projectId'],record['workspace'])).fetchall()
            else:rows=db.execute('SELECT * FROM task_state WHERE thread=?',(record['id'],)).fetchall()
            return [dict(r) for r in rows if r['status'] in ('running','started','task_started','pending','queued','stopping','unknown')]

    def supersede_checkpoints(self, thread, run):
        with self.connect() as db:
            for row in db.execute("SELECT m.run,m.data FROM run_metadata m JOIN runs r ON r.id=m.run WHERE r.thread=? AND r.id<>? AND json_extract(m.data,'$.checkpoint.state')='captured'",(thread,run)).fetchall():
                value=json.loads(row['data']);value['checkpoint']={'state':'unavailable','count':0,'reason':'后台工作尚未结束时已开始后续任务，未提供独立文件回退'}
                db.execute('UPDATE run_metadata SET data=? WHERE run=?',(json.dumps(value,ensure_ascii=False),row['run']))

    def branch_root(self, thread):
        current=identifier(thread);seen=set()
        for _ in range(100):
            if current in seen:
                raise ValueError('会话分支关系无效')
            seen.add(current);record=self.branch(current)
            if record is None:
                return current
            current=record['source']
        raise ValueError('会话分支层级过深')

    def fork(self, thread, new_id, run=None, mode='branch', title=None, message_index=None):
        thread,new_id=identifier(thread),identifier(new_id)
        if mode not in ('branch','edit','regenerate','rewind'):
            raise ValueError('分支操作无效')
        if run is not None:
            run=identifier(run)
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            prior=db.execute('SELECT * FROM thread_branches WHERE thread=?',(new_id,)).fetchone()
            if prior:
                if prior['source']!=thread or prior['run']!=run or prior['mode']!=mode:
                    raise ValueError('分支标识已被使用')
                if message_index is not None and prior['cut']!=(message_index+1 if mode=='branch' else message_index):
                    raise ValueError('分支标识已用于其他消息位置')
                return self.get(new_id)
            source=db.execute('SELECT t.*,p.archived AS project_archived FROM threads t LEFT JOIN projects p ON p.id=t.project WHERE t.id=?',(thread,)).fetchone()
            if source is None or source['archived'] or source['project_archived']:
                raise ValueError('原会话或项目不可用')
            if db.execute("SELECT 1 FROM runs r LEFT JOIN queue_state q ON q.thread=r.thread WHERE r.thread=? AND (r.status IN ('queued','running','waiting') OR r.status='pending' AND COALESCE(q.paused,0)=0)",(thread,)).fetchone():
                raise ValueError('请先结束当前任务并处理待办队列，再创建分支')
            messages=json.loads(source['messages'])
            cut=len(messages)
            if run:
                record=db.execute('SELECT m.data FROM run_metadata m JOIN runs r ON r.id=m.run WHERE r.thread=? AND r.id=?',(thread,run)).fetchone()
                meta=json.loads(record['data']) if record else {}
                cut=meta.get('afterCount' if mode=='branch' else 'beforeCount')
                if type(cut) is not int or cut<0 or cut>len(messages):
                    raise ValueError('这轮旧历史没有可验证的消息边界，请从当前完整会话创建分支')
            elif message_index is not None:
                if type(message_index) is not int or not 0<=message_index<len(messages):
                    raise ValueError('消息位置无效')
                if mode in ('edit','regenerate') and messages[message_index].get('role')!='user':
                    raise ValueError('请选择原始用户消息')
                cut=message_index+1 if mode=='branch' else message_index
            prefix=messages[:cut]
            last=prefix[-1] if prefix else {}
            if last.get('role')=='assistant' and isinstance(last.get('content'),list) and any(c.get('type')=='tool_use' for c in last['content'] if isinstance(c,dict)):
                raise ValueError('该位置仍包含待回答的确认，请选择确认结束后的回合')
            label=str(title or ('分支 · '+source['title'])).strip()[:160]
            if not label:
                raise ValueError('分支名称不能为空')
            db.execute('INSERT INTO threads(id,title,workspace,target,model,messages,updated,archived,effort,permission,project) VALUES (?,?,?,?,?,?,?,0,?,?,?)',
                (new_id,label,source['workspace'],source['target'],source['model'],json.dumps(prefix,ensure_ascii=False),int(time.time()),source['effort'],source['permission'],source['project']))
            self.index_questions(db,new_id,prefix)
            db.execute('INSERT INTO thread_branches VALUES (?,?,?,?,?)',(new_id,thread,run,mode,cut))
            db.execute('INSERT INTO events(thread,run,data) VALUES (?,?,?)',(new_id,new_id,json.dumps({'kind':'notice','run':new_id,'at':int(time.time()*1000),'text':'从原会话创建了独立分支，原会话保持不变。','sourceThread':thread})))
            for index,message in enumerate(prefix):
                value={'kind':'history','run':new_id,'at':int(time.time()*1000),'messageIndex':index,
                       'role':message.get('role'),'content':self.presentation_content(message.get('content'),index)}
                db.execute('INSERT INTO events(thread,run,data) VALUES (?,?,?)',(new_id,new_id,json.dumps(value,ensure_ascii=False)))
        return self.get(new_id)
