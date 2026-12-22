param([Parameter(Mandatory=$true)][string]$PublishedExe)
$ErrorActionPreference = 'Stop'
if (-not ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run this script from an elevated PowerShell window.' }
if (-not (Test-Path -LiteralPath $PublishedExe)) { throw 'Published executable not found.' }
$exe = (Resolve-Path -LiteralPath $PublishedExe).Path
if (Get-Service RemotePcWindowsAgent -ErrorAction SilentlyContinue) { throw 'Service already exists; refusing to replace or modify its executable.' }
$dataDirectory = 'C:\ProgramData\RemotePC'
$configPath = Join-Path $dataDirectory 'agent.json'
$installDirectory = Join-Path $env:ProgramFiles 'RemotePC'
$installedExe = Join-Path $installDirectory 'RemotePcWindowsAgent.exe'
New-Item -ItemType Directory -Path $dataDirectory -Force | Out-Null
& icacls $dataDirectory /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)R'
if ($LASTEXITCODE -ne 0) { throw 'Could not restrict local configuration ACL.' }
if (-not (Test-Path -LiteralPath $configPath)) {
  & "$PSScriptRoot\provision-secret.ps1"
  if ($LASTEXITCODE -ne 0) { throw 'Local credential provisioning failed.' }
}
if (-not (Test-Path -LiteralPath $configPath)) { throw 'Windows agent configuration was not created.' }
$storedConfig = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
if ($storedConfig.SecretFormatVersion -ne 1) { throw 'Credential config needs one-time reprovisioning with the existing Vercel secret. Run provision-secret.ps1 and enter the same secret; do not generate another.' }
& icacls $configPath /inheritance:r /grant:r '*S-1-5-18:F' '*S-1-5-32-544:F' '*S-1-5-19:R'
if ($LASTEXITCODE -ne 0) { throw 'Could not restrict Windows agent configuration ACL.' }
New-Item -ItemType Directory -Path $installDirectory -Force | Out-Null
& icacls $installDirectory /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)RX'
if ($LASTEXITCODE -ne 0) { throw 'Could not restrict Windows agent installation directory ACL.' }
Copy-Item -LiteralPath $exe -Destination $installedExe -Force
& icacls $installedExe /inheritance:r /grant:r '*S-1-5-18:F' '*S-1-5-32-544:F' '*S-1-5-19:RX'
if ($LASTEXITCODE -ne 0) { throw 'Could not protect Windows agent executable ACL.' }
& sc.exe create RemotePcWindowsAgent binPath= "`"$installedExe`"" start= auto obj= 'NT AUTHORITY\LocalService' DisplayName= 'Remote PC Windows Agent'
if ($LASTEXITCODE -ne 0) { throw 'Service creation failed; check whether it already exists.' }
& sc.exe failure RemotePcWindowsAgent reset= 86400 actions= restart/5000/restart/30000/restart/60000
if ($LASTEXITCODE -ne 0) { throw 'Could not configure service recovery actions.' }
& sc.exe failureflag RemotePcWindowsAgent 1
if ($LASTEXITCODE -ne 0) { throw 'Could not enable recovery for non-crash failures.' }
Write-Host 'Service installed as Automatic under NT AUTHORITY\LocalService (starts before sign-in), with three restart recovery actions. It remains stopped until Start-Service RemotePcWindowsAgent.'
