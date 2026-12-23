param([switch]$Report)
$ErrorActionPreference = 'Stop'
$projectPath = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectPath
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
$nodePath = if ($nodeCommand) { $nodeCommand.Source } else { $null }
if (-not $nodePath) {
    $runtimePackages = Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' -ErrorAction SilentlyContinue
    foreach ($runtime in $runtimePackages) {
        $candidate = Get-ChildItem -LiteralPath (Join-Path $runtime.InstallLocation 'dependencies') -Filter node.exe -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($candidate) { $nodePath = $candidate.FullName; break }
    }
}
if (-not $nodePath) { throw 'Install Node.js 24 or newer from https://nodejs.org/ and run start.cmd again.' }
$nodeMajor = [int](& $nodePath -p 'parseInt(process.versions.node)')
if ($nodeMajor -lt 24) { throw 'Node.js 24 or newer is required. Update Node.js from https://nodejs.org/.' }
if ($Report) {
    Write-Host 'Running isolated verification and generating the English result report.'
    & $nodePath (Join-Path $projectPath 'scripts\run-result-report.mjs')
} else {
    Write-Host 'Starting Shelter Finder. Keep this window open while using the app.'
    & $nodePath (Join-Path $projectPath 'server.mjs')
}
exit $LASTEXITCODE
