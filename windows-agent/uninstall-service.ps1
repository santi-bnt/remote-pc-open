$ErrorActionPreference = 'Stop'
Stop-Service -Name RemotePcWindowsAgent -ErrorAction SilentlyContinue
& sc.exe delete RemotePcWindowsAgent
if ($LASTEXITCODE -ne 0) { throw 'Service removal failed.' }
Write-Host 'Service removed. Protected local DPAPI configuration remains at C:\ProgramData\RemotePC; remove it manually if desired.'
