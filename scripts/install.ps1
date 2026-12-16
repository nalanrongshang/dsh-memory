param(
  [string]$Profile = 'desktop'
)

$ErrorActionPreference = 'Stop'
$plugin = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$manifest = Join-Path $plugin 'package.json'
if (-not (Test-Path -LiteralPath $manifest -PathType Leaf)) {
  throw "dsh-memory package.json not found: $manifest"
}
$package = Get-Content -Raw -LiteralPath $manifest -Encoding UTF8 | ConvertFrom-Json
if ($package.name -ne 'dsh-memory') { throw "Unexpected package name: $($package.name)" }

$dsh = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd'
if (-not (Test-Path -LiteralPath $dsh -PathType Leaf)) {
  throw "DeepSeek Harness CLI not found: $dsh. Start DSH Desktop once and check the installation path."
}

& $dsh plugin --profile $Profile add $plugin
if ($LASTEXITCODE -ne 0) { throw "DSH plugin installation failed with exit code $LASTEXITCODE" }

$profileFile = Join-Path $HOME ".dsh\profiles\$Profile\package.json"
if (-not (Test-Path -LiteralPath $profileFile -PathType Leaf)) {
  throw "DSH profile not found: $profileFile"
}
$config = Get-Content -Raw -LiteralPath $profileFile -Encoding UTF8 | ConvertFrom-Json
$bundles = @($config.dsh.profile.bundles)
if ($bundles -notcontains 'dsh-memory') {
  $config.dsh.profile.bundles = @($bundles + 'dsh-memory')
  $temporary = "$profileFile.dsh-memory.tmp"
  $json = $config | ConvertTo-Json -Depth 30
  [IO.File]::WriteAllText($temporary, $json, (New-Object Text.UTF8Encoding($false)))
  Move-Item -LiteralPath $temporary -Destination $profileFile -Force
}

Write-Host "Installed dsh-memory $($package.version) into profile '$Profile'."
Write-Host 'Fully quit and reopen DSH (including the tray icon) before use.'
Write-Host ("Database: " + (Join-Path $env:LOCALAPPDATA 'DSH-Memory\recall.sqlite'))
