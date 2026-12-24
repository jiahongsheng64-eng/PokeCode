"""Read existing imported records locally; all cross-server synchronization is disabled."""
import json
import os
from pathlib import Path
import re
import stat
import uuid
from workbench_store import identifier

MAX_BUNDLE=128*1024*1024

def read_file(path,limit=MAX_BUNDLE):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,'rb') as stream:
        info=os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid() or info.st_size>limit:
            raise ValueError('历史会话快照文件无效')
        return stream.read(limit+1)

class Replication:
    def __init__(self,service):
        self.s=service;self.root=service.directory/'replication'
        with service.store.connect() as db:
            db.execute('CREATE TABLE IF NOT EXISTS replication_threads(thread TEXT PRIMARY KEY,logical TEXT UNIQUE NOT NULL,epoch INTEGER NOT NULL DEFAULT 0,mode TEXT NOT NULL,revision TEXT,token TEXT,resume TEXT,workspace TEXT)')
            db.execute('CREATE TABLE IF NOT EXISTS replication_projects(project TEXT PRIMARY KEY,logical TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS cloudcli_artifacts(id TEXT PRIMARY KEY,thread TEXT NOT NULL,kind TEXT,title TEXT,data BLOB,size INTEGER)')

    def row(self,thread,db=None):
        if db is not None:
            row=db.execute('SELECT * FROM replication_threads WHERE thread=?',(thread,)).fetchone();return dict(row) if row else None
        with self.s.store.connect() as db:return self.row(thread,db)

    def assert_owner(self,thread):
        # Existing imported transcripts remain local to this server. Historical
        # cross-server ownership cannot lock them after synchronization is disabled.
        identifier(thread)

    def execution_project(self,thread):
        row=self.row(thread['id'])
        if not row or not row.get('resume') or thread['target']!='local':return None
        native=json.loads(read_file(self.root/'native'/row['resume']))
        project=native.get('projectPath')
        if not project:
            entries=next((r['entries'] for r in native['records'] if not r.get('subpath')),[])
            project=next((e.get('cwd') for e in reversed(entries) if isinstance(e.get('cwd'),str)),None)
        root=Path.home()/'.config/safe-code/cloudcli-projects'
        if not isinstance(project,str) or Path(project).parent.parent!=root or not re.fullmatch('[a-f0-9]{64}',Path(project).parent.name):
            raise ValueError('当前服务器的历史会话目录无效，请检查原项目目录')
        return project

    def resume(self,thread):
        self.assert_owner(thread['id']);row=self.row(thread['id'])
        if row and row.get('resume'):
            from claude_accounts import Accounts
            if not Accounts().runtime_ready():raise ValueError('原生续聊执行器未就绪，未发送模型请求')
        return row.get('resume') if row else None

    def scope(self,thread):
        row=self.row(thread)
        return str(uuid.uuid5(uuid.UUID(thread),'replica:'+row['resume'])) if row and row.get('resume') else thread

    def action(self,body):
        raise ValueError('跨服务器同步已停用，请切换到对应服务器查看和继续会话')
