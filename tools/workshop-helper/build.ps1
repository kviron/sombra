param()
$ErrorActionPreference = 'Stop'
# Leaves the helper in the development checkout only. Does not install or launch
# it, start Steam, log in, publish a release or touch any installed Sombra.
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$source = 'https://github.com/SteamRE/DepotDownloader.git'
$pin = 'c553ef4d60c00a4f5fd16c9fe017f569001589ff'
$scratch = Join-Path ([IO.Path]::GetTempPath()) ('sombra-helper-build-' + [Guid]::NewGuid().ToString('N'))
$checkout = Join-Path $scratch 'source'
$artifact = Join-Path $scratch 'publish'
$dotnet = (Get-Command dotnet.exe -CommandType Application).Source
$git = (Get-Command git.exe -CommandType Application).Source
function Invoke-Checked {
    param([string] $File, [string[]] $ArgList)
    & $File @ArgList
    if ($LASTEXITCODE -ne 0) { throw "Build step failed: $File" }
}
New-Item -ItemType Directory -Path $scratch | Out-Null
Invoke-Checked $git @('init', '--quiet', $checkout)
Invoke-Checked $git @('-C', $checkout, 'config', 'core.autocrlf', 'false')
Invoke-Checked $git @('-C', $checkout, 'fetch', '--quiet', '--depth=1', $source, $pin)
$actual = & $git -C $checkout rev-parse FETCH_HEAD
if ($LASTEXITCODE -ne 0 -or $actual -ne $pin) { throw 'Unexpected helper source revision.' }
Invoke-Checked $git @('-C', $checkout, 'checkout', '--quiet', '--detach', $pin)
Invoke-Checked $git @('-C', $checkout, 'apply', '--unidiff-zero', '--check', (Join-Path $PSScriptRoot 'upstream.patch'))
Invoke-Checked $git @('-C', $checkout, 'apply', '--unidiff-zero', (Join-Path $PSScriptRoot 'upstream.patch'))
$checks = Join-Path $checkout 'PolicyChecks'
New-Item -ItemType Directory -Path $checks | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'tests\PolicyChecks.csproj'), (Join-Path $PSScriptRoot 'tests\Program.cs') -Destination $checks
Push-Location -LiteralPath $checkout
try {
    Invoke-Checked $dotnet @('run', '--project', (Join-Path $checks 'PolicyChecks.csproj'))
    Invoke-Checked $dotnet @('publish', 'DepotDownloader\DepotDownloader.csproj', '--configuration', 'Release',
        '--runtime', 'win-x64', '--self-contained', 'true', '-p:PublishSingleFile=true',
        '-p:IncludeNativeLibrariesForSelfExtract=true', '--output', $artifact)
} finally {
    Pop-Location
}
$exe = Join-Path $artifact 'DepotDownloader.exe'
$resource = Join-Path $repo 'src-tauri\resources\workshop-helper\DepotDownloader.exe'
$hash = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant()
Copy-Item -LiteralPath $exe -Destination $resource
Copy-Item -LiteralPath (Join-Path $checkout 'LICENSE') -Destination (Join-Path (Split-Path -Parent $resource) 'LICENSE')
$env:SOMBRA_WORKSHOP_HELPER_SHA256 = $hash
Write-Host 'Workshop helper built; run the Sombra Windows build from this same PowerShell session.'
