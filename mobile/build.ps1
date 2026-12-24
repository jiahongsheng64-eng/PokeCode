# Android SDK Platform 35 + Build Tools 35, JDK 17 and ZXing core 3.5.3.
param(
 [Parameter(Mandatory)][string]$Output,
 [Parameter(Mandatory)][string]$BuildTools,
 [Parameter(Mandatory)][string]$AndroidJar,
 [Parameter(Mandatory)][string]$Zxing,
 [Parameter(Mandatory)][string]$KeyStore,
 [string]$KeyAlias='safecode',
 [string]$RelayAddress=''
)
$ErrorActionPreference='Stop'
$Output=[IO.Path]::GetFullPath($Output)
if($Output.StartsWith([IO.Path]::GetFullPath("$PSScriptRoot/..")+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Build outside the checkout'}
if(!(Test-Path -LiteralPath $KeyStore) -or !$env:SC_SIGN_PASS){throw 'Set SC_SIGN_PASS and supply a signing keystore.'}
if((Get-FileHash -Algorithm SHA256 -LiteralPath $Zxing).Hash -ne '8D8064C1636FDAEF7189DD9055C7D59950A8940A12F2293956446EC3C109FD82'){throw 'ZXing checksum mismatch'}
$java="$env:JAVA_HOME/bin/java.exe"
function Invoke-PhoneBuildTool([string]$exe,[string[]]$parameters){
 & $exe @parameters
 if($LASTEXITCODE -ne 0){throw "Build failure $exe ($LASTEXITCODE)"}
}
$work=Join-Path $Output ([guid]::NewGuid().ToString('N'))
foreach($d in 'assets','classes','res/drawable','dex'){New-Item -ItemType Directory -Path "$work/$d" -Force | Out-Null}
$env:TMP=$env:TEMP=$work
$env:ANDROID_USER_HOME=$Output
$env:JAVA_TOOL_OPTIONS="-Djava.io.tmpdir=""$work"" -Duser.home=""$Output"" -XX:-UsePerfData"
Copy-Item -LiteralPath "$PSScriptRoot/../assets/icons/pokecode-shortcut.png" -Destination "$work/res/drawable/phone.png"
Copy-Item -LiteralPath "$PSScriptRoot/../assets/icons/pokecode-shortcut.svg" -Destination "$work/assets/logo.svg"
Copy-Item -LiteralPath "$PSScriptRoot/../web/workbench-output-model.js" -Destination "$work/assets/model.js"
if($RelayAddress){
 $ip=[Net.IPAddress]::Parse($RelayAddress)
 if($ip.AddressFamily -ne 'InterNetwork' -or $ip.ToString() -cne $RelayAddress){throw 'Expected an IPv4 relay address'}
 [IO.File]::WriteAllText("$work/assets/relay.txt",$RelayAddress,[Text.Encoding]::ASCII)
}
foreach($f in 'index.html','app.js','style.css'){Copy-Item -LiteralPath "$PSScriptRoot/web/$f" -Destination "$work/assets/$f"}
Invoke-PhoneBuildTool "$env:JAVA_HOME/bin/javac.exe" @('--release','8','-encoding','UTF-8','-cp',"$AndroidJar;$Zxing",'-d',"$work/classes","$PSScriptRoot/android/Main.java","$PSScriptRoot/android/Scan.java","$PSScriptRoot/android/PhoneRoutes.java")
Invoke-PhoneBuildTool "$env:JAVA_HOME/bin/jar.exe" @('cf',"$work/main.jar",'-C',"$work/classes",'.')
Invoke-PhoneBuildTool $java @('-cp',"$BuildTools/lib/d8.jar",'com.android.tools.r8.D8','--release','--lib',$AndroidJar,'--min-api','28','--output',"$work/dex","$work/main.jar",$Zxing)
Invoke-PhoneBuildTool "$BuildTools/aapt2.exe" @('compile','--dir',"$work/res",'-o',"$work/res.zip")
Invoke-PhoneBuildTool "$BuildTools/aapt2.exe" @('link','-o',"$work/app.apk",'-I',$AndroidJar,'--manifest',"$PSScriptRoot/android/AndroidManifest.xml",'-A',"$work/assets","$work/res.zip")
Push-Location "$work/dex"
try {Invoke-PhoneBuildTool "$BuildTools/aapt.exe" @('add',"$work/app.apk",'classes.dex')} finally {Pop-Location}
Invoke-PhoneBuildTool "$BuildTools/zipalign.exe" @('-f','4',"$work/app.apk","$work/aligned.apk")
Invoke-PhoneBuildTool $java @('-jar',"$BuildTools/lib/apksigner.jar",'sign','--ks',$KeyStore,'--ks-key-alias',$KeyAlias,'--ks-pass','env:SC_SIGN_PASS','--out',"$work/phone.apk","$work/aligned.apk")
Invoke-PhoneBuildTool $java @('-jar',"$BuildTools/lib/apksigner.jar",'verify','--verbose',"$work/phone.apk")
Copy-Item -LiteralPath "$work/phone.apk" -Destination "$Output/PokeCode.apk"
Get-FileHash -LiteralPath "$Output/PokeCode.apk"
