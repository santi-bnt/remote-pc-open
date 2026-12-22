function ConvertFrom-SecureHexSecret {
  param([Parameter(Mandatory=$true)][Security.SecureString]$SecureSecret)
  if ($SecureSecret.Length -ne 64) { throw 'Secret must contain exactly 64 hexadecimal characters.' }

  $result = [byte[]]::new(32)
  $bstr = [IntPtr]::Zero
  try {
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecureSecret)
    for ($index = 0; $index -lt 32; $index++) {
      $highCharOffset = $index * 4
      $lowCharOffset = $highCharOffset + 2
      $highLow = [Runtime.InteropServices.Marshal]::ReadByte($bstr, $highCharOffset)
      $highHigh = [Runtime.InteropServices.Marshal]::ReadByte($bstr, $highCharOffset + 1)
      $lowLow = [Runtime.InteropServices.Marshal]::ReadByte($bstr, $lowCharOffset)
      $lowHigh = [Runtime.InteropServices.Marshal]::ReadByte($bstr, $lowCharOffset + 1)
      if ($highHigh -ne 0 -or $lowHigh -ne 0) { throw 'Secret must contain exactly 64 hexadecimal characters.' }

      $highNibble = Get-HexNibble $highLow
      $lowNibble = Get-HexNibble $lowLow
      $result[$index] = [byte](($highNibble -shl 4) -bor $lowNibble)
    }
    return ,$result
  }
  catch {
    [Array]::Clear($result, 0, $result.Length)
    throw
  }
  finally {
    if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  }
}

function Get-HexNibble([byte]$Value) {
  if ($Value -ge 48 -and $Value -le 57) { return [int]($Value - 48) }
  if ($Value -ge 65 -and $Value -le 70) { return [int]($Value - 55) }
  if ($Value -ge 97 -and $Value -le 102) { return [int]($Value - 87) }
  throw 'Secret must contain exactly 64 hexadecimal characters.'
}
