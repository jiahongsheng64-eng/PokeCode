"""Control only verified background task IDs, using the provider's native protocol."""
from contextlib import closing,nullcontext
import json
import os
from pathlib import Path
import stat
import re
import threading
import time
import weakref
from workbench_store import identifier

_capabilities=weakref.WeakKeyDictionary()
_lock=threading.Lock()


def supports(backend):
    if not isinstance(getattr(backend,'config',None),dict) or not backend.config.get('desktopQuestions') or not hasattr(backend,'web_socket'):
        return False
    with _lock:
        try:known=_capabilities.get(backend)
        except TypeError:known=None
        if known and known[0]>time.monotonic():return known[1]
    allowed=False
    try:
        from desktop_gateway import cloudcli_websocket
        connect,_=cloudcli_websocket()
        with closing(backend.web_socket(connect,timeout=3)) as socket:
            # Missing identifiers can only test protocol recognition; no task can be affected.
            socket.send(json.dumps({'type':'chat.stop-task'}))
            deadline=time.monotonic()+3
            while time.monotonic()<deadline:
                value=json.loads(socket.recv())
                if value.get('kind')=='protocol_error':
                    allowed=value.get('code')=='SESSION_ID_REQUIRED';break
    except Exception:
        allowed=False
    with _lock:
        try:_capabilities[backend]=(time.monotonic()+(600 if allowed else 60),allowed)
        except TypeError:pass
    return allowed


def shell_outputs(registry=None, proc=Path('/proc'), *, strict=False):
    """Verified live shell outputs by native session. Absence never proves success."""
    result={}
    unavailable=None if strict else result
    try:
        name=registry or Path.home()/'.local/state/safe-code-cli-workers.json'
        with os.fdopen(os.open(name,os.O_RDONLY|os.O_NOFOLLOW),'rb') as stream:
            info=os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid() or info.st_mode&0o077 or info.st_size>1024*1024:return unavailable
            value=json.loads(stream.read(1024*1024+1))
        def alive(pid,start):
            if type(pid)!=int or pid<=0 or not isinstance(start,str):return False
            fields=(proc/str(pid)/'stat').read_text().rsplit(')',1)[1].split()
            return fields[0] not in ('Z','X') and fields[19]==start
        if value.get('version')!=1 or not alive(value.get('owner'),value.get('start')):return unavailable
        for worker in value['workers']:
            pid=worker['pid']
            if not alive(pid,worker['start']):
                if strict:return None
                continue
            tasks=set()
            for children in (proc/str(pid)/'task').glob('*/children'):
                for child in children.read_text().split():
                    if not child.isdigit():continue
                    for fd in ('1','2'):
                        try:target=Path(os.readlink(proc/child/'fd'/fd))
                        except FileNotFoundError:continue
                        except OSError:
                            if strict:return None
                            continue
                        if target.parent.name=='tasks' and target.suffix=='.output':
                            tasks.add(target.stem)
            if alive(pid,worker['start']):result.setdefault(worker['session'],set()).update(tasks)
            elif strict:return None
    except (OSError,ValueError,TypeError,AttributeError,IndexError,KeyError):
        return unavailable
    return result


def native_tasks(backend):
    """An unavailable or malformed provider snapshot is never an empty one."""
    sessions=backend.running_sessions()
    if not isinstance(sessions,list):raise ValueError('无效的任务列表')
    result=set()
    for entry in sessions:
        if not isinstance(entry,dict) or not isinstance(entry.get('sessionId'),str):
            raise ValueError('无效的会话记录')
        tasks=entry.get('tasks',[] if not entry.get('background') else None)
        if not isinstance(tasks,list):raise ValueError('缺少后台任务列表')
        for item in tasks:
            if not isinstance(item,dict) or not isinstance(item.get('taskId'),str) or not item['taskId']:
                raise ValueError('缺少任务标识')
            result.add((entry['sessionId'],item['taskId']))
    return result


def reconcile_shells(service, backend=None):
    # One bounded background read per service, never on the event polling path.
    with service.lock:
        now=time.monotonic()
        if getattr(service,'checking_tasks',False) or now<getattr(service,'next_shell_check',0):return
        service.next_shell_check=now+15
        service.checking_tasks=True
    def check():
        try:
            reconcile_snapshot(service,backend)
        except Exception:
            # No negative evidence survives a failed observation.
            service.absent_tasks=set()
        finally:
            with service.lock:service.checking_tasks=False
    if backend is None:return check()
    try:threading.Thread(target=check,daemon=True,name='workbench-task-check').start()
    except RuntimeError:
        with service.lock:service.checking_tasks=False


def reconcile_snapshot(service,backend):
    with service.store.connect() as db:
        rows=db.execute("SELECT t.*,json_extract(m.data,'$.nativeSession') AS native,r.status AS run_status "
                        "FROM task_state t LEFT JOIN run_metadata m ON m.run=t.run "
                        "LEFT JOIN runs r ON r.id=t.run AND r.thread=t.thread "
                        "WHERE t.status IN ('started','running','task_started','unknown','stopping','in_progress','queued','pending') "
                        "AND t.updated<?",(int(time.time()*1000)-15000,)).fetchall()
    previous=getattr(service,'absent_tasks',set())
    service.absent_tasks=set()
    if not rows:return
    live=shell_outputs(strict=True)
    if live is None:return
    terminal=('completed','canceled','failed','interrupted')
    verified=any(r['native'] and r['run_status'] in terminal for r in rows)
    native=native_tasks(backend) if backend and verified else None
    with service.lock:
        controls=set(service.background_controls)
        busy=set(service.running)|set(service.background_watchers)|controls
    with service.store.connect() as db:
        for row in rows:
            event=json.loads(row['data'])
            session=event.get('sessionId') or row['native']
            task=row['task']
            if not isinstance(session,str) or not session or event.get('taskId')!=task:continue
            if row['thread'] in controls or (row['thread'] in busy and row['status']!='unknown'):continue
            if row['native'] and row['native']!=session:continue
            matching=session==row['native'] and row['run_status'] in terminal
            shell=event.get('taskType')=='local_bash'
            running=task in live.get(session,()) or (native is not None and (session,task) in native)
            if running:
                if row['status']!='unknown':continue
                status='running'
            elif native is not None and matching:
                # Require two independent snapshots of the same unchanged record.
                key=(row['thread'],session,task,row['run'],row['updated'],row['status'])
                if key not in previous:
                    service.absent_tasks.add(key)
                    continue
                status='not_running'
            elif shell and session in live and row['status']!='unknown':
                status='unknown'
            else:continue
            event.update(kind='task_status',status=status)
            event.pop('event',None)
            if running:
                if event.get('content') in ('未能确认后台命令是否仍在运行，尚未收到结束结果。','状态服务已重启，后台结果未确认。','后台状态连接已结束，结果尚未确认。'):
                    event.pop('content',None)
            elif status=='not_running':
                event['content']='执行端已确认任务不再运行，未收到最终结果。'
            else:event['content']='未能确认后台命令是否仍在运行，尚未收到结束结果。'
            at=int(time.time()*1000)
            changed=db.execute('UPDATE task_state SET status=?,data=?,updated=? WHERE thread=? AND task=? '
                               'AND status=? AND updated=? AND data=?',
                               (status,json.dumps(event,ensure_ascii=False),at,row['thread'],row['task'],
                                row['status'],row['updated'],row['data'])).rowcount
            if changed:
                entry={'kind':'activity','run':row['run'],'at':at,'event':event}
                db.execute('INSERT INTO events(thread,run,data) VALUES (?,?,?)',
                           (row['thread'],row['run'],json.dumps(entry,ensure_ascii=False)))


def retain_background(events, socket, session):
    service=events.service
    active=lambda:any(v in ('running','started','pending','queued') for v in events.background_tasks.values())
    if not active():return False
    stopped=threading.Event();handle={'stop':stopped,'socket':socket}
    with service.lock:
        if len(service.background_watchers)>=16:return False
        previous=service.background_watchers.get(events.thread)
        if previous:previous['stop'].set()
        service.background_watchers[events.thread]=handle
    def watch():
        try:
            from websocket import WebSocketTimeoutException
            deadline=time.monotonic()+3600
            # The CLI may start a follow-up after the last task notification.
            # Keep the existing writer attached; subscribing elsewhere would steal it.
            tail=0
            while not stopped.is_set() and (active() or time.monotonic()<tail) and time.monotonic()<deadline:
                try:socket.settimeout(1);raw=socket.recv()
                except WebSocketTimeoutException:continue
                if not raw or len(raw)>1024*1024:break
                event=json.loads(raw)
                if event.get('sessionId')!=session:continue
                kind=event.get('kind')
                if kind in ('task_started','task_status','task_notification','task_progress'):
                    events.observe(event)
                    if not active() and getattr(service,'native_history',None):tail=time.monotonic()+120
                if kind=='text' and event.get('role')=='assistant' and not event.get('parentToolUseId'):
                    history=getattr(service,'native_history',None)
                    if history:history.check_replies(events.thread,immediate=True)
        except Exception:pass
        finally:
            try:socket.close()
            except Exception:pass
            if not stopped.is_set():
                for task,status in events.background_tasks.items():
                    if status in ('running','started','pending','queued'):
                        try:events.emit('activity',{'event':{'kind':'task_status','taskId':task,'sessionId':session,'status':'unknown','content':'后台状态连接已结束，结果尚未确认。'}})
                        except Exception:pass
            with service.lock:
                if service.background_watchers.get(events.thread) is handle:service.background_watchers.pop(events.thread,None)
            if not stopped.is_set() and not active():
                try:
                    from workbench_checkpoints import finish
                    meta=service.store.metadata(events.run)
                    if meta.get('checkpoint',{}).get('state')=='captured' and meta.get('_checkpoint'):
                        finish(service,service.store.get(events.thread),meta['_checkpoint'])
                except Exception:pass
    try:threading.Thread(target=watch,daemon=True,name='workbench-background').start()
    except RuntimeError:
        with service.lock:service.background_watchers.pop(events.thread,None)
        return False
    return True


def task_record(store, thread, task):
    if not isinstance(task,str) or not re.fullmatch(r'[A-Za-z0-9_.:-]{1,128}',task):
        raise ValueError('后台任务标识无效')
    thread=identifier(thread)
    with store.connect() as db:
        row=db.execute("SELECT run,data FROM events WHERE thread=? AND json_extract(data,'$.event.taskId')=? "
            "AND json_extract(data,'$.event.kind') IN ('task_started','task_status','task_notification','task_progress') ORDER BY seq DESC LIMIT 1",(thread,task)).fetchone()
    if row is None:
        raise ValueError('该任务没有属于当前会话的可验证记录')
    event=json.loads(row['data'])['event'];meta=store.metadata(row['run'])
    session=event.get('sessionId') or meta.get('nativeSession')
    if not isinstance(session,str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,128}',session):
        raise ValueError('无法核实该任务的执行端会话信息')
    return {'run':row['run'],'event':event,'session':session,'task':task}


def stop(service, body):
    thread=service.store.get(identifier(body.get('thread')));record=task_record(service.store,thread['id'],body.get('task'))
    if record['event'].get('status') in ('completed','failed','canceled','cancelled','stopped','not_running'):
        return {'requested':False,'confirmed':True,'status':record['event'].get('status')}
    backend=service.manager(thread).cloudcli
    if not supports(backend):raise ValueError('当前执行端未提供单独停止后台任务的接口')
    from desktop_gateway import cloudcli_websocket,CloudCliError
    connect,_=cloudcli_websocket()
    with service.lock:
        if thread['id'] in service.background_controls:raise ValueError('该会话正在处理后台任务控制，请稍候')
        service.background_controls.add(thread['id']);active=thread['id'] in service.running or thread['id'] in service.background_watchers
    try:
        guard=nullcontext() if active else backend.conversation_slot(backend.identity+':'+thread['id'])
        with guard,closing(backend.web_socket(connect,timeout=5)) as socket:
            if not active:
                socket.send(json.dumps({'type':'chat.subscribe','sessions':[{'sessionId':record['session'],'lastSeq':0}]}))
                deadline=time.monotonic()+5
                while time.monotonic()<deadline:
                    event=json.loads(socket.recv())
                    if event.get('kind')=='chat_subscribed' and event.get('sessionId')==record['session']:break
                else:raise ValueError('执行端未确认此后台任务所属的会话')
            service.store.append(thread['id'],record['run'],'activity',{'event':{'kind':'task_control','taskId':record['task'],'action':'stop','status':'requested'}})
            socket.send(json.dumps({'type':'chat.stop-task','sessionId':record['session'],'taskId':record['task']}))
            deadline=time.monotonic()+(1 if active else 8)
            while time.monotonic()<deadline:
                try:
                    socket.settimeout(max(.05,deadline-time.monotonic()));raw=socket.recv()
                    if not raw or len(raw)>1024*1024:break
                    event=json.loads(raw)
                except Exception:break
                if event.get('sessionId') not in (None,record['session']):continue
                if event.get('kind')=='protocol_error':
                    if event.get('code')=='NO_SUCH_TASK':
                        service.store.append(thread['id'],record['run'],'activity',{'event':{'kind':'task_status','taskId':record['task'],'status':'not_running','content':'执行端确认此任务已不在运行列表中，结果未确认。'}})
                        return {'requested':False,'confirmed':True,'status':'not_running'}
                    raise ValueError('执行端拒绝了停止请求，请刷新任务状态')
                if event.get('taskId')==record['task'] and event.get('kind') in ('task_status','task_notification'):
                    service.store.append(thread['id'],record['run'],'activity',{'event':event})
                    if event.get('status') in ('completed','failed','stopped','canceled','cancelled'):
                        return {'requested':True,'confirmed':True,'status':event['status']}
            return {'requested':True,'confirmed':False,'status':'requested'}
    finally:
        with service.lock:service.background_controls.discard(thread['id'])
        service.ensure_worker(thread['id'])
