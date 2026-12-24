; 本地构建单个离线安装文件；不发布任何内容。
#define AppVersion "0.4.17"
#ifndef AppSource
  #define AppSource "..\dist\PokeCode-0.4.17-personal.196-win-x64"
#endif
#ifndef RuntimeSource
  #define RuntimeSource "..\.local\installer\MicrosoftEdgeWebView2RuntimeInstallerX64.exe"
#endif
#ifndef SetupOutput
  #define SetupOutput "..\dist"
#endif
[Setup]
AppId={{C219972F-04EC-4647-92E0-1F93DB8DDE29}
AppName=PokeCode
AppVersion={#AppVersion}
VersionInfoVersion=0.4.17.0
AppPublisher=PokeCode
DefaultDirName={localappdata}\Programs\PokeCode
DefaultGroupName=PokeCode
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.19041
OutputDir={#SetupOutput}
OutputBaseFilename=PokeCode-{#AppVersion}-Setup-x64
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\PokeCode.exe
SetupIconFile=..\assets\icons\pokecode-shortcut.ico
CloseApplications=yes
RestartApplications=no
[Languages]
Name: "chinesesimp"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"
[InstallDelete]
Type: files; Name: "{app}\Web\guide.html"
Type: files; Name: "{app}\Web\guide.js"
Type: files; Name: "{app}\Payloads\claude\linux-x64"
Type: files; Name: "{app}\Payloads\claude\linux-x64.json"
Type: files; Name: "{app}\licenses\Claude-Code.txt"
Type: dirifempty; Name: "{app}\Payloads\claude"
[Files]
Source: "{#AppSource}\*"; DestDir: "{app}"; Excludes: "\Payloads\claude\*,\Web\guide.html,\Web\guide.js,\licenses\Claude-Code.txt"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#RuntimeSource}"; DestDir: "{tmp}"; DestName: "WebView2-offline.exe"; Flags: deleteafterinstall
[Icons]
Name: "{userdesktop}\PokeCode"; Filename: "{app}\PokeCode.exe"; IconFilename: "{app}\Icons\pokecode-shortcut.ico"; IconIndex: 0
Name: "{userprograms}\PokeCode"; Filename: "{app}\PokeCode.exe"; IconFilename: "{app}\Icons\pokecode-shortcut.ico"; IconIndex: 0
[Run]
Filename: "{tmp}\WebView2-offline.exe"; Parameters: "/silent /install"; Flags: waituntilterminated; Check: NeedsWebView
Filename: "{app}\PokeCode.exe"; Description: "启动 PokeCode"; Flags: nowait postinstall skipifsilent
[Code]
function NeedsWebView: Boolean;
var Version: String;
begin
  Result := not ((RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version) and (Version <> '') and (Version <> '0.0.0.0')) or
    (RegQueryStringValue(HKLM32, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version) and (Version <> '') and (Version <> '0.0.0.0')) or
    (RegQueryStringValue(HKLM64, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version) and (Version <> '') and (Version <> '0.0.0.0')));
end;
