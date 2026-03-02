#!/usr/bin/env bash
set -euo pipefail

# Build the Android helper debug APK with minimal fuss.
#
# Usage:
#   bash apps/helper-android/scripts/build-debug-apk.sh
#   bash apps/helper-android/scripts/build-debug-apk.sh --clean
#
# Optional env vars:
#   JAVA_HOME=/usr/lib/jvm/java-21-openjdk
#   ANDROID_HOME=$HOME/Android/Sdk

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

want_clean=0
if [[ "${1:-}" == "--clean" ]]; then
  want_clean=1
fi

pick_java_home() {
  if [[ -n "${JAVA_HOME:-}" ]] && [[ -x "${JAVA_HOME}/bin/java" ]]; then
    echo "${JAVA_HOME}"
    return
  fi

  for candidate in /usr/lib/jvm/java-21-openjdk /usr/lib/jvm/java-17-openjdk; do
    if [[ -x "${candidate}/bin/java" ]]; then
      echo "${candidate}"
      return
    fi
  done

  echo ""
}

JAVA_HOME_PICKED="$(pick_java_home)"
if [[ -z "${JAVA_HOME_PICKED}" ]]; then
  echo "No suitable JDK found. Install JDK 21 or 17 and/or set JAVA_HOME." >&2
  echo "Fedora example:" >&2
  echo "  sudo dnf install -y java-21-openjdk-devel" >&2
  exit 1
fi

JAVA_VER="$("${JAVA_HOME_PICKED}/bin/java" -version 2>&1 | head -n 1 || true)"
echo "Using ${JAVA_HOME_PICKED} (${JAVA_VER})"

cd "${ROOT_DIR}"

ensure_gradle_user_home() {
  local default_home="${HOME:-}/.gradle"
  if [[ -n "${GRADLE_USER_HOME:-}" ]]; then
    return
  fi

  if [[ -n "${default_home}" ]] && mkdir -p "${default_home}/wrapper" 2>/dev/null; then
    local probe="${default_home}/wrapper/.write-test-$$"
    if touch "${probe}" 2>/dev/null; then
      rm -f "${probe}" 2>/dev/null || true
      return
    fi
  fi

  export GRADLE_USER_HOME="${ROOT_DIR}/.gradle-home"
  mkdir -p "${GRADLE_USER_HOME}"
  echo "GRADLE_USER_HOME is not writable under \$HOME; using ${GRADLE_USER_HOME}"
}

if [[ ! -f "./gradlew" ]]; then
  echo "Gradle wrapper not found. Bootstrap it first:" >&2
  echo "  JAVA_HOME=${JAVA_HOME_PICKED} bash ./scripts/bootstrap-wrapper.sh" >&2
  exit 1
fi

export JAVA_HOME="${JAVA_HOME_PICKED}"
ensure_gradle_user_home

if [[ "${want_clean}" -eq 1 ]]; then
  ./gradlew :app:clean :app:assembleDebug
else
  ./gradlew :app:assembleDebug
fi

APK_PATH="${ROOT_DIR}/app/build/outputs/apk/debug/app-debug.apk"
if [[ -f "${APK_PATH}" ]]; then
  echo "Built: ${APK_PATH}"
else
  echo "Build finished, but APK not found at: ${APK_PATH}" >&2
  exit 1
fi
