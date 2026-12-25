#!/bin/sh
# 把物理編成瀏覽器用的 wasm，放到前端。改了 src/ 就要重跑（後端的測試會檢查兩邊是不是同一版）。
# 第一次要先裝：rustup target add wasm32-unknown-unknown
set -e
cd "$(dirname "$0")"
cargo rustc --release --target wasm32-unknown-unknown --crate-type cdylib \
  --config 'profile.release.lto=true' --config 'profile.release.panic="abort"' \
  --config 'profile.release.codegen-units=1' --config 'profile.release.strip=true'
cp target/wasm32-unknown-unknown/release/golf.wasm ../../frontend/src/games/minigolf/golf.wasm
ls -l ../../frontend/src/games/minigolf/golf.wasm
