"""Device-scoped token totals from Claude's raw message usage, never context snapshots."""
from collections import OrderedDict
from contextlib import closing
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import sqlite3
import threading
import time
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

FIELDS=('input','output','cacheRead','cacheWrite','write5m','write1h','writeUnknown','calls','cacheHitCalls')
_cache=OrderedDict()
_lock=threading.Lock()


def number(value):
    return value if type(value) is int and 0<=value<2**53 else 0


def counters(usage):
    writes=number(usage.get('cache_creation_input_tokens'))
    creation=usage.get('cache_creation')
    creation=creation if isinstance(creation,dict) else {}
    hour=min(writes,number(creation.get('ephemeral_1h_input_tokens')))
    short=min(writes-hour,number(creation.get('ephemeral_5m_input_tokens')))
    return dict(zip(FIELDS,(number(usage.get('input_tokens')),number(usage.get('output_tokens')),
        number(usage.get('cache_read_input_tokens')),writes,short,hour,writes-short-hour,1,int(number(usage.get('cache_read_input_tokens'))>0))))


def native_sessions(store):
    with store.connect() as db:
        rows=db.execute("SELECT DISTINCT json_extract(data,'$.nativeSession') FROM run_metadata "
                        "WHERE json_type(data,'$.nativeSession')='text' LIMIT 501").fetchall()
    if len(rows)>500:raise ValueError('关联会话较多，暂时无法完成完整统计')
    return sorted({row[0] for row in rows if re.fullmatch(r'[A-Za-z0-9_-]{1,128}',row[0])})


def source_files(sessions,database,root):
    if not sessions:return [],0
    if not database.is_file():raise ValueError('执行端的原始用量索引暂不可用，请检查模型服务')
    paths=set();missing=0;root=root.resolve()
    with closing(sqlite3.connect(database.resolve().as_uri()+'?mode=ro',uri=True,timeout=2)) as db:
        for sid in sessions:
            row=db.execute("SELECT jsonl_path,provider_session_id FROM sessions WHERE session_id=? AND provider='claude'",(sid,)).fetchone()
            if not row or not row[0]:missing+=1;continue
            path=Path(row[0])
            if not path.is_file() or path.is_symlink() or not path.resolve().is_relative_to(root):missing+=1;continue
            paths.add(path.resolve())
            # Only descendants of this device's verified session may contribute subagent usage.
            provider=row[1] or ''
            if re.fullmatch(r'[A-Za-z0-9_-]{1,128}',provider):
                sub=path.parent/provider/'subagents'
                if sub.is_dir() and sub.resolve().is_relative_to(root):
                    for child in sub.rglob('*.jsonl'):
                        if child.is_file() and not child.is_symlink() and child.resolve().is_relative_to(sub.resolve()):paths.add(child.resolve())
                        if len(paths)>1000:raise ValueError('原始用量文件较多，暂时无法完成完整统计')
    return sorted(paths),missing


# Bound one pass, not the size of the user's history. A subsequent request
# resumes from the last complete line. Keep counters only, never transcript text.
PASS_BYTES=96*1024*1024
LINE_BYTES=4*1024*1024
MAX_RECORDS=100000


def merge_record(records, identity, at, model, counts):
    prior=records.get(identity)
    if prior:
        # Streaming fragments and forks can contain the same response.
        counts={field:max(prior['counts'][field],counts[field]) for field in FIELDS}
        counts['write1h']=min(counts['cacheWrite'],counts['write1h'])
        counts['write5m']=min(counts['cacheWrite']-counts['write1h'],counts['write5m'])
        counts['writeUnknown']=counts['cacheWrite']-counts['write1h']-counts['write5m']
        at=min(prior['at'],at)
        model=prior['model']
    records[identity]={'at':at,'model':model,'counts':counts}


def parse_record(raw, records):
    try:entry=json.loads(raw)
    except (ValueError,UnicodeError,RecursionError):return 1
    if not isinstance(entry,dict) or entry.get('type')!='assistant':return 0
    message=entry.get('message')
    if not isinstance(message,dict):return 0
    usage=message.get('usage');identity=message.get('id')
    if not isinstance(usage,dict) or not usage or not isinstance(identity,str) or not 1<=len(identity)<=200:return 0
    try:at=datetime.fromisoformat(entry.get('timestamp','').replace('Z','+00:00'))
    except (ValueError,TypeError,AttributeError):return 1
    if at.tzinfo is None:return 1
    model=message.get('model') or '未知模型'
    if isinstance(model,str) and not model.startswith('<'):
        merge_record(records,identity,at,model[:160],counters(usage))
    return 0


def read_records(paths, cache):
    deadline=time.monotonic()+5
    budget=PASS_BYTES
    for path in set(cache).difference(paths):del cache[path]
    for path in paths:
        stat=path.stat()
        signature=(stat.st_dev,stat.st_ino,stat.st_size,stat.st_mtime_ns)
        if path not in cache or cache[path]['signature']!=signature:
            cache[path]=dict(signature=signature,offset=0,records={},skipped=0,oversize=False)
    count=sum(len(part['records']) for part in cache.values())
    for path in sorted(paths,key=lambda p:cache[p]['signature'][3],reverse=True):
        part=cache[path];size=part['signature'][2]
        if part['offset']>=size:continue
        if budget<=0 or time.monotonic()>=deadline or count>=MAX_RECORDS:break
        with path.open('rb') as stream:
            stat=os.fstat(stream.fileno())
            if (stat.st_dev,stat.st_ino,stat.st_size,stat.st_mtime_ns)!=part['signature']:continue
            stream.seek(part['offset'])
            while stream.tell()<size and budget>0 and time.monotonic()<deadline and count<MAX_RECORDS:
                raw=stream.readline(min(LINE_BYTES+1,size-stream.tell()))
                if not raw:break
                budget-=len(raw)
                if part['oversize'] or len(raw)>LINE_BYTES:
                    if not part['oversize']:part['skipped']+=1
                    part['oversize']=not raw.endswith(b'\n')
                else:
                    before=len(part['records'])
                    part['skipped']+=parse_record(raw,part['records'])
                    count+=len(part['records'])-before
                part['offset']=stream.tell()
    records={};skipped=0;pending=0
    for path in paths:
        part=cache[path]
        skipped+=part['skipped']
        pending+=part['offset']<part['signature'][2]
        for identity,row in part['records'].items():
            merge_record(records,identity,**row)
    return records.values(),skipped,pending,bool(pending and count>=MAX_RECORDS)


def report(store,days='30',zone='UTC',*,database=None,root=None,now=None):
    if str(days) not in ('7','30','90'):raise ValueError('统计范围只能选择7、30或90天')
    if not isinstance(zone,str) or len(zone)>80:raise ValueError('统计时区无效')
    try:tz=ZoneInfo(zone)
    except (ZoneInfoNotFoundError,ValueError):raise ValueError('统计时区无效') from None
    days=int(days);now=now or datetime.now(timezone.utc);end=now.astimezone(tz).date();start=end-timedelta(days=days-1)
    root=Path(root) if root is not None else Path(os.environ.get('CLAUDE_CONFIG_DIR',str(Path.home()/'.claude')))/'projects'
    database=Path(database) if database is not None else Path(os.environ.get('SAFECODE_CLOUDCLI_DATABASE',str(Path.home()/'.local/state/safe-code-cloud/auth.db')))
    sessions=native_sessions(store)
    try:
        paths,missing=source_files(sessions,database,root)
        key=(str(store.path.resolve()),str(database.resolve()),str(root.resolve()))
        with _lock:
            cache=_cache.setdefault(key,{})
            _cache.move_to_end(key)
            while len(_cache)>4:_cache.popitem(last=False)
            records,skipped,pending,limited=read_records(paths,cache)
    except (OSError,sqlite3.Error):raise ValueError('暂时无法读取原始用量记录，请稍后刷新') from None
    blank=lambda:{field:0 for field in FIELDS}
    totals=blank();daily={str(start+timedelta(days=i)):blank() for i in range(days)};models={}
    for row in records:
        day=str(row['at'].astimezone(tz).date())
        if day not in daily or row['at']>now:continue
        model=models.setdefault(row['model'],blank())
        for field in FIELDS:
            for target in (totals,daily[day],model):target[field]+=row['counts'][field]
    return {'days':days,'timezone':zone,'start':str(start),'end':str(end),'updatedAt':int(now.timestamp()*1000),
            'totals':totals,'daily':[{'date':date,**values} for date,values in daily.items()],
            'models':[{'model':model,**values} for model,values in sorted(models.items(),key=lambda item:-sum(item[1][k] for k in ('input','output','cacheRead','cacheWrite')))],
            'coverage':{'sessions':len(sessions),'missingSessions':missing,'skippedRecords':skipped,'pendingFiles':pending,'limited':limited},'source':'claude-transcripts'}
