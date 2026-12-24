"""Official Antigravity ACP transport. Credentials remain inside the native CLI."""
import json
import os
from pathlib import Path
import queue
import signal
import subprocess
import threading
import time


class AcpError(ValueError):
    pass


class Client:
    def __init__(self, cwd, update=lambda value: None, permission=lambda value: {'outcome': {'outcome': 'cancelled'}}, command=None,stop=None,skip_permissions=False,launch_options=None):
        self.cwd=str(Path(cwd).resolve());self.update=update;self.permission=permission
        self.pending={};self.lock=threading.Lock();self.write_lock=threading.Lock();self.counter=0;self.closed=False;self.session=None
        binary=Path.home()/'.local/bin/agy'
        if command is None and not binary.is_file():raise AcpError('尚未安装 Antigravity CLI。')
        argv=[str(binary),'acp','--disable-telemetry']
        if skip_permissions:argv.append('--dangerously-skip-permissions')
        options=launch_options or {}
        if options.get('agent'):argv+=['--agent',options['agent']]
        for directory in options.get('additionalDirectories',[]):argv+=['--add-dir',directory]
        if options.get('sandbox'):argv.append('--sandbox')
        if options.get('includeDefaultCustomizations') is False:argv.append('--include-default-customizations=false')
        if options.get('processPerSession'):argv.append('--process-per-session')
        environment={**os.environ,'AGY_CLI_AUTO_COMPACT_OVERRIDE':options['autoCompact']} if options.get('autoCompact') else None
        self.process=subprocess.Popen(command or argv,cwd=self.cwd,env=environment,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,start_new_session=True)
        threading.Thread(target=self._read,daemon=True,name='agy-acp-read').start()
        threading.Thread(target=self._errors,daemon=True,name='agy-acp-stderr').start()
        try:
            self.info=self.call('initialize',{'protocolVersion':1,'clientCapabilities':{'fs':{'readTextFile':False,'writeTextFile':False},'terminal':False},'clientInfo':{'name':'PokeCode','version':'1'}},timeout=25,stop=stop)
        except Exception:self.close();raise

    def _errors(self):
        # Drain the CLI's own diagnostics without forwarding credentials to the UI.
        try:
            while self.process.stderr.read(8192):pass
        except (OSError,ValueError):pass

    def _read(self):
        try:
            while True:
                line=self.process.stdout.readline(16*1024*1024+1)
                if not line:break
                if len(line)>16*1024*1024:raise AcpError('Antigravity 返回的数据过大。')
                value=json.loads(line)
                if not isinstance(value,dict):raise AcpError('Antigravity ACP 消息格式无效。')
                if 'method' in value:
                    if 'id' in value:
                        threading.Thread(target=self._request,args=(value,),daemon=True,name='agy-acp-client-request').start()
                    elif value.get('method')=='session/update':self.update(value.get('params',{}))
                elif 'id' in value:
                    with self.lock:waiting=self.pending.get(value['id'])
                    if waiting:waiting.put(value)
        except (OSError,ValueError,TypeError):pass
        finally:
            self.closed=True
            with self.lock:
                for waiting in self.pending.values():waiting.put({'error':{'message':'Antigravity 进程已退出，请重新连接后续聊。'}})

    def _request(self, value):
        try:
            if value['method']=='session/request_permission':result=self.permission(value.get('params',{}))
            else:
                self.write({'jsonrpc':'2.0','id':value['id'],'error':{'code':-32601,'message':'Client capability is not available'}});return
            self.write({'jsonrpc':'2.0','id':value['id'],'result':result})
        except (OSError,ValueError,TypeError):
            try:self.write({'jsonrpc':'2.0','id':value['id'],'error':{'code':-32603,'message':'Client request could not be completed'}})
            except (OSError,ValueError):pass

    def write(self, value):
        data=(json.dumps(value,ensure_ascii=False,separators=(',',':'))+'\n').encode()
        if len(data)>24*1024*1024:raise AcpError('发送给 Antigravity 的内容过大。')
        with self.write_lock:
            if self.closed:raise AcpError('Antigravity 连接已关闭。')
            try:self.process.stdin.write(data);self.process.stdin.flush()
            except (OSError,ValueError) as error:raise AcpError('Antigravity 连接已中断。') from error

    def call(self, method, params, *, timeout=900, stop=None,on_sent=None):
        if stop is not None and stop.is_set():raise AcpError('任务已停止。')
        with self.lock:self.counter+=1;identifier=self.counter;waiting=queue.Queue();self.pending[identifier]=waiting
        started=time.monotonic();cancelled=None
        try:
            self.write({'jsonrpc':'2.0','id':identifier,'method':method,'params':params})
            if on_sent:on_sent()
            while True:
                if stop is not None and stop.is_set() and cancelled is None:
                    if not self.session:self.close();raise AcpError('任务已停止。')
                    cancelled=time.monotonic();self.cancel()
                if cancelled is not None and time.monotonic()-cancelled>4:
                    self.close();raise AcpError('任务已停止。')
                if timeout is not None and time.monotonic()-started>timeout:raise AcpError('Antigravity 请求超时，请检查服务器连接。')
                try:value=waiting.get(timeout=.15)
                except queue.Empty:continue
                if 'error' in value:
                    message=value['error'].get('message','Antigravity 执行失败。')
                    raise AcpError(str(message)[:2400])
                return value.get('result',{})
        finally:
            with self.lock:self.pending.pop(identifier,None)

    def open(self, session=None,stop=None):
        params={'cwd':self.cwd,'mcpServers':[]}
        if session:params['sessionId']=session
        result=self.call('session/load' if session else 'session/new',params,timeout=45,stop=stop)
        self.session=result.get('sessionId') or session
        if not isinstance(self.session,str) or not 0<len(self.session)<=256:raise AcpError('Antigravity 没有返回有效的原生会话。')
        return result

    def cancel(self):
        if self.session and not self.closed:self.write({'jsonrpc':'2.0','method':'session/cancel','params':{'sessionId':self.session}})

    def close(self):
        if self.process.poll() is None:
            try:
                if os.name=='posix':os.killpg(self.process.pid,signal.SIGTERM)
                else:self.process.terminate()
                self.process.wait(timeout=2)
            except ProcessLookupError:pass
            except subprocess.TimeoutExpired:
                if os.name=='posix':os.killpg(self.process.pid,signal.SIGKILL)
                else:self.process.kill()
                self.process.wait(timeout=2)
        self.closed=True
        for stream in (self.process.stdin,self.process.stdout,self.process.stderr):
            try:stream.close()
            except (OSError,ValueError):pass


def catalog(result):
    models=result.get('models',{});modes=result.get('modes',{})
    rows=[{'id':v['modelId'],'display_name':v.get('name') or v['modelId']} for v in models.get('availableModels',[]) if isinstance(v,dict) and isinstance(v.get('modelId'),str)]
    options=result.get('configOptions',[]);variants={};default_model=models.get('currentModelId');default_effort='default'
    model_option=next((v for v in options if v.get('id')=='model'),None)
    if model_option:
        native_ids={r['id'] for r in rows};grouped=[]
        for option in model_option.get('options',[]):
            model=option.get('value')
            if not isinstance(model,str):continue
            levels={level:model+'-'+level for level in ('low','medium','high','xhigh','max') if model+'-'+level in native_ids}
            if levels:variants[model]=levels
            grouped.append({'id':model,'display_name':option.get('name') or model,**({'supported_effort_levels':list(levels)} if levels else {})})
        if grouped:rows=grouped;default_model=model_option.get('currentValue')
    thought=next((v for v in options if v.get('id')=='thought_level'),None)
    if thought:default_effort=thought.get('currentValue') or 'default'
    if not rows:
        for item in options:
            if item.get('category')=='model' or item.get('id')=='model':
                for value in item.get('options',[]):
                    if isinstance(value.get('value'),str):rows.append({'id':value['value'],'display_name':value.get('name') or value['value']})
    permission=[v['id'] for v in modes.get('availableModes',[]) if isinstance(v,dict) and isinstance(v.get('id'),str)]
    labels={v['id']:[v.get('name') or v['id'],v.get('description') or 'Antigravity 原生执行模式'] for v in modes.get('availableModes',[]) if isinstance(v,dict) and isinstance(v.get('id'),str)}
    return {'catalog':{'data':rows},'permission_modes':permission,'permission_labels':labels,'default_permission':modes.get('currentModeId'),'default_model':default_model,'default_effort':default_effort,'native_variants':variants,'configOptions':options}


def install_cli(progress=lambda text:None):
    """Install the official checksum-verified native CLI for this work account only."""
    import hashlib
    import platform
    import re
    import shutil
    import tarfile
    import tempfile
    import urllib.parse
    import urllib.request
    home=Path.home();target=home/'.local/bin/agy'
    for folder in (home/'.local',home/'.local/bin'):
        if folder.is_symlink():raise AcpError('CLI 安装目录不能是符号链接。')
    if target.is_symlink():raise AcpError('现有 CLI 入口为符号链接，请在云端检查后再部署。')
    if target.exists():
        value=subprocess.run([str(target),'--version'],capture_output=True,text=True,timeout=8)
        if value.returncode or not re.fullmatch(r'\d+\.\d+\.\d+',value.stdout.strip()):raise AcpError('现有 Antigravity 无法校验，未覆盖已有程序。')
        return value.stdout.strip()
    architecture={'x86_64':'amd64','aarch64':'arm64'}.get(platform.machine())
    if not architecture:raise AcpError('Antigravity 当前仅支持64位 x86或ARM服务器。')
    if shutil.disk_usage(home).free<1024**3:raise AcpError('可用磁盘不足1 GiB，请先释放空间。')
    base='https://antigravity-cli-auto-updater-974169037036.us-central1.run.app'
    progress('正在读取官方版本信息…')
    with urllib.request.urlopen(base+'/manifests/linux_'+architecture+'.json',timeout=30) as response:manifest=json.loads(response.read(256*1024))
    version,url,digest=manifest.get('version'),manifest.get('url'),manifest.get('sha512')
    if not isinstance(version,str) or not re.fullmatch(r'\d+\.\d+\.\d+',version) or not isinstance(url,str) or not isinstance(digest,str) or not re.fullmatch(r'[a-fA-F0-9]{128}',digest):raise AcpError('官方安装清单格式无效。')
    parsed=urllib.parse.urlsplit(url)
    if parsed.scheme!='https' or parsed.username or parsed.password or parsed.hostname not in ('storage.googleapis.com','antigravity-cli-auto-updater-974169037036.us-central1.run.app'):raise AcpError('官方安装清单的下载地址不受支持。')
    target.parent.mkdir(parents=True,exist_ok=True);staged=None
    with tempfile.TemporaryFile() as package:
        received=0;started=time.monotonic();sha=hashlib.sha512();progress('正在下载 Antigravity '+version+'…')
        with urllib.request.urlopen(url,timeout=45) as response:
            while block:=response.read(1024*1024):
                received+=len(block)
                if received>800*1024*1024 or time.monotonic()-started>600:raise AcpError('CLI 下载超过大小或时间限制。')
                package.write(block);sha.update(block)
        if sha.hexdigest()!=digest.lower():raise AcpError('官方 SHA512 校验失败，未安装或执行下载程序。')
        progress('官方校验通过，正在安装…');package.seek(0)
        try:
            with tempfile.NamedTemporaryFile(dir=target.parent,prefix='.agy-install-',delete=False) as binary:
                staged=Path(binary.name)
                if parsed.path.endswith('.tar.gz'):
                    with tarfile.open(fileobj=package,mode='r:gz') as archive:
                        item=archive.getmember('antigravity')
                        if not item.isfile() or not 0<item.size<=800*1024*1024:raise AcpError('官方压缩包中没有有效的 CLI 程序。')
                        shutil.copyfileobj(archive.extractfile(item),binary,1024*1024)
                else:shutil.copyfileobj(package,binary,1024*1024)
                binary.flush();os.fsync(binary.fileno())
            staged.chmod(0o755);os.replace(staged,target)
        finally:
            if staged:staged.unlink(missing_ok=True)
    return version
