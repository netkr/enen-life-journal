#!/usr/bin/env bash
# UI smoke test for Enen Life Journal on a running Android device/emulator.
#
# Proves: APK installs (overwrite), app launches, JS bundle renders the M2 UI
# (expo-router tabs + real expo-sqlite migrations/seed data).
# Usage: scripts/smoke-android.sh [serial]   (default serial: emulator-5554)
# Env overrides: ADB_BIN
#
# Hard rules: NEVER uninstall / pm clear (data loss); all adb calls use -s "$serial".
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"

# --- resolve adb ---
if [ -n "${ADB_BIN:-}" ]; then
  adb_bin="$ADB_BIN"
elif [ -n "${ANDROID_HOME:-}" ]; then
  adb_bin="$ANDROID_HOME/platform-tools/adb"
elif [ -x "$HOME/Library/Android/sdk/platform-tools/adb" ]; then
  adb_bin="$HOME/Library/Android/sdk/platform-tools/adb"
else
  echo "FAIL: no adb found (set ADB_BIN or ANDROID_HOME)" >&2
  exit 1
fi

serial="${1:-emulator-5554}"
package="com.luxn.enenlifejournal"
APK="$PROJECT_DIR/android/app/build/outputs/apk/release/app-release.apk"
OUT_DIR="$PROJECT_DIR/smoke-out"
DEVICE_XML="/sdcard/enen-smoke.xml"

if [ ! -f "$APK" ]; then
  echo "FAIL: APK not found: $APK (run scripts/build-android.sh first)" >&2
  exit 1
fi
if ! "$adb_bin" -s "$serial" get-state >/dev/null 2>&1; then
  echo "FAIL: device '$serial' not reachable (is the emulator running?)" >&2
  exit 1
fi

mkdir -p "$OUT_DIR"

fail_reason=""

# --- [1/8] overwrite install (never uninstall) ---
echo "[1/8] adb install -r ..."
if install_out="$("$adb_bin" -s "$serial" install -r "$APK" 2>&1)" && grep -q '^Success' <<<"$install_out"; then
  echo "      install: OK"
else
  echo "FAIL: install -r failed:" >&2
  echo "$install_out" >&2
  exit 1
fi

# --- [2/8] prove it is really installed (version + lastUpdateTime vs APK mtime) ---
echo "[2/8] dumpsys package (versionName/versionCode/lastUpdateTime) ..."
pkg_info="$("$adb_bin" -s "$serial" shell dumpsys package "$package" 2>/dev/null |
  grep -E 'versionName|versionCode|lastUpdateTime' | tr -d '\r')" || true
if [ -z "$pkg_info" ]; then
  echo "FAIL: package $package not found after install (dumpsys matched nothing)" >&2
  exit 1
fi
echo "$pkg_info" | sed 's/^/      /'

last_update="$(sed -n 's/.*lastUpdateTime=//p' <<<"$pkg_info" | head -1 | tr -d '\r' | sed -E 's/[[:space:]]+$//')"
if [ -z "$last_update" ]; then
  echo "FAIL: could not read lastUpdateTime from dumpsys" >&2
  exit 1
fi

apk_mtime="$(stat -f %m "$APK")"
device_tz="$("$adb_bin" -s "$serial" shell getprop persist.sys.timezone | tr -d '\r\n')"
install_epoch="$(TZ="$device_tz" date -j -f '%Y-%m-%d %H:%M:%S' "$last_update" '+%s' 2>/dev/null || true)"
if [ -z "$install_epoch" ]; then
  # fallback: parse in host timezone
  install_epoch="$(date -j -f '%Y-%m-%d %H:%M:%S' "$last_update" '+%s' 2>/dev/null || true)"
fi
if [ -z "$install_epoch" ]; then
  echo "FAIL: cannot parse lastUpdateTime '$last_update'" >&2
  exit 1
fi
if [ "$install_epoch" -lt "$apk_mtime" ]; then
  echo "FAIL: lastUpdateTime ($last_update) is older than APK mtime ($(date -r "$apk_mtime" '+%Y-%m-%d %H:%M:%S')) - stale install" >&2
  exit 1
fi
echo "      install freshness: OK (lastUpdateTime $last_update >= APK mtime)"

# --- [3/8] cold start ---
echo "[3/8] am force-stop + am start -W ..."
"$adb_bin" -s "$serial" shell am force-stop "$package"
# Clear the log buffer so the step-7 crash check only sees THIS launch window.
"$adb_bin" -s "$serial" shell logcat -c 2>/dev/null || true
start_out="$("$adb_bin" -s "$serial" shell am start -W -n "$package/.MainActivity")"
echo "$start_out" | sed 's/^/      /'
if ! grep -q '^Status: ok' <<<"$start_out"; then
  echo "FAIL: am start did not report 'Status: ok'" >&2
  exit 1
fi
sleep 3 # give the JS bundle time to render the first frame

# --- [4/8] uiautomator dump (known to time out occasionally -> retry once) ---
echo "[4/8] uiautomator dump ..."
dump_ok=0
for attempt in 1 2; do
  if "$adb_bin" -s "$serial" shell "uiautomator dump $DEVICE_XML && test -s $DEVICE_XML" >/dev/null 2>&1; then
    dump_ok=1
    break
  fi
  echo "      attempt $attempt failed, retrying..."
  sleep 3
done
if [ "$dump_ok" -ne 1 ]; then
  echo "FAIL: uiautomator dump failed twice" >&2
  exit 1
fi
ui_xml="$("$adb_bin" -s "$serial" shell cat "$DEVICE_XML" | tr -d '\r')"

# --- [5/8] assert the three testIDs and their text content ---
# home-title lives on the 首页 tab (the initially active one); db-user-version /
# db-activity-types live on the 我的 tab, so the smoke taps over to it first.
# db-user-version must read "schema v1" and db-activity-types "活动类型 23":
# that proves the real expo-sqlite migration (v1) and seed (23 rows) ran on device.
echo "[5/8] assert testIDs + text (home-title / db-user-version / db-activity-types) ..."

assert_testid_text() {
  # $1 = dump xml, $2 = testID, $3 = expected substring of the node's text
  local node text
  node="$(printf '%s\n' "$1" | sed 's/></>\n</g' | grep "resource-id=\"$2\"" | head -1)"
  if [ -z "$node" ]; then
    echo "FAIL: testID '$2' missing from uiautomator dump" >&2
    return 1
  fi
  text="$(sed -E -n 's/.* text="([^"]*)".*/\1/p' <<<"$node")"
  if [ -z "$text" ] || ! grep -qF -- "$3" <<<"$text"; then
    echo "FAIL: testID '$2' text is '$text', expected it to contain '$3'" >&2
    return 1
  fi
}

dump_fail_summary() {
  echo "      dump summary (first 30 nodes):" >&2
  printf '%s\n' "$1" | sed 's/></>\n</g' | head -30 | sed 's/^/        /' >&2
}

if ! assert_testid_text "$ui_xml" home-title 恩恩日记; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      home-title present, text contains 恩恩日记: OK"

# switch to the 我的 tab (bounds parsed from the dump; no hardcoded coordinates)
mine_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*我的' | head -1)"
if [ -z "$mine_node" ]; then
  echo "FAIL: 我的 tab node not found in dump" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
mine_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$mine_node")"
if [ -z "$mine_bounds" ]; then
  echo "FAIL: 我的 tab node has no parsable bounds: $mine_node" >&2
  exit 1
fi
read -r tap_x1 tap_y1 tap_x2 tap_y2 <<<"$mine_bounds"
tap_x=$(( (tap_x1 + tap_x2) / 2 ))
tap_y=$(( (tap_y1 + tap_y2) / 2 ))
echo "      tapping 我的 tab at (${tap_x}, ${tap_y}) ..."
"$adb_bin" -s "$serial" shell input tap "$tap_x" "$tap_y"
sleep 2

# re-dump on the 我的 tab (retry once, same strategy as [4/8])
mine_dump_ok=0
for attempt in 1 2; do
  if "$adb_bin" -s "$serial" shell "uiautomator dump $DEVICE_XML && test -s $DEVICE_XML" >/dev/null 2>&1; then
    mine_dump_ok=1
    break
  fi
  echo "      attempt $attempt failed, retrying..."
  sleep 3
done
if [ "$mine_dump_ok" -ne 1 ]; then
  echo "FAIL: uiautomator dump failed twice on 我的 tab" >&2
  exit 1
fi
ui_xml_mine="$("$adb_bin" -s "$serial" shell cat "$DEVICE_XML" | tr -d '\r')"

assert_fail=0
assert_testid_text "$ui_xml_mine" db-user-version v1 || assert_fail=1
assert_testid_text "$ui_xml_mine" db-activity-types 23 || assert_fail=1
if [ "$assert_fail" -ne 0 ]; then
  dump_fail_summary "$ui_xml_mine"
  exit 1
fi
echo "      db-user-version contains v1, db-activity-types contains 23: OK"

# --- [6/8] measure home-title width from bounds (no eyeballing) ---
echo "[6/8] parse home-title bounds ..."
title_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep 'resource-id="home-title"' | head -1)"
if [ -z "$title_node" ]; then
  echo "FAIL: home-title node not found in dump" >&2
  exit 1
fi
title_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$title_node")"
if [ -z "$title_bounds" ]; then
  echo "FAIL: home-title node has no parsable bounds: $title_node" >&2
  exit 1
fi
title_width="$(awk '{print $3 - $1}' <<<"$title_bounds")"
if ! [[ "$title_width" =~ ^[0-9]+$ ]] || [ "$title_width" -le 0 ]; then
  echo "FAIL: home-title width is '$title_width' (bounds: $title_bounds), expected > 0" >&2
  exit 1
fi
echo "      home-title width: ${title_width}px (bounds: $title_bounds) OK"

# --- [7/8] crash / ANR check in logcat (snapshot before exit) ---
# Pattern is intentionally narrower than 'FATAL|AndroidRuntime|ANR|Force finishing':
#  - our own adb shell tools (uiautomator/am/dumpsys) emit benign D/I 'AndroidRuntime'
#    startup lines, so only ERROR-priority 'E AndroidRuntime' (crash traces) count;
#  - bare 'ANR' substring-matched unrelated lines (e.g. 'canReshow...'), hence \bANR\b.
echo "[7/8] logcat -d -t 3000 | grep crash keywords ..."
log_hits="$("$adb_bin" -s "$serial" logcat -d -t 3000 2>/dev/null |
  grep -iE 'FATAL|E AndroidRuntime|\bANR\b|Force finishing' || true)"
if [ -n "$log_hits" ]; then
  fail_reason="logcat hit crash/ANR keywords"
  echo "FAIL: logcat contains FATAL/AndroidRuntime/ANR/Force-finishing lines:" >&2
  echo "$log_hits" | head -30 | sed 's/^/        /' >&2
fi

# --- [8/8] screenshot (also kept as evidence on failure) ---
echo "[8/8] screenshot ..."
ts="$(date +%Y%m%d-%H%M%S)"
shot="$OUT_DIR/smoke-$ts.png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke.png "$shot" >/dev/null

if [ -n "$fail_reason" ]; then
  echo "FAIL: $fail_reason (screenshot: $shot)"
  exit 1
fi

echo "PASS: install/launch/render OK - testIDs + width(${title_width}px) verified, logcat clean, screenshot: $shot"
