# Build in this helper's isolated scratch. Publishing a release requires separately approved signing.
[CmdletBinding()]
param([string] $ExpectedSignerThumbprint, [string] $OutputDirectory)
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    $out = if ($OutputDirectory) { $OutputDirectory } else { Join-Path $PSScriptRoot 'dist' }
    if ($ExpectedSignerThumbprint -and -not (Test-Path -LiteralPath (Join-Path $out "SombraWorkshopWeb.exe") -PathType Leaf)) { throw "No prebuilt helper found." }
    if (-not $ExpectedSignerThumbprint) { dotnet publish ./SombraWorkshopWeb.csproj -c Release -r win-x64 --self-contained true -p:RestoreLockedMode=true "-p:NuGetLockFilePath=$PSScriptRoot/release.packages.lock.json" --source https://api.nuget.org/v3/index.json -p:PublishSingleFile=true -p:EnableCompressionInSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:DebugType=none -p:DebugSymbols=false -o $out
    if ($LASTEXITCODE -ne 0) { throw 'Workshop Web helper build failed.' } }
    $exe = Join-Path $out 'SombraWorkshopWeb.exe'
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Single-file Workshop Web helper is missing.' }
    if ($ExpectedSignerThumbprint) {
        $signature = Get-AuthenticodeSignature -LiteralPath $exe
        if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ne $ExpectedSignerThumbprint) {
            throw 'The helper must be signed using the approved release signing workflow before generating its release digest.'
        }
        $digest = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant()
        Write-Output $digest
    } else {
        Write-Output 'Local test executable only. No release digest or signing authorization.'
    }
} finally {
    Pop-Location
}
