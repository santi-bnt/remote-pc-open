$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
. "$PSScriptRoot\secret-format.ps1"
. "$PSScriptRoot\config-validation.ps1"
if (-not ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run this script from an elevated PowerShell window.' }
$dataDirectory = 'C:\ProgramData\RemotePC'
$configPath = Join-Path $dataDirectory 'agent.json'
$deviceIdInput = (Read-Host 'Windows device ID [remote-pc-windows-device] (visible; not a secret)').Trim()
$deviceId = if ([string]::IsNullOrWhiteSpace($deviceIdInput)) { 'remote-pc-windows-device' } else { $deviceIdInput }
if ($deviceId -notmatch '^[A-Za-z0-9_-]{8,48}$') { throw 'Device ID format is invalid.' }
$heartbeatUrlInput = (Read-Host 'HTTPS endpoint, ending in /api/windows/heartbeat').Trim()
if (-not (Test-RemotePcHeartbeatUrl $heartbeatUrlInput)) {
  throw 'Heartbeat endpoint must be HTTPS with path /api/windows/heartbeat and no userinfo, query, or fragment.'
}
$heartbeatUri = [Uri]::new($heartbeatUrlInput)
$secureSecret = Read-Host 'Windows device secret (hidden input)' -AsSecureString
if ($secureSecret.Length -ne 64) { throw 'Secret must contain exactly 64 hexadecimal characters.' }

$secretBytes = $null
try {
  $secretBytes = ConvertFrom-SecureHexSecret $secureSecret
  New-Item -ItemType Directory -Path $dataDirectory -Force | Out-Null
  & icacls $dataDirectory /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)R'
  if ($LASTEXITCODE -ne 0) { throw 'Could not restrict local configuration ACL.' }
  $encrypted = [Security.Cryptography.ProtectedData]::Protect($secretBytes, $null, [Security.Cryptography.DataProtectionScope]::LocalMachine)
  $config = @{ DeviceId = $deviceId; EncryptedSecret = [Convert]::ToBase64String($encrypted); SecretFormatVersion = 1; HeartbeatUrl = $heartbeatUri.AbsoluteUri } | ConvertTo-Json -Compress
  [IO.File]::WriteAllText($configPath, $config, [Text.UTF8Encoding]::new($false))
  & icacls $configPath /inheritance:r /grant:r '*S-1-5-18:F' '*S-1-5-32-544:F' '*S-1-5-19:R'
  if ($LASTEXITCODE -ne 0) { throw 'Could not restrict Windows agent configuration ACL.' }
  Write-Host 'Windows device secret stored with machine-scope DPAPI. Only SYSTEM, Administrators and LocalService can read the configuration; the secret value was not displayed.'
}
finally {
  if ($secretBytes) { [Array]::Clear($secretBytes, 0, $secretBytes.Length) }
  $secureSecret.Dispose()
}
