[CmdletBinding()]
param([string]$Zig = 'zig')
$ErrorActionPreference = 'Stop'
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    & $Zig c++ -target wasm32-wasi -std=c++17 -mexec-model=reactor -Os -fno-exceptions -fno-rtti -DNDEBUG -DJSON_NOEXCEPTION '-Wl,--export=alloc' '-Wl,--export=run' -s -Icpp cpp/bridge.cpp cpp/engine.cpp -o cpp/engine.wasm
    if ($LASTEXITCODE -ne 0) { throw 'WASI build failed' }
    Copy-Item -LiteralPath cpp/engine.wasm -Destination public/live/engine.wasm
} finally { Pop-Location }
