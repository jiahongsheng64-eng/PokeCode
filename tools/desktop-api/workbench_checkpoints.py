"""Checkpoint lifecycle tied to actual workbench runs and their verified project."""
from pathlib import Path,PureWindowsPath
from contextlib import contextmanager
import sqlite3
import subprocess
from workbench_store import identifier
from workbench_workspace import checkpoint


def capture(service, thread, run, body):
    if not thread.get('workspace'):
        return None
    storage=body.get('clientCheckpointRoot') if thread['target']=='local' else str(service.directory/'checkpoints')
    if thread['target']=='local' and (not isinstance(storage,str) or len(storage)>4096 or not PureWindowsPath(storage).is_absolute()):
        service.store.metadata(run,{'checkpoint':{'state':'unavailable','count':0,'reason':'此客户端未提供项目外检查点目录'}})
        return None
    handle={'storage':storage,'run':run}
    try:
        result=checkpoint(service.device,thread,storage,run,'capture')
        service.store.metadata(run,{'checkpoint':result,'_checkpoint':handle})
        return handle if result['state']=='captured' else None
    except (ValueError,OSError,subprocess.SubprocessError):
        service.store.metadata(run,{'checkpoint':{'state':'unavailable','count':0,'reason':'本轮未能创建可恢复的Git文件检查点'}})
        return None


def finish(service, thread, handle):
    if not handle:
        return
    run=handle['run']
    try:
        tasks=service.store.running_tasks(thread['id'],workspace=True)
        current=service.store.run(thread['id'],run)
        if tasks and current['status'] in ('completed','waiting','answered'):
            value={'state':'captured','count':0,'reason':'后台工作结束后核对文件检查点'}
        elif tasks:
            value={'state':'unavailable','count':0,'reason':'执行端后台状态未确认，未提供文件回退'}
        elif service.store.workspace_overlap(thread['id'],run):
            value={'state':'unavailable','count':0,'reason':'同项目存在重叠执行的任务，未提供自动文件回退'}
        else:
            value=checkpoint(service.device,thread,handle['storage'],run,'finish')
        metadata={'checkpoint':value}
        if value.get('state')=='ready' and value.get('files') and not current['metadata'].get('fileChangesEmitted'):
            service.store.append(thread['id'],run,'activity',{'event':{'kind':'file_change','scope':'workspace','changes':value['files']}})
            metadata['fileChangesEmitted']=True
        service.store.metadata(run,metadata)
    except (ValueError,OSError,subprocess.SubprocessError,sqlite3.Error):
        try:service.store.metadata(run,{'checkpoint':{'state':'unavailable','count':0,'reason':'执行后的检查点状态未确认'}})
        except (ValueError,OSError,sqlite3.Error):pass


@contextmanager
def idle_workspace(store, thread, check_tasks=True):
    record=store.get(thread)
    with store.connect() as db:
        db.execute('BEGIN IMMEDIATE')
        active=db.execute("SELECT 1 FROM runs r JOIN threads t ON t.id=r.thread LEFT JOIN queue_state q ON q.thread=t.id LEFT JOIN run_metadata m ON m.run=r.id "
            "WHERE t.target=? AND (t.project=? OR (t.project IS NULL AND t.workspace=?)) "
            "AND (r.status IN ('queued','running','waiting') OR (r.status='pending' AND COALESCE(q.paused,0)=0) OR json_extract(m.data,'$.checkpoint.state')='captured') LIMIT 1",
            (record['target'],record['projectId'],record['workspace'])).fetchone()
        if active:
            raise ValueError('当前项目仍有执行、待确认或将开始的任务，请先结束或暂停后再恢复文件')
        if check_tasks and store.running_tasks(thread,workspace=True):
            raise ValueError('当前项目仍有后台任务或未确认的后台结果，请先处理后再恢复文件')
        yield


def action(service, body):
    thread=service.store.get(identifier(body.get('thread')))
    name=body.get('action')
    if name in ('checkpoint-storage','clear-checkpoints'):
        storage=body.get('clientCheckpointRoot') if thread['target']=='local' else str(service.directory/'checkpoints')
        if not isinstance(storage,str) or not storage:
            raise ValueError('客户端未提供检查点目录')
        if name=='checkpoint-storage':
            return checkpoint(service.device,thread,storage,'00000000-0000-0000-0000-000000000000','storage')
        with idle_workspace(service.store,thread['id'],check_tasks=False):
            return checkpoint(service.device,thread,storage,'00000000-0000-0000-0000-000000000000','cleanup')
    run=service.store.run(thread['id'],body.get('run'));meta=run['metadata'];handle=meta.get('_checkpoint')
    if not handle:
        if name=='checkpoint':return meta.get('checkpoint',{'state':'unavailable','count':0,'reason':'此轮没有文件检查点'})
        raise ValueError(meta.get('checkpoint',{}).get('reason') or '此轮没有可用的文件检查点')
    if name=='checkpoint':
        value=checkpoint(service.device,thread,handle['storage'],run['id'],'status')
    elif name=='checkpoint-diff':
        return checkpoint(service.device,thread,handle['storage'],run['id'],'diff',relative=body.get('path'))
    elif name=='restore-files':
        if meta.get('checkpoint',{}).get('state') not in ('ready','restored'):
            raise ValueError(meta.get('checkpoint',{}).get('reason') or '该检查点目前不能用于恢复文件')
        with idle_workspace(service.store,thread['id']):
            value=checkpoint(service.device,thread,handle['storage'],run['id'],'restore',meta['checkpoint'].get('fingerprint'))
        service.store.metadata(run['id'],{'checkpoint':value})
        service.store.append(thread['id'],run['id'],'notice',{'text':f"已按检查点恢复 {value.get('count',0)} 个工作区文件；Git提交和暂存区保持原样。"})
    else:
        raise ValueError('未知检查点操作')
    return value
