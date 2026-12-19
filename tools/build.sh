#!/bin/sh
# macOS / Linux: sh tools/build.sh
# 需要本机 Zig 0.14.1。编译参数与 Windows 版一致，尚未在 macOS / Linux 实机验证。
set -eu
cd "$(dirname "$0")/.."
if ! command -v zig >/dev/null 2>&1; then
  echo "Install Zig 0.14.1 and put zig on PATH." >&2
  exit 1
fi
if [ "$(zig version)" != 0.14.1 ]; then
  echo "Warning: this project was tested with Zig 0.14.1." >&2
fi
export ZIG_GLOBAL_CACHE_DIR="$PWD/.build/global"
export ZIG_LOCAL_CACHE_DIR="$PWD/.build/local"
zig c++ -target wasm32-wasi -std=c++17 -mexec-model=reactor -Os \
  -fno-exceptions -fno-rtti -DNDEBUG -DJSON_NOEXCEPTION \
  -Wl,--export=alloc -Wl,--export=run -s -Isrc \
  src/bridge.cpp src/engine.cpp -o web/engine.wasm
echo "Built web/engine.wasm ($(wc -c < web/engine.wasm) bytes)"
