#!/usr/bin/env bash
# Build the helper and put it where Bench looks for it in this repo:
# apps/phone-transfer/helper/phone-helper.apk.
# Needs ANDROID_HOME (or local.properties) and a JDK 17 or 21.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$here"
if [[ -x ./gradlew ]]; then gradle=./gradlew; else gradle=gradle; fi
"$gradle" --no-daemon -q lintRelease assembleRelease "$@"
mkdir -p ../../helper
cp app/build/outputs/apk/release/app-release.apk ../../helper/phone-helper.apk
echo "Built: apps/phone-transfer/helper/phone-helper.apk"
