"""Apply or roll back the personal overlay on the existing v0.4.17 Linux gateway."""
import argparse
from contextlib import closing
import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time

TARGET = Path('/opt/safe-code/desktop-api')
STATE = None
BACKUP_ROOT = None
SERVICE = 'safe-code-desktop-api'
FILES = {'desktop_gateway.py', 'server.py', 'desktop_status.py', 'claude_usage.py',
         'workbench_api.py', 'workbench_store.py', 'workbench_files.py','device_bridge.py','configure_cloudcli.py',
         'workbench_actions.py','workbench_workspace.py','workbench_checkpoints.py','workbench_tasks.py','workbench_usage.py','workbench_cloudcli.py','workbench_replication.py','claude_accounts.py','claude_account_runtime.mjs','claude_session_runtime.mjs','cli_session_patch.py','antigravity_runtime.py','antigravity_backend.py','antigravity_management.py'}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_bundle(path):
    with tarfile.open(path, 'r:gz') as archive:
        members = archive.getmembers()
        if len(members) != len(FILES)+1 or {m.name for m in members} != FILES | {'manifest.json'}:
            raise ValueError('Unexpected package contents')
        if any(not m.isfile() or m.size > 4_000_000 for m in members):
            raise ValueError('Invalid package member')
        data = {m.name: archive.extractfile(m).read() for m in members}
    manifest = json.loads(data.pop('manifest.json'))
    if set(manifest['sha256']) != FILES:
        raise ValueError('Invalid package manifest')
    for name, content in data.items():
        if digest(content) != manifest['sha256'][name]:
            raise ValueError('Checksum mismatch: '+name)
        if name.endswith('.py'):compile(content, name, 'exec')
    return manifest, data


def gateway_state():
    # Read-only query to the already running gateway; no keys/configuration printed.
    sys.path.insert(0, str(TARGET))
    from server import send_admin
    return send_admin(STATE, b'{"action":"list"}')['value']


def prior_boot_shell(db, thread, task, run, updated):
    """A local shell cannot survive a reboot. Fail closed for other task types."""
    try:
        boot = next(int(line.split()[1])*1000 for line in Path('/proc/stat').read_text().splitlines()
                    if line.startswith('btime '))
    except (OSError, StopIteration, ValueError, IndexError):
        return False
    if not isinstance(updated, int) or not 10**12 <= updated < boot:
        return False
    if not db.execute("SELECT 1 FROM runs WHERE id=? AND thread=? AND status IN "
                      "('completed','failed','canceled','interrupted')", (run,thread)).fetchone():
        return False
    started = False
    sessions = set()
    for event_run, raw in db.execute("SELECT run,data FROM events WHERE thread=? AND "
                                     "json_extract(data,'$.event.taskId')=?",(thread,task)):
        row = json.loads(raw)
        event = row['event']
        if not 10**12 <= row.get('at',0) < boot or not event.get('sessionId'):
            return False
        sessions.add(event['sessionId'])
        # A later run can report loss of the same background socket.
        if event_run != run:
            if event.get('kind') != 'task_status' or event.get('status') != 'unknown':
                return False
            if not db.execute("SELECT 1 FROM runs WHERE id=? AND thread=? AND status IN "
                              "('completed','failed','canceled','interrupted')", (event_run,thread)).fetchone():
                return False
        if event.get('taskType') not in (None,'local_bash'):
            return False
        if event_run == run and event.get('taskType') == 'local_bash' and event.get('provider') == 'claude' and event.get('event') == 'started':
            started = True
    return started and len(sessions) == 1


def idle():
    value = gateway_state()
    if value['active_count'] or value['waiting']:
        raise RuntimeError('Gateway is busy; wait for tasks to finish')
    sessions = STATE/'sessions'
    for path in [*sessions.glob('*/workbench.sqlite3'), *sessions.glob('*/antigravity/workbench.sqlite3')]:
        with closing(sqlite3.connect(path.as_uri()+'?mode=ro',uri=True,timeout=2)) as db:
            tables={row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if 'task_state' in tables:
                for thread,task,run,status,updated in db.execute("SELECT thread,task,run,status,updated FROM task_state WHERE status IN ('running','started','task_started','pending','queued','stopping','unknown')"):
                    if status == 'unknown' and prior_boot_shell(db,thread,task,run,updated):
                        continue
                    raise RuntimeError('Workbench background task state is active or unconfirmed; resolve it before deployment')
            if 'runs' in tables and db.execute("SELECT 1 FROM runs WHERE status IN ('running','queued','waiting','steering') LIMIT 1").fetchone():
                raise RuntimeError('Workbench has active or waiting work')
            if 'runs' in tables:
                query="SELECT 1 FROM runs r LEFT JOIN queue_state q ON q.thread=r.thread WHERE r.status='pending' AND COALESCE(q.paused,0)=0 LIMIT 1" if 'queue_state' in tables else "SELECT 1 FROM runs WHERE status='pending' LIMIT 1"
                if db.execute(query).fetchone():raise RuntimeError('Workbench has work queued to start')
            if 'run_metadata' in tables and db.execute("SELECT 1 FROM run_metadata WHERE json_extract(data,'$.checkpoint.state')='captured' LIMIT 1").fetchone():
                raise RuntimeError('Workbench is finalizing file checkpoints')


def replace(name, content):
    target = TARGET/name
    mode = target.stat().st_mode & 0o777 if target.exists() else 0o644
    with tempfile.NamedTemporaryFile(dir=TARGET, prefix='.personal-', delete=False) as handle:
        stage = Path(handle.name)
        handle.write(content)
    try:
        stage.chmod(mode)
        stage.replace(target)
    finally:
        stage.unlink(missing_ok=True)


def restart():
    subprocess.run(['systemctl', 'restart', SERVICE], check=True)
    for _ in range(20):
        try:
            # A successful authenticated management socket proves imports/startup succeeded.
            gateway_state()
            return
        except (OSError, ValueError, KeyError):
            time.sleep(.5)
    raise RuntimeError('Gateway did not become ready')


def restore(backup):
    record = json.loads((backup/'rollback.json').read_text())
    if not {'desktop_gateway.py','server.py','desktop_status.py'}.issubset(record) or not set(record).issubset(FILES):
        raise ValueError('Invalid rollback manifest')
    for name, expected in record.items():
        if expected is not None and digest((backup/name).read_bytes()) != expected:
            raise ValueError('Rollback checksum mismatch: '+name)
    for name, expected in record.items():
        if expected is None:
            (TARGET/name).unlink(missing_ok=True)
        else:
            replace(name, (backup/name).read_bytes())


def main():
    global TARGET, STATE, BACKUP_ROOT, SERVICE
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--bundle', type=Path)
    mode.add_argument('--rollback', type=Path)
    parser.add_argument('--check', action='store_true', help='Validate package only, no changes')
    parser.add_argument('--state', type=Path, help='Existing gateway state directory (required for deployment)')
    parser.add_argument('--target', type=Path, default=TARGET, help='Gateway program directory')
    parser.add_argument('--service', default=SERVICE, help='Gateway systemd unit name')
    parser.add_argument('--backup-root', type=Path, help='External backup root (required for deployment)')
    args = parser.parse_args()
    if not args.check and (args.state is None or args.backup_root is None):
        parser.error('--state and --backup-root are required for deployment')
    TARGET, STATE, SERVICE = args.target.resolve(), args.state, args.service
    BACKUP_ROOT = args.backup_root.resolve() if args.backup_root else None
    if STATE is not None:
        STATE = STATE.resolve()
    if args.rollback:
        if args.check:
            parser.error('--check requires --bundle')
        if os.geteuid() != 0:
            parser.error('Run deployment as root')
        backup = args.rollback.resolve()
        if not backup.is_relative_to(BACKUP_ROOT):
            parser.error('Rollback path must be inside --backup-root')
        idle()
        restore(backup)
        restart()
        print('Rolled back '+str(backup))
        return
    manifest, data = read_bundle(args.bundle)
    if args.check:
        print('Package valid: '+manifest['version'])
        return
    if os.geteuid() != 0:
        parser.error('Run deployment as root')
    if TARGET.is_symlink() or any((TARGET/name).is_symlink() for name in FILES):
        raise RuntimeError('Unexpected symlink in gateway target')
    for name, expected in manifest['baseline_sha256'].items():
        if Path(name).name != name or digest((TARGET/name).read_bytes()) != expected:
            raise RuntimeError('Upstream baseline changed; do not apply overlay: '+name)
    idle()
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    backup = BACKUP_ROOT/('safecode-personal-'+stamp)
    backup.mkdir(mode=0o700, parents=True)
    record = {}
    for name in FILES:
        p = TARGET/name
        record[name] = digest(p.read_bytes()) if p.exists() else None
        if p.exists():
            shutil.copy2(p, backup/name)
    (backup/'rollback.json').write_text(json.dumps(record, indent=2))
    try:
        for name, content in data.items():
            replace(name, content)
        restart()
    except Exception:
        restore(backup)
        restart()
        raise
    print('Applied '+manifest['version']+'; rollback backup: '+str(backup))


if __name__ == '__main__':
    main()
