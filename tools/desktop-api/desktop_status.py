"""Personal Desktop status: measured CloudCLI context, scoped to a paired device."""
import json
import os
import stat
from pathlib import Path

import math
import sqlite3
import time
import uuid
from urllib.parse import parse_qs, urlsplit


def session_id(value):
    return str(uuid.UUID(value))


def record_context(directory, scope, budget, model=None):
    if not scope or not isinstance(budget, dict):
        return
    used, total = budget.get('used'), budget.get('total')
    if type(used) is not int or type(total) is not int or used < 0 or total <= 0:
        return
    try:
        scope = session_id(scope)
        with sqlite3.connect(directory / 'desktop-status.sqlite3', timeout=1) as db:
            db.execute('CREATE TABLE IF NOT EXISTS context_status '
                       '(session TEXT PRIMARY KEY, used INTEGER, total INTEGER, measured_at INTEGER, model TEXT)')
            db.execute('INSERT OR REPLACE INTO context_status VALUES (?,?,?,?,?)',
                       (scope, used, total, int(time.time()), model))
    except (ValueError, OSError, sqlite3.Error):
        # Optional UI telemetry must never interrupt the model's response.
        return


def context_status(directory, scope):
    path = directory / 'desktop-status.sqlite3'
    if not path.is_file():
        return {'state': 'unknown'}
    with sqlite3.connect(path.as_uri() + '?mode=ro', uri=True, timeout=1) as db:
        row = db.execute('SELECT used,total,measured_at,model FROM context_status WHERE session=?',
                         (scope,)).fetchone()
    if row is None:
        return {'state': 'unknown'}
    return dict(state='available', used=row[0], total=row[1], measured_at=row[2], model=row[3],
                source='cloudcli.tokenBudget')


def cli_session(backend, scope):
    namespace=backend.identity+':'+session_id(scope)
    with backend.active_lock:
        active=backend.active_conversations.get(namespace)
        live=getattr(getattr(active,'progress',None),'session',None)
    if not backend.path.is_file():
        return live
    with sqlite3.connect(backend.path.as_uri()+'?mode=ro',uri=True,timeout=.1) as db:
        row=db.execute('SELECT session FROM sessions WHERE scope=? ORDER BY created DESC LIMIT 1',(namespace,)).fetchone()
    return live or (row[0] if row else None)


def cli_pins(file):
    try:
        fd=os.open(file,os.O_RDONLY|os.O_NOFOLLOW)
    except FileNotFoundError:
        return []
    with os.fdopen(fd,'rb') as stream:
        info=os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid() or info.st_mode&0o077 or info.st_size>128*1024:
            raise ValueError('CLI 常驻配置权限异常')
        value=json.load(stream)
    pins=value.get('sessions')
    if (value.get('version')!=1 or not isinstance(pins,list)
            or any(not isinstance(v,str) or not 1<=len(v)<=128 for v in pins)):
        raise ValueError('CLI 常驻配置无效')
    return pins


def pin_cli_process(backend, scope, pinned):
    if type(pinned) is not bool:
        raise ValueError('请选择是否保持 CLI 常驻')
    session=cli_session(backend,scope)
    if not session:
        raise ValueError('此会话尚未建立 CLI 进程')
    import fcntl
    import secrets
    file=Path.home()/'.local/state/safe-code-cli-pins.json'
    file.parent.mkdir(parents=True,exist_ok=True)
    fd=os.open(file.with_suffix('.lock'),os.O_CREAT|os.O_WRONLY|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'wb') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        pins=list(dict.fromkeys(cli_pins(file)))
        pins=[item for item in pins if item!=session]
        if pinned:pins.append(session)
        temporary=file.with_name(file.name+'.'+secrets.token_hex(6))
        try:
            fd=os.open(temporary,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
            with os.fdopen(fd,'w') as stream:
                json.dump({'version':1,'sessions':pins},stream)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary,file)
        finally:temporary.unlink(missing_ok=True)
    return {'pinned':pinned}

def cli_process_status(backend, scope, *, registry=None, proc=None):
    """Only a live CLI attached to this device's exact conversation; suffix only."""
    unknown={'state':'unavailable'}
    try:
        if callable(backend):backend=backend()
        session=cli_session(backend,scope)
        if not session:return {'state':'absent'}
        pins=Path(registry).with_name('safe-code-cli-pins.json') if registry else Path.home()/'.local/state/safe-code-cli-pins.json'
        unknown={**unknown,'pinned':session in cli_pins(pins)}
        file=Path(registry) if registry else Path.home()/'.local/state/safe-code-cli-workers.json'
        fd=os.open(file,os.O_RDONLY|os.O_NOFOLLOW)
        with os.fdopen(fd,'rb') as stream:
            info=os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid() or info.st_mode&0o077 or info.st_size>1024*1024:return unknown
            value=json.loads(stream.read(1024*1024+1))
        if value.get('version')!=1 or not isinstance(value.get('workers'),list):return unknown
        contexts=value.get('contexts',[])
        samples=[item.get('context') for item in contexts if isinstance(item,dict) and item.get('session')==session] if isinstance(contexts,list) else []
        result=dict(unknown)
        if len(samples)==1:
            sample=samples[0]
            if (isinstance(sample,dict) and sample.get('source')=='claude-sdk.context-summary'
                    and isinstance(sample.get('model'),str) and len(sample['model'])<=200
                    and type(sample.get('window'))is int and 0<sample['window']<=20000000
                    and type(sample.get('autoCompact'))is bool
                    and type(sample.get('measuredAt'))is int and 0<sample['measuredAt']<=int(time.time()*1000)+1000
                    and ('threshold' not in sample or type(sample['threshold'])is int and 0<sample['threshold']<=sample['window'])):
                result['context']={k:sample[k] for k in ('source','model','window','autoCompact','measuredAt','threshold') if k in sample}
                result['context']['live']=False
                if sample.get('threshold'):result['context']['reserve']=sample['window']-sample['threshold']

        process_root=Path(proc) if proc else Path('/proc')
        def alive(pid, start):
            if type(pid)is not int or pid<=0 or not isinstance(start,str):return False
            try:
                text=(process_root/str(pid)/'stat').read_text()
                fields=text[text.rfind(')')+2:].split()
                return fields[0] not in ('Z','X') and fields[19]==start
            except (OSError,IndexError):return False
        if not alive(value.get('owner'),value.get('start')):return result
        matches=[w for w in value['workers'] if isinstance(w,dict) and w.get('session')==session]
        if not matches:return {**result,'state':'absent'}
        if len(matches)!=1 or not alive(matches[0].get('pid'),matches[0].get('start')):return result
        if 'context' in result:result['context']['live']=bool(samples[0].get('worker') and samples[0].get('worker')==matches[0].get('contextId'))
        return {**result,'state':'available','suffix':f"{matches[0]['pid']%100:02d}"}
    except (OSError,ValueError,TypeError,KeyError,IndexError,AttributeError,sqlite3.Error):
        return unknown


def subscription_status(server):
    from claude_usage import quota_status
    cached=quota_status('default')
    if cached['state']!='unknown':return cached
    now = int(time.time())
    sample = server.subscription
    sampled_at = sample.get('sampled_at', 0)
    # The status endpoint reads the last sample without starting a CLI probe.
    fresh = 0 <= now - sampled_at <= 120
    result = {'state': 'available' if fresh else 'stale', 'sampled_at': sampled_at, 'windows': {}}
    for name in ('five_hour', 'seven_day'):
        window = sample.get('windows', {}).get(name, {})
        used, reset = window.get('used'), window.get('resets_at')
        if (type(used) not in (int, float) or not math.isfinite(used) or not 0 <= used <= 100
                or (type(reset) is int and reset <= now)):
            continue
        result['windows'][name] = {'remaining_percent': int(100 - used + .5), 'resets_at': reset}
    return result


def handle_status(handler):
    from device_bridge import DeviceError, SSH_DEVICE
    if not handler.server.public_enabled:
        return handler.public_disabled()
    if not handler.authorized():
        return handler.device_error(401, 'PokeCode Key required')
    if handler.server.config['cloudcli'] is None:
        return handler.backend_required()
    try:
        query = parse_qs(urlsplit(handler.path).query, max_num_fields=2)
        values = query.get('session_id', [])
        if len(values) != 1:
            raise ValueError()
        scope = session_id(values[0])
    except ValueError:
        return handler.device_error(400, 'A valid session_id is required')
    device = handler.headers.get('X-SafeCode-Device', '')
    proof = handler.headers.get('X-SafeCode-Device-Proof', '')
    from device_bridge import device_binding
    binding = device_binding(handler.server,handler.digest,device)
    if not binding:
        return handler.device_error(403, 'A paired device is required')
    try:
        handler.device = binding.chat_binding(handler.digest, handler.platform, device, proof)
    except (DeviceError, ValueError):
        return handler.device_error(403, 'Device authorization unavailable')
    except (OSError, sqlite3.Error):
        return handler.device_error(503, 'Device state unavailable')
    try:
        directory = handler.server.root / 'sessions' / (handler.digest + '-' + handler.platform + '-' + handler.device['id'])
        result = {'session_id': scope, 'context': context_status(directory, scope),
                  'subscription': subscription_status(handler.server)}
        return handler.reply(200, result)
    except (OSError, ValueError, sqlite3.Error):
        return handler.device_error(503, 'Status unavailable')
