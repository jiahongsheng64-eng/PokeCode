[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$statusTemp = [Environment]::GetEnvironmentVariable('SAFECODE_STATUS_TEMP', 'User')
if ($statusTemp) {
    $env:TEMP = [IO.Path]::GetFullPath($statusTemp)
    $env:TMP = $env:TEMP
}
$env:PSModulePath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\Modules"
$unknownLine = '上下文 — / — · 5小时剩余 — · 周剩余 —'

function Format-Count([long]$Count) {
    $culture = [Globalization.CultureInfo]::InvariantCulture
    if ($Count -ge 1000000) { return ($Count / 1000000.0).ToString('0.#', $culture) + 'M' }
    if ($Count -ge 1000) { return ($Count / 1000.0).ToString('0.#', $culture) + 'K' }
    return $Count.ToString($culture)
}

function Resolve-CliSession([string]$SessionId) {
    $uuid = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    if ($SessionId -match $uuid) { return $SessionId.ToLowerInvariant() }
    if ($SessionId -notmatch ('^local_' + $uuid.Substring(1))) { return $null }
    # Enumerate a fixed application directory; never construct a file path from input.
    $root = Join-Path $env:LOCALAPPDATA 'Claude-3p\local-agent-mode-sessions'
    if (-not (Test-Path -LiteralPath $root)) { return $null }
    $mappedSessions = @()
    foreach ($account in (Get-ChildItem -LiteralPath $root -Directory)) {
        if ($account.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
        foreach ($org in (Get-ChildItem -LiteralPath $account.FullName -Directory)) {
            if ($org.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
            foreach ($file in (Get-ChildItem -LiteralPath $org.FullName -File -Filter 'local_*.json')) {
                if ($file.BaseName -ne $SessionId -or $file.Length -gt 4194304) { continue }
                if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
                $record = [IO.File]::ReadAllText($file.FullName) | ConvertFrom-Json
                if ($record.sessionId -eq $SessionId -and $record.cliSessionId -match $uuid) {
                    $mappedSessions += $record.cliSessionId.ToLowerInvariant()
                }
            }
        }
    }
    $mappedSessions = @($mappedSessions | Select-Object -Unique)
    if ($mappedSessions.Count -eq 1) { return $mappedSessions[0] }
    return $null
}

try {
    $line = [Console]::In.ReadLine()
    if (-not $line -or $line.Length -gt 16384) { Write-Output $unknownLine; exit 0 }
    $session = $line | ConvertFrom-Json
    $cliSession = Resolve-CliSession ([string]$session.session_id)
    if (-not $cliSession) { $cliSession = '00000000-0000-0000-0000-000000000000' }
    Add-Type -AssemblyName System.Security
    $statePath = Join-Path $env:LOCALAPPDATA 'SafeCode\desktop-key.state'
    $clear = [Security.Cryptography.ProtectedData]::Unprotect(
        [IO.File]::ReadAllBytes($statePath), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    try { $state = [Text.Encoding]::UTF8.GetString($clear) | ConvertFrom-Json }
    finally { [Array]::Clear($clear, 0, $clear.Length) }
    if ($state.unbindPending -or -not $state.device.deviceProof) { Write-Output $unknownLine; exit 0 }
    $origin = [Uri]$state.remote.url
    if ($origin.Scheme -ne 'https' -or $origin.UserInfo -or $state.remote.pin -notmatch '^[0-9a-fA-F]{64}$') {
        Write-Output $unknownLine; exit 0
    }
    Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
public static class SafeCodeStatusHttp {
    public static string Read(string url, string pin, string key, string device, string proof) {
        var request = (HttpWebRequest)WebRequest.Create(url);
        request.Proxy = null;
        request.AllowAutoRedirect = false;
        request.Timeout = 4000;
        request.ReadWriteTimeout = 4000;
        request.KeepAlive = false;
        request.Headers["Authorization"] = "Bearer " + key;
        request.Headers["X-SafeCode-Platform"] = "windows";
        request.Headers["X-SafeCode-Device"] = device;
        request.Headers["X-SafeCode-Device-Proof"] = proof;
        request.ServerCertificateValidationCallback = (sender, certificate, chain, errors) => {
            if (certificate == null) return false;
            using (var hash = SHA256.Create()) {
                var actual = BitConverter.ToString(hash.ComputeHash(certificate.GetRawCertData())).Replace("-", "");
                return String.Equals(actual, pin, StringComparison.OrdinalIgnoreCase);
            }
        };
        using (var response = (HttpWebResponse)request.GetResponse()) {
            if (response.StatusCode != HttpStatusCode.OK) throw new IOException("Status unavailable");
            using (var reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8)) {
                var buffer = new char[16385];
                int length = 0, read;
                while (length < buffer.Length && (read = reader.Read(buffer, length, buffer.Length - length)) > 0) length += read;
                if (length > 16384) throw new IOException("Status too large");
                return new String(buffer, 0, length);
            }
        }
    }
}
'@
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $url = $origin.GetLeftPart([UriPartial]::Authority) + '/v1/desktop-status?session_id=' + $cliSession
    $result = [SafeCodeStatusHttp]::Read($url, $state.remote.pin, $state.remote.key,
        $state.device.deviceId, $state.device.deviceProof) | ConvertFrom-Json
    $contextText = '— / —'
    if ($result.session_id -eq $cliSession -and $result.context.state -eq 'available' -and
        $result.context.used -ge 0 -and $result.context.total -gt 0) {
        $contextText = (Format-Count $result.context.used) + ' / ' + (Format-Count $result.context.total)
    }
    $five = '—'; $week = '—'
    if ($result.subscription.state -eq 'available') {
        if ($null -ne $result.subscription.windows.five_hour.remaining_percent) {
            $five = [string]$result.subscription.windows.five_hour.remaining_percent + '%'
        }
        if ($null -ne $result.subscription.windows.seven_day.remaining_percent) {
            $week = [string]$result.subscription.windows.seven_day.remaining_percent + '%'
        }
    } else { $five = '待更新'; $week = '待更新' }
    Write-Output ('上下文 ' + $contextText + ' · 5小时剩余 ' + $five + ' · 周剩余 ' + $week)
} catch {
    # Never expose credentials or transport errors in the desktop UI.
    Write-Output $unknownLine
}
