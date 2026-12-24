"""Pinned H.264 desktop recipe shared by fresh installs and legacy upgrades."""
import configparser
import contextlib
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import socket
import ssl
import subprocess
import tarfile
import time
import urllib.request
import uuid

XRDP_VERSION='0.10.6.1'
XORG_VERSION='0.10.5'
PREFIX=Path('/opt/safecode-xrdp')/XRDP_VERSION
ETC=Path('/etc')
PROC=Path('/proc')
SOURCES=[('xrdp',XRDP_VERSION,'2f7beb5a3b2529c8d72dc0df9b8cdca31ab0e0c14d1e3421210f5e6ec0ab3b75'),
         ('xorgxrdp',XORG_VERSION,'a5d03435f0ef48bf3d5010e63d9264f2334e7063cba3ecd8d4c0a15616a4f712')]
MODULES=['libxorgxrdp.so','drivers/xrdpdev_drv.so','input/xrdpmouse_drv.so','input/xrdpkeyb_drv.so']
CONNECTION_TYPES=['default','lan','wan','broadband_high','broadband_low','satellite','modem']
DESKTOP_PACKAGES=['xfce4-session','xfwm4','xfce4-panel','xfdesktop4','xfce4-settings','xfce4-terminal','thunar','dbus-x11','xrdp','xorgxrdp','xauth','x11-utils','x11-xserver-utils','xinput','xdg-user-dirs','fonts-noto-cjk']
BUILD_PACKAGES=['build-essential','pkg-config','nasm','libssl-dev','libpam0g-dev','libjpeg-dev','libx11-dev','libxfixes-dev','libxrandr-dev','libxrender-dev','xserver-xorg-dev','libx264-dev','libfuse3-dev','libopus-dev','libimlib2-dev','libpixman-1-dev','libepoxy-dev','libgbm-dev','libdrm-dev','check','libcmocka-dev','ca-certificates']

def gfx_config():
    text='[codec]\norder = [ "H.264", "RFX" ]\nh264_encoder = "x264"\n'
    for name in CONNECTION_TYPES:
        text+='\n[x264.'+name+']\npreset = "ultrafast"\ntune = "zerolatency"\nprofile = "main"\nvbv_max_bitrate = 0\nvbv_buffer_size = 0\nfps_num = 30\nfps_den = 1\nthreads = 2\n'
    return text

def gfx_matches(text):
    try:
        actual=configparser.ConfigParser(interpolation=None);actual.read_string(text)
        expected=configparser.ConfigParser(interpolation=None);expected.read_string(gfx_config())
        return all(actual.get(section,key,fallback=None)==value for section in expected.sections() for key,value in expected.items(section))
    except configparser.Error:return False

def ini_settings(text,section,values):
    match=re.search(r'(?ms)^\['+re.escape(section)+r'\][ \t]*\n(.*?)(?=^\[|\Z)',text)
    if not match:raise ValueError('无法安全识别桌面配置节：'+section)
    block=match[1]
    for key,value in values.items():
        block=re.sub(r'(?m)^[ \t]*'+re.escape(key)+r'[ \t]*=.*\n?','',block)
        block+='\n'+key+'='+str(value)+'\n'
    return text[:match.start(1)]+block+text[match.end(1):]

def status(host):
    value={'ready':False,'current':False,'version':''}
    response=host.run(['systemctl','show','xrdp','--property=MainPID','--property=ActiveState'],False)
    fields=dict(line.split('=',1) for line in response.stdout.splitlines() if '=' in line)
    pid=fields.get('MainPID','0')
    binary=PREFIX/'sbin/xrdp'
    try:
        executable=(PROC/pid/'exe').resolve(strict=True) if pid.isdigit() and int(pid)>0 else None
        private=executable==binary
        config=PREFIX/'etc/xrdp/xrdp.ini' if private else ETC/'xrdp/xrdp.ini'
        cmdline=PROC/pid/'cmdline'
        if cmdline.is_file():
            args=cmdline.read_bytes().decode(errors='replace').split('\0')
            if '--config' in args:config=Path(args[args.index('--config')+1])
        parser=configparser.ConfigParser(interpolation=None,strict=False)
        parser.read(config)
        value['ready']=fields.get('ActiveState')=='active' and executable is not None and parser.get('Globals','port',fallback='')=='tcp://127.0.0.1:3389'
        value['version']=XRDP_VERSION if private else host.version(ETC.parent/'usr/sbin/xrdp').removeprefix('xrdp ').strip()
        gfx=PREFIX/'etc/xrdp/gfx.toml'
        value['current']=bool(value['ready'] and private and config==PREFIX/'etc/xrdp/xrdp.ini' and all((PREFIX/'lib/xorg/modules'/name).is_file() for name in MODULES) and gfx.is_file() and gfx_matches(gfx.read_text()))
    except (OSError,ValueError,configparser.Error):pass
    return value

def verify_archive(path,digest):
    if hashlib.sha256(path.read_bytes()).hexdigest()!=digest:raise RuntimeError('桌面源码 SHA256 校验失败，未安装：'+path.name)

def unpack(archive,target,top):
    target.mkdir(parents=True,exist_ok=True)
    with tarfile.open(archive) as source:
        for item in source.getmembers():
            name=Path(item.name)
            if name.is_absolute() or not name.parts or name.parts[0]!=top or '..' in name.parts or not (item.isfile() or item.isdir()):
                raise ValueError('桌面源码归档包含不安全的路径或链接。')
        # The explicit validation also supports Ubuntu Python versions without tar filters.
        if hasattr(tarfile,'data_filter'):source.extractall(target,filter='data')
        else:source.extractall(target)

@contextlib.contextmanager
def prevent_package_start(path):
    """Keep a freshly installed distro fallback from briefly listening publicly."""
    original=path.with_name(path.name+'.original-'+uuid.uuid4().hex)
    existed=path.exists() or path.is_symlink()
    path.parent.mkdir(parents=True,exist_ok=True)
    if existed:path.rename(original)
    script='#!/bin/sh\n# Safe Code desktop package setup\nfor arg in "$@"; do\n case "$arg" in xrdp|xrdp-sesman|xrdp.service|xrdp-sesman.service) exit 101;; esac\ndone\n'
    script+=('exec '+shlex.quote(str(original))+' "$@"\n') if existed else 'exit 0\n'
    try:
        path.write_text(script);path.chmod(0o755)
        yield
    finally:
        if path.is_file() and path.read_text()==script:path.unlink()
        if existed:
            if path.exists() or path.is_symlink():raise RuntimeError('软件包启动策略已被其他程序修改，请检查 '+str(original))
            original.rename(path)

class Installer:
    def __init__(self,host):
        self.host=host
        self.work=host.STATE/'desktop-build'/('xrdp-'+XRDP_VERSION+'-xorgxrdp-'+XORG_VERSION)

    def command(self,args,name,cwd=None,env=None,timeout=1800):
        self.host.log(name+'…')
        path=self.work/'logs'/(name+'.log');path.parent.mkdir(parents=True,exist_ok=True)
        try:
            with path.open('w') as output:
                result=subprocess.run(args,cwd=cwd,env=env,stdout=output,stderr=subprocess.STDOUT,timeout=timeout)
            if result.returncode:
                with path.open('rb') as log:
                    log.seek(max(0,path.stat().st_size-1800));detail=log.read().decode(errors='replace')
                raise RuntimeError(name+'失败，日志：'+str(path)+'\n'+detail)
        except subprocess.TimeoutExpired as error:raise RuntimeError(name+'超时，可重试；日志：'+str(path)) from error

    def download(self,name,version,digest):
        archive=self.work/(name+'-'+version+'.tar.gz')
        if archive.is_file():
            verify_archive(archive,digest);return archive
        url='https://github.com/neutrinolabs/'+name+'/releases/download/v'+version+'/'+archive.name
        temporary=archive.with_suffix('.partial')
        for attempt in range(3):
            try:
                with urllib.request.urlopen(url,timeout=45) as response,temporary.open('wb') as output:
                    count=0
                    while True:
                        chunk=response.read(1024*1024)
                        if not chunk:break
                        count+=len(chunk)
                        if count>50*1024*1024:raise ValueError('源码下载超出大小限制。')
                        output.write(chunk)
                verify_archive(temporary,digest);temporary.replace(archive);return archive
            except (OSError,TimeoutError):
                if attempt==2:raise
                time.sleep(1)
            finally:temporary.unlink(missing_ok=True)

    def compile(self):
        marker=PREFIX/'safe-code-build.json'
        expected={'xrdp':XRDP_VERSION,'xorgxrdp':XORG_VERSION,'recipe':1,'os':self.host.require_ubuntu().get('VERSION_ID'),'arch':os.uname().machine}
        try:
            previous=json.loads(marker.read_text())
            if previous.get('recipe')==expected and all(Path(p).is_file() and hashlib.sha256(Path(p).read_bytes()).hexdigest()==h for p,h in previous['files'].items()):
                self.host.log('已验证桌面编译缓存，跳过重复编译。');return
        except (OSError,ValueError,KeyError):pass
        sources={}
        for name,version,digest in SOURCES:
            self.host.log('下载并校验官方源码：'+name+' '+version)
            archive=self.download(name,version,digest)
            source=self.work/'source'/(name+'-'+version)
            if not source.is_dir():unpack(archive,self.work/'source',source.name)
            sources[name]=source
        env={**os.environ,'TMPDIR':str(self.work/'tmp')}
        (self.work/'tmp').mkdir(exist_ok=True)
        configure=['./configure','--prefix='+str(PREFIX),'--sysconfdir='+str(PREFIX/'etc'),'--localstatedir=/var','--runstatedir=/run','--libdir='+str(PREFIX/'lib'),'--with-socketdir=/run/xrdp/sockdir','--with-pamconfdir='+str(PREFIX/'share/pam.d'),'--with-systemdsystemunitdir='+str(PREFIX/'share/systemd'),'--enable-strict-locations','--enable-x264','--enable-opus','--enable-jpeg','--enable-fuse','--enable-pixman','--enable-tests']
        for source in sources.values():
            if (source/'Makefile').is_file():self.command(['make','clean'],'清理 '+source.name,source,env)
        self.command(configure,'配置 xrdp',sources['xrdp'],env)
        jobs=min(2,os.cpu_count() or 1)
        self.command(['nice','-n','10','make','-j'+str(jobs)],'编译 xrdp',sources['xrdp'],env)
        self.command(['make','check'],'验证 xrdp',sources['xrdp'],env)
        checks=(self.work/'logs/验证 xrdp.log').read_text()
        counts={key:sum(map(int,re.findall(r'^# '+key+r':\s+(\d+)',checks,re.M))) for key in ['TOTAL','PASS','FAIL','ERROR']}
        if counts['PASS']==0 or counts['PASS']!=counts['TOTAL'] or counts['FAIL'] or counts['ERROR']:raise RuntimeError('xrdp 官方测试未全部通过，停止安装。')
        self.host.log('xrdp 官方测试通过：'+str(counts['PASS'])+' 项。')
        self.command(['make','install'],'安装私有 xrdp',sources['xrdp'],env)
        env={**env,'PKG_CONFIG_PATH':str(PREFIX/'share/pkgconfig')+':'+str(PREFIX/'lib/pkgconfig'),'XORG_SERVER_MODULES':str(PREFIX/'lib/xorg/modules')}
        self.command(['./configure','--prefix='+str(PREFIX),'--libdir='+str(PREFIX/'lib'),'--sysconfdir='+str(PREFIX/'etc'),'--enable-strict-locations','--disable-glamor'],'配置 xorgxrdp',sources['xorgxrdp'],env)
        self.command(['nice','-n','10','make','-j'+str(jobs)],'编译 xorgxrdp',sources['xorgxrdp'],env)
        self.command(['make','install'],'安装私有 xorgxrdp',sources['xorgxrdp'],env)
        files=[PREFIX/'sbin/xrdp',PREFIX/'sbin/xrdp-sesman',*[PREFIX/'lib/xorg/modules'/n for n in MODULES]]
        for path in files:
            if 'not found' in self.host.run(['ldd',str(path)]).stdout:raise RuntimeError('桌面组件缺少运行依赖：'+str(path))
        version=self.host.run([str(PREFIX/'sbin/xrdp'),'--version']).stdout
        if XRDP_VERSION not in version or '--enable-x264' not in version:raise RuntimeError('桌面版本或 H.264 编译选项不正确。')
        self.host.write(marker,json.dumps({'recipe':expected,'files':{str(p):hashlib.sha256(p.read_bytes()).hexdigest() for p in files}}),0o600)

    def configure(self):
        cfg=PREFIX/'etc/xrdp'
        self.host.log('应用 H.264 低延迟配置…')
        path=cfg/'xrdp.ini';text=path.read_text()
        text=ini_settings(text,'Globals',{'port':'tcp://127.0.0.1:3389','runtime_user':'xrdp','runtime_group':'xrdp','certificate':str(ETC/'xrdp/cert.pem'),'key_file':str(ETC/'xrdp/key.pem'),'security_layer':'negotiate','crypt_level':'high','tcp_nodelay':'true','tcp_keepalive':'true','max_bpp':32,'use_fastpath':'both','autorun':'Xorg'})
        text=ini_settings(text,'Logging',{'LogFile':'/var/log/xrdp.log','LogLevel':'INFO'})
        self.host.write(path,ini_settings(text,'Xorg',{'h264_frame_interval':33,'rfx_frame_interval':33,'normal_frame_interval':40}))
        path=cfg/'sesman.ini';text=path.read_text()
        text=ini_settings(text,'Security',{'AllowRootLogin':'false','SessionSockdirGroup':'xrdp'})
        text=ini_settings(text,'Sessions',{'MaxSessions':1,'KillDisconnected':'false','DisconnectedTimeLimit':0,'IdleTimeLimit':0})
        text=ini_settings(text,'Globals',{'UserWindowManager':str(cfg/'startwm.sh'),'DefaultWindowManager':str(cfg/'startwm.sh'),'ReconnectScript':str(cfg/'reconnectwm.sh')})
        text=ini_settings(text,'Logging',{'LogFile':'/var/log/xrdp-sesman.log','LogLevel':'INFO'})
        text=text.replace('param=Xorg\n','param=/usr/lib/xorg/Xorg\n').replace('param=xrdp/xorg.conf\n','param='+str(PREFIX/'etc/X11/xrdp/xorg.conf')+'\n')
        self.host.write(path,text)
        for name in ['startwm.sh','reconnectwm.sh','rsakeys.ini']:
            source=ETC/'xrdp'/name
            if source.exists():shutil.copy2(source,cfg/name)
        self.host.run(['chown','root:xrdp',str(cfg/'rsakeys.ini')]);(cfg/'rsakeys.ini').chmod(0o640)
        self.host.write(cfg/'gfx.toml',gfx_config())
        path=PREFIX/'etc/X11/xrdp/xorg.conf';text=path.read_text()
        text=re.sub(r'(?ms)^Section "Files"\n.*?^EndSection\n\n?','',text)
        self.host.write(path,'Section "Files"\n    ModulePath "'+str(PREFIX/'lib/xorg/modules')+'"\n    ModulePath "/usr/lib/xorg/modules"\nEndSection\n\n'+text)
        path=PREFIX/'share/xrdp/xrdp-chkpriv'
        self.host.write(path,re.sub(r'(?m)^CONF_DIR=.*$','CONF_DIR='+str(cfg),path.read_text()),0o755)
        self.host.run([str(path)])

    def unit_paths(self):
        return [ETC/'systemd/system'/name/'90-safecode-0.10.conf' for name in ['xrdp.service.d','xrdp-sesman.service.d']]

    def activate(self):
        paths=self.unit_paths();previous={p:p.read_bytes() if p.exists() else None for p in paths}
        running={s:self.host.run(['systemctl','is-active',s],False).stdout.strip()=='active' for s in ['xrdp','xrdp-sesman']}
        units=['[Service]\nType=exec\nPIDFile=\nExecStart=\nExecStart='+str(PREFIX/'sbin/xrdp')+' --nodaemon --config '+str(PREFIX/'etc/xrdp/xrdp.ini')+'\nExecStop=\nRestart=on-failure\nRestartSec=2\n',
               '[Service]\nType=exec\nPIDFile=\nExecStart=\nExecStart='+str(PREFIX/'sbin/xrdp-sesman')+' --nodaemon --config '+str(PREFIX/'etc/xrdp/sesman.ini')+'\nExecStop=\nExecReload=\nExecReload=/bin/kill -HUP $MAINPID\nRestart=on-failure\nRestartSec=2\n']
        self.host.log('切换新版桌面服务…')
        try:
            self.host.run(['systemctl','stop','xrdp','xrdp-sesman'])
            for path,unit in zip(paths,units):self.host.write(path,unit)
            self.host.run(['systemctl','daemon-reload']);self.host.run(['systemctl','enable','xrdp'])
            self.host.run(['systemctl','start','xrdp'])
            self.verify_running()
        except Exception:
            self.host.log('新版桌面未通过启动检查，恢复切换前的服务配置。')
            self.host.run(['systemctl','stop','xrdp','xrdp-sesman'],False)
            for path,content in previous.items():
                if content is None:path.unlink(missing_ok=True)
                else:path.write_bytes(content)
            self.host.run(['systemctl','daemon-reload'],False)
            for name in ['xrdp-sesman','xrdp']:
                if running[name]:self.host.run(['systemctl','start',name],False)
            raise

    def verify_running(self):
        for _ in range(30):
            if status(self.host)['current']:break
            time.sleep(0.1)
        else:raise RuntimeError('新版桌面服务未就绪，已停止本次切换。')
        listeners=self.host.run(['ss','-ltnH','sport = :3389']).stdout.splitlines()
        addresses=[line.split()[3] for line in listeners if len(line.split())>3]
        if not addresses or any(address!='127.0.0.1:3389' for address in addresses):raise RuntimeError('桌面监听范围校验失败。')
        # Negotiate TLS and pin the server's existing certificate; no desktop login is attempted.
        with socket.create_connection(('127.0.0.1',3389),timeout=5) as connection:
            connection.sendall(bytes([3,0,0,19,14,224,0,0,0,0,0,1,0,8,0,1,0,0,0]))
            reply=b''
            while len(reply)<19:
                chunk=connection.recv(19-len(reply))
                if not chunk:break
                reply+=chunk
            if len(reply)<19 or reply[5]!=0xd0 or reply[11]!=2:raise RuntimeError('RDP 安全握手失败。')
            with ssl._create_unverified_context().wrap_socket(connection,server_hostname='localhost') as secure:
                actual=hashlib.sha256(secure.getpeercert(binary_form=True)).hexdigest()
                expected=hashlib.sha256(ssl.PEM_cert_to_DER_cert((ETC/'xrdp/cert.pem').read_text())).hexdigest()
                if actual!=expected:raise RuntimeError('桌面证书与服务器原有证书不一致。')

    def install(self):
        if status(self.host)['current']:
            self.host.log('H.264 桌面 '+XRDP_VERSION+' 已就绪，跳过重复安装。');return
        sessions=self.host.run(['pgrep','-a','Xorg'],False).stdout
        if any('xrdp' in line for line in sessions.splitlines()):raise RuntimeError('请先在远程桌面中注销，再安装或升级桌面；不会中断现有桌面会话。')
        self.host.require_ubuntu()
        if shutil.disk_usage('/').free<1536*1024*1024:raise RuntimeError('安装新版桌面至少需要 1.5GB 可用磁盘空间。')
        self.host.secure_root_directory(self.work.parent,0o700)
        self.host.secure_root_directory(self.work,0o700)
        with prevent_package_start(Path('/usr/sbin/policy-rc.d')):
            self.host.apt(DESKTOP_PACKAGES+BUILD_PACKAGES)
        self.host.run(['usermod','-aG','ssl-cert','xrdp'])
        self.compile();self.configure()
        self.host.setup_xsession()
        relative='.config/xfce4/xfconf/xfce-perchannel-xml/xfwm4.xml'
        if not self.host.user_read(relative):self.host.user_write(relative,'<?xml version="1.0"?><channel name="xfwm4" version="1.0"><property name="general" type="empty"><property name="use_compositing" type="bool" value="false"/></property></channel>')
        self.activate()
        self.host.log('XFCE、xrdp '+XRDP_VERSION+' / xorgxrdp '+XORG_VERSION+' 已就绪；默认 H.264，仅经 SSH 访问。')
