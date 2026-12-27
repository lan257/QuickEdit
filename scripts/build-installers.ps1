$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $version = (Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).version
    $folder = 'src-tauri/target/release/bundle/nsis'
    $setup = "QuickEdit_${version}_x64-setup.exe"
    $output = 'src-tauri/target/release/installers'
    New-Item -ItemType Directory -Force -Path $output | Out-Null
    pnpm.cmd tauri build --bundles nsis
    if ($LASTEXITCODE) { throw 'NSIS build failed' }
    Copy-Item -LiteralPath "$folder/$setup" -Destination "$output/QuickEdit-$version-x64-setup.exe"
    pnpm.cmd tauri bundle --bundles nsis --config src-tauri/windows/guide.json
    if ($LASTEXITCODE) { throw 'NSIS guide bundle failed' }
    Copy-Item -LiteralPath "$folder/$setup" -Destination "$output/QuickEdit-$version-x64-guide-setup.exe"
} finally {
    Pop-Location
}
