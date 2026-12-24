"""Bounded, read-only project browsing through the authorized execution target."""
import base64
import gzip
import json
import os
from pathlib import Path
from pathlib import PureWindowsPath
import shlex
import subprocess
import stat
import time
from collections import deque
from datetime import datetime, timezone

CHUNK_SIZE = 128 * 1024
TEXT_LIMIT = 256 * 1024
IMAGE_LIMIT = 4 * 1024 * 1024
PDF_LIMIT = 8 * 1024 * 1024
DOWNLOAD_LIMIT = 20 * 1024 * 1024


def _media_type(sample):
    if sample.startswith(b'\x89PNG\r\n\x1a\n'): return 'image', 'image/png'
    if sample.startswith(b'\xff\xd8\xff'): return 'image', 'image/jpeg'
    if sample.startswith((b'GIF87a', b'GIF89a')): return 'image', 'image/gif'
    if sample.startswith(b'RIFF') and sample[8:12] == b'WEBP': return 'image', 'image/webp'
    if sample.startswith(b'BM') and len(sample)>=26 and int.from_bytes(sample[14:18],'little') in (12,40,52,56,64,108,124): return 'image', 'image/bmp'
    if sample.startswith(b'\x00\x00\x01\x00'): return 'image', 'image/x-icon'
    if sample.lstrip(b' \r\n\t').startswith(b'%PDF-'): return 'pdf', 'application/pdf'
    if sample.startswith((b'\xff\xfe', b'\xfe\xff')): return 'text', 'text/plain'
    if b'\0' in sample or any(c < 9 or 13 < c < 32 for c in sample): return 'binary', 'application/octet-stream'
    return 'text', 'text/plain'


def _preview_file(path, relative, body):
    offset = body.get('offset', 0)
    version = body.get('version')
    download=body.get('format')=='download-v1'
    if type(offset) is not int or offset < 0 or offset > (DOWNLOAD_LIMIT if download else PDF_LIMIT) or (version is not None and (not isinstance(version, str) or len(version) > 100)):
        raise ValueError('文件读取位置无效')
    with path.open('rb') as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode):
            raise ValueError('此文件类型不能预览')
        current = f'{info.st_size}:{info.st_mtime_ns}'
        if version is not None and version != current:
            raise ValueError('文件已更新，请刷新后重试')
        kind, media = _media_type(stream.read(512))
        limit = DOWNLOAD_LIMIT if download else IMAGE_LIMIT if kind == 'image' else PDF_LIMIT if kind == 'pdf' else TEXT_LIMIT
        result = {'kind':'file','type':kind,'mediaType':media,'path':relative,'name':path.name,'size':info.st_size,
                  'modified':datetime.fromtimestamp(info.st_mtime,timezone.utc).isoformat(),'version':current,
                  'previewSize':min(info.st_size,limit),'truncated':info.st_size>limit}
        if download and info.st_size>limit:
            result.update(type='unsupported',reason='文件超过20 MiB保存限制')
            return result
        if not download and (kind == 'binary' or (kind in ('image','pdf') and info.st_size > limit)):
            result.update(type='unsupported',reason='此格式暂不支持预览' if kind=='binary' else f'文件超过{limit//1048576} MiB预览限制')
            return result
        if offset > result['previewSize']:
            raise ValueError('文件读取位置无效')
        stream.seek(offset)
        data = stream.read(min(CHUNK_SIZE,result['previewSize']-offset))
        after = os.fstat(stream.fileno())
        if current != f'{after.st_size}:{after.st_mtime_ns}':
            raise ValueError('文件已更新，请刷新后重试')
        result.update(content=base64.b64encode(data).decode('ascii'),offset=offset,
                      nextOffset=offset+len(data) if offset+len(data)<result['previewSize'] else None)
        return result

WINDOWS_READ = r'''
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$env:PSModulePath="$env:SystemRoot\System32\WindowsPowerShell\v1.0\Modules"
[Console]::InputEncoding=New-Object Text.UTF8Encoding $false
[Console]::OutputEncoding=New-Object Text.UTF8Encoding $false
try {
 $q=if($null -ne $SafeCodeRequest){$SafeCodeRequest}else{[Console]::In.ReadLine() | ConvertFrom-Json}
 $root=[IO.Path]::GetFullPath([string]$q.root)
 if($root.Length -gt [IO.Path]::GetPathRoot($root).Length){$root=$root.TrimEnd('\')}
 $prefix=$root.TrimEnd('\')+'\'
 $path=[IO.Path]::GetFullPath((Join-Path $root ([string]$q.path)))
 if(-not ($path.Equals($root,[StringComparison]::OrdinalIgnoreCase) -or $path.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase))){throw '文件位于项目目录之外'}
 $item=Get-Item -LiteralPath $path -Force
 $probe=$item
 while($probe -and $probe.FullName.Length -ge $root.Length){
  if($probe.Attributes -band [IO.FileAttributes]::ReparsePoint){throw '链接路径不在此处预览'}
  $probe=if($probe.PSIsContainer){$probe.Parent}else{$probe.Directory}
 }
 if($q.action -eq 'diff'){
  $git=Get-Command git.exe -ErrorAction Stop
  $lines=& $git.Source -C $root diff --no-ext-diff --no-textconv --no-color -- . 2>$null | Select-Object -First 3000
  if($LASTEXITCODE -ne 0){throw '无法读取 Git 改动，请确认目录是 Git 仓库'}
  @{text=($lines -join "`n");kind='diff';path='工作区改动';truncated=($lines.Count -ge 3000)} | ConvertTo-Json -Compress
 } elseif($item.PSIsContainer){
  $items=@(Get-ChildItem -LiteralPath $path -Force | Where-Object {($q.showHidden -ne $false -or -not $_.Name.StartsWith('.')) -and (-not $q.filter -or $_.Name.IndexOf([string]$q.filter,[StringComparison]::OrdinalIgnoreCase) -ge 0)} | Select-Object -First 1001)
  $entries=@($items | Sort-Object @{Expression='PSIsContainer';Descending=$true},Name | Select-Object -First 300 | ForEach-Object{
   @{name=$_.Name;path=$_.FullName.Substring($root.Length).TrimStart('\');directory=$_.PSIsContainer;linked=[bool]($_.Attributes -band [IO.FileAttributes]::ReparsePoint);size=$(if($_.PSIsContainer){$null}else{$_.Length});modified=$_.LastWriteTimeUtc.ToString('o')}
  })
  @{entries=$entries;path=[string]$q.path;kind='directory';truncated=($items.Count -gt 300)} | ConvertTo-Json -Depth 5 -Compress
 } elseif($q.format -in @('preview-v1','download-v1')){
  $version=[string]$item.Length+':'+[string]$item.LastWriteTimeUtc.Ticks
  if($q.version -and $q.version -ne $version){throw '文件已更新，请刷新后重试'}
  $stream=[IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
  try{
   $sample=New-Object byte[] 512;$n=$stream.Read($sample,0,512);$signature=[BitConverter]::ToString($sample,0,$n);$ascii=[Text.Encoding]::ASCII.GetString($sample,0,$n)
   $type='text';$mime='text/plain';$limit=262144
   if($signature.StartsWith('89-50-4E-47-0D-0A-1A-0A')){$type='image';$mime='image/png'}
   elseif($signature.StartsWith('FF-D8-FF')){$type='image';$mime='image/jpeg'}
   elseif($ascii.StartsWith('GIF87a') -or $ascii.StartsWith('GIF89a')){$type='image';$mime='image/gif'}
   elseif($ascii.StartsWith('RIFF') -and $n -ge 12 -and $ascii.Substring(8,4) -eq 'WEBP'){$type='image';$mime='image/webp'}
   elseif($ascii.StartsWith('BM') -and $n -ge 26 -and [BitConverter]::ToInt32($sample,14) -in @(12,40,52,56,64,108,124)){$type='image';$mime='image/bmp'}
   elseif($signature.StartsWith('00-00-01-00')){$type='image';$mime='image/x-icon'}
   elseif($ascii.TrimStart().StartsWith('%PDF-')){$type='pdf';$mime='application/pdf'}
   elseif(-not ($signature.StartsWith('FF-FE') -or $signature.StartsWith('FE-FF'))){for($i=0;$i -lt $n;$i++){if($sample[$i] -lt 9 -or ($sample[$i] -gt 13 -and $sample[$i] -lt 32)){$type='binary';break}}}
   if($type -eq 'image'){$limit=4194304}elseif($type -eq 'pdf'){$limit=8388608}
   $download=$q.format -eq 'download-v1';if($download){$limit=20971520;if($type -eq 'binary'){$mime='application/octet-stream'}}
   $result=@{kind='file';type=$type;mediaType=$mime;path=[string]$q.path;name=$item.Name;size=$item.Length;modified=$item.LastWriteTimeUtc.ToString('o');version=$version;previewSize=[Math]::Min($item.Length,$limit);truncated=($item.Length -gt $limit)}
   if(($download -and $item.Length -gt $limit) -or (-not $download -and ($type -eq 'binary' -or ($type -in @('image','pdf') -and $item.Length -gt $limit)))){$result.type='unsupported';$result.reason=$(if($download){'文件超过20 MiB保存限制'}elseif($type -eq 'binary'){'此格式暂不支持预览'}else{'文件超过'+[string]($limit/1048576)+' MiB预览限制'})}
   else{
    $offset=[long]$q.offset;if($offset -lt 0 -or $offset -gt $result.previewSize){throw '文件读取位置无效'}
    $null=$stream.Seek($offset,[IO.SeekOrigin]::Begin);$take=[int][Math]::Min(131072,$result.previewSize-$offset);$buffer=New-Object byte[] $take;$read=0
    while($read -lt $take){$got=$stream.Read($buffer,$read,$take-$read);if($got -eq 0){break};$read+=$got}
    $item.Refresh();if($version -ne ([string]$item.Length+':'+[string]$item.LastWriteTimeUtc.Ticks)){throw '文件已更新，请刷新后重试'}
    $result.content=[Convert]::ToBase64String($buffer,0,$read);$result.offset=$offset;$result.nextOffset=$(if($offset+$read -lt $result.previewSize){$offset+$read}else{$null})
   }
   $result | ConvertTo-Json -Depth 5 -Compress
  }finally{$stream.Dispose()}
 } else {
  if($item.Length -gt 262144){throw '文件超过256 KiB预览限制'}
  $text=[IO.File]::ReadAllText($path)
  if($text.Contains([string][char]0)){throw '二进制文件不能作为文本预览'}
  @{text=$text;path=[string]$q.path;kind='file'} | ConvertTo-Json -Compress
 }
}catch{@{error=$_.Exception.Message}|ConvertTo-Json -Compress}
'''

WINDOWS_VALIDATE = r'''
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$env:PSModulePath="$env:SystemRoot\System32\WindowsPowerShell\v1.0\Modules"
[Console]::InputEncoding=New-Object Text.UTF8Encoding $false
[Console]::OutputEncoding=New-Object Text.UTF8Encoding $false
try {
 $q=if($null -ne $SafeCodeRequest){$SafeCodeRequest}else{[Console]::In.ReadLine() | ConvertFrom-Json}
 $path=[IO.Path]::GetFullPath([string]$q.path)
 $item=Get-Item -LiteralPath $path -Force
 if(-not $item.PSIsContainer){throw '请选择文件夹，不能选择文件'}
 $probe=$item
 while($probe){
  if($probe.Attributes -band [IO.FileAttributes]::ReparsePoint){throw '当前项目目录不支持符号链接或目录联接'}
  $probe=$probe.Parent
 }
 $items=[IO.Directory]::EnumerateFileSystemEntries($item.FullName).GetEnumerator()
 try{$null=$items.MoveNext()}finally{if($items -is [IDisposable]){$items.Dispose()}}
 @{path=$item.FullName;kind='directory'} | ConvertTo-Json -Compress
}catch{@{error=$_.Exception.Message}|ConvertTo-Json -Compress}
'''


def windows_command(script, body):
    # Windows OpenSSH may invoke cmd.exe, whose command-line limit is only 8191 characters.
    # Keep the bootstrap fixed-size; both the trusted script and user data travel over stdin.
    bootstrap=("[Console]::InputEncoding=[Text.UTF8Encoding]::new($false);"
               "$packet=[Console]::In.ReadLine()|ConvertFrom-Json;$SafeCodeRequest=$packet.request;"
               "$z=[IO.Compression.GZipStream]::new([IO.MemoryStream]::new([Convert]::FromBase64String($packet.script)),"
               "[IO.Compression.CompressionMode]::Decompress);try{& ([ScriptBlock]::Create("
               "[IO.StreamReader]::new($z,[Text.Encoding]::UTF8).ReadToEnd()))}finally{$z.Dispose()}")
    command='powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand '+base64.b64encode(bootstrap.encode('utf-16-le')).decode()
    packet={'script':base64.b64encode(gzip.compress(script.encode(),mtime=0)).decode(),'request':body}
    return command,(json.dumps(packet,separators=(',',':'))+'\n').encode()


def windows_request(device, script, body):
    from host_control_mcp import exchange_ssh,ToolError
    command,payload=windows_command(script,body)
    ssh=shlex.split(device['command'])
    try:
        result=exchange_ssh(['/usr/bin/ssh','-T','-o','BatchMode=yes',*ssh[1:],command],payload,timeout=18)
    except (OSError,ValueError,subprocess.SubprocessError,ToolError):
        raise ValueError('本机文件连接暂不可用，请恢复设备连接') from None
    if result.get('error'):
        raise ValueError(result['error'])
    return result


def directories(device, body, home):
    target,action=body.get('target'),body.get('action','list')
    value=body.get('path','')
    if target not in ('local','server') or action not in ('list','validate','mkdir') or not isinstance(value,str) or len(value)>4096 or any(ord(c)<32 for c in value):
        raise ValueError('目录请求无效')
    if target=='local':
        if action!='validate' or device['platform']!='windows' or not value or not PureWindowsPath(value).is_absolute():
            raise ValueError('请选择有效的本机绝对目录')
        return windows_request(device,WINDOWS_VALIDATE,{'path':value})
    home=Path(home).resolve()
    raw=Path(value).expanduser() if value else home
    if not raw.is_absolute():
        raise ValueError('请填写服务器绝对目录')
    try:
        path=raw.resolve(strict=True)
        if not path.is_dir():
            raise ValueError('请选择文件夹，不能选择文件')
        if action=='validate':
            # A usable project must be readable by the gateway/CloudCLI account.
            with os.scandir(path) as entries:
                next(entries,None)
            return {'kind':'directory','path':str(path)}
        if action=='mkdir':
            name=body.get('name')
            if not isinstance(name,str) or not name.strip() or len(name.strip())>128 or name.strip() in ('.','..') or any(c in name for c in '/\\') or any(ord(c)<32 for c in name):
                raise ValueError('文件夹名称无效，不能包含路径分隔符')
            path=path/name.strip()
            path.mkdir(mode=0o755)
        entries=[]
        hidden=body.get('showHidden') is True
        with os.scandir(path) as scan:
            for item in scan:
                if not hidden and item.name.startswith('.'):
                    continue
                try:
                    if item.is_dir():
                        entries.append({'name':item.name,'path':str(path/item.name),'linked':item.is_symlink()})
                except OSError:
                    continue
                if len(entries)>=1000:
                    break
        entries.sort(key=lambda item:item['name'].casefold())
        return {'kind':'directory','path':str(path),'parent':str(path.parent) if path.parent!=path else None,
                'home':str(home),'entries':entries[:300],'truncated':len(entries)>300}
    except FileNotFoundError:
        raise ValueError('目录不存在，请检查路径或返回上级目录') from None
    except FileExistsError:
        raise ValueError('同名文件或文件夹已存在') from None
    except PermissionError:
        raise ValueError('没有权限访问此目录，请选择有权限的文件夹') from None
    except NotADirectoryError:
        raise ValueError('路径中包含文件，请选择有效的文件夹') from None
    except OSError:
        raise ValueError('无法访问此目录，请检查路径及文件系统状态') from None


def _read_files(device, thread, body):
    root = thread['workspace']
    if not root:
        raise ValueError('这个会话尚未选择项目目录')
    relative = body.get('path','')
    action = body.get('action','list')
    if not isinstance(relative,str) or len(relative)>4096 or '\x00' in relative or action not in ('list','read','diff','stat','search'):
        raise ValueError('无效的文件预览请求')
    if PureWindowsPath(relative).drive or relative.startswith(('/', '\\')) or '..' in relative.replace('\\','/').split('/'):
        raise ValueError('文件位于项目目录之外')
    filter_text=body.get('filter','')
    if not isinstance(filter_text,str) or len(filter_text)>128:
        raise ValueError('文件筛选条件无效')
    if body.get('format') in ('preview-v1','download-v1'):
        offset=body.get('offset',0)
        version=body.get('version')
        if type(offset) is not int or offset<0 or offset>(DOWNLOAD_LIMIT if body.get('format')=='download-v1' else PDF_LIMIT) or (version is not None and (not isinstance(version,str) or len(version)>100)):
            raise ValueError('文件读取位置无效')
    if thread['target']=='local':
        if device['platform']!='windows':
            raise ValueError('当前版本的文件预览仅支持 Windows 本机或云端目录')
        return windows_request(device,WINDOWS_READ,{'root':root,'path':relative,'action':action,'format':body.get('format'),
                               'offset':body.get('offset',0),'version':body.get('version'),'filter':filter_text,'showHidden':body.get('showHidden',True)})
    base = Path(root).resolve(strict=True)
    probe=base
    for part in Path(relative).parts:
        probe=probe/part
        if probe.is_symlink():
            raise ValueError('链接路径不在此处预览')
    path = (base/relative).resolve(strict=True)
    if not path.is_relative_to(base):
        raise ValueError('文件位于项目目录之外')
    if action=='stat':
        info=path.stat()
        return {'kind':'file','path':relative,'size':info.st_size,'version':f'{info.st_size}:{info.st_mtime_ns}'}
    if action=='search':
        query=body.get('query','').strip()
        if not query or len(query)>128:raise ValueError('请输入1至128字的文件名')
        pending=deque([path]);entries=[];truncated=False;deadline=time.monotonic()+2.5;visited=0
        while pending and len(entries)<100:
            current=pending.popleft();visited+=1
            if time.monotonic()>deadline or visited>4096:truncated=True;break
            try:
                with os.scandir(current) as scan:
                    for item in scan:
                        if time.monotonic()>deadline or len(entries)>=100:truncated=True;break
                        if item.is_symlink():continue
                        if item.is_dir(follow_symlinks=False):
                            if len(pending)<4096:pending.append(Path(item.path))
                            else:truncated=True
                        elif item.is_file(follow_symlinks=False) and query.casefold() in item.name.casefold():
                            entries.append({'name':item.name,'path':str(Path(item.path).relative_to(base))})
            except OSError:truncated=True
        return {'kind':'search','entries':entries,'truncated':truncated or bool(pending)}
    if action=='diff':
        result = subprocess.run(['git','-C',str(base),'diff','--no-ext-diff','--no-textconv','--no-color','--','.'],
                                capture_output=True,timeout=12)
        if result.returncode:
            raise ValueError('无法读取 Git 改动，请确认目录是 Git 仓库')
        return {'kind':'diff','path':'工作区改动','text':result.stdout[:262144].decode(errors='replace'),
                'truncated':len(result.stdout)>262144}
    if path.is_dir():
        entries=[]
        with os.scandir(path) as scan:
            for item in scan:
                if (body.get('showHidden') is False and item.name.startswith('.')) or filter_text.casefold() not in item.name.casefold():continue
                try:
                    info=item.stat(follow_symlinks=False)
                    entries.append({'name':item.name,'path':str(Path(item.path).relative_to(base)),
                                    'directory':item.is_dir(),'linked':item.is_symlink(),'size':info.st_size if not item.is_dir() else None,
                                    'modified':datetime.fromtimestamp(info.st_mtime,timezone.utc).isoformat()})
                except OSError:continue
                if len(entries)>1000:break
        entries.sort(key=lambda item:(not item['directory'],item['name'].casefold()))
        return {'kind':'directory','entries':entries[:300],'path':relative,'truncated':len(entries)>300}
    if not path.is_file():
        raise ValueError('此文件类型不能预览')
    if body.get('format') in ('preview-v1','download-v1'):
        return _preview_file(path,relative,body)
    if path.stat().st_size>262144:
        raise ValueError('文件超过256 KiB预览限制')
    data = path.read_bytes()
    if b'\0' in data:
        raise ValueError('二进制文件不能作为文本预览')
    return {'kind':'file','text':data.decode('utf-8',errors='replace'),'path':relative}


def read_files(device, thread, body):
    try:
        return _read_files(device, thread, body)
    except FileNotFoundError:
        raise ValueError('文件或目录不存在，请刷新后重试') from None
    except PermissionError:
        raise ValueError('没有权限读取此文件或目录') from None
    except NotADirectoryError:
        raise ValueError('目录已变更，请返回上级目录刷新') from None
