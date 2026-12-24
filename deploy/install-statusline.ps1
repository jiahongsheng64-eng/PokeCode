[CmdletBinding(SupportsShouldProcess)]
param([switch]$Rollback, [string]$BackupDirectory)
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$source = Join-Path $repo 'personal/status-line.ps1'
$target = Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'SafeCodeStatus\status-line.ps1'
$policy = 'HKCU:\Software\Policies\Claude'
if (-not $PSCmdlet.ShouldProcess($target, $(if ($Rollback) {'Restore helper and policy'} else {'Install helper and policy'}))) { return }
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Administrator rights required' }
if ($Rollback) {
    if (-not $BackupDirectory) { throw 'Supply the previous backup directory' }
    $record = Get-Content (Join-Path $BackupDirectory 'rollback.json') -Raw | ConvertFrom-Json
    if ($record.hadFile) {
        $previous = Join-Path $BackupDirectory 'status-line.ps1'
        if ((Get-FileHash $previous).Hash -ne $record.sha256) { throw 'Backup checksum mismatch' }
        Copy-Item -LiteralPath $previous -Destination $target -Force
    } elseif (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target }
    if ($record.hadPolicy) { New-ItemProperty $policy -Name sessionStatusLine -Value $record.policy -PropertyType String -Force | Out-Null }
    else { Remove-ItemProperty $policy -Name sessionStatusLine -ErrorAction SilentlyContinue }
    'Restored; fully reopen Claude Desktop to apply'
    return
}
if (-not $BackupDirectory) { $BackupDirectory = Join-Path (Split-Path $repo -Parent) ('backups\safe-code\statusline-' + (Get-Date -Format 'yyyyMMdd-HHmmss')) }
$resolvedBackup = [IO.Path]::GetFullPath($BackupDirectory)
if ($resolvedBackup.StartsWith($repo.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Backup must be outside repository' }
New-Item -ItemType Directory -Force $resolvedBackup | Out-Null
$prior = (Get-Item $policy).GetValue('sessionStatusLine',$null)
$hadFile = Test-Path -LiteralPath $target
$hash = $null
if ($hadFile) { Copy-Item -LiteralPath $target -Destination (Join-Path $resolvedBackup 'status-line.ps1'); $hash = (Get-FileHash $target).Hash }
@{hadFile=$hadFile;sha256=$hash;hadPolicy=($null -ne $prior);policy=$prior} | ConvertTo-Json | Set-Content (Join-Path $resolvedBackup 'rollback.json') -Encoding UTF8
$folder = Split-Path $target -Parent
New-Item -ItemType Directory -Force $folder | Out-Null
$acl = [Security.AccessControl.DirectorySecurity]::new()
$acl.SetAccessRuleProtection($true,$false)
$admins = [Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
$acl.SetOwner($admins)
foreach ($sid in @('S-1-5-32-544','S-1-5-18')) { $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($sid),'FullControl','ContainerInherit,ObjectInherit','None','Allow')) }
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-5-32-545'),'ReadAndExecute','ContainerInherit,ObjectInherit','None','Allow'))
Set-Acl -LiteralPath $folder -AclObject $acl
Copy-Item -LiteralPath $source -Destination $target -Force
if ((Get-FileHash $source).Hash -ne (Get-FileHash $target).Hash) { throw 'Installed helper checksum mismatch' }
$value = @{command=$target} | ConvertTo-Json -Compress
New-ItemProperty $policy -Name sessionStatusLine -Value $value -PropertyType String -Force | Out-Null
"Installed; backup: $resolvedBackup. Fully reopen Claude Desktop to apply."
