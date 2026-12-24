"""Bounded Git-visible file checkpoints outside the project; restore compares every file first."""
import difflib
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import uuid

MAX_FILE=1024*1024
MAX_BYTES=8*1024*1024
MAX_FILES=64

WINDOWS_CHECKPOINT = r'''
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
function Hash([byte[]]$bytes){$h=[Security.Cryptography.SHA256]::Create();try{([BitConverter]::ToString($h.ComputeHash($bytes))).Replace('-','').ToLowerInvariant()}finally{$h.Dispose()}}
function NoLink([string]$path){$p=$path;while($p){if(Test-Path -LiteralPath $p){$i=Get-Item -LiteralPath $p -Force;if($i.Attributes -band [IO.FileAttributes]::ReparsePoint){throw '检查点不处理链接路径'}};$next=[IO.Path]::GetDirectoryName($p);if($next -eq $p){break};$p=$next}}
function Quote([string]$s){$v=[regex]::Replace($s,'(\\*)"',{param($m)$m.Groups[1].Value+$m.Groups[1].Value+'\"'});$v=[regex]::Replace($v,'(\\+)$','$1$1');'"'+$v+'"'}
function Git([string[]]$arguments){
 $psi=[Diagnostics.ProcessStartInfo]::new();$psi.FileName=$script:git;$psi.UseShellExecute=$false;$psi.CreateNoWindow=$true;$psi.RedirectStandardOutput=$true;$psi.RedirectStandardError=$true
 $psi.Arguments=((@('-C',$script:root)+$arguments)|ForEach-Object{Quote $_}) -join ' '
 $p=[Diagnostics.Process]::new();$p.StartInfo=$psi;$null=$p.Start();$memory=[IO.MemoryStream]::new();$read=$p.StandardOutput.BaseStream.CopyToAsync($memory);$errorRead=$p.StandardError.ReadToEndAsync()
 try{if(-not $p.WaitForExit(12000)){$p.Kill();throw 'Git检查点操作超时'};$null=$read.GetAwaiter().GetResult();$errorRead.GetAwaiter().GetResult()|Out-Null;if($p.ExitCode -notin @(0,1)){throw '无法读取项目Git状态'};,$memory.ToArray()}finally{$memory.Dispose();$p.Dispose()}
}
function GitText([string[]]$arguments){[Text.Encoding]::UTF8.GetString((Git $arguments))}
function Names([string[]]$arguments){,@( (GitText $arguments).Split([char]0)|Where-Object{$_} )}
function FilePath([string]$relative){if(-not $relative -or $relative.Length -gt 4096 -or $relative -match '[\x00-\x1f]' -or [IO.Path]::IsPathRooted($relative)){throw '检查点文件路径无效'};$p=[IO.Path]::GetFullPath((Join-Path $script:root $relative));if(-not $p.StartsWith($script:root.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)){throw '文件位于项目之外'};NoLink $p;$p}
function Bytes([string]$p){if(-not (Test-Path -LiteralPath $p)){return $null};$i=Get-Item -LiteralPath $p -Force;if($i.PSIsContainer -or $i.Length -gt 1048576){throw '文件类型或大小超出检查点限制'};,[IO.File]::ReadAllBytes($p)}
function Fingerprint([string]$p){$b=Bytes $p;if($null -eq $b){return $null};Hash $b}
function PrivateDirectory([string]$path){$null=[IO.Directory]::CreateDirectory($path);$acl=Get-Acl -LiteralPath $path;$acl.SetAccessRuleProtection($true,$false);$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User;$rule=[Security.AccessControl.FileSystemAccessRule]::new($sid,[Security.AccessControl.FileSystemRights]::FullControl,([Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [Security.AccessControl.InheritanceFlags]::ObjectInherit),[Security.AccessControl.PropagationFlags]::None,[Security.AccessControl.AccessControlType]::Allow);$acl.AddAccessRule($rule);Set-Acl -LiteralPath $path -AclObject $acl}
function Info($m,[string]$manifest){@{state=[string]$m.state;count=@($m.files).Count;files=@($m.files|ForEach-Object{@{path=$_.path;beforeSize=$_.beforeSize;afterSize=$_.afterSize;created=($null -eq $_.before);deleted=($null -eq $_.after)}});fingerprint=Hash ([IO.File]::ReadAllBytes($manifest));skipped=[int]$m.skipped;head=$m.head;reason=[string]$m.reason}}
try{
 $q=$SafeCodeRequest;$script:root=[IO.Path]::GetFullPath([string]$q.root).TrimEnd('\');NoLink $root
 if(-not [IO.Directory]::Exists($root)){throw '项目目录不存在'}
 if([string]$q.run -notmatch '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'){throw '检查点标识无效'}
 $storage=[IO.Path]::GetFullPath([string]$q.storage);if($storage.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)-or $storage.Equals($root,[StringComparison]::OrdinalIgnoreCase)){throw '检查点必须保存在项目外'};NoLink $storage
 $group=Join-Path $storage (Hash ([Text.Encoding]::UTF8.GetBytes($root.ToLowerInvariant())));$dir=Join-Path $group ([string]$q.run);$manifest=Join-Path $dir 'checkpoint.json';NoLink $dir
 $script:git=(Get-Command git.exe -ErrorAction Stop).Source
 if($q.action -in @('storage','cleanup')){
  $count=0;$bytes=0L;$removed=0
  foreach($old in @(Get-ChildItem -LiteralPath $group -Directory -ErrorAction SilentlyContinue)){
   if($old.Name -notmatch '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'){continue};$oldManifest=Join-Path $old.FullName 'checkpoint.json';if(-not(Test-Path -LiteralPath $oldManifest)){continue}
   try{
    NoLink $old.FullName;$record=Get-Content -LiteralPath $oldManifest -Raw -Encoding UTF8|ConvertFrom-Json;if($record.magic -ne 'safe-code-checkpoint-v1' -or $record.root -ne $root){continue}
    $entries=@(Get-ChildItem -LiteralPath $old.FullName -Force -Recurse);$owned=@($entries|Where-Object{-not $_.PSIsContainer});$safe=$true;foreach($file in $entries){NoLink $file.FullName;$relative=$file.FullName.Substring($old.FullName.Length+1);if(($file.PSIsContainer -and $relative -notin @('before','after')) -or (-not $file.PSIsContainer -and $relative -notmatch '^(checkpoint\.json|empty|(before|after)\\[a-f0-9]{64})$')){$safe=$false;break}}
    if(-not $safe){continue};$count++;$bytes+=($owned|Measure-Object Length -Sum).Sum
    if($q.action -eq 'cleanup'){foreach($file in $owned){[IO.File]::Delete($file.FullName)};foreach($folder in @('before','after')){$part=Join-Path $old.FullName $folder;if([IO.Directory]::Exists($part)){[IO.Directory]::Delete($part,$false)}};[IO.Directory]::Delete($old.FullName,$false);$removed++}
   }catch{continue}
  }
  @{count=$count;bytes=$bytes;removed=$removed}|ConvertTo-Json -Compress;exit
 }
 if($q.action -eq 'capture'){
  if(Test-Path -LiteralPath $manifest){$m=Get-Content -LiteralPath $manifest -Raw -Encoding UTF8|ConvertFrom-Json;Info $m $manifest|ConvertTo-Json -Depth 8 -Compress;exit}
  $head=(GitText @('rev-parse','--verify','HEAD')).Trim();if($head -notmatch '^[a-f0-9]{40,64}$'){throw '当前目录未提供可用的Git提交'}
  $prefix=(GitText @('rev-parse','--show-prefix')).Trim();$dirty=Names @('diff','--name-only','--no-renames','--relative','-z','HEAD','--','.');$untracked=Names @('ls-files','--others','--exclude-standard','-z','--','.')
  if($untracked.Count -gt 20000 -or $dirty.Count -gt 1000){throw '项目变化较多，本轮未创建文件检查点'}
  $existing=@(Get-ChildItem -LiteralPath $group -Directory -ErrorAction SilentlyContinue);$usage=0L;foreach($old in $existing){$usage+=(@(Get-ChildItem -LiteralPath $old.FullName -File -Recurse -ErrorAction SilentlyContinue)|Measure-Object Length -Sum).Sum};if($usage -gt 268435456){throw '该项目检查点已达到256 MiB，请先清理历史检查点'}
  PrivateDirectory $dir;$null=[IO.Directory]::CreateDirectory((Join-Path $dir 'before'));$null=[IO.Directory]::CreateDirectory((Join-Path $dir 'after'))
  $before=@{};$total=0L;$skipped=0
  foreach($name in @($dirty+$untracked|Select-Object -Unique)){
   if($before.Count -ge 64){$skipped++;continue}
   try{$p=FilePath $name;$b=Bytes $p;if($null -ne $b -and $total+$b.Length -gt 8388608){$skipped++;continue};$key=Hash ([Text.Encoding]::UTF8.GetBytes($name));if($null -ne $b){[IO.File]::WriteAllBytes((Join-Path $dir ('before\'+$key)), $b);$total+=$b.Length};$before[$name]=@{key=$(if($null -eq $b){$null}else{$key});hash=$(if($null -eq $b){$null}else{Hash $b})}}
   catch{$skipped++}
  }
  $m=@{magic='safe-code-checkpoint-v1';root=$root;head=$head;prefix=$prefix;state='captured';before=$before;untracked=@($untracked);files=@();skipped=$skipped;created=[DateTimeOffset]::UtcNow.ToUnixTimeSeconds()}
  [IO.File]::WriteAllText($manifest,($m|ConvertTo-Json -Depth 8 -Compress),[Text.UTF8Encoding]::new($false));Info $m $manifest|ConvertTo-Json -Depth 8 -Compress;exit
 }
 if(-not(Test-Path -LiteralPath $manifest)){throw '检查点不存在或已清理'}
 $m=Get-Content -LiteralPath $manifest -Raw -Encoding UTF8|ConvertFrom-Json
 if($m.magic -ne 'safe-code-checkpoint-v1' -or -not $m.root.Equals($root,[StringComparison]::OrdinalIgnoreCase)){throw '检查点不属于此项目'}
 foreach($f in @($m.files)){foreach($key in @($f.before,$f.after)){if($key -and $key -notmatch '^[a-f0-9]{64}$'){throw '检查点文件记录无效'}}}
 if($q.action -eq 'finish'){
  if($m.state -ne 'captured'){Info $m $manifest|ConvertTo-Json -Depth 8 -Compress;exit}
  $head=(GitText @('rev-parse','--verify','HEAD')).Trim();if($head -ne $m.head){$m.state='unavailable';$m|Add-Member reason '执行期间Git提交发生变化，未提供文件回退' -Force}
  else{
   $dirty=Names @('diff','--name-only','--no-renames','--relative','-z','HEAD','--','.');$untracked=Names @('ls-files','--others','--exclude-standard','-z','--','.');$names=@($dirty+$untracked+@($m.before.PSObject.Properties.Name)|Select-Object -Unique);$files=@();$total=0L;$pathBytes=0
   foreach($name in $names){
    if($files.Count -ge 64 -or $pathBytes+$name.Length -gt 16000){$m.skipped++;continue}
    try{
     $p=FilePath $name;$after=Bytes $p;$property=$m.before.PSObject.Properties[$name];$before=$null;$beforeKey=$null
     if($property){$beforeKey=$property.Value.key;if($beforeKey){$before=[IO.File]::ReadAllBytes((Join-Path $dir ('before\'+$beforeKey)))}}
     elseif($name -in @($m.untracked)){$m.skipped++;continue}
     elseif($name -notin $untracked){$blob=([string]$m.prefix)+$name;$entry=(GitText @('ls-tree','HEAD','--',$blob));if($entry -notmatch '^100(?:644|755) '){$m.skipped++;continue};$size=(GitText @('cat-file','-s',('HEAD:'+$blob))).Trim();if([long]$size -gt 1048576){$m.skipped++;continue};$before=Git @('show',('HEAD:'+$blob))}
     $beforeHash=if($null -eq $before){$null}else{Hash $before};$afterHash=if($null -eq $after){$null}else{Hash $after};if($beforeHash -eq $afterHash){continue}
     if($total+$(if($before){$before.Length}else{0})+$(if($after){$after.Length}else{0}) -gt 8388608){$m.skipped++;continue}
     $key=Hash ([Text.Encoding]::UTF8.GetBytes($name));if($null -ne $before){[IO.File]::WriteAllBytes((Join-Path $dir ('before\'+$key)),$before)};if($null -ne $after){[IO.File]::WriteAllBytes((Join-Path $dir ('after\'+$key)),$after)}
     $files+=@{path=$name;before=$(if($null -eq $before){$null}else{$key});after=$(if($null -eq $after){$null}else{$key});beforeHash=$beforeHash;afterHash=$afterHash;beforeSize=$(if($before){$before.Length}else{0});afterSize=$(if($after){$after.Length}else{0})};$pathBytes+=$name.Length;$total+=$(if($before){$before.Length}else{0})+$(if($after){$after.Length}else{0})
    }catch{$m.skipped++}
   }
   $m.files=@($files);$m.state=if($files.Count){'ready'}else{'empty'}
  }
  [IO.File]::WriteAllText($manifest,($m|ConvertTo-Json -Depth 8 -Compress),[Text.UTF8Encoding]::new($false));Info $m $manifest|ConvertTo-Json -Depth 8 -Compress;exit
 }
 if($q.action -eq 'diff'){
  $file=@($m.files|Where-Object{$_.path -eq [string]$q.path})|Select-Object -First 1;if(-not $file){throw '文件未包含在检查点中'}
  $empty=Join-Path $dir 'empty';if(-not(Test-Path -LiteralPath $empty)){[IO.File]::WriteAllBytes($empty,[byte[]]@())};$a=if($file.before){Join-Path $dir ('before\'+$file.before)}else{$empty};$b=if($file.after){Join-Path $dir ('after\'+$file.after)}else{$empty}
  $difference=GitText @('diff','--no-index','--no-ext-diff','--no-textconv','--',$a,$b);@{path=$file.path;text=$difference.Substring(0,[Math]::Min(100000,$difference.Length));truncated=($difference.Length -gt 100000)}|ConvertTo-Json -Compress;exit
 }
 if($q.action -eq 'restore'){
  if($m.state -eq 'restored'){Info $m $manifest|ConvertTo-Json -Depth 8 -Compress;exit}
  if($m.state -ne 'ready' -or (Hash ([IO.File]::ReadAllBytes($manifest))) -ne [string]$q.fingerprint){throw '检查点状态已变化，请刷新后重试'}
  if((GitText @('rev-parse','--verify','HEAD')).Trim() -ne $m.head){throw 'Git提交已变化，已拒绝覆盖当前文件'}
  foreach($f in $m.files){$p=FilePath $f.path;if((Fingerprint $p) -ne $f.afterHash){throw ('文件已被后续修改，未恢复任何文件：'+$f.path)};foreach($side in @('before','after')){$key=$f.$side;if($key -and (Fingerprint (Join-Path $dir ($side+'\'+$key))) -ne $f.($side+'Hash')){throw '检查点内容校验失败，未恢复任何文件'}}}
  $applied=@()
  try{foreach($f in $m.files){$p=FilePath $f.path;if((Fingerprint $p) -ne $f.afterHash){throw ('恢复前文件再次变化：'+$f.path)};$applied+=$f;if($f.before){$null=[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($p));[IO.File]::WriteAllBytes($p,[IO.File]::ReadAllBytes((Join-Path $dir ('before\'+$f.before))))}elseif(Test-Path -LiteralPath $p){[IO.File]::Delete($p)}}}
  catch{foreach($f in $applied){$p=FilePath $f.path;if($f.after){[IO.File]::WriteAllBytes($p,[IO.File]::ReadAllBytes((Join-Path $dir ('after\'+$f.after))))}elseif(Test-Path -LiteralPath $p){[IO.File]::Delete($p)}};throw}
  $m.state='restored';[IO.File]::WriteAllText($manifest,($m|ConvertTo-Json -Depth 8 -Compress),[Text.UTF8Encoding]::new($false));Info $m $manifest|ConvertTo-Json -Depth 8 -Compress;exit
 }
 if($q.action -eq 'status'){Info $m $manifest|ConvertTo-Json -Depth 8 -Compress;exit}
 throw '未知检查点操作'
}catch{@{state='unavailable';error=$_.Exception.Message;reason=$_.Exception.Message}|ConvertTo-Json -Compress}
'''


def _git(root, *args):
    result=subprocess.run(['git','-C',str(root),*args],capture_output=True,timeout=12)
    if result.returncode not in (0,1):
        raise ValueError('无法读取项目Git状态')
    return result.stdout


def _names(root,*args):
    return [v.decode('utf-8') for v in _git(root,*args).split(b'\0') if v]


def _path(root,relative):
    if not isinstance(relative,str) or not relative or len(relative)>4096 or any(ord(c)<32 for c in relative):
        raise ValueError('检查点文件路径无效')
    value=Path(relative)
    if value.is_absolute() or '..' in value.parts:
        raise ValueError('检查点文件位于项目之外')
    path=root
    for part in value.parts:
        path=path/part
        if path.is_symlink():
            raise ValueError('检查点不处理链接路径')
    return path


def _bytes(path):
    try:
        with path.open('rb') as stream:
            info=os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_size>MAX_FILE:
                raise ValueError('文件类型或大小超出检查点限制')
            return stream.read(MAX_FILE+1)
    except FileNotFoundError:
        return None


def _hash(value):
    return hashlib.sha256(value).hexdigest() if value is not None else None


def _write(path,value):
    path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    with path.open('wb') as stream:
        stream.write(value)
    path.chmod(0o600)


def _info(manifest,path):
    return {'state':manifest['state'],'count':len(manifest.get('files',[])),
            'files':[{k:v for k,v in f.items() if k in ('path','beforeSize','afterSize')}|{'created':f['before'] is None,'deleted':f['after'] is None} for f in manifest.get('files',[])],
            'fingerprint':_hash(path.read_bytes()),'skipped':manifest.get('skipped',0),'head':manifest['head'],'reason':manifest.get('reason','')}


def local_checkpoint(root, storage, run, action, fingerprint=None, relative=None):
    root=Path(root).resolve(strict=True);storage=Path(storage).resolve()
    run=str(uuid.UUID(run))
    if storage==root or storage.is_relative_to(root):
        raise ValueError('检查点必须保存在项目外')
    directory=storage/hashlib.sha256(str(root).encode()).hexdigest()/run
    if directory.is_symlink():
        raise ValueError('检查点目录不可使用链接')
    path=directory/'checkpoint.json'
    if action not in ('capture','finish','restore','diff','status','storage','cleanup'):
        raise ValueError('未知检查点操作')
    if action in ('storage','cleanup'):
        count=0;size=0;removed=0
        if directory.parent.exists():
            for old in directory.parent.iterdir():
                try:
                    uuid.UUID(old.name)
                    if old.is_symlink() or not old.is_dir():continue
                    record=json.loads((old/'checkpoint.json').read_bytes())
                    if record.get('magic')!='safe-code-checkpoint-v1' or record.get('root')!=str(root):continue
                    entries=list(old.rglob('*'));owned=[p for p in entries if p.is_file()]
                    if any(p.is_symlink() or p.is_dir() and p.relative_to(old).as_posix() not in ('before','after') or p.is_file() and not (p.relative_to(old).as_posix() in ('checkpoint.json','empty') or p.parent in (old/'before',old/'after') and len(p.name)==64 and all(c in '0123456789abcdef' for c in p.name)) for p in entries):continue
                    count+=1;size+=sum(p.stat().st_size for p in owned)
                    if action=='cleanup':
                        for p in owned:p.unlink()
                        for part in ('before','after'):
                            folder=old/part
                            if folder.is_dir():folder.rmdir()
                        old.rmdir();removed+=1
                except (ValueError,OSError,KeyError):continue
        return {'count':count,'bytes':size,'removed':removed}
    if action=='capture' and not path.exists():
        head=_git(root,'rev-parse','--verify','HEAD').decode().strip()
        if len(head) not in (40,64):
            raise ValueError('当前目录未提供可用的Git提交')
        dirty=_names(root,'diff','--name-only','--no-renames','--relative','-z','HEAD','--','.')
        untracked=_names(root,'ls-files','--others','--exclude-standard','-z','--','.')
        tracked=_names(root,'ls-files','-z','--','.')
        if len(dirty)>1000 or len(untracked)>20000 or len(tracked)>20000:
            raise ValueError('项目变化较多，本轮未创建文件检查点')
        modes={}
        for name in tracked:
            try:
                item=_path(root,name).stat()
                modes[name]=stat.S_IMODE(item.st_mode) if stat.S_ISREG(item.st_mode) else 'unsupported'
            except FileNotFoundError:modes[name]=None
            except (ValueError,OSError):modes[name]='unsupported'
        group=directory.parent
        if group.exists() and sum(p.stat().st_size for p in group.rglob('*') if p.is_file())>256*1024*1024:
            raise ValueError('该项目检查点已达到256 MiB，请先清理历史检查点')
        before={};total=0;skipped=0
        for name in dict.fromkeys(dirty+untracked):
            try:
                value=_bytes(_path(root,name))
                if len(before)>=MAX_FILES or total+len(value or b'')>MAX_BYTES:
                    skipped+=1;continue
                key=hashlib.sha256(name.encode()).hexdigest() if value is not None else None
                if value is not None:
                    _write(directory/'before'/key,value)
                total+=len(value or b'');before[name]={'key':key,'hash':_hash(value),'mode':stat.S_IMODE(_path(root,name).stat().st_mode) if value is not None else None}
            except (OSError,ValueError):
                skipped+=1
        manifest={'magic':'safe-code-checkpoint-v1','root':str(root),'head':head,
            'prefix':_git(root,'rev-parse','--show-prefix').decode().strip(),'state':'captured','before':before,
            'untracked':untracked,'modes':modes,'files':[],'skipped':skipped}
        _write(path,json.dumps(manifest,ensure_ascii=False).encode())
    if not path.is_file() or path.is_symlink():
        raise ValueError('检查点不存在或已清理')
    manifest=json.loads(path.read_bytes())
    if manifest.get('magic')!='safe-code-checkpoint-v1' or manifest.get('root')!=str(root):
        raise ValueError('检查点不属于此项目')
    if len(manifest.get('files',[]))>MAX_FILES or any(v is not None and (not isinstance(v,str) or len(v)!=64 or any(c not in '0123456789abcdef' for c in v)) for f in manifest.get('files',[]) for v in (f.get('before'),f.get('after'))):
        raise ValueError('检查点文件记录无效')
    if action=='finish' and manifest['state']=='captured':
        if _git(root,'rev-parse','--verify','HEAD').decode().strip()!=manifest['head']:
            manifest.update(state='unavailable',reason='执行期间Git提交发生变化，未提供文件回退')
        else:
            dirty=_names(root,'diff','--name-only','--no-renames','--relative','-z','HEAD','--','.')
            untracked=_names(root,'ls-files','--others','--exclude-standard','-z','--','.')
            files=[];total=0;names_size=0
            for name in dict.fromkeys(dirty+untracked+list(manifest['before'])):
                try:
                    target=_path(root,name);after=_bytes(target);entry=manifest['before'].get(name);before_mode=None;after_mode=stat.S_IMODE(target.stat().st_mode) if after is not None else None
                    if entry is not None:
                        before=(directory/'before'/entry['key']).read_bytes() if entry['key'] else None
                        before_mode=entry.get('mode')
                    elif name in manifest['untracked']:
                        manifest['skipped']+=1;continue
                    elif name not in untracked:
                        before_mode=manifest.get('modes',{}).get(name,'unsupported')
                        if before_mode=='unsupported':manifest['skipped']+=1;continue
                        if before_mode is None:
                            before=None
                        else:
                            blob=manifest['prefix']+name;mode=_git(root,'ls-tree','HEAD','--',blob)
                            if not mode.startswith((b'100644 ',b'100755 ')):
                                manifest['skipped']+=1;continue
                            if int(_git(root,'cat-file','-s','HEAD:'+blob))>MAX_FILE:
                                manifest['skipped']+=1;continue
                            before=_git(root,'show','HEAD:'+blob)
                    else:
                        before=None
                    if before==after and before_mode==after_mode:
                        continue
                    if len(files)>=MAX_FILES or names_size+len(name)>16000 or total+len(before or b'')+len(after or b'')>MAX_BYTES:
                        manifest['skipped']+=1;continue
                    key=hashlib.sha256(name.encode()).hexdigest()
                    if before is not None:_write(directory/'before'/key,before)
                    if after is not None:_write(directory/'after'/key,after)
                    files.append({'path':name,'before':key if before is not None else None,'after':key if after is not None else None,
                        'beforeHash':_hash(before),'afterHash':_hash(after),'beforeSize':len(before or b''),'afterSize':len(after or b''),'beforeMode':before_mode,'afterMode':after_mode})
                    names_size+=len(name);total+=len(before or b'')+len(after or b'')
                except (ValueError,OSError):
                    manifest['skipped']+=1
            manifest.update(files=files,state='ready' if files else 'empty')
        _write(path,json.dumps(manifest,ensure_ascii=False).encode())
    if action=='diff':
        record=next((f for f in manifest['files'] if f['path']==relative),None)
        if record is None:raise ValueError('文件未包含在检查点中')
        a=(directory/'before'/record['before']).read_bytes() if record['before'] else b''
        b=(directory/'after'/record['after']).read_bytes() if record['after'] else b''
        if b'\0' in a+b:return {'path':relative,'text':'二进制文件内容发生变化。','truncated':False}
        value=''.join(difflib.unified_diff(a.decode('utf-8',errors='replace').splitlines(True),b.decode('utf-8',errors='replace').splitlines(True),fromfile=relative,tofile=relative))
        if record.get('beforeMode')!=record.get('afterMode'):value=f"文件权限：{record.get('beforeMode')} → {record.get('afterMode')}\n"+value
        return {'path':relative,'text':value[:100000],'truncated':len(value)>100000}
    if action=='restore' and manifest['state']!='restored':
        if manifest['state']!='ready' or fingerprint!=_hash(path.read_bytes()):
            raise ValueError('检查点状态已变化，请刷新后重试')
        if _git(root,'rev-parse','--verify','HEAD').decode().strip()!=manifest['head']:
            raise ValueError('Git提交已变化，已拒绝覆盖当前文件')
        for record in manifest['files']:
            target=_path(root,record['path'])
            if _hash(_bytes(target))!=record['afterHash'] or target.exists() and record.get('afterMode') is not None and stat.S_IMODE(target.stat().st_mode)!=record['afterMode']:
                raise ValueError('文件已被后续修改，未恢复任何文件：'+record['path'])
            for side in ('before','after'):
                if record.get(side) and _hash(_bytes(directory/side/record[side]))!=record.get(side+'Hash'):
                    raise ValueError('检查点内容校验失败，未恢复任何文件')
        applied=[]
        try:
            for record in manifest['files']:
                target=_path(root,record['path'])
                if _hash(_bytes(target))!=record['afterHash']:
                    raise ValueError('恢复前文件再次变化：'+record['path'])
                applied.append(record)
                if record['before']:
                    target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes((directory/'before'/record['before']).read_bytes())
                    if record.get('beforeMode') is not None:target.chmod(record['beforeMode'])
                else:target.unlink(missing_ok=True)
        except Exception:
            for record in applied:
                target=_path(root,record['path'])
                if record['after']:
                    target.write_bytes((directory/'after'/record['after']).read_bytes())
                    if record.get('afterMode') is not None:target.chmod(record['afterMode'])
                else:target.unlink(missing_ok=True)
            raise
        manifest['state']='restored';_write(path,json.dumps(manifest,ensure_ascii=False).encode())
    return _info(manifest,path)


def checkpoint(device, thread, storage, run, action, fingerprint=None, relative=None):
    if thread['target']=='local':
        if device['platform']!='windows':
            raise ValueError('当前本机平台未提供文件检查点')
        from workbench_files import windows_request
        result=windows_request(device,WINDOWS_CHECKPOINT,{'root':thread['workspace'],'storage':storage,'run':run,'action':action,'fingerprint':fingerprint,'path':relative})
        if result.get('error'):
            raise ValueError(result['error'])
        return result
    return local_checkpoint(thread['workspace'],storage,run,action,fingerprint,relative)
