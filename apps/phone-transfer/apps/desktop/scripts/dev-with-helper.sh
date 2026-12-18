#!/usr/bin/env bash
set -euo pipefail

# Run desktop dev with PHONE_TRANSFER_HELPER_APK set.
#
# Usage:
#   bash apps/desktop/scripts/dev-with-helper.sh
#   bash apps/desktop/scripts/dev-with-helper.sh /abs/path/to/app-debug.apk
#   PHONE_TRANSFER_HELPER_APK=/abs/path/to/app-debug.apk bash apps/desktop/scripts/dev-with-helper.sh
#
# Flags:
#   --tauri   Run only Tauri dev (no Vite)
#   --both    Run Vite + Tauri (default)

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
DESKTOP_DIR="${REPO_ROOT}/apps/desktop"

mode="both"
apk_arg=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --tauri)
      mode="tauri"
      shift
      ;;
    --both)
      mode="both"
      shift
      ;;
    -*)
      echo "Unknown flag: $1" >&2
      exit 1
      ;;
    *)
      apk_arg="$1"
      shift
      ;;
  esac
done

default_apk="${REPO_ROOT}/apps/helper-android/app/build/outputs/apk/debug/app-debug.apk"
apk_path="${PHONE_TRANSFER_HELPER_APK:-}"
if [[ -n "${apk_arg}" ]]; then
  apk_path="${apk_arg}"
fi
if [[ -z "${apk_path}" ]]; then
  apk_path="${default_apk}"
fi

if command -v realpath >/dev/null 2>&1; then
  apk_path="$(realpath "${apk_path}" 2>/dev/null || echo "${apk_path}")"
fi

if [[ ! -f "${apk_path}" ]]; then
  echo "Helper APK not found: ${apk_path}" >&2
  echo "Build it first, e.g.:" >&2
  echo "  bash apps/helper-android/scripts/build-debug-apk.sh" >&2
  exit 1
fi

export PHONE_TRANSFER_HELPER_APK="${apk_path}"
echo "PHONE_TRANSFER_HELPER_APK=${PHONE_TRANSFER_HELPER_APK}"

cd "${DESKTOP_DIR}"
if [[ "${mode}" == "tauri" ]]; then
  npm run dev:tauri
else
  npm run dev:both
fi

