#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build --locked --manifest-path crates/eclipse-core/Cargo.toml --release --target wasm32-unknown-unknown
mkdir -p dist
cp web/index.html web/style.css web/*.mjs NOTICE.md LICENSE dist/
cp -r licenses dist/
npm ci --ignore-scripts --no-audit --no-fund
node scripts/bundle-j2k.mjs
cp crates/eclipse-core/target/wasm32-unknown-unknown/release/eclipse_core.wasm dist/


