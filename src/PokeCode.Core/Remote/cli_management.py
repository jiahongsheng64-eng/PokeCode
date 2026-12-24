"""Invoked as the configured Claude account over its authenticated SSH session."""
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile

LIMIT = 262144
FILE_LIMIT = 16 * 1024 * 1024


def read(path, limit=FILE_LIMIT):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return b'', 'missing'
    with os.fdopen(fd, 'rb') as source:
        if not stat.S_ISREG(os.fstat(source.fileno()).st_mode):
            raise ValueError('配置必须为普通文件')
        raw = source.read(limit + 1)
    if len(raw) > limit:
        raise ValueError('配置文件超过读取限制，请在服务器上编辑')
    return raw, hashlib.sha256(raw).hexdigest()


def config_path(root, request):
    section = request.get('section')
    if section == 'mcp':
        return root / '.claude.json' if os.environ.get('CLAUDE_CONFIG_DIR') else Path.home() / '.claude.json'
    if section in ('hooks', 'context'):
        return root / 'settings.json'
    if section == 'skill':
        name = request.get('name', '')
        if not re.fullmatch(r'[a-zA-Z0-9_-]{1,80}', name):
            raise ValueError('技能名称只允许字母、数字、横线和下划线')
        path = root / 'skills' / name / 'SKILL.md'
        if not path.resolve().is_relative_to((root / 'skills').resolve()):
            raise ValueError('技能路径不在用户技能目录内')
        return path
    raise ValueError('未知扩展类型')


def section_text(raw, section):
    if section == 'skill':
        return raw.decode('utf-8-sig')
    value = json.loads(raw or b'{}')
    if not isinstance(value, dict):
        raise ValueError('配置必须是JSON对象')
    if section == 'context':
        models=value.get('modelSettings', {})
        if not isinstance(models, dict):raise ValueError('modelSettings 必须是JSON对象')
        return json.dumps({key:item['autoCompactWindow'] for key,item in models.items() if isinstance(item,dict) and 'autoCompactWindow' in item},ensure_ascii=False,indent=2)
    part = value.get('mcpServers', {}) if section == 'mcp' else {
        key: value[key] for key in ('hooks', 'disableAllHooks') if key in value}
    return json.dumps(part, ensure_ascii=False, indent=2)


def manage(root, request):
    mode = request.get('mode')
    if mode == 'account':
        result = subprocess.run([str(Path.home() / '.local/bin/claude'), 'auth', 'status'],
                                cwd=Path.home(), capture_output=True, text=True, timeout=20)
        try:
            value = json.loads(result.stdout)
        except ValueError as error:
            raise ValueError('无法读取Claude登录信息，请检查CLI安装') from error
        return {key: value.get(key) for key in ('loggedIn', 'email', 'authMethod', 'subscriptionType',
                                                'planTier', 'loginExpiresAt', 'orgName')}
    if mode == 'list':
        items = []
        for directory in sorted((root / 'skills').glob('*')):
            if not re.fullmatch(r'[a-zA-Z0-9_-]{1,80}', directory.name):
                continue
            path = directory / 'SKILL.md'
            if not path.is_file() or not path.resolve().is_relative_to((root / 'skills').resolve()):
                continue
            try:
                raw, _ = read(path, LIMIT)
                text = raw.decode('utf-8-sig')
                match = re.search(r'^description:\s*(.+)$', text, re.M)
                manual = bool(re.search(r'^disable-model-invocation:\s*true\s*$', text, re.M))
                items.append({'name': directory.name, 'description': (match.group(1) if match else '')[:200],
                              'invocation': '仅手动调用' if manual else '可自动调用'})
            except (ValueError, OSError):
                items.append({'name': directory.name, 'error': '文件无法读取'})
            if len(items) >= 200:
                break
        errors, summaries = [], {}
        for section in ('mcp', 'hooks'):
            try:
                path = config_path(root, {'section': section})
                raw, _ = read(path)
                part = json.loads(section_text(raw, section))
                summaries[section] = {'count': len(part)} if section=='mcp' else {
                    'disabled':part.get('disableAllHooks') is True,'count':len(part.get('hooks',{}))}
            except (OSError, ValueError):
                errors.append(section + ' 配置格式或读取错误')
        return {'skills': items, 'errors': errors, 'root': str(root), **summaries}
    path = config_path(root, request)
    if mode == 'read':
        raw, version = read(path, LIMIT if request['section']=='skill' else FILE_LIMIT)
        return {'text': section_text(raw, request['section']), 'version': version,
                'path': str(path), 'exists': version != 'missing'}
    if mode != 'save':
        raise ValueError('未知管理操作')
    text = request.get('text')
    if not isinstance(text, str) or len(text.encode()) > LIMIT:
        raise ValueError('内容超过256 KiB')
    path.parent.mkdir(parents=True, exist_ok=True)
    with contextlib.ExitStack() as stack:
        fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        stack.callback(os.close, fd)
        fcntl.flock(fd, fcntl.LOCK_EX)
        raw, version = read(path)
        if request.get('version') != version:
            raise ValueError('配置已在其他地方修改，请复制草稿后重新读取')
        section = request['section']
        if section == 'skill':
            if not text.strip():
                raise ValueError('技能内容不能为空')
            encoded = text.encode()
        else:
            value, part = json.loads(raw or b'{}'), json.loads(text)
            if not isinstance(value, dict) or not isinstance(part, dict):
                raise ValueError('请填写JSON对象')
            if section == 'context':
                models=value.setdefault('modelSettings', {})
                if not isinstance(models,dict):raise ValueError('modelSettings 必须是JSON对象')
                for model,window in part.items():
                    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_./:@\[\]-]{0,199}',model) or model in ('opus','sonnet','haiku','fable','best','default','opusplan'):
                        raise ValueError('请使用完整模型 ID，例如 claude-opus-5-5')
                    if window!='auto' and (type(window) is not int or window<100000 or window>20000000):
                        raise ValueError('窗口须为自动或 100K–20M 的整数 Token 数量')
                    row=models.setdefault(model,{})
                    if not isinstance(row,dict):raise ValueError('该模型的配置不是JSON对象')
                    row['autoCompactWindow']=window
            elif section == 'mcp':
                for name, item in part.items():
                    if not isinstance(item, dict) or not isinstance(item.get('command') or item.get('url'), str):
                        raise ValueError('每个MCP配置需要command或url')
                value['mcpServers'] = part
            else:
                if set(part) - {'hooks', 'disableAllHooks'}:
                    raise ValueError('此处只编辑hooks和disableAllHooks')
                if 'hooks' in part and not isinstance(part['hooks'], dict):
                    raise ValueError('hooks必须是对象')
                for event, rules in part.get('hooks', {}).items():
                    if not isinstance(rules, list):
                        raise ValueError('每个Hooks事件需要一个规则数组')
                    for rule in rules:
                        if not isinstance(rule, dict) or not isinstance(rule.get('hooks'), list):
                            raise ValueError('每条规则需要hooks数组')
                        for hook in rule['hooks']:
                            if not isinstance(hook, dict) or hook.get('type') not in ('command', 'prompt', 'agent', 'http'):
                                raise ValueError('Hook类型须为command、prompt、agent或http')
                            field = 'command' if hook['type']=='command' else 'url' if hook['type']=='http' else 'prompt'
                            if not isinstance(hook.get(field), str) or not hook[field].strip():
                                raise ValueError('Hook缺少有效的'+field)
                if 'disableAllHooks' in part and type(part['disableAllHooks']) is not bool:
                    raise ValueError('disableAllHooks必须为布尔值')
                for key in ('hooks', 'disableAllHooks'):
                    if key in part:
                        value[key] = part[key]
                    else:
                        value.pop(key, None)
            encoded = (json.dumps(value, ensure_ascii=False, indent=2) + '\n').encode()
        if len(encoded) > (LIMIT if section=='skill' else FILE_LIMIT):
            raise ValueError('保存后的配置文件过大，请在服务器上编辑')
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, prefix='.cli-edit-') as out:
            temporary = Path(out.name)
            out.write(encoded)
        try:
            if read(path)[1] != version:
                raise ValueError('配置已更改，请重新读取')
            if path.exists():
                temporary.chmod(path.stat().st_mode & 0o777)
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)
        return {'ok': True}


if __name__ == '__main__':
    try:
        print(json.dumps(manage(Path(sys.argv[1]), json.load(sys.stdin)), ensure_ascii=False))
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
