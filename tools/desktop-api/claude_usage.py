"""Read subscription windows with Claude Code's interactive /usage command."""

import errno
import hashlib
import math
import secrets
import stat
import threading
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import pty
import re
import selectors
import signal
import struct
import subprocess
import tempfile
import termios
import time
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


WINDOW_NAMES = {
    'current session': 'five_hour',
    'current week (all models)': 'seven_day',
    'current week': 'seven_day',
}
ESCAPES = re.compile(r'\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[()][A-Za-z0-9]|[@-_])')
COLUMNS = re.compile(r'\x1b\[[0-9]*[CG]')
USED = re.compile(r'(?<![\d.])(\d{1,3}(?:\.\d+)?)\s*%\s*(used|remaining|left)\b', re.IGNORECASE)
PROMPT = re.compile(r'(?m)^\s*[❯›]\s*(?:Try [^\n]*|Ask [^\n]*|Type [^\n]*)?$')
USAGE_COMMAND = re.compile(
    r'(?im)(?:^[ \t]*(?:[❯›][ \t]*)?/usage[ \t]+(?:[–-][ \t]*)?(?:show|display|view|check)\b'
    r'|/usage[ \t]+Show session cost, plan usage, and activity stats\b)')
TRUST_YES = re.compile(r'(?im)^[ \t]*[❯›][ \t]*(?:1\.[ \t]*)?Yes,[ \t]+I trust this folder[ \t]*$')
TRUST_NO = re.compile(r'(?im)^[ \t]*[❯›][ \t]*(?:2\.[ \t]*)?No,[ \t]+exit[ \t]*\n[ \t]*Yes,[ \t]+I trust this folder[ \t]*$')
TRUST_OPTION = re.compile(r'(?:[❯›]\s*)?(?:[12]\.\s*)?(?:No,\s+exit|Yes,\s+I trust this folder)', re.IGNORECASE)



class UsageUnavailable(ValueError):
    pass


def terminal_text(text):
    return ESCAPES.sub('', COLUMNS.sub(' ', text)).replace('\r\r\n', '\n').replace('\r\n', '\n').replace('\r', '\n')


def reset_timestamp(line, window, now=None):
    """Interpret the CLI's explicit reset time in its reported timezone."""
    # The CLI may append window progress after the timezone, e.g. "· day 7 of 7".
    match = re.fullmatch(r'\s*Resets?\s+(.+?)\s*\(([^()]+)\)\s*(?:·[^\r\n]*)?', line, re.IGNORECASE)
    if not match:
        return None
    try:
        zone = ZoneInfo(match[2].strip())
    except (ZoneInfoNotFoundError, ValueError):
        return None
    now = time.time() if now is None else now
    local = datetime.fromtimestamp(now, zone)
    parts = re.fullmatch(
        r'(?:(?P<month>[A-Za-z]+)\s+(?P<day>\d{1,2})(?:,?\s+(?P<year>\d{4}))?[, ]*\s*(?:at\s+)?)?'
        r'(?P<hour>\d{1,2})(?::(?P<minute>\d{2}))?\s*(?P<period>am|pm)?',
        match[1].strip(), re.IGNORECASE)
    if not parts:
        return None
    hour, minute = int(parts['hour']), int(parts['minute'] or 0)
    period = (parts['period'] or '').lower()
    if minute > 59 or (period and not 1 <= hour <= 12) or (not period and hour > 23):
        return None
    if period:
        hour = hour % 12 + (12 if period == 'pm' else 0)
    if parts['month']:
        names = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec']
        month = parts['month'][:3].lower()
        if month not in names:
            return None
        years = [int(parts['year'])] if parts['year'] else [local.year, local.year+1]
        dates = []
        for year in years:
            try:
                dates.append(datetime(year, names.index(month)+1, int(parts['day'])).date())
            except ValueError:
                continue
    else:
        dates = [local.date(), (local+timedelta(days=1)).date()]
    maximum = now + (5*3600 if window=='five_hour' else 7*86400) + 300
    candidates = []
    for date in dates:
        for fold in (0,1):
            value = datetime(date.year,date.month,date.day,hour,minute,tzinfo=zone,fold=fold)
            stamp = int(value.timestamp())
            # Reject non-existent local clock times during daylight-saving transitions.
            roundtrip = value.astimezone(timezone.utc).astimezone(zone)
            if now < stamp <= maximum and roundtrip.replace(tzinfo=None)==value.replace(tzinfo=None):
                candidates.append(stamp)
    return min(candidates) if candidates else None


def usage_windows(text, now=None):
    """Keep aggregate percentages and their real reset timestamps."""
    windows, window = {}, None
    # Cursor movement may put the next heading on the same line as a reset.
    # Multipliers are labels, not part of the reported percentage.
    screen = re.sub(r'(?i)(?=\b(?:current (?:session|week)|extra usage|usage credits|resets?\s))', '\n', terminal_text(text))
    for line in screen.splitlines():
        label = line.strip(' │┃#*\t').split('·',1)[0].strip().rstrip(':').casefold()
        if label in WINDOW_NAMES:
            window = WINDOW_NAMES[label]
        elif label.startswith(('current ', 'extra usage', 'usage credits')):
            window = None
        if window and (match := USED.search(line)):
            percent = float(match[1])
            if 0 <= percent <= 100:
                used = percent if match[2].casefold() == 'used' else 100 - percent
                windows.setdefault(window, {})['used'] = used
        if window:
            reset = reset_timestamp(line.strip(' │┃\t'), window, now)
            if reset is not None:
                windows.setdefault(window, {})['resets_at'] = reset
    return {name:value for name,value in windows.items() if 'used' in value}


@contextmanager
def _usage_workspace(account):
    # The CLI remembers each cwd. Use one empty, private probe directory per account.
    key = hashlib.sha256(account.encode()).hexdigest()[:16]
    workspace = Path(tempfile.gettempdir()).resolve()/f'safe-code-usage-{os.getuid()}-{key}'
    workspace.mkdir(mode=0o700, exist_ok=True)
    fd = os.open(workspace, os.O_RDONLY | os.O_NOFOLLOW | os.O_DIRECTORY)
    try:
        info = os.fstat(fd)
        if info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise UsageUnavailable('额度查询目录权限无效。')
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise UsageUnavailable('当前账号正在查询额度。') from None
        if os.listdir(fd) or not os.path.samestat(info, workspace.lstat()):
            raise UsageUnavailable('额度查询目录不是独立的空目录。')
        yield workspace
    finally:
        os.close(fd)


def _discard_probe_temps(env, pid, started_ns):
    # Scope cleanup to the exited /usage child's unpublished scratch files.
    try:
        root = Path(env.get('CLAUDE_CONFIG_DIR') or env['HOME'])
        for path in root.glob(f'.claude.json.tmp.{pid}.*'):
            if not re.fullmatch(r'[a-f0-9]{12}', path.suffix[1:]):
                continue
            info = path.lstat()
            if (stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid()
                    and info.st_nlink == 1 and info.st_ctime_ns >= started_ns
                    and not Path(f'/proc/{pid}').exists()):
                path.unlink()
    except OSError:
        pass  # Housekeeping must not fail the quota read.


def read_subscription(timeout=12, *, account='default'):
    execution_env = _account_environment(account)
    if any(execution_env.get(name) for name in (
        'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL',
        'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY',
    )):
        raise UsageUnavailable('当前 Claude Code 使用 API 或第三方认证。')
    cli = Path.home()/'.local/bin/claude'
    if not os.access(cli, os.X_OK):
        raise UsageUnavailable('VPS 工作账户尚未安装 Claude Code。')

    deadline = time.monotonic() + timeout
    env = {**execution_env, 'TERM': 'xterm-256color', 'LANG': 'C.UTF-8', 'DISABLE_AUTOUPDATER': '1'}
    env['PATH'] = str(cli.parent) + ':/opt/safe-code/node/bin:' + env.get('PATH', '/usr/bin:/bin')
    with _usage_workspace(account) as workspace:
        auth = subprocess.run([str(cli), 'auth', 'status', '--json'], cwd=workspace, env=env,
                              capture_output=True, timeout=min(timeout, 4), check=False)
        try:
            account = json.loads(auth.stdout)
        except ValueError:
            account = {}
        if auth.returncode or not isinstance(account, dict) or account.get('loggedIn') is not True:
            raise UsageUnavailable('请先在 VPS 工作账户的 Claude Code 中登录订阅账户。')
        if account.get('authMethod') != 'claude.ai' and not (
            account.get('apiProvider') == 'firstParty' and account.get('subscriptionType')
        ):
            raise UsageUnavailable('VPS 工作账户未使用 Claude 订阅登录。')

        command = [str(cli), '--safe-mode', '--setting-sources', '', '--tools', '',
                   '--strict-mcp-config', '--permission-mode', 'dontAsk']
        master, slave = pty.openpty()
        try:
            try:
                fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 40, 120, 0, 0))
                started_ns = time.time_ns()
                child = subprocess.Popen(command, cwd=workspace, env=env, stdin=slave, stdout=slave,
                                         stderr=slave, start_new_session=True)
            finally:
                os.close(slave)
            try:
                return query_usage(master, deadline, str(Path(workspace).resolve()))
            finally:
                if child.poll() is None:
                    try:
                        os.killpg(child.pid, signal.SIGTERM)
                        child.wait(timeout=2)
                    except ProcessLookupError:
                        pass
                    except subprocess.TimeoutExpired:
                        try:
                            os.killpg(child.pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass
                        child.wait()
                if child.poll() is not None:
                    _discard_probe_temps(env, child.pid, started_ns)
        finally:
            os.close(master)


def query_usage(terminal, deadline, workspace):
    phase = 'startup'
    output = b''
    trust_confirmations = 0
    selecting_trust = False
    workspace_line = re.compile(r'(?m)^[ \t]*' + re.escape(workspace) + r'[ \t]*$')
    with selectors.DefaultSelector() as selector:
        selector.register(terminal, selectors.EVENT_READ)
        while time.monotonic() < deadline and selector.select(max(0, deadline - time.monotonic())):
            try:
                chunk = os.read(terminal, 65536)
            except OSError as error:
                if error.errno != errno.EIO:
                    raise
                break
            if not chunk:
                break
            if b'\x1b[6n' in chunk:
                os.write(terminal, b'\x1b[1;1R')
            output = (output + chunk)[-128*1024:]
            text = terminal_text(output.decode('utf-8', errors='replace'))
            if phase == 'startup':
                # After selecting the private probe folder the CLI can repaint only
                # the menu. A different path or any unrelated text requires fresh verification.
                redraw = (selecting_trust or trust_confirmations > 0) and all(
                    TRUST_OPTION.fullmatch(line.strip()) for line in text.splitlines() if line.strip())
                verified = trust_confirmations < 2 and (workspace_line.search(text.rsplit('Accessing workspace:', 1)[-1]) or redraw)
                if verified and TRUST_YES.search(text):
                    # Only the verified empty directory reserved for quota queries.
                    if selecting_trust:
                        time.sleep(0.12)
                    os.write(terminal, b'\r')
                    trust_confirmations += 1
                    selecting_trust, output = False, b''
                elif verified and not selecting_trust and TRUST_NO.search(text):
                    os.write(terminal, b'\x1b[B')
                    selecting_trust, output = True, b''
                elif PROMPT.search(text):
                    os.write(terminal, b'/usage')
                    phase, output = 'preview', b''
            elif phase == 'preview' and USAGE_COMMAND.search(text):
                # Enter is sent only after Claude Code shows the registered slash command.
                os.write(terminal, b'\r')
                phase, output = 'usage', b''
            elif phase == 'usage':
                windows = usage_windows(text)
                if len(windows) == 2 and all('resets_at' in value for value in windows.values()):
                    return windows
    if phase == 'usage' and (windows := usage_windows(output.decode('utf-8', errors='replace'))):
        return windows
    if phase == 'startup':
        raise UsageUnavailable('Claude Code 未进入交互界面。请检查 VPS 上的登录或首次启动提示。')
    if phase == 'preview':
        raise UsageUnavailable('Claude Code 未显示内置 /usage 命令。请检查 VPS 上的 Claude Code 版本。')
    raise UsageUnavailable('Claude Code /usage 未返回订阅额度，请稍后重试。')



# Keep the account-aware workbench response shape while using the native CLI.
CACHE_SECONDS = 60
AUTO_REFRESH_SECONDS = CACHE_SECONDS
_usage_lock = threading.RLock()


def _account_environment(account):
    from claude_accounts import Accounts
    accounts = Accounts()
    accounts.get(account)
    return accounts.environment(account)


def _cache_path(account):
    if not isinstance(account, str) or not re.fullmatch(r'default|[a-f0-9]{24}', account):
        raise UsageUnavailable('Claude账号标识无效。')
    return Path.home()/'.local/state/safe-code-claude-accounts/usage-cli-cache'/(account+'.json')


def _credential_version(account):
    env = _account_environment(account)
    directory = Path(env.get('CLAUDE_CONFIG_DIR') or Path.home()/'.claude')
    parts = [str(directory)]
    for name in ('.credentials.json', 'settings.json'):
        try:
            info = (directory/name).lstat()
            if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid():
                raise UsageUnavailable('Claude账号配置文件无效。')
            parts.append((name, info.st_ino, info.st_mtime_ns, info.st_size))
        except FileNotFoundError:
            parts.append((name, 'missing'))
    return hashlib.sha256(repr(parts).encode()).hexdigest()


def _load_cache(path):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
        with os.fdopen(fd, 'rb') as stream:
            info = os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_size > 128*1024:
                return {}
            value = json.loads(stream.read(128*1024+1))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


@contextmanager
def _query_lock(path, refresh):
    if not refresh:
        yield
        return
    with _usage_lock:
        # mkdir(parents=True) would create the intermediate account directory
        # with the process umask, which can fail the account isolation check.
        from claude_accounts import Accounts
        Accounts().prepare()
        path.parent.mkdir(mode=0o700, exist_ok=True)
        info = path.parent.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise UsageUnavailable('额度缓存目录权限无效。')
        fd = os.open(path.with_suffix('.lock'), os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, 'wb') as stream:
            fcntl.flock(stream, fcntl.LOCK_EX)
            yield


def _save_cache(path, value):
    temporary = path.with_name(path.name+'.'+secrets.token_hex(6))
    try:
        fd = os.open(temporary, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        with os.fdopen(fd, 'w') as stream:
            json.dump(value, stream)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def _public(cache, account):
    now = int(time.time())
    state = cache.get('state', 'unknown')
    sampled = cache.get('sampled_at', 0)
    if state == 'available' and now-sampled > 120:
        state = 'stale'
    windows = {}
    for name in ('five_hour', 'seven_day'):
        value = cache.get('windows', {}).get(name, {})
        used, reset = value.get('used'), value.get('resets_at')
        if type(used) not in (int, float) or not math.isfinite(used) or not 0 <= used <= 100:
            continue
        if type(reset) is int and reset <= now:
            continue
        windows[name] = {'remaining_percent': int(100-used+.5), **({'resets_at': reset} if type(reset) is int else {})}
    return {'account': account, 'state': state, 'sampled_at': sampled, 'windows': windows,
            'source': 'claude-cli-usage', 'message': cache.get('message', '连接后自动通过 Claude CLI 读取额度。'),
            'retry_after': max(0, cache.get('retry_at', 0)-now)}


def merge_usage_windows(previous, observed, now):
    """Keep only unexpired fields from the same account and credential version."""
    merged, retained = {}, []
    for key, label in (('five_hour', '5 小时'), ('seven_day', '本周')):
        value = dict(observed.get(key, {}))
        old = previous.get(key, {})
        reset = old.get('resets_at')
        if type(reset) is int and now < reset <= now + (5*3600 if key == 'five_hour' else 7*86400) + 300:
            if 'used' not in value and value.get('resets_at', reset) == reset:
                if type(old.get('used')) in (int, float) and 0 <= old['used'] <= 100:
                    value['used'] = old['used']
                    retained.append(label + '额度')
            if 'resets_at' not in value and 'used' in value:
                value['resets_at'] = reset
        if 'used' in value:
            merged[key] = value
    return merged, retained


def quota_status(account='default', *, refresh=False, automatic=False, timeout=12):
    path = _cache_path(account)
    with _query_lock(path, refresh):
        try:
            version = _credential_version(account)
        except (OSError, ValueError):
            return _public({'state': 'unavailable', 'message': '无法读取该账号的CLI配置，请先检查云端登录。'}, account)
        cache = _load_cache(path)
        if cache.get('credential_version') != version:
            cache = {}
        if not refresh:
            return _public(cache, account)
        now = int(time.time())
        cooling_down = now < cache.get('retry_at', 0)
        auto_not_due = automatic and now < cache.get('checked_at', 0) + AUTO_REFRESH_SECONDS
        if cooling_down or auto_not_due:
            return _public(cache, account)
        base = {'credential_version': version, 'checked_at': now, 'retry_at': now+CACHE_SECONDS}
        try:
            observed = read_subscription(timeout=timeout, account=account)
            sampled = int(time.time())
            windows, retained = merge_usage_windows(cache.get('windows', {}), observed, sampled)
            result = {**base, 'state': 'stale' if retained else 'available',
                      'sampled_at': sampled, 'windows': windows,
                      'message': '、'.join(retained) + '沿用上次读数，稍后自动刷新。' if retained else ''}
        except UsageUnavailable as error:
            result = {**cache, **base, 'state': 'unavailable', 'message': str(error)}
        except (OSError, subprocess.SubprocessError):
            result = {**cache, **base, 'state': 'unavailable', 'message': 'Claude CLI 额度读取未完成，请稍后重试。'}
        _save_cache(path, result)
        return _public(result, account)


if __name__ == '__main__':
    try:
        windows = read_subscription()
        print(json.dumps({'state': 'available', 'windows': windows, 'sampled_at': int(time.time())}))
    except UsageUnavailable as error:
        print(json.dumps({'state': 'unavailable', 'windows': {}, 'reason': str(error)}))
    except (OSError, subprocess.SubprocessError):
        print(json.dumps({'state': 'unavailable', 'windows': {}, 'reason': 'VPS 上的 Claude Code 用量查询未完成。'}))
