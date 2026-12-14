# Builds the Microsoft Store package (unsigned; the Store signs it).
#
#   scripts/pack-msix.ps1 -Version 1.1.0
#   scripts/pack-msix.ps1 -Version 1.1.0 -Certificate test.pfx -CertificatePassword pass   # to install it locally or run the certification kit
#
# Needs Rust, Node and the Windows SDK (makeappx.exe and makepri.exe), the same
# tools Wordwright's pack-msix.ps1 uses. Every upload needs a higher -Version.
param(
    [string]$Version = "1.1.0",
    [string]$MakeAppx,
    [string]$Certificate,
    [string]$CertificatePassword,
    [switch]$SkipBuild
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$stage = Join-Path $root "packaging/stage"
$output = Join-Path $root "Releases"
$packageName = "SpareRoom-$Version-x64.msix"

function Find-Tool($name) {
    if ($MakeAppx -and $name -eq "makeappx.exe") { return $MakeAppx }
    $c = @()
    $c += Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\$name" -ErrorAction SilentlyContinue
    $c += Get-ChildItem "$env:USERPROFILE\.nuget\packages\microsoft.windows.sdk.buildtools\*\bin\*\x64\$name" -ErrorAction SilentlyContinue
    $f = $c | Sort-Object FullName -Descending | Select-Object -First 1
    if (-not $f) { throw "$name was not found. Install the Windows SDK packaging tools." }
    return $f.FullName
}
$makeappx = Find-Tool "makeappx.exe"
$makepri = Join-Path (Split-Path -Parent $makeappx) "makepri.exe"

# 1. The app, built without the NSIS installer.
if (-not $SkipBuild) {
    bash (Join-Path $root "scripts/verify-offline.sh")
    if ($LASTEXITCODE -ne 0) { throw "offline check failed" }
    Push-Location (Join-Path $root "src-tauri")
    npx --yes @tauri-apps/cli@2 build --no-bundle
    if ($LASTEXITCODE -ne 0) { throw "tauri build failed" }
    Pop-Location
}
$bin = Join-Path $root "src-tauri/target/release"

# 2. Stage: the exe, WebView2Loader.dll if this toolchain needs it, the tiles and the manifest.
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null
Copy-Item (Join-Path $bin "spare-room.exe") $stage
if (Test-Path (Join-Path $bin "WebView2Loader.dll")) { Copy-Item (Join-Path $bin "WebView2Loader.dll") $stage }
Copy-Item (Join-Path $root "packaging/Assets") (Join-Path $stage "Assets") -Recurse

$identityVersion = (@($Version.Split('.') + '0', '0', '0', '0') | Select-Object -First 4) -join '.'
$manifestPath = Join-Path $stage "AppxManifest.xml"
$manifest = [System.IO.File]::ReadAllText((Join-Path $root "packaging/AppxManifest.xml"))
$manifest = [regex]::Replace($manifest, '(<Identity\b[^>]*?Version=")[^"]*(")', '${1}' + $identityVersion + '${2}')
[System.IO.File]::WriteAllText($manifestPath, $manifest, (New-Object System.Text.UTF8Encoding($false)))
Write-Output "Packaging Spare Room $Version (identity version $identityVersion)"

# 3. resources.pri, so Windows uses the scaled and unplated tiles.
$priConfig = Join-Path $root "packaging/stage-priconfig.xml"
& $makepri createconfig /cf $priConfig /dq en-US /o | Out-Null
if ($LASTEXITCODE -ne 0) { throw "makepri createconfig failed" }
[xml]$config = Get-Content $priConfig
$p = $config.SelectSingleNode("//packaging"); if ($p) { [void]$p.ParentNode.RemoveChild($p) }
$config.Save($priConfig)
& $makepri new /pr $stage /cf $priConfig /mn $manifestPath /of (Join-Path $stage "resources.pri") /o | Out-Null
if ($LASTEXITCODE -ne 0) { throw "makepri new failed" }
Remove-Item $priConfig

# 4. Pack.
New-Item -ItemType Directory -Path $output -Force | Out-Null
$msix = Join-Path $output $packageName
& $makeappx pack /o /d $stage /p $msix
if ($LASTEXITCODE -ne 0) { throw "makeappx pack failed" }

if ($Certificate) {
    $signtool = Join-Path (Split-Path -Parent $makeappx) "signtool.exe"
    & $signtool sign /fd SHA256 /a /f $Certificate /p $CertificatePassword $msix
    if ($LASTEXITCODE -ne 0) { throw "signing failed" }
}
Write-Output "Built $msix"
