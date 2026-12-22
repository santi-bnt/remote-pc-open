$ErrorActionPreference = 'Stop'
$testDirectory = Join-Path $PSScriptRoot ('.acl-test-' + [Guid]::NewGuid().ToString('N'))
$testFile = Join-Path $testDirectory 'RemotePcWindowsAgent.exe'
$testRunnerSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
try {
  New-Item -ItemType Directory -Path $testDirectory | Out-Null
  [IO.File]::WriteAllBytes($testFile, [byte[]]@(0x4d, 0x5a))
  & icacls $testDirectory /inheritance:r /grant:r "*$($testRunnerSid):(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)RX' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not apply test installation-directory ACL.' }
  & icacls $testFile /inheritance:r /grant:r "*$($testRunnerSid):F" '*S-1-5-18:F' '*S-1-5-32-544:F' '*S-1-5-19:RX' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not apply test executable ACL.' }

  $serviceSid = [Security.Principal.SecurityIdentifier]::new('S-1-5-19')
  $acl = Get-Acl -LiteralPath $testFile
  $serviceRules = @($acl.Access | Where-Object {
    try { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -eq $serviceSid.Value }
    catch { $false }
  })
  if ($serviceRules.Count -ne 1 -or $serviceRules[0].AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow) { throw 'Expected exactly one LocalService allow rule on the executable.' }
  $rights = [int]$serviceRules[0].FileSystemRights
  $readExecute = [int][Security.AccessControl.FileSystemRights]::ReadAndExecute
  $writeMask = [int][Security.AccessControl.FileSystemRights]::WriteData -bor
    [int][Security.AccessControl.FileSystemRights]::AppendData -bor
    [int][Security.AccessControl.FileSystemRights]::WriteAttributes -bor
    [int][Security.AccessControl.FileSystemRights]::WriteExtendedAttributes -bor
    [int][Security.AccessControl.FileSystemRights]::Delete -bor
    [int][Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor
    [int][Security.AccessControl.FileSystemRights]::ChangePermissions -bor
    [int][Security.AccessControl.FileSystemRights]::TakeOwnership
  if (($rights -band $readExecute) -ne $readExecute) { throw 'LocalService does not have read/execute access.' }
  if (($rights -band $writeMask) -ne 0) { throw 'LocalService has write or ACL-changing rights on the executable.' }
  if (-not $acl.AreAccessRulesProtected) { throw 'Executable ACL still inherits permissions.' }
  Write-Output 'Windows install ACL test passed (LocalService read/execute only; inheritance disabled).'
}
finally {
  if (Test-Path -LiteralPath $testFile) { Remove-Item -LiteralPath $testFile -Force }
  if (Test-Path -LiteralPath $testDirectory) { Remove-Item -LiteralPath $testDirectory -Force }
}
