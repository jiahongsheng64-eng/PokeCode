"""Server-local Claude identities. Credentials remain owned by the official CLI."""
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import time
import pty
import select
import signal
import threading
from urllib.parse import urlsplit

ACCOUNT_ID=re.compile(r'(?:default|[a-f0-9]{24})\Z')
AUTH_ENV=('ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','CLAUDE_CODE_OAUTH_TOKEN','ANTHROPIC_BASE_URL','CLAUDE_CONFIG_DIR')


class Accounts:
    def __init__(self, home=None):
        self.home=Path(home or Path.home()).resolve()
        self.root=self.home/'.local/state/safe-code-claude-accounts'
        self.path=self.root/'accounts.json'

    @staticmethod
    def identifier(value):
        if not isinstance(value,str) or not ACCOUNT_ID.fullmatch(value):raise ValueError('Claude账号标识无效')
        return value

    def prepare(self):
        self.root.mkdir(mode=0o700,parents=True,exist_ok=True)
        info=self.root.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid!=os.getuid() or info.st_mode&0o077:raise ValueError('Claude账号目录权限异常')

    @contextmanager
    def lock(self):
        self.prepare()
        fd=os.open(self.root/'accounts.lock',os.O_CREAT|os.O_WRONLY|os.O_NOFOLLOW,0o600)
        with os.fdopen(fd,'wb') as stream:
            fcntl.flock(stream,fcntl.LOCK_EX);yield

    def read(self):
        if self.root.exists() or self.root.is_symlink():self.prepare()
        if not self.path.exists():return {'version':1,'default':'default','accounts':[{'id':'default','name':'默认账号','created':0}]}
        fd=os.open(self.path,os.O_RDONLY|os.O_NOFOLLOW)
        with os.fdopen(fd,'rb') as stream:
            info=os.fstat(stream.fileno())
            if info.st_uid!=os.getuid() or info.st_mode&0o077 or not stat.S_ISREG(info.st_mode):raise ValueError('Claude账号注册表权限异常')
            raw=stream.read(65537)
        if len(raw)>65536:raise ValueError('Claude账号注册表过大')
        value=json.loads(raw)
        if value.get('version')!=1 or not isinstance(value.get('accounts'),list):raise ValueError('Claude账号注册表无效')
        ids=[self.identifier(a['id']) for a in value['accounts']]
        if len(ids)>16 or len(set(ids))!=len(ids) or 'default' not in ids or value.get('default') not in ids:raise ValueError('Claude账号列表无效')
        return value

    def write(self,value):
        temporary=self.root/('accounts-'+secrets.token_hex(8)+'.tmp')
        fd=os.open(temporary,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
        try:
            with os.fdopen(fd,'w') as f:json.dump(value,f,ensure_ascii=False);f.flush();os.fsync(f.fileno())
            os.replace(temporary,self.path)
        finally:temporary.unlink(missing_ok=True)

    def get(self,account):
        account=self.identifier(account)
        row=next((a for a in self.read()['accounts'] if a['id']==account),None)
        if row is None:raise ValueError('Claude账号不存在')
        return dict(row)

    def directory(self,account):
        self.get(account)
        if account=='default':return Path(os.environ.get('CLAUDE_CONFIG_DIR') or self.home/'.claude').resolve()
        directory=self.root/account/'config'
        if directory.is_symlink() or directory.parent.is_symlink():raise ValueError('Claude账号目录不能是链接')
        return directory

    def environment(self,account):
        env=dict(os.environ)
        if account!='default':
            for key in AUTH_ENV:env.pop(key,None)
            env['CLAUDE_CONFIG_DIR']=str(self.directory(account))
        env['HOME']=str(self.home)
        return env

    def create(self,name):
        name=self.name(name)
        with self.lock():
            value=self.read()
            if len(value['accounts'])>=16:raise ValueError('最多保存16个Claude账号')
            row={'id':secrets.token_hex(12),'name':name,'created':int(time.time()*1000)}
            directory=self.root/row['id'];directory.mkdir(mode=0o700);(directory/'config').mkdir(mode=0o700)
            value['accounts'].append(row);self.write(value)
        return row

    @staticmethod
    def name(name):
        if not isinstance(name,str) or not 1<=len(name.strip())<=64 or any(ord(c)<32 for c in name):raise ValueError('账号名称应为1至64个字符')
        return name.strip()

    def rename(self,account,name):
        with self.lock():
            self.get(account);value=self.read()
            for row in value['accounts']:
                if row['id']==account:row['name']=self.name(name)
            self.write(value)

    def choose_default(self,account):
        with self.lock():
            self.get(account);value=self.read();value['default']=account;self.write(value)

    def auth_status(self,account):
        row=self.get(account)
        command=[str(self.home/'.local/bin/claude'),'auth','status','--json']
        try:
            response=subprocess.run(command,env=self.environment(account),cwd=self.home,capture_output=True,text=True,timeout=12)
            value=json.loads(response.stdout)
            # Never serialize arbitrary provider output or credential fields to the UI.
            return {**row,'loggedIn':value.get('loggedIn') is True,'email':str(value.get('email') or '')[:254],
                    'authMethod':str(value.get('authMethod') or '')[:80],'subscriptionType':str(value.get('subscriptionType') or '')[:80]}
        except (OSError,ValueError,subprocess.TimeoutExpired):return {**row,'loggedIn':False,'unavailable':True}

    @staticmethod
    def runtime_ready():
        import hashlib
        provider=Path('/opt/safe-code/cloudcli/node_modules/@cloudcli-ai/cloudcli/dist-server/server/modules/providers/list/claude/claude-runtime.provider.js')
        adapter=provider.with_name('safecode-accounts.mjs');source=Path(__file__).with_name('claude_account_runtime.mjs')
        try:return 'Safe Code account isolation v2' in provider.read_text() and hashlib.sha256(adapter.read_bytes()).digest()==hashlib.sha256(source.read_bytes()).digest()
        except OSError:return False


class AccountLogins:
    """Bounded interactive official login processes; no password storage or token export."""
    def __init__(self,accounts):
        self.accounts=accounts;self.jobs={};self.lock=threading.RLock()

    def start(self,account):
        self.accounts.get(account)
        with self.lock:
            prior=self.jobs.get(account)
            if prior and prior['process'].poll() is None:return self.snapshot(account)
            if sum(j['process'].poll() is None for j in self.jobs.values())>=2:raise ValueError('请先完成正在进行的登录')
            fd,slave=pty.openpty()
            try:
                process=subprocess.Popen([str(self.accounts.home/'.local/bin/claude'),'auth','login','--claudeai'],env={**self.accounts.environment(account),'BROWSER':'true','TERM':'xterm-256color'},cwd=self.accounts.home,stdin=slave,stdout=slave,stderr=slave,start_new_session=True)
            except Exception:os.close(fd);raise
            finally:os.close(slave)
            job={'process':process,'fd':fd,'started':time.monotonic(),'url':None,'needsCode':False,'done':False};self.jobs[account]=job
            threading.Thread(target=self.read,args=(account,job),daemon=True).start()
            return self.snapshot(account)

    def read(self,account,job):
        tail=''
        try:
            while time.monotonic()-job['started']<600:
                ready,_,_=select.select([job['fd']],[],[],.2)
                if ready:
                    try:chunk=os.read(job['fd'],8192)
                    except OSError:break
                    if not chunk:break
                    tail=(tail+chunk.decode(errors='replace'))[-32768:]
                    clean=re.sub(r'\x1b\[[0-?]*[ -/]*[@-~]','',tail)
                    for url in re.findall(r'https://[^\s\x1b<>"\']+',clean):
                        parsed=urlsplit(url)
                        if parsed.hostname in ('claude.ai','console.anthropic.com','platform.claude.com') and ('oauth' in parsed.path or 'authorize' in parsed.path):job['url']=url
                    job['needsCode']=bool(re.search(r'(?i)paste.*code|enter.*code',clean))
                if job['process'].poll() is not None:break
            if job['process'].poll() is None:os.killpg(job['process'].pid,signal.SIGTERM)
            job['process'].wait(timeout=5)
        except (OSError,subprocess.TimeoutExpired):pass
        finally:
            job['done']=True
            try:os.close(job['fd'])
            except OSError:pass

    def snapshot(self,account):
        self.accounts.get(account)
        with self.lock:
            job=self.jobs.get(account)
            if not job:return {'state':'idle'}
            if job['done'] or job['process'].poll() is not None:
                status=self.accounts.auth_status(account)
                return {'state':'logged-in' if status['loggedIn'] else 'ended','account':status}
            return {'state':'authorizing','url':job['url'],'needsCode':job['needsCode']}

    def code(self,account,code):
        if not isinstance(code,str) or not 1<=len(code.strip())<=4096 or any(ord(c)<32 for c in code.strip()):raise ValueError('授权码格式无效')
        with self.lock:
            job=self.jobs.get(account)
            if not job or job['done'] or not job['needsCode'] or job['process'].poll() is not None:raise ValueError('当前登录不在等待授权码')
            os.write(job['fd'],(code.strip()+'\n').encode());job['needsCode']=False
        return {'state':'authorizing'}

    def cancel(self,account):
        with self.lock:
            job=self.jobs.get(account)
            if job and not job['done'] and job['process'].poll() is None:os.killpg(job['process'].pid,signal.SIGTERM)
        return {'state':'canceled'}
