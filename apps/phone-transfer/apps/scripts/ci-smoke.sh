#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "[smoke] desktop web build"
(
  cd "$ROOT_DIR/desktop"
  npm run build
  npm run test:logic
)

echo "[smoke] tauri backend checks + unit tests"
(
  cd "$ROOT_DIR/desktop/src-tauri"
  cargo check
  cargo test
)

echo "[smoke] helper android debug assemble"
(
  cd "$ROOT_DIR/helper-android"
  ./gradlew :app:assembleDebug
)

echo "[smoke] done"
