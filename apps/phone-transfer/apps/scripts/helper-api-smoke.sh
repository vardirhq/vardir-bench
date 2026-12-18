#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "usage: $0 <adb-serial> [local-port]" >&2
  exit 1
fi

SERIAL="$1"
LOCAL_PORT="${2:-27183}"
PKG="dev.madsens.phonetransfer.helper"
COMPONENT="$PKG/.MainActivity"
SERVICE="$PKG/.HelperService"

echo "[helper-smoke] serial=$SERIAL local-port=$LOCAL_PORT"
echo "[helper-smoke] ensuring adb connectivity"
adb -s "$SERIAL" get-state >/dev/null

echo "[helper-smoke] launching helper activity + service"
adb -s "$SERIAL" shell am start -n "$COMPONENT" >/dev/null || true
adb -s "$SERIAL" shell am start-foreground-service -n "$SERVICE" >/dev/null || true

echo "[helper-smoke] forwarding localhost:$LOCAL_PORT -> device:27183"
adb -s "$SERIAL" forward "tcp:$LOCAL_PORT" "tcp:27183"

base_url="http://127.0.0.1:$LOCAL_PORT"
get() {
  local path="$1"
  echo ""
  echo "GET $path"
  curl -fsS "$base_url$path"
  echo ""
}

post() {
  local path="$1"
  local body="${2:-}"
  echo ""
  echo "POST $path"
  if [[ -n "$body" ]]; then
    curl -fsS -X POST -H "Content-Type: application/json" --data "$body" "$base_url$path"
  else
    curl -fsS -X POST "$base_url$path"
  fi
  echo ""
}

get "/v1/health"
get "/v1/session"
post "/v1/session/ping"
get "/v1/permissions"
get "/v1/counts"

echo ""
echo "[helper-smoke] done"
