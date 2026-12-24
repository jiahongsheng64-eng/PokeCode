#!/usr/bin/env python3
"""Build a self-contained Apple Silicon app and disk image without changing installed apps or publishing."""
from verify_gateway_bundle import verify_gateway_bundle
import argparse,hashlib,json,os,plistlib,shutil,subprocess,tempfile
from pathlib import Path
from build_macos_rdp import build as build_rdp, verify_library_paths
root=Path(__file__).resolve().parents[1]
p=argparse.ArgumentParser();p.add_argument('--arch',choices=['arm64'],default='arm64');p.add_argument('--dotnet',default=str(root/'.local/dotnet/dotnet') if (root/'.local/dotnet/dotnet').is_file() else shutil.which('dotnet') or 'dotnet');p.add_argument('--output-dir',type=Path,default=root/'dist/macos');p.add_argument('--sign-identity',default='-');p.add_argument('--skip-dmg',action='store_true');p.add_argument('--work-dir',type=Path,default=Path.home()/'Library/Caches/PokeCode/Builds');p.add_argument('--cmake',default='cmake');p.add_argument('--rdp-build-dir',type=Path);a=p.parse_args()
sdk=subprocess.check_output([a.dotnet,'--list-sdks'],text=True)
if not any(line.startswith('10.') for line in sdk.splitlines()):raise SystemExit('需要 .NET 10 SDK；可用 --dotnet 指定 SDK 所在的 dotnet。')
if not shutil.which('swiftc'):raise SystemExit('需要 Apple Command Line Tools / Swift。')
if not shutil.which(a.cmake):raise SystemExit('需要 CMake 编译随包分发的远程桌面组件，可用 --cmake 指定路径。')
version='0.4.17';base=a.output_dir.resolve()/a.arch;base.mkdir(parents=True,exist_ok=True);work=a.work_dir.resolve()/version/a.arch;work.mkdir(parents=True,exist_ok=True);app=work/'PokeCode.app'
rdp_payload=build_rdp(a.rdp_build_dir or a.work_dir/'rdp',a.cmake)
if app.exists():shutil.rmtree(app)
contents=app/'Contents';resources=contents/'Resources';core=resources/'Core';web=resources/'Web';macos=contents/'MacOS'
web_pages=web/'web'
for folder in [core,web_pages,macos]:folder.mkdir(parents=True)
def run(args,**kwargs):subprocess.run([str(x) for x in args],check=True,cwd=root,**kwargs)
run([a.dotnet,'publish','src/PokeCode.MacBackend','-c','Release','-r','osx-'+a.arch,'--self-contained','true','-o',core,'--nologo'])
for path in core.glob('*.pdb'):path.unlink()
run(['swiftc','-swift-version','5','-parse-as-library','-O','-target','arm64-apple-macos15.0',*sorted((root/'macos').glob('*.swift')),'-o',macos/'PokeCode','-framework','AppKit','-framework','WebKit','-framework','Security'])
for name in ['tray.html','index.html','styles.css','app.js','native.js','workbench.js','workbench-model.js','workbench-controls.js','workbench.css','workbench-reference.css','workbench-tools.js','workbench-tools.css','workbench-servers.js','workbench-servers.css','workbench-files.js','workbench-files.css','qrcode.min.js']:shutil.copy2(root/'web'/name,web_pages/name)
shutil.copytree(root/'web/vendor/file-preview',web_pages/'vendor/file-preview',dirs_exist_ok=True)
shutil.copytree(root/'web/vendor/output',web_pages/'vendor/output',dirs_exist_ok=True)
for name in ['workbench-output-model.js','workbench-markdown.js','workbench-output.js','workbench-output.css','workbench-chrome.css']:shutil.copy2(root/'web'/name,web_pages/name)
for name in ['executor-start.html','executor-start.js','executor-start.css']:shutil.copy2(root/'web'/name,web_pages/name)
for name in ['workbench-antigravity.js','workbench-antigravity.css']:shutil.copy2(root/'web'/name,web_pages/name)
for name in ['workbench-project-icons.js','workbench-project-icons.css','workbench-history-cache.js','workbench-sync.js','workbench-queue.js','workbench-pane.js','workbench-pane.css','workbench-typography.css','workbench-controls.css','workbench-home.css','workbench-appearance.js','workbench-appearance.css']:shutil.copy2(root/'web'/name,web_pages/name)
(web/'assets').mkdir()
(web/'assets/icons').mkdir(exist_ok=True)
for name in ['antigravity.svg','claude-welcome.svg','clawd-laptop.webm','LUCIDE-LICENSE.txt']:shutil.copy2(root/'assets/icons'/name,web/'assets/icons'/name)
for name in ['server-login-tutorial.png','claude-client.png']:shutil.copy2(root/'assets'/name,web/'assets'/name)
with tempfile.TemporaryDirectory(prefix='safecode-icon-') as temp:
 iconset=Path(temp)/'AppIcon.iconset';iconset.mkdir()
 for size in [16,32,128,256,512]:
  for scale in [1,2]:run(['sips','-z',str(size*scale),str(size*scale),root/'assets/icons/pokecode-shortcut.png','--out',iconset/('icon_'+str(size)+'x'+str(size)+('@2x' if scale==2 else '')+'.png')],stdout=subprocess.DEVNULL)
 run(['iconutil','-c','icns',iconset,'-o',resources/'AppIcon.icns'])
info={'CFBundleIdentifier':'org.safecode.desktop','CFBundleName':'PokeCode','CFBundleDisplayName':'PokeCode','CFBundleExecutable':'PokeCode','CFBundlePackageType':'APPL','CFBundleShortVersionString':'0.4.17','CFBundleVersion':'0.4.17','CFBundleIconFile':'AppIcon','LSMinimumSystemVersion':'15.0','NSHighResolutionCapable':True,'NSAppleEventsUsageDescription':'用系统 Terminal 打开已核验服务器的 SSH 终端；不向终端传递密码。','NSHumanReadableCopyright':'PokeCode contributors. MIT License.'}
(contents/'Info.plist').write_bytes(plistlib.dumps(info))
shutil.copy2(root/'LICENSE',resources/'LICENSE')
shutil.copy2(root/'third_party'/'THIRD_PARTY_NOTICES.md',resources/'THIRD_PARTY_NOTICES.md')
guide=root/'docs/MACOS.md'
if guide.is_file():
    shutil.copy2(guide,resources/'使用说明.md')
legal=resources/'licenses';legal.mkdir()
# Preserve the license documents from the exact restored packages and bundled runtime.
cache=Path(os.environ.get('NUGET_PACKAGES',str(Path.home()/'.nuget/packages')))
assets=json.loads((root/'src/PokeCode.MacBackend/obj/project.assets.json').read_text());packages=set(assets.get('libraries',{}))
for item in json.loads((core/'PokeCode.MacBackend.runtimeconfig.json').read_text())['runtimeOptions'].get('includedFrameworks',[]):
 packages.add(item['name'].lower()+'.runtime.osx-'+a.arch+'/'+item['version'])
for package in packages:
 if '/' not in package:continue
 name,ver=package.split('/',1);source=cache/name.lower()/ver
 if not source.exists():continue
 for path in source.rglob('*'):
  if path.is_file() and ('license' in path.name.lower() or 'notice' in path.name.lower()) and path.suffix.lower() in ['.txt','.md','']:
   shutil.copy2(path,legal/(name+'-'+ver+'-'+str(path.relative_to(source)).replace('/','_')))
for path in (rdp_payload/'licenses').iterdir():
 if path.is_file():shutil.copy2(path,legal/path.name)
rdp=resources/'RDP';rdp.mkdir();rdp_executable=rdp/'sdl-freerdp'
shutil.copy2(rdp_payload/'sdl-freerdp',rdp_executable)
verify_library_paths(rdp_executable)
mit=(root/'LICENSE').read_text();(legal/'SSH.NET-2026.0.0-MIT.txt').write_text('MIT License\nCopyright Renci 2010-2026\n\n'+mit[mit.index('Permission is hereby'):])
run(['xattr','-cr',app])
# Sign Mach-O helpers before sealing the outer bundle. No hardened-runtime entitlement escalation.
magics=[b'\xcf\xfa\xed\xfe',b'\xfe\xed\xfa\xcf',b'\xca\xfe\xba\xbe',b'\xbe\xba\xfe\xca']
for path in [*core.rglob('*'),rdp_executable]:
 if path.is_file():
  with path.open('rb') as f:magic=f.read(4)
  if magic in magics:run(['codesign','--force','--sign',a.sign_identity,'--timestamp=none',path],stdout=subprocess.DEVNULL)
verify_gateway_bundle(web_pages, core/'PokeCode.Core.dll')
manifest={'version':version,'platform':'macOS','architecture':a.arch,'minimumSystemVersion':'15.0','signing':'ad-hoc developer build' if a.sign_identity=='-' else 'Developer ID; notarization separate','files':{}}
for folder in [resources]:
 for path in sorted(folder.rglob('*')):
  if path.is_file():manifest['files'][path.relative_to(contents).as_posix()]=hashlib.sha256(path.read_bytes()).hexdigest()
(resources/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2))
run(['xattr','-cr',app])
subprocess.run(['xattr','-xd','com.apple.FinderInfo',str(app)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
run(['codesign','--force','--sign',a.sign_identity,'--timestamp=none',app]);run(['codesign','--verify','--deep','--strict',app])
if not a.skip_dmg:
 with tempfile.TemporaryDirectory(prefix='safecode-dmg-') as temp:
  stage=Path(temp);shutil.copytree(app,stage/app.name,symlinks=True);(stage/'Applications').symlink_to('/Applications')
  image=base.parent/('PokeCode-'+version+'-macOS-'+a.arch+'.dmg')
  run(['hdiutil','create','-volname','PokeCode','-srcfolder',stage,'-format','UDZO','-ov',image])
 image.with_suffix('.dmg.sha256').write_text(hashlib.sha256(image.read_bytes()).hexdigest()+'  '+image.name+'\n')
(base/'build-report.json').write_text(json.dumps({'app':str(app),'architecture':a.arch,'version':version,'notarized':False},ensure_ascii=False,indent=2))
print(json.dumps({'app':str(app),'architecture':a.arch,'files':len(manifest['files']),'notarized':False},ensure_ascii=False))
