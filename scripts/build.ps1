# Build the wasm (scalar + SIMD) and assemble the static site in dist/.
# Usage: pwsh scripts/build.ps1 [-NoOpt] [-Out target/site-name]
param([switch]$NoOpt, [string]$Out = 'dist')
$ErrorActionPreference = 'Stop'
if ($Out -notmatch '^(dist|target/site-[\w-]+)$') { throw '-Out is emptied first, so it must be dist or target/site-<name>' }
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

cargo build -p celegan_wasm --release --target wasm32-unknown-unknown
if ($LASTEXITCODE) { throw 'scalar build failed' }

$env:RUSTFLAGS = '-C target-feature=+simd128'
cargo build -p celegan_wasm --release --target wasm32-unknown-unknown --target-dir target/wasm-simd
$code = $LASTEXITCODE
Remove-Item Env:RUSTFLAGS
if ($code) { throw 'simd build failed' }

# Empty the folder rather than deleting it: a dev server may be using it as its working directory.
if (-not (Test-Path $Out)) { New-Item -ItemType Directory $Out | Out-Null }
Get-ChildItem $Out -Force | Remove-Item -Recurse -Force
node tools/build_about.mjs  # docs/how-it-works.md -> web/about.html (LaTeX rendered with KaTeX)
Copy-Item web/* $Out -Recurse -Exclude test
Copy-Item core/data/meta.json $Out/meta.json
Copy-Item core/data/reactions.json $Out/reactions.json
Copy-Item target/wasm32-unknown-unknown/release/celegan_wasm.wasm $Out/celegan_scalar.wasm
Copy-Item target/wasm-simd/wasm32-unknown-unknown/release/celegan_wasm.wasm $Out/celegan_simd.wasm

if (-not $NoOpt) {
  $wasmopt = Join-Path $root 'node_modules/.bin/wasm-opt.cmd'
  if (Test-Path $wasmopt) {
    foreach ($f in 'celegan_scalar', 'celegan_simd') {
      & $wasmopt -O3 --enable-simd --enable-bulk-memory --enable-nontrapping-float-to-int "$Out/$f.wasm" -o "$Out/$f.wasm"
      if ($LASTEXITCODE) { throw "wasm-opt failed on $f" }
    }
  } else { Write-Warning 'wasm-opt not installed (npm i binaryen): skipping size/speed pass' }
}
Get-ChildItem $Out -File | Select-Object Name, Length | Format-Table | Out-String | Write-Host
