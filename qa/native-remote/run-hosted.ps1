$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:RUNNER_OS -cne 'Windows' -or $env:SOMBRA_REMOTE_QA -cne 'isolated-synthetic-only') {
    Write-Warning 'BLOCKED_NATIVE_QA: runner guards failed'; exit 77
}
Push-Location -LiteralPath $PSScriptRoot
try {
    cargo test --locked --lib
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    cargo test --locked --bin qa_driver
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    cargo build --locked --bins
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    $targetPath = Join-Path $PWD 'target/debug/qa_target.exe'
    $driverPath = Join-Path $PWD 'target/debug/qa_driver.exe'
    $target = Start-Process -FilePath $targetPath -WindowStyle Hidden -PassThru
    try {
        Start-Sleep -Milliseconds 500
        $target.Refresh()
        if ($target.HasExited) { if ($target.ExitCode -eq 77) { Write-Output 'BLOCKED_NATIVE_QA: synthetic target cannot open interactive desktop'; exit 77 }; exit $target.ExitCode }
        & $driverPath ([string]$target.Id)
        $driverExit = $LASTEXITCODE
        exit $driverExit
    } finally {
        $target.Refresh()
        if (!$target.HasExited) { Stop-Process -InputObject $target -ErrorAction SilentlyContinue }
    }
} finally { Pop-Location }
