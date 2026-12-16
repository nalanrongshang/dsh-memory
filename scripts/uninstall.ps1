param(
  [string]$Profile = 'desktop',
  [switch]$KeepData
)

$ErrorActionPreference = 'Stop'
$dsh = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd'
if (-not (Test-Path -LiteralPath $dsh -PathType Leaf)) { throw "DeepSeek Harness CLI not found: $dsh" }
& $dsh plugin --profile $Profile remove dsh-memory
if ($LASTEXITCODE -ne 0) { throw "DSH plugin removal failed with exit code $LASTEXITCODE" }

$profileFile = Join-Path $HOME ".dsh\profiles\$Profile\package.json"
if (Test-Path -LiteralPath $profileFile -PathType Leaf) {
  $config = Get-Content -Raw -LiteralPath $profileFile -Encoding UTF8 | ConvertFrom-Json
  $config.dsh.profile.bundles = @($config.dsh.profile.bundles | Where-Object { $_ -ne 'dsh-memory' })
  $json = $config | ConvertTo-Json -Depth 30
  $temporary = "$profileFile.dsh-memory.tmp"
  [IO.File]::WriteAllText($temporary, $json, (New-Object Text.UTF8Encoding($false)))
  Move-Item -LiteralPath $temporary -Destination $profileFile -Force
}

Write-Host 'Removed dsh-memory from the DSH profile. Fully quit and reopen DSH.'
if (-not $KeepData) {
  Write-Host 'The memory database was kept. Delete %LOCALAPPDATA%\DSH-Memory only after backing it up and confirming it is no longer needed.'
}
