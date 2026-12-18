#!/usr/bin/env bash
set -euo pipefail

# Bootstraps a Gradle wrapper for this project without Android Studio.
# Requires: curl, unzip, and a working JDK (recommend JDK 17).
#
# Usage:
#   cd apps/helper-android
#   JAVA_HOME=/usr/lib/jvm/java-17-openjdk ./scripts/bootstrap-wrapper.sh

GRADLE_VERSION="${GRADLE_VERSION:-8.7}"
DIST="gradle-${GRADLE_VERSION}-bin.zip"
URL="https://services.gradle.org/distributions/${DIST}"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ ! -d "${ROOT_DIR}" ]]; then
  echo "Failed to locate project root." >&2
  exit 1
fi

if [[ -z "${JAVA_HOME:-}" ]]; then
  echo "JAVA_HOME is not set. Set it to a JDK install (recommend JDK 17)." >&2
  exit 1
fi

if [[ ! -x "${JAVA_HOME}/bin/java" ]]; then
  echo "JAVA_HOME does not look like a JDK: ${JAVA_HOME} (missing bin/java)" >&2
  exit 1
fi

# Kotlin DSL / toolchain parsing can choke on very new JDK version strings (e.g. 25.x).
JAVA_VERSION_STR="$("${JAVA_HOME}/bin/java" -version 2>&1 | head -n 1 || true)"
JAVA_MAJOR="$(echo "${JAVA_VERSION_STR}" | sed -n 's/.*version \"\([0-9]\+\).*/\1/p')"
if [[ -n "${JAVA_MAJOR}" ]] && [[ "${JAVA_MAJOR}" -ge 25 ]]; then
  echo "Detected Java ${JAVA_MAJOR} from: ${JAVA_VERSION_STR}" >&2
  echo "Use JDK 17 or 21 for this project (Java 25+ can break Gradle Kotlin DSL)." >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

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

ensure_gradle_user_home

echo "Downloading ${URL}"
curl -L -o "${TMP_DIR}/gradle.zip" "${URL}"
unzip -q "${TMP_DIR}/gradle.zip" -d "${TMP_DIR}"

echo "Generating wrapper (Gradle ${GRADLE_VERSION})"
cd "${ROOT_DIR}"
"${TMP_DIR}/gradle-${GRADLE_VERSION}/bin/gradle" -Dorg.gradle.java.home="${JAVA_HOME}" wrapper

echo "Done. Build with:"
echo "  ./gradlew :app:assembleDebug"
