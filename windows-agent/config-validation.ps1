function Test-RemotePcHeartbeatUrl {
  param([Parameter(Mandatory=$true)][string]$Value)
  $uri = $null
  if (-not [Uri]::TryCreate($Value.Trim(), [UriKind]::Absolute, [ref]$uri)) { return $false }
  return $uri.Scheme -ceq 'https' -and -not $uri.UserInfo -and -not $uri.Query -and
    -not $uri.Fragment -and $uri.AbsolutePath -ceq '/api/windows/heartbeat'
}
