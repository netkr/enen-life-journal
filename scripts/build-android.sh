#!/usr/bin/env bash
# Build the signed release APK for Enen Life Journal.
#
# Usage: scripts/build-android.sh [extra gradle args...]
#   e.g. scripts/build-android.sh --dry-run
#   SKIP_PREBUILD=1 scripts/build-android.sh
#
# JAVA_HOME resolution order (fails loudly, no silent fallback):
#   1. JAVA_HOME already set in the environment
#   2. scripts/.local.env (sourced if present)
#   3. otherwise: clear error + exit 1
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"

# --- 1. Resolve JAVA_HOME ---
if [ -z "${JAVA_HOME:-}" ] && [ -f "$PROJECT_DIR/scripts/.local.env" ]; then
  # Local machine config (gitignored). Contains `export KEY=...` lines only.
  # shellcheck source=/dev/null
  source "$PROJECT_DIR/scripts/.local.env"
fi

if [ -z "${JAVA_HOME:-}" ]; then
  echo "ERROR: JAVA_HOME is not set and scripts/.local.env does not define it." >&2
  echo "Create scripts/.local.env containing (quote paths with spaces):" >&2
  echo "  export JAVA_HOME='/path/to/jdk'" >&2
  exit 1
fi

if [ ! -x "$JAVA_HOME/bin/java" ]; then
  echo "ERROR: \$JAVA_HOME/bin/java is missing or not executable: $JAVA_HOME/bin/java" >&2
  exit 1
fi
echo "JAVA_HOME: $JAVA_HOME"

# --- 2. Verify the release signing credentials exist (never silently degrade) ---
SIGNING_PROPERTIES="${ENEN_SIGNING_PROPERTIES:-$HOME/.config/enen-life-journal/release-signing.properties}"
if [ ! -f "$SIGNING_PROPERTIES" ]; then
  echo "ERROR: release signing properties file not found: $SIGNING_PROPERTIES" >&2
  echo "Generate the keystore + properties file first (see the release signing setup notes)." >&2
  exit 1
fi
echo "Signing properties: $SIGNING_PROPERTIES"

# --- 3. Type check (abort on failure) ---
npx tsc --noEmit

# --- 4. Sync the native project from app.json (unless skipped) ---
if [ "${SKIP_PREBUILD:-0}" != "1" ]; then
  npx expo prebuild -p android
else
  echo "SKIP_PREBUILD=1 -> skipping expo prebuild"
fi

# --- 5. Signed release build (extra CLI args are passed through to gradle) ---
if [ ! -x "$PROJECT_DIR/android/gradlew" ]; then
  echo "ERROR: android/gradlew not found - run 'npx expo prebuild -p android' first." >&2
  exit 1
fi
"$PROJECT_DIR/android/gradlew" -p android assembleRelease "$@"

# --- 6. Report the artifact ---
APK="$PROJECT_DIR/android/app/build/outputs/apk/release/app-release.apk"
if [ -f "$APK" ]; then
  echo ""
  echo "APK ready: $APK ($(du -h "$APK" | cut -f1))"
  echo "Next: verify the package with aapt2, e.g.:"
  echo "  \"\$ANDROID_HOME/build-tools/<version>/aapt2\" dump badging \"$APK\""
else
  # Gradle succeeded but produced no APK - normal for `--dry-run` style runs.
  echo "NOTE: gradle succeeded but no APK at $APK (expected for --dry-run runs)."
fi
