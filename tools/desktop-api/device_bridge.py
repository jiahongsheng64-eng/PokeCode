"""PokeCode device enrolment and the private FRP authorization callback."""
import argparse
from contextlib import closing, contextmanager
import fcntl
import hashlib
import hmac
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import shlex
import socket
import sqlite3
import stat
import subprocess
import tempfile
import time


PROOF = re.compile(r'[A-Za-z0-9_-]{43}')
DEVICE = re.compile(r'[0-9a-f]{20}')
SSH_DEVICE = re.compile(r'ssh-[0-9a-f]{20}')
KEY_ID = re.compile(r'[0-9a-f]{64}')
PORTS = range(45300, 45332)
MAX_JSON = 4096
LEASE_SECONDS = 120


class DeviceError(ValueError):
    pass


class DeviceAlreadyBound(DeviceError):
    """The Key already belongs to another PokeCode device."""


class DeviceOffline(DeviceError):
    """An authorized device whose return connection is unavailable."""


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


@contextmanager
def pairing_lock(state, owner):
    if not isinstance(owner, str) or not KEY_ID.fullmatch(owner):
        raise DeviceError('Invalid Key ID')
    folder = state/'device-locks'
    folder.mkdir(mode=0o700, exist_ok=True)
    fd = os.open(folder/owner, os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'wb') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def paired_device(state, owner, db=None):
    """Honor one existing verified binding across both device transports."""
    personal = PersonalDevices(state).record(owner, missing_ok=True)
    if personal:
        return personal['id']
    database = state/'device-bridge.sqlite3'
    if db is None and database.is_file():
        with closing(sqlite3.connect(database)) as connection:
            return paired_device(state, owner, connection)
    row = None if db is None else db.execute(
        'SELECT id, ready FROM devices WHERE owner=? AND (ready=1 OR expires>?) '
        'ORDER BY ready DESC,expires DESC,rowid LIMIT 1',
        (owner, int(time.time())),
    ).fetchone()
    if row and row[1]:
        return row[0]
    if not (state/'device-required'/owner).is_file():
        matches = [path for path in (state/'ssh-devices').glob(owner+'-ssh-*')
                   if SSH_DEVICE.fullmatch(path.name[len(owner)+1:]) and not path.is_symlink()]
        if matches:
            return min(matches).name[len(owner)+1:]
    return row[0] if row else None


def require_paired_device(state, owner, device):
    if paired_device(state, owner) != device:
        raise DeviceAlreadyBound('这把 Key 已绑定其他 PokeCode 设备，请先解除原设备绑定。')


def write_file(path, content):
    with tempfile.NamedTemporaryFile(mode='w', dir=path.parent, delete=False) as stream:
        staged = Path(stream.name)
        try:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
            staged.replace(path)
        finally:
            staged.unlink(missing_ok=True)



class OwnerHosts:
    """Bind a Key to an existing PokeCode SSH tunnel via the VPS management channel."""
    def __init__(self, state, *, home=None):
        self.state = Path(state)
        self.home = Path.home() if home is None else Path(home)

    def path(self, owner, device):
        if not isinstance(owner, str) or not KEY_ID.fullmatch(owner) or not self.active_key(owner):
            raise DeviceError('PokeCode Key cannot reuse an SSH device')
        if not isinstance(device, str) or not SSH_DEVICE.fullmatch(device):
            raise DeviceError('Invalid SSH device')
        return self.state/'ssh-devices'/(owner+'-'+device)

    def active_key(self, owner):
        return (self.state/'keys'/owner).is_file() and not (self.state/'device-required'/owner).is_file()

    def identity(self, device):
        client_id = device[4:]
        folder = self.home/'.ssh/safe-code-host'/client_id
        def read_private(name):
            with os.fdopen(os.open(folder/name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as stream:
                info = os.fstat(stream.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o022:
                    raise DeviceError('Invalid SSH device configuration')
                return stream.read(8193)
        try:
            lines = read_private('config').decode().splitlines()
            public_key = read_private('identity.pub')
            if len(lines) < 4 or lines[0] != '# Safe Code host bridge '+client_id or not public_key.startswith(b'ssh-ed25519 '):
                raise ValueError()
            alias = re.fullmatch(r'Host ([a-z][a-z0-9_-]{0,31})', lines[1])
            if alias is None or lines[2].strip() != 'HostName 127.0.0.1':
                raise ValueError()
            login = next((m[1] for line in lines if (m := re.fullmatch(r'\s*User\s+([\w.@\\-]{1,128})\s*', line))), None)
            return alias[1], hashlib.sha256(public_key).hexdigest(), shlex.join(['ssh', '-F', str(folder/'config'), alias[1]]), login
        except (OSError, ValueError):
            raise DeviceOffline('The verified SSH tunnel is unavailable') from None

    def bind(self, owner, client_id, hostname):
        device = 'ssh-'+client_id if isinstance(client_id, str) else ''
        target = self.path(owner, device)
        if not isinstance(hostname, str) or not re.fullmatch(r'[\w .-]{1,48}', hostname) or not hostname.strip():
            raise DeviceError('Invalid SSH device name')
        alias, identity, _, _ = self.identity(device)
        proof = secrets.token_urlsafe(32)
        with pairing_lock(self.state, owner):
            target = self.path(owner, device)
            current = paired_device(self.state, owner)
            if current not in (None, device):
                raise DeviceAlreadyBound('这把 Key 已绑定其他 PokeCode 设备，请先解除原设备绑定。')
            target.parent.mkdir(mode=0o700, exist_ok=True)
            write_file(target, json.dumps({'proof':digest(proof),'identity':identity,'hostname':hostname.strip()}))
        return {'deviceId':device,'deviceProof':proof,'alias':alias}

    def authenticate(self, owner, platform, device, proof, *, missing_ok=False):
        target = self.path(owner, device)
        if platform not in ('windows', 'macos') or not isinstance(proof, str) or not PROOF.fullmatch(proof):
            raise DeviceError('Invalid SSH device proof')
        try:
            with os.fdopen(os.open(target, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as stream:
                record = json.loads(stream.read(4096))
            if not hmac.compare_digest(record['proof'], digest(proof)):
                raise ValueError()
        except FileNotFoundError:
            if not missing_ok:
                raise DeviceError('Invalid SSH device proof') from None
            return target, None
        except (OSError, KeyError, TypeError, ValueError):
            raise DeviceError('Invalid SSH device proof') from None
        return target, record

    def chat_binding(self, owner, platform, device, proof):
        _, record = self.authenticate(owner, platform, device, proof)
        require_paired_device(self.state, owner, device)
        alias, identity, command, login = self.identity(device)
        if not hmac.compare_digest(identity, record['identity']):
            raise DeviceError('The SSH device was changed')
        return {'id':device,'platform':platform,'hostname':record['hostname'],'username':login,'alias':alias,'command':command}

    def revoke(self, owner, platform, device, proof):
        with pairing_lock(self.state, owner):
            target, record = self.authenticate(owner, platform, device, proof, missing_ok=True)
            if record is not None:
                target.unlink(missing_ok=True)


class PersonalDevices:
    """A verified SSH administration session binds the existing device identity."""
    def __init__(self, state, *, home=None):
        self.state=Path(state)
        self.hosts=OwnerHosts(state,home=home)

    def path(self, owner):
        if not isinstance(owner,str) or not KEY_ID.fullmatch(owner):
            raise DeviceError('Invalid personal identity')
        return self.state/'personal-devices'/(owner+'.json')

    def record(self, owner, *, missing_ok=False):
        try:
            with os.fdopen(os.open(self.path(owner),os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),'rb') as stream:
                info=os.fstat(stream.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.geteuid() or info.st_mode&0o077:
                    raise DeviceError('Invalid personal connection record')
                value=json.loads(stream.read(8193))
            if (not isinstance(value,dict) or not isinstance(value.get('id'),str)
                or not (DEVICE.fullmatch(value['id']) or SSH_DEVICE.fullmatch(value['id']))
                or not re.fullmatch('[a-f0-9]{20}',value.get('clientId',''))
                or value.get('platform') not in ('windows','macos')
                or not isinstance(value.get('deviceProof'),str) or not PROOF.fullmatch(value['deviceProof'])):
                raise DeviceError('Invalid personal connection record')
            return value
        except FileNotFoundError:
            if missing_ok:return None
            raise DeviceError('Personal connection is not configured') from None

    def bind(self, owner, client_id, platform, hostname):
        if not (self.state/'keys'/owner).is_file() or not re.fullmatch('[a-f0-9]{20}',client_id or ''):
            raise DeviceError('Invalid personal connection')
        if platform not in ('windows','macos') or not isinstance(hostname,str) or not re.fullmatch(r'[\w .-]{1,48}',hostname):
            raise DeviceError('Invalid personal device')
        alias,identity,_,_=self.hosts.identity('ssh-'+client_id)
        with pairing_lock(self.state,owner):
            prior=self.record(owner,missing_ok=True)
            current=paired_device(self.state,owner)
            if prior:
                if prior['clientId']!=client_id or prior['platform']!=platform:
                    raise DeviceAlreadyBound('当前连接已属于其他设备，请先解除原设备绑定。')
                device,proof=prior['id'],prior['deviceProof']
            elif current is not None:
                raise DeviceAlreadyBound('当前连接已被其他设备使用。')
            else:
                device,proof='ssh-'+client_id,secrets.token_urlsafe(32)
            value={'id':device,'clientId':client_id,'platform':platform,'hostname':hostname,
                   'deviceProof':proof,'identity':identity,'alias':alias}
            target=self.path(owner);target.parent.mkdir(mode=0o700,exist_ok=True)
            write_file(target,json.dumps(value))
        return {'deviceId':device,'deviceProof':proof,'alias':alias}

    def authenticate(self, owner, platform, device, proof):
        if not (self.state/'keys'/owner).is_file():raise DeviceError('Connection credential was revoked')
        value=self.record(owner)
        if (value['id']!=device or value['platform']!=platform or not isinstance(proof,str)
            or not hmac.compare_digest(value['deviceProof'],proof)):
            raise DeviceError('Invalid personal device proof')
        return self.path(owner),value

    def chat_binding(self, owner, platform, device, proof):
        _,value=self.authenticate(owner,platform,device,proof)
        alias,identity,command,login=self.hosts.identity('ssh-'+value['clientId'])
        if not hmac.compare_digest(identity,value['identity']):raise DeviceOffline('SSH device connection changed')
        return {'id':device,'platform':platform,'hostname':value['hostname'],'username':login,'alias':alias,'command':command}

    def revoke(self, owner, platform, device, proof):
        self.authenticate(owner,platform,device,proof)
        with pairing_lock(self.state,owner):
            self.path(owner).unlink(missing_ok=True)
            if DEVICE.fullmatch(device):Devices(self.state).clear_pairings(owner)
            else:self.hosts.path(owner,device).unlink(missing_ok=True)


def device_binding(server, owner, device):
    personal=PersonalDevices(server.root).record(owner,missing_ok=True)
    if personal and personal['id']==device:return PersonalDevices(server.root)
    if server.owner_hosts.authenticate(owner,'windows',device,'',missing_ok=True) or server.owner_hosts.authenticate(owner,'macos',device,'',missing_ok=True):
        return server.owner_hosts
    return None


def read_json(handler):
    length = int(handler.headers.get('Content-Length', '0'))
    if handler.headers.get('Transfer-Encoding') or not 0 < length <= MAX_JSON:
        raise DeviceError('Invalid device request')
    body = json.loads(handler.rfile.read(length))
    if not isinstance(body, dict):
        raise DeviceError('Invalid device request')
    return body
