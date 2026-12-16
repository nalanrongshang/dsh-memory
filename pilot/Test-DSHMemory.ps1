param([switch]$Installed, [switch]$LocalJudge, [switch]$Branches, [switch]$Legacy)

$ErrorActionPreference = 'Stop'
if ($Branches -and $LocalJudge) { throw 'Run -Branches and -LocalJudge separately.' }
$exe = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\DeepSeek Harness.exe'
if (!(Test-Path -LiteralPath $exe -PathType Leaf)) { throw "DeepSeek Harness executable not found: $exe" }

$previous = @{}
$settings = @{
  ELECTRON_RUN_AS_NODE = '1'
  DSH_MEMORY_RELEASE_TEST = '1'
  DSH_MEMORY_BRANCHES_TEST = $(if ($Branches) { '1' } else { '0' })
  DSH_MEMORY_LEGACY_MATCHER = $(if ($Legacy) { '1' } else { '0' })
  DSH_MEMORY_INSTALLED = $(if ($Installed) { '1' } else { '0' })
  DSH_EXPERIENCE_CYCLE = '1'
  DSH_SEMANTIC_RECALL = '0'
  DSH_MEMORY_SEMANTIC_TEST = '0'
  DSH_MEMORY_EXPERIENCE_TEST = '0'
  DSH_MEMORY_PROJECT_JUDGE_TEST = $(if ($LocalJudge) { '1' } else { '0' })
}
try {
  foreach ($key in $settings.Keys) {
    $previous[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
    [Environment]::SetEnvironmentVariable($key, $settings[$key], 'Process')
  }
  $ErrorActionPreference = 'Continue'
  & $exe (Join-Path $PSScriptRoot 'smoke.cjs') 2>&1 | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "DSH Memory product self-check failed ($LASTEXITCODE)" }
} finally {
  foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key, $previous[$key], 'Process') }
}
