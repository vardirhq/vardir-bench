#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="$ROOT_DIR/.tmp-test-build"

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"

"$ROOT_DIR/node_modules/.bin/esbuild" "$ROOT_DIR/tests/logic.spec.ts" \
  --bundle \
  --platform=node \
  --format=esm \
  --target=es2022 \
  --outfile="$OUT_DIR/logic.spec.mjs" >/dev/null

node "$OUT_DIR/logic.spec.mjs"
