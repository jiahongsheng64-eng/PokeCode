"""Authenticated workbench history actions; never execute display-generated commands."""
import json
import time
import sqlite3
from workbench_store import Store,identifier


def text_content(content):
    if isinstance(content,str):
        return content
    return '\n'.join(str(item.get('text','')) for item in content if isinstance(item,dict) and item.get('type')=='text') if isinstance(content,list) else ''


def search_history(store, body):
    query = body.get('query', '').strip()
    if not query or len(query) > 200:
        raise ValueError('请输入1至200字的搜索内容')
    project = identifier(body['projectId']) if body.get('projectId') else None
    offset = body.get('offset', 0)
    start, end = body.get('from', 0), body.get('to', 4102444800)
    if any(type(v) is not int or v < 0 for v in (offset, start, end)) or offset > 10000 or end < start:
        raise ValueError('搜索范围无效')
    deadline = time.monotonic() + 3
    with store.connect() as db:
        db.set_progress_handler(lambda: time.monotonic() > deadline, 2000)
        sql = """
          WITH eligible AS (
            SELECT t.id,t.title,t.messages,t.updated,p.name AS projectName
            FROM threads t LEFT JOIN projects p ON p.id=t.project
            WHERE t.archived=0 AND (p.id IS NULL OR p.archived=0)
              AND (? IS NULL OR t.project=?) AND t.updated BETWEEN ? AND ?
          ), content AS (
            SELECT t.id,t.title,t.updated,t.projectName,CAST(m.key AS INTEGER) AS messageIndex,
              json_extract(m.value,'$.role') AS role,
              CASE WHEN json_type(m.value,'$.content')='text' THEN json_extract(m.value,'$.content')
                ELSE (SELECT group_concat(json_extract(c.value,'$.text'),char(10))
                      FROM json_each(m.value,'$.content') c
                      WHERE c.type='object' AND json_extract(c.value,'$.type')='text') END AS body
            FROM eligible t,json_each(t.messages) m
            WHERE m.type='object' AND json_extract(m.value,'$.role') IN ('user','assistant')
          ), hits AS (
            SELECT id,title,updated,projectName,messageIndex,role,body FROM content
              WHERE instr(lower(body),lower(?))>0
            UNION ALL
            SELECT id,title,updated,projectName,NULL,'title',title FROM eligible
              WHERE instr(lower(title),lower(?))>0
          )
          SELECT id,title,updated,projectName,messageIndex,role,
            substr(body,max(1,instr(lower(body),lower(?))-80),240) AS excerpt
          FROM hits ORDER BY updated DESC,id,messageIndex LIMIT 51 OFFSET ?
        """
        try:
            rows = db.execute(sql, (project, project, start, end, query, query, query, offset)).fetchall()
        except sqlite3.OperationalError as error:
            if time.monotonic() >= deadline:
                raise ValueError('搜索范围较大，请选择项目或缩小日期范围。') from error
            raise
        return {'items': [dict(row) for row in rows[:50]], 'hasMore': len(rows)>50, 'offset': offset+min(50,len(rows))}


def task_overview(store):
    snapshot = store.watch()
    with store.connect() as db:
        rows = db.execute("""SELECT r.id AS run,r.thread,r.status,r.created,r.error,t.title,p.name AS projectName,COALESCE(q.paused,0) AS paused
            FROM runs r JOIN threads t ON t.id=r.thread LEFT JOIN projects p ON p.id=t.project LEFT JOIN queue_state q ON q.thread=t.id
            WHERE t.archived=0 AND (p.id IS NULL OR p.archived=0)
              AND r.status IN ('running','queued','pending','waiting','failed','interrupted')
            ORDER BY CASE WHEN r.status IN ('running','waiting') THEN 0 WHEN r.status IN ('queued','pending') THEN 1 ELSE 2 END,
              r.rowid DESC LIMIT 301""").fetchall()
    return {'items': [{**dict(row),'error':str(row['error'] or '')[:500]} for row in rows[:300]],
            'tasks': snapshot['tasks'], 'truncated':len(rows)>300, 'updatedAt':snapshot['observedAt']}


def history(store, thread, after=0):
    record=store.get(thread)
    after=max(0,int(after));items=[];size=0
    for index,message in enumerate(record['messages'][after:],after):
        value={'index':index,'role':message.get('role'),'content':Store.presentation_content(message.get('content'),index)}
        length=len(json.dumps(value,ensure_ascii=False).encode())
        if items and size+length>650000:
            break
        items.append(value);size+=length
        if len(items)>=50:
            break
    cursor=after+len(items)
    return {'messages':items,'cursor':cursor,'hasMore':cursor<len(record['messages'])}


def message_resource(store, thread, message, content):
    record=store.message(thread,int(message))
    values=record.get('content')
    content=int(content)
    if not isinstance(values,list) or not 0<=content<len(values):
        raise ValueError('附件位置无效')
    value=values[content]
    if not isinstance(value,dict) or value.get('type') not in ('image','document'):
        raise ValueError('该消息内容不是附件')
    source=value.get('source') or {}
    if source.get('type') not in ('base64','text'):
        raise ValueError('当前附件没有可读取的本地内容')
    if len(str(source.get('data','')))>24*1024*1024:
        raise ValueError('附件超过读取限制')
    return value


def fork(service, body):
    source=service.store.get(identifier(body.get('thread')))
    action=body.get('action','branch')
    mode={'retry':'regenerate','fork':'branch'}.get(action,action)
    run=body.get('run')
    message_index=body.get('messageIndex')
    before=None
    if run:
        record=service.store.run(source['id'],run)
        before=record['metadata'].get('beforeCount')
    elif message_index is not None:
        if type(message_index) is not int:
            raise ValueError('消息位置无效')
        before=message_index
    draft=None
    if mode in ('edit','regenerate','rewind'):
        # A refused user message leaves no slot in native history. Even when
        # another turn later takes that position, retry the original run input.
        failed=run and record['status']=='failed' and record['metadata'].get('afterCount') is None
        if run and type(before) is int and (before==len(source['messages']) or failed):
            pending=service.store.run_input(source['id'],run)
            if isinstance(pending.get('answer'),dict):
                raise ValueError('该回合属于交互回答，请选择原始任务消息')
            attachments=pending.get('attachments',[])
            if any(not isinstance(v.get('source'),dict) for v in attachments):raise ValueError('旧附件已不在原始输入中，请重新添加附件')
            draft={'text':pending.get('text',''),'attachments':attachments}
        elif type(before) is not int or not 0<=before<len(source['messages']):
            raise ValueError('原始输入位置未确认，请从完整会话创建分支')
        else:
            original=source['messages'][before]
            content=original.get('content',[])
            if original.get('role')!='user' or isinstance(content,list) and any(v.get('type')=='tool_result' for v in content if isinstance(v,dict)):
                raise ValueError('该回合属于交互回答，请选择原始任务消息')
            draft={'text':text_content(content),'attachments':[v for v in content if isinstance(v,dict) and v.get('type') in ('image','document')] if isinstance(content,list) else []}
    result=service.store.fork(source['id'],identifier(body.get('id')),run,mode,body.get('title'),message_index)
    return {'thread':Store.describe(result),'draft':draft,'mode':mode}


def export_markdown(store, thread, include_tools=False):
    record=store.get(thread)
    lines=['# '+record['title'],'',f"项目：{record['workspace'] or '普通聊天'}",'']
    for message in record['messages']:
        label='你' if message.get('role')=='user' else '助手'
        content=message.get('content',[])
        if isinstance(content,list) and any(v.get('type')=='tool_result' for v in content if isinstance(v,dict)):
            label='确认与回答'
        lines.extend(['## '+label,''])
        text=text_content(content)
        if text:
            lines.extend([text,''])
        for value in content if isinstance(content,list) else []:
            if not isinstance(value,dict):
                continue
            if value.get('type') in ('image','document'):
                lines.extend(['附件：'+str(value.get('title') or value['type']),''])
            elif value.get('type')=='tool_use':
                lines.extend(['交互：'+str(value.get('name','')),'','```json',json.dumps(value.get('input',{}),ensure_ascii=False,indent=2),'```',''])
            elif value.get('type')=='tool_result':
                lines.extend(['已取消／拒绝' if value.get('is_error') else '已提交','',str(value.get('content','')),''])
    if include_tools:
        lines.extend(['## 执行记录',''])
        with store.connect() as db:
            rows=db.execute('SELECT data FROM events WHERE thread=? ORDER BY seq',(record['id'],)).fetchall()
        size=sum(len(s) for s in lines)
        for row in rows:
            data=json.loads(row['data']);event=data.get('event',{})
            if data.get('kind')!='activity' or event.get('kind') not in ('tool_use','tool_result','permission_request','permission_resolved','task_status','history_truncated'):
                continue
            value=json.dumps(event,ensure_ascii=False,indent=2)
            size+=len(value)
            if size>8*1024*1024:
                lines.extend(['执行日志超过导出上限，剩余日志请从工具详情分别保存。','']);break
            lines.extend(['### '+str(event.get('toolName') or event.get('kind')),'','```json',value,'```',''])
    output='\n'.join(lines)
    if len(output.encode())>20*1024*1024:
        raise ValueError('会话过大，请分段导出或分别保存工具输出')
    return {'name':record['title'][:80]+'.md','text':output,'mediaType':'text/markdown'}


def action(service, body):
    name=body.get('action')
    if name=='cli-pin':
        thread=service.store.get(identifier(body.get('thread')))
        from desktop_status import pin_cli_process
        return pin_cli_process(service.manager(thread).cloudcli,
                               service.replication.scope(thread['id']),body.get('pinned'))
    if name=='archive-history':
        return service.store.archived_history(body.get('kind','thread'),body.get('query',''),body.get('offset',0))
    if name=='restore-archived':
        return service.store.restore_archived(body.get('kind'),body.get('id'),body.get('restoreProject') is True)
    if name=='search-history':
        return search_history(service.store,body)
    if name=='task-overview':
        return task_overview(service.store)
    if name in ('checkpoint','checkpoint-diff','restore-files','checkpoint-storage','clear-checkpoints'):
        from workbench_checkpoints import action as checkpoint_action
        return checkpoint_action(service,body)
    if name=='stop-task':
        from workbench_tasks import stop
        return stop(service,body)
    if name in ('fork','branch','edit','regenerate','retry','rewind'):
        return fork(service,body)
    if name=='export':
        return export_markdown(service.store,identifier(body.get('thread')),body.get('includeTools') is True)
    raise ValueError('未知的会话操作')
