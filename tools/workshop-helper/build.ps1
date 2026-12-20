[CmdletBinding()]
param([switch] $Force, [string] $SourceArchive)
$ErrorActionPreference = 'Stop'
# Leaves the helper in the development checkout only. Never starts Steam or Sombra.
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$source = 'https://github.com/SteamRE/DepotDownloader.git'
$pin = 'c553ef4d60c00a4f5fd16c9fe017f569001589ff'
$patch = Join-Path $PSScriptRoot 'upstream.patch'
$policyFiles = (Join-Path $PSScriptRoot 'tests\PolicyChecks.csproj'), (Join-Path $PSScriptRoot 'tests\Program.cs')
$sessionFiles = (Join-Path $PSScriptRoot 'tests\session\SessionChecks.csproj'), (Join-Path $PSScriptRoot 'tests\session\Program.cs')
$resourceDir = Join-Path $repo 'src-tauri\resources\workshop-helper'
$resource = Join-Path $resourceDir 'DepotDownloader.exe'
$license = Join-Path $resourceDir 'LICENSE'
$stamp = Join-Path $PSScriptRoot '.build-stamp.json'
$scratch = Join-Path ([IO.Path]::GetTempPath()) ('sombra-helper-build-' + [Guid]::NewGuid().ToString('N'))
$checkout = Join-Path $scratch 'source'
$artifact = Join-Path $scratch 'publish'
$normalizedPatch = Join-Path $scratch 'upstream.patch'
$dotnet = (Get-Command dotnet.exe -CommandType Application | Select-Object -First 1).Source
$git = (Get-Command git.exe -CommandType Application | Select-Object -First 1).Source
function Invoke-Checked {
    param([string] $File, [string[]] $ArgList)
    & $File @ArgList
    if ($LASTEXITCODE -ne 0) { throw "Build step failed: $File" }
}
function Digest([string] $File) {
    (Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash.ToLowerInvariant()
}
$env:SOMBRA_WORKSHOP_HELPER_SHA256 = $null
$key = $pin + ':' + ((@($PSCommandPath, $patch) + $policyFiles + $sessionFiles | ForEach-Object { Digest $_ }) -join ':')
if (!$SourceArchive -and !$Force -and (Test-Path -LiteralPath $stamp -PathType Leaf) -and (Test-Path -LiteralPath $resource -PathType Leaf) -and (Test-Path -LiteralPath $license -PathType Leaf)) {
    try {
        $prior = Get-Content -LiteralPath $stamp -Raw | ConvertFrom-Json
        if ($prior.key -eq $key -and $prior.exe -eq (Digest $resource) -and $prior.license -eq (Digest $license)) {
            $env:SOMBRA_WORKSHOP_HELPER_SHA256 = $prior.exe
            Write-Host 'Workshop helper unchanged. Run the Sombra build from this same PowerShell session.'
            return
        }
    } catch {
        # A stale or unreadable local stamp is never an authorization to use its executable.
    }
}
New-Item -ItemType Directory -Path $scratch | Out-Null
Invoke-Checked $git @('init', '--quiet', $checkout)
Invoke-Checked $git @('-C', $checkout, 'config', 'core.autocrlf', 'false')
Invoke-Checked $git @('-C', $checkout, 'fetch', '--quiet', '--depth=1', $source, $pin)
$actual = & $git -C $checkout rev-parse FETCH_HEAD
if ($LASTEXITCODE -ne 0 -or $actual -ne $pin) { throw 'Unexpected helper source revision.' }
Invoke-Checked $git @('-C', $checkout, 'checkout', '--quiet', '--detach', $pin)
# Old Windows worktrees and exported copies may still carry a CRLF patch.
# Normalize only line endings in scratch; both Git steps use the same bytes.
$utf8 = [System.Text.UTF8Encoding]::new($false, $true)
$patchText = [System.IO.File]::ReadAllText($patch, $utf8)
[System.IO.File]::WriteAllText($normalizedPatch, $patchText.Replace("`r`n", "`n"), $utf8)
Invoke-Checked $git @('-C', $checkout, 'apply', '--unidiff-zero', '--check', $normalizedPatch)
Invoke-Checked $git @('-C', $checkout, 'apply', '--unidiff-zero', $normalizedPatch)
if ($SourceArchive) {
    Invoke-Checked $git @('-C', $checkout, 'add', '-f', '--all')
    $tree = & $git -C $checkout write-tree
    if ($LASTEXITCODE -ne 0) { throw 'Cannot snapshot helper sources' }
    Invoke-Checked $git @('-C', $checkout, 'archive', '--format=zip', "--output=$SourceArchive", $tree)
}
$checks = Join-Path $checkout 'PolicyChecks'
$session = Join-Path $checkout 'SessionChecks'
$fixture = Join-Path $scratch 'session-fixture'
$config = Join-Path $scratch 'NuGet.Config'
New-Item -ItemType Directory -Path $checks,$session,$fixture | Out-Null
Copy-Item -LiteralPath $policyFiles -Destination $checks
Copy-Item -LiteralPath $sessionFiles -Destination $session
Set-Content -LiteralPath $config -Encoding Ascii -Value '<configuration><packageSources><clear/><add key="nuget.org" value="https://api.nuget.org/v3/index.json"/></packageSources></configuration>'
Push-Location -LiteralPath $checkout
try {
    $policyProject = Join-Path $checks 'PolicyChecks.csproj'
    $sessionProject = Join-Path $session 'SessionChecks.csproj'
    foreach ($project in @($policyProject,$sessionProject)) {
        Invoke-Checked $dotnet @('restore', $project, '--configfile', $config)
    }
    Invoke-Checked $dotnet @('run', '--no-restore', '--project', $policyProject)
    Invoke-Checked $dotnet @('run', '--no-restore', '--project', $sessionProject, '--', 'write', $fixture)
    Invoke-Checked $dotnet @('run', '--no-restore', '--project', $sessionProject, '--', 'read', $fixture)
    $helperProject = 'DepotDownloader\DepotDownloader.csproj'
    Invoke-Checked $dotnet @('restore', $helperProject, '--runtime', 'win-x64', '--configfile', $config)
    Invoke-Checked $dotnet @('publish', $helperProject, '--no-restore', '--configuration', 'Release',
        '--runtime', 'win-x64', '--self-contained', 'true', '-p:PublishSingleFile=true',
        '-p:IncludeNativeLibrariesForSelfExtract=true', '--output', $artifact)
} finally {
    Pop-Location
}
$exe = Join-Path $artifact 'DepotDownloader.exe'
$hash = Digest $exe
Copy-Item -LiteralPath $exe -Destination $resource
Copy-Item -LiteralPath (Join-Path $checkout 'LICENSE') -Destination $license
@{ key = $key; exe = $hash; license = (Digest $license) } | ConvertTo-Json -Compress | Set-Content -LiteralPath $stamp -Encoding Ascii
$env:SOMBRA_WORKSHOP_HELPER_SHA256 = $hash
Write-Host 'Workshop helper built; run the Sombra Windows build from this same PowerShell session.'
