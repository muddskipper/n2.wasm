# Serve the built site at http://127.0.0.1:8080 (module workers and wasm need http, not file://).
Set-Location (Join-Path (Split-Path -Parent $PSScriptRoot) 'dist')
Write-Host "Open http://127.0.0.1:8080 (Ctrl+C to stop)"
python -m http.server 8080 --bind 127.0.0.1
