# Windows PowerShell 5.1 / PowerShell 7. No system installation is required.
# To download the compiler once: .\tools\build.ps1 -FetchToolchain
[CmdletBinding()]
param([switch]$FetchToolchain)

$ErrorActionPreference = 'Stop'
Push-Location (Split-Path -Parent $PSScriptRoot)
$oldGlobal = $env:ZIG_GLOBAL_CACHE_DIR
$oldLocal = $env:ZIG_LOCAL_CACHE_DIR
try {
    $sdk = '.build/sdk'
    $compiler = "$sdk/ziglang/zig.exe"
    if (!(Test-Path -LiteralPath $compiler) -and $FetchToolchain) {
        New-Item -ItemType Directory -Force -Path $sdk | Out-Null
        # PyPI distributes the complete Zig/Clang toolchain as a standalone ZIP.
        # Both sources serve the same pinned wheel. Check it before extraction.
        $wheel = '.build/zig-0.14.1.zip'
        $path = 'packages/9d/53/b15661c6f4442c0e1ec1223c17f7a47e5cc108cb171bbdadbc675479582d/ziglang-0.14.1-py3-none-win_amd64.whl'
        $sha256 = 'e4f7e089a44d5ce34181853a90cdb8456e63c6640f5d44b844a117055326c375'
        foreach ($origin in 'https://pypi.tuna.tsinghua.edu.cn', 'https://files.pythonhosted.org') {
            & curl.exe -fsSL --max-time 300 "$origin/$path" -o $wheel
            if ($LASTEXITCODE -eq 0) { break }
        }
        if ($LASTEXITCODE -ne 0) { throw 'Download failed. Check network or install Zig 0.14.1 manually.' }
        if ((Get-FileHash -LiteralPath $wheel -Algorithm SHA256).Hash -ne $sha256) {
            throw 'Toolchain checksum mismatch.'
        }
        & tar.exe -xf $wheel -C $sdk
        if ($LASTEXITCODE -ne 0) { throw 'Cannot extract the compiler.' }
    }
    if (!(Test-Path -LiteralPath $compiler)) {
        if (!(Get-Command zig -ErrorAction SilentlyContinue)) {
            throw 'Install Zig 0.14.1, or rerun tools/build.ps1 -FetchToolchain on Windows x64.'
        }
        $compiler = 'zig'
    }
    $env:ZIG_GLOBAL_CACHE_DIR = Join-Path $PWD '.build/global'
    $env:ZIG_LOCAL_CACHE_DIR = Join-Path $PWD '.build/local'
    & $compiler c++ -target wasm32-wasi -std=c++17 -mexec-model=reactor -Os `
        -fno-exceptions -fno-rtti -DNDEBUG -DJSON_NOEXCEPTION `
        '-Wl,--export=alloc' '-Wl,--export=run' -s -Isrc `
        src/bridge.cpp src/engine.cpp -o web/engine.wasm
    if ($LASTEXITCODE -ne 0) { throw "Compilation failed ($LASTEXITCODE)." }
    Write-Output "Built web/engine.wasm ($((Get-Item web/engine.wasm).Length) bytes)"
}
finally {
    $env:ZIG_GLOBAL_CACHE_DIR = $oldGlobal
    $env:ZIG_LOCAL_CACHE_DIR = $oldLocal
    Pop-Location
}
