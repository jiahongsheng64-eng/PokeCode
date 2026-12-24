#!/usr/bin/env python3
"""生成 Windows x64 自包含便携包。仅写本地 dist，不连接 GitHub。"""
from verify_gateway_bundle import verify_gateway_bundle
import argparse,hashlib,json,os,shutil,subprocess,zipfile
from xml.etree import ElementTree
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('--dotnet',default='dotnet');p.add_argument('--output-dir',type=Path);p.add_argument('--openssh-payload',type=Path);a=p.parse_args()
root=Path(__file__).resolve().parent.parent
project=root/'src/PokeCode.Desktop/PokeCode.Desktop.csproj'
app_version=ElementTree.parse(project).findtext('./PropertyGroup/InformationalVersion')
if not app_version:raise SystemExit('Windows 项目未设置 InformationalVersion。')
output=a.output_dir.resolve() if a.output_dir else root/'dist'/('PokeCode-'+app_version+'-win-x64');archive=output.parent/(output.name+'.zip')
if output.exists():shutil.rmtree(output)
subprocess.run([a.dotnet,'publish',str(root/'src/PokeCode.Desktop/PokeCode.Desktop.csproj'),'-c','Release','-r','win-x64','--self-contained','true','-o',str(output),'--nologo'],cwd=root,check=True,env={**os.environ,'DOTNET_CLI_TELEMETRY_OPTOUT':'1'})
if not (output/'PokeCode.exe').is_file():raise SystemExit('缺少 PokeCode.exe')
for path in output.rglob('*.pdb'):path.unlink()
# 浏览器概念稿的独立模拟客户端不随真实 Windows 客户端打包。
(output/'Web'/'web'/'client-preview.html').unlink(missing_ok=True)
shutil.copy2(root/'LICENSE',output/'LICENSE')
shutil.copy2(root/'third_party'/'THIRD_PARTY_NOTICES.md',output/'THIRD_PARTY_NOTICES.md')
guide=root/'docs/WINDOWS.md'
if guide.is_file():
    shutil.copy2(guide,output/'使用说明.txt')
legal=output/'licenses';legal.mkdir()
assets=json.loads((root/'src/PokeCode.Desktop/obj/project.assets.json').read_text())
packages=set(assets.get('libraries',{}))
runtime=json.loads((output/'PokeCode.runtimeconfig.json').read_text())['runtimeOptions'].get('includedFrameworks',[])
for item in runtime:
 packages.add(item['name'].lower()+'.runtime.win-x64/'+item['version'])
cache=Path(os.environ.get('NUGET_PACKAGES',str(Path.home()/'.nuget/packages')))
for package in sorted(packages):
 if '/' not in package:continue
 name,version=package.split('/',1);source=cache/name.lower()/version
 if not source.exists():continue
 files=[x for x in source.rglob('*') if x.is_file() and ('license' in x.name.lower() or 'notice' in x.name.lower()) and x.suffix.lower() in ['.txt','.md','']]
 for path in files:
  destination=legal/(name+'-'+version+'-'+str(path.relative_to(source)).replace('\\','_').replace('/','_'))
  shutil.copy2(path,destination)
mit=(root/'LICENSE').read_text();body=mit[mit.index('Permission is hereby'):]
(legal/'SSH.NET-2026.0.0-MIT.txt').write_text('MIT License\n\nCopyright © Renci 2010-2026\n\n'+body)
if a.openssh_payload:
 expected='b67ff8becd203502190ec42ac7787c24c2cd3325ed7700485fe7a1c83d2a7957'
 if hashlib.sha256(a.openssh_payload.read_bytes()).hexdigest()!=expected:raise SystemExit('OpenSSH 官方完整包 SHA256 不匹配。')
 bundled=output/'Payloads/openssh';bundled.mkdir(parents=True)
 shutil.copy2(a.openssh_payload,bundled/'OpenSSH-Win64.zip')
 with zipfile.ZipFile(a.openssh_payload) as source:
  for name in ['LICENSE.txt','NOTICE.txt']:(legal/('Win32-OpenSSH-'+name)).write_bytes(source.read('OpenSSH-Win64/'+name))
 (bundled/'source.json').write_text(json.dumps({'version':'10.4.0.0p1-Preview','sha256':expected,'source':'https://github.com/PowerShell/Win32-OpenSSH/releases/download/10.4.0.0p1-Preview/OpenSSH-Win64.zip'}))
verify_gateway_bundle(output/'Web/web', output/'PokeCode.Core.dll')
manifest={'version':app_version,'target':'win-x64','selfContained':True,'files':{}}
for path in sorted(output.rglob('*')):
 if path.is_file():manifest['files'][path.relative_to(output).as_posix()]=hashlib.sha256(path.read_bytes()).hexdigest()
(output/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2))
with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
 for path in output.rglob('*'):
  if path.is_file():z.write(path,output.name+'/'+path.relative_to(output).as_posix())
digest=hashlib.sha256(archive.read_bytes()).hexdigest()
archive.with_suffix('.zip.sha256').write_text(digest+'  '+archive.name+'\n')
print(json.dumps({'archive':str(archive),'sha256':digest,'MiB':round(archive.stat().st_size/1024**2,1)},ensure_ascii=False))
