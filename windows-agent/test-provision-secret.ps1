$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\secret-format.ps1"
. "$PSScriptRoot\config-validation.ps1"

$knownHex = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff'
$secureSecret = ConvertTo-SecureString -String $knownHex -AsPlainText -Force
$actual = $null
try {
  if (-not (Test-RemotePcHeartbeatUrl 'https://example.vercel.app/api/windows/heartbeat') -or
      (Test-RemotePcHeartbeatUrl 'http://example.vercel.app/api/windows/heartbeat') -or
      (Test-RemotePcHeartbeatUrl 'https://example.vercel.app/api/other') -or
      (Test-RemotePcHeartbeatUrl 'https://user:pass@example.vercel.app/api/windows/heartbeat') -or
      (Test-RemotePcHeartbeatUrl 'https://example.vercel.app/api/windows/heartbeat?token=sample')) {
    throw 'Windows heartbeat URL validation test failed.'
  }
  $actual = ConvertFrom-SecureHexSecret $secureSecret
  $actualHex = [BitConverter]::ToString($actual).Replace('-', '').ToLowerInvariant()
  if ($actualHex -cne $knownHex) {
    throw 'Secure hex conversion did not produce the expected 32-byte HMAC key.'
  }
  $invalidSecret = ConvertTo-SecureString -String ('g' * 64) -AsPlainText -Force
  try {
    $rejected = $false
    try { $invalidResult = ConvertFrom-SecureHexSecret $invalidSecret; [Array]::Clear($invalidResult, 0, $invalidResult.Length) }
    catch { $rejected = $true }
    if (-not $rejected) { throw 'Invalid hexadecimal input was accepted.' }
  }
  finally { $invalidSecret.Dispose() }
  Write-Output 'Windows secret provisioning conversion test passed (known local test vector).'
}
finally {
  if ($actual) { [Array]::Clear($actual, 0, $actual.Length) }
  $secureSecret.Dispose()
}
