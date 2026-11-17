#!/usr/bin/env bash
# UI smoke test for Enen Life Journal on a running Android device/emulator.
#
# Proves: APK installs (overwrite), app launches, first-run onboarding saves a
# baby profile to real expo-sqlite, and home renders the hero (name + exact age).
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

# --- [5/8] first-run onboarding: fill baby profile, save, assert home hero ---
# NOTE: this step assumes an EMPTY baby_profile (first-run onboarding). If the
# profile was already saved on this device, cold start lands on home directly
# and this step fails; `adb shell pm clear com.luxn.enenlifejournal` resets it.
# input text only supports ASCII, hence the ASCII name and YYYY-MM-DD date.
echo "[5/8] fill baby profile (onboarding) -> save -> assert home hero ..."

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

# exists-only check (assert_testid_text also requires non-empty text, which an
# untouched TextInput does not have yet)
assert_testid_exists() {
  # $1 = dump xml, $2 = testID
  if [ -z "$(printf '%s\n' "$1" | sed 's/></>\n</g' | grep "resource-id=\"$2\"" | head -1)" ]; then
    echo "FAIL: testID '$2' missing from uiautomator dump" >&2
    return 1
  fi
}

# center coordinates ("x y") of a testID's node, parsed from its dump bounds
# (never hardcode tap coordinates)
center_of() {
  local node bounds
  node="$(printf '%s\n' "$1" | sed 's/></>\n</g' | grep "resource-id=\"$2\"" | head -1)"
  if [ -z "$node" ]; then
    echo "FAIL: testID '$2' missing from uiautomator dump" >&2
    return 1
  fi
  bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$node")"
  if [ -z "$bounds" ]; then
    echo "FAIL: testID '$2' node has no parsable bounds: $node" >&2
    return 1
  fi
  read -r bx1 by1 bx2 by2 <<<"$bounds"
  echo "$(( (bx1 + bx2) / 2 )) $(( (by1 + by2) / 2 ))"
}

# fresh uiautomator dump into $ui_xml (retry once, same strategy as [4/8])
fresh_dump() {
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
    return 1
  fi
  ui_xml="$("$adb_bin" -s "$serial" shell cat "$DEVICE_XML" | tr -d '\r')"
}

if ! assert_testid_exists "$ui_xml" profile-name; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      profile-name present: OK"

# tap profile-name -> type the name -> close the keyboard (BACK only hides the
# IME here because it is guaranteed open after tapping the field)
coords="$(center_of "$ui_xml" profile-name)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r tap_x tap_y <<<"$coords"
echo "      tapping profile-name at (${tap_x}, ${tap_y}) ..."
"$adb_bin" -s "$serial" shell input tap "$tap_x" "$tap_y"
sleep 1
"$adb_bin" -s "$serial" shell input text Enen
sleep 1
"$adb_bin" -s "$serial" shell input keyevent 4
sleep 1

# tap profile-birthday -> type the birthday -> close the keyboard
coords="$(center_of "$ui_xml" profile-birthday)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r tap_x tap_y <<<"$coords"
echo "      tapping profile-birthday at (${tap_x}, ${tap_y}) ..."
"$adb_bin" -s "$serial" shell input tap "$tap_x" "$tap_y"
sleep 1
"$adb_bin" -s "$serial" shell input text 2025-04-25
sleep 1
"$adb_bin" -s "$serial" shell input keyevent 4
sleep 1

# tap save; after saving the app returns to home
coords="$(center_of "$ui_xml" profile-save)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r tap_x tap_y <<<"$coords"
echo "      tapping profile-save at (${tap_x}, ${tap_y}) ..."
"$adb_bin" -s "$serial" shell input tap "$tap_x" "$tap_y"
sleep 3

if ! fresh_dump; then
  exit 1
fi

if ! assert_testid_exists "$ui_xml" home-hero; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      home-hero present: OK"

if ! assert_testid_text "$ui_xml" hero-name Enen; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      hero-name contains Enen: OK"

# hero-age must be non-empty and look like an exact age (N岁 / N个月 / N天 may
# appear inside longer forms such as "1岁6个月零24天"). The exact value changes
# with the current date, so only the shape is asserted here; correctness of the
# computed age itself is covered by tests/age.test.ts.
hero_age_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep 'resource-id="hero-age"' | head -1)"
hero_age_text="$(sed -E -n 's/.* text="([^"]*)".*/\1/p' <<<"$hero_age_node")"
if [ -z "$hero_age_text" ] || ! grep -qE '[0-9]+岁|[0-9]+个月|[0-9]+天' <<<"$hero_age_text"; then
  echo "FAIL: hero-age text is '$hero_age_text', expected non-empty text matching [0-9]+岁|[0-9]+个月|[0-9]+天" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      hero-age '$hero_age_text' matches age pattern: OK"

# DB assertions on the 我的 tab: db-user-version "schema v1" + db-activity-types
# "活动类型 23" are the only on-device proof that the migration (v1) and the
# 23-row seed really ran against real expo-sqlite.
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
if ! fresh_dump; then
  exit 1
fi

assert_fail=0
assert_testid_text "$ui_xml" db-user-version v1 || assert_fail=1
assert_testid_text "$ui_xml" db-activity-types 23 || assert_fail=1
if [ "$assert_fail" -ne 0 ]; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      db-user-version contains v1, db-activity-types contains 23: OK"

# switch back to the 首页 tab and re-dump, so step [6] parses home-hero
home_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*首页' | head -1)"
if [ -z "$home_node" ]; then
  echo "FAIL: 首页 tab node not found in dump" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
home_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$home_node")"
if [ -z "$home_bounds" ]; then
  echo "FAIL: 首页 tab node has no parsable bounds: $home_node" >&2
  exit 1
fi
read -r tap_x1 tap_y1 tap_x2 tap_y2 <<<"$home_bounds"
tap_x=$(( (tap_x1 + tap_x2) / 2 ))
tap_y=$(( (tap_y1 + tap_y2) / 2 ))
echo "      tapping 首页 tab at (${tap_x}, ${tap_y}) ..."
"$adb_bin" -s "$serial" shell input tap "$tap_x" "$tap_y"
sleep 2

if ! fresh_dump; then
  exit 1
fi

# --- [6/8] measure home-hero width from bounds (no eyeballing) ---
echo "[6/8] parse home-hero bounds ..."
hero_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep 'resource-id="home-hero"' | head -1)"
if [ -z "$hero_node" ]; then
  echo "FAIL: home-hero node not found in dump" >&2
  exit 1
fi
hero_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$hero_node")"
if [ -z "$hero_bounds" ]; then
  echo "FAIL: home-hero node has no parsable bounds: $hero_node" >&2
  exit 1
fi
hero_width="$(awk '{print $3 - $1}' <<<"$hero_bounds")"
if ! [[ "$hero_width" =~ ^[0-9]+$ ]] || [ "$hero_width" -le 0 ]; then
  echo "FAIL: home-hero width is '$hero_width' (bounds: $hero_bounds), expected > 0" >&2
  exit 1
fi
echo "      home-hero width: ${hero_width}px (bounds: $hero_bounds) OK"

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

echo "PASS: install/launch/onboarding/render OK - hero(${hero_width}px) + profile form verified, logcat clean, screenshot: $shot"
