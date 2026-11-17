#!/usr/bin/env bash
# UI smoke test for Enen Life Journal on a running Android device/emulator.
#
# Proves: APK installs (overwrite), app launches, first-run onboarding saves a
# baby profile to real expo-sqlite (emulator: pm clear every run so the
# first-run flow is always exercised; physical device: state-aware, NEVER
# pm clear), home renders the hero + the 12-card activity stream, a real quick
# record (formula 100 ml) lands in the DB and refreshes the card stats, and the
# sleep timer starts/stops with the ongoing bar appearing and disappearing.
#
# Usage: scripts/smoke-android.sh [serial]   (default serial: emulator-5554)
# Env overrides: ADB_BIN
#
# Hard rules:
#  - NEVER uninstall; `pm clear` ONLY when ro.kernel.qemu=1 (emulator), never
#    on a physical device;
#  - all adb calls use -s "$serial";
#  - every tap coordinate is parsed from `uiautomator dump` bounds (never
#    hardcoded).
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

# --- device awareness: emulator (ro.kernel.qemu=1) vs physical device ---
qemu_prop="$("$adb_bin" -s "$serial" shell getprop ro.kernel.qemu 2>/dev/null | tr -d '\r\n' || true)"
if [ "$qemu_prop" = "1" ]; then
  device_kind="emulator"
else
  device_kind="physical"
fi
echo "device kind: $device_kind (ro.kernel.qemu='${qemu_prop}')"

# --- [1/13] overwrite install (never uninstall) ---
echo "[1/13] adb install -r ..."
if install_out="$("$adb_bin" -s "$serial" install -r "$APK" 2>&1)" && grep -q '^Success' <<<"$install_out"; then
  echo "      install: OK"
else
  echo "FAIL: install -r failed:" >&2
  echo "$install_out" >&2
  exit 1
fi

# --- [2/13] prove it is really installed (version + lastUpdateTime vs APK mtime) ---
echo "[2/13] dumpsys package (versionName/versionCode/lastUpdateTime) ..."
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

# --- [3/13] data reset policy (device-aware) ---
# Emulator: pm clear so EVERY run exercises the first-run onboarding path
# (emulator has no real data to lose). Physical device: NEVER pm clear; the
# onboarding step below instead detects the existing state and adapts.
echo "[3/13] data reset policy (device-aware) ..."
if [ "$device_kind" = "emulator" ]; then
  echo "NOTE: emulator detected -> pm clear to exercise the first-run flow"
  clear_out="$("$adb_bin" -s "$serial" shell pm clear "$package" 2>&1 | tr -d '\r' || true)"
  case "$clear_out" in
    *Success*) echo "      pm clear: OK ($clear_out)" ;;
    *)
      echo "FAIL: pm clear did not report Success: '$clear_out'" >&2
      exit 1
      ;;
  esac
else
  echo "      physical device: pm clear skipped (hard rule: never on real data)"
fi

# --- [4/13] cold start ---
echo "[4/13] am force-stop + am start -W ..."
"$adb_bin" -s "$serial" shell am force-stop "$package"
# Clear the log buffer so the step-12 crash check only sees THIS launch window.
"$adb_bin" -s "$serial" shell logcat -c 2>/dev/null || true
start_out="$("$adb_bin" -s "$serial" shell am start -W -n "$package/.MainActivity")"
echo "$start_out" | sed 's/^/      /'
if ! grep -q '^Status: ok' <<<"$start_out"; then
  echo "FAIL: am start did not report 'Status: ok'" >&2
  exit 1
fi
sleep 3 # give the JS bundle time to render the first frame

# --- [5/13] uiautomator dump (known to time out occasionally -> retry once) ---
echo "[5/13] uiautomator dump ..."
dump_ok=0
for attempt in 1 2; do
  # rm -f first: a failed dump must never be mistaken for the PREVIOUS step's
  # stale file (uiautomator can exit 0-ish while leaving the old file behind)
  if "$adb_bin" -s "$serial" shell "rm -f $DEVICE_XML; uiautomator dump $DEVICE_XML && test -s $DEVICE_XML" >/dev/null 2>&1; then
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

# ---------------------------- helpers ----------------------------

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

# must-NOT-exist check (e.g. ongoing-bar must disappear after stopping)
assert_testid_absent() {
  # $1 = dump xml, $2 = testID
  if [ -n "$(printf '%s\n' "$1" | sed 's/></>\n</g' | grep "resource-id=\"$2\"" | head -1)" ]; then
    echo "FAIL: testID '$2' should be absent but was found in dump" >&2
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

# tap the center of a testID's node in the CURRENT $ui_xml (bounds-parsed)
tap_testid() {
  local coords tap_x tap_y
  coords="$(center_of "$ui_xml" "$1")" || return 1
  read -r tap_x tap_y <<<"$coords"
  echo "      tapping $1 at (${tap_x}, ${tap_y}) ..."
  "$adb_bin" -s "$serial" shell input tap "$tap_x" "$tap_y"
}

# does the CURRENT $ui_xml contain this testID? (condition context; no errexit)
has_testid() {
  printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -q "resource-id=\"$1\""
}

# text of a testID's node in the CURRENT $ui_xml (empty string if missing)
text_of_testid() {
  local node
  node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep "resource-id=\"$1\"" | head -1)"
  sed -E -n 's/.* text="([^"]*)".*/\1/p' <<<"$node"
}

# fresh uiautomator dump into $ui_xml (retry once, same strategy as [5/13])
fresh_dump() {
  dump_ok=0
  for attempt in 1 2; do
    # rm -f first: a failed dump must never be mistaken for the previous,
    # stale dump (matters extra while the ongoing bar ticks: uiautomator
    # cannot reach idle while a per-second text update is running)
    if "$adb_bin" -s "$serial" shell "rm -f $DEVICE_XML; uiautomator dump $DEVICE_XML && test -s $DEVICE_XML" >/dev/null 2>&1; then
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

# --- [6/13] first-run onboarding (STATE-AWARE) -> home hero asserts ---
# Emulator: pm clear in [3/13] guarantees profile-name is present here.
# Physical device: if the profile already exists, SKIP the fill (never wipe
# real data) and assert the already-onboarded home instead.
echo "[6/13] first-run onboarding (state-aware) -> home hero asserts ..."
onboarding_ran=0
if has_testid profile-name; then
  onboarding_ran=1
  echo "      profile-name present -> running onboarding fill"
  # input text only supports ASCII, hence the ASCII name and YYYY-MM-DD date.
  tap_testid profile-name
  sleep 1
  "$adb_bin" -s "$serial" shell input text Enen
  sleep 1
  # BACK only hides the IME here because it is guaranteed open after tapping
  # the field; it never reaches the app as a navigation event.
  "$adb_bin" -s "$serial" shell input keyevent 4
  sleep 1

  tap_testid profile-birthday
  sleep 1
  "$adb_bin" -s "$serial" shell input text 2025-04-25
  sleep 1
  "$adb_bin" -s "$serial" shell input keyevent 4
  sleep 1

  # tap save; after saving the app returns to home
  tap_testid profile-save
  sleep 3

  if ! fresh_dump; then
    exit 1
  fi
else
  echo "NOTE: physical device, first-run flow NOT covered this run"
  echo "      profile already exists -> skip fill, assert existing home state"
fi

if ! assert_testid_exists "$ui_xml" home-hero; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      home-hero present: OK"

if [ "$onboarding_ran" -eq 1 ]; then
  if ! assert_testid_text "$ui_xml" hero-name Enen; then
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      hero-name contains Enen: OK"
else
  # Onboarding was skipped, so the expected name value is whatever the existing
  # profile holds; assert presence + non-empty instead of a hardcoded value.
  hero_name_text="$(text_of_testid hero-name)"
  if [ -z "$hero_name_text" ]; then
    echo "FAIL: hero-name text is empty (expected the pre-existing profile name)" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      hero-name present with pre-existing value '$hero_name_text': OK"
fi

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

# --- [7/13] DB assertions on the 我的 tab ---
# db-user-version "schema v1" + db-activity-types "活动类型 23" are the only
# on-device proof that the migration (v1) and the 23-row seed really ran
# against real expo-sqlite.
echo "[7/13] 我的 tab: db-user-version v1 + db-activity-types 23 ..."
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

# re-dump on the 我的 tab (retry once, same strategy as [5/13])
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

# switch back to the 首页 tab and re-dump, so the home steps parse fresh bounds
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

# STATE-AWARE guard (matters on a reused physical device): a pre-existing
# ongoing record would (a) make [10] pop the "先结束上一条?" Alert instead of
# starting a timer and (b) shift the card layout so the 12th card falls off
# screen in [8]. End it first — the smoke already writes records on every
# path — with a loud NOTE so the operator knows.
if has_testid ongoing-bar; then
  echo "NOTE: pre-existing ongoing record found -> ending it (ongoing-stop) for deterministic asserts"
  tap_testid ongoing-stop
  sleep 2
  if ! fresh_dump; then
    exit 1
  fi
fi

# --- [8/13] home card stream: 12 cards via TWO dumps + union (no one-screen constraint) ---
echo "[8/13] home card stream (12 cards via two dumps + union) ..."
if ! assert_testid_exists "$ui_xml" card-sleep; then dump_fail_summary "$ui_xml"; exit 1; fi
if ! assert_testid_exists "$ui_xml" card-formula; then dump_fail_summary "$ui_xml"; exit 1; fi
if ! assert_testid_exists "$ui_xml" card-formula-add; then dump_fail_summary "$ui_xml"; exit 1; fi
echo "      card-sleep / card-formula / card-formula-add present: OK"

# card CONTAINERS are exactly the testIDs of the form card-<typeId>; suffixed
# variants (-last / -today / -24h / -add / -start) must not be counted, hence
# the [a-z_]+ character class (typeIds contain only lowercase letters and '_').
card_ids_of() {
  printf '%s\n' "$1" | sed 's/></>\n</g' | grep -oE 'resource-id="card-[a-z_]+"' |
    sed 's/^resource-id="//; s/"$//' | sort -u || true
}

# bounds ("x1 y1 x2 y2") of every card container in $1, sorted by top edge
card_bounds_sorted() {
  printf '%s\n' "$1" | sed 's/></>\n</g' | grep -E 'resource-id="card-[a-z_]+"' |
    sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' |
    sort -n -k2,2 || true
}

card_ids_top="$(card_ids_of "$ui_xml")"
card_count_top="$(printf '%s\n' "$card_ids_top" | grep -c . || true)"
if [ "$card_count_top" -lt 4 ]; then
  echo "FAIL: expected at least 4 card container testIDs (card-<typeId>) in the first dump, found $card_count_top" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      first dump: $card_count_top card containers (>= 4): OK"

# The card stream does NOT have to fit one screen (the layout is driven by the
# PRD, not by this smoke): swipe up ~one screen, dump again, and prove the last
# card. Every swipe coordinate is parsed from the dump (never hardcoded): start
# on the bottom-most visible card container (a full-width row, so its center x
# is the screen-center x too), end at the hero's center y -> a ~one-screen drag.
bottom_card="$(card_bounds_sorted "$ui_xml" | tail -1)"
hero_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep 'resource-id="home-hero"' | head -1)"
hero_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$hero_node")"
if [ -z "$bottom_card" ] || [ -z "$hero_bounds" ]; then
  echo "FAIL: cannot parse swipe coordinates (bottom card: '$bottom_card', hero: '$hero_bounds')" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
read -r bx1 by1 bx2 by2 <<<"$bottom_card"
read -r hx1 hy1 hx2 hy2 <<<"$hero_bounds"
swipe_x=$(( (bx1 + bx2) / 2 ))
swipe_from_y=$(( (by1 + by2) / 2 ))
swipe_to_y=$(( (hy1 + hy2) / 2 ))
if [ "$swipe_to_y" -ge "$swipe_from_y" ]; then
  echo "FAIL: swipe geometry looks wrong (start y $swipe_from_y must be below end y $swipe_to_y)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
# Explicit evidence of whether the overflow path is really exercised: if the
# last card is already in the pre-swipe dump, the swipe below is a no-op for
# completeness (and the log says so) instead of passing silently.
if has_testid card-bath; then
  echo "      NOTE: card-bath already visible BEFORE the swipe (list fits one screen) - scroll path NOT exercised"
else
  echo "      card-bath NOT in the pre-swipe dump (list overflows one screen) - scroll path exercised"
fi
echo "      swiping up one screen: ($swipe_x, $swipe_from_y) -> ($swipe_x, $swipe_to_y) ..."
"$adb_bin" -s "$serial" shell input swipe "$swipe_x" "$swipe_from_y" "$swipe_x" "$swipe_to_y" 600
sleep 1
if ! fresh_dump; then exit 1; fi
if ! assert_testid_exists "$ui_xml" card-bath; then dump_fail_summary "$ui_xml"; exit 1; fi
echo "      card-bath visible after the scroll: OK"

# Final completeness: the UNION of card container testIDs across BOTH dumps must
# be all 12 cards — no single dump has to contain them all anymore.
card_ids_bottom="$(card_ids_of "$ui_xml")"
union_count="$(printf '%s\n%s\n' "$card_ids_top" "$card_ids_bottom" | sort -u | grep -c . || true)"
if [ "$union_count" -ne 12 ]; then
  echo "FAIL: union of card containers across both dumps = $union_count, expected 12" >&2
  echo "      top dump:    $(tr '\n' ' ' <<<"$card_ids_top")" >&2
  echo "      bottom dump: $(tr '\n' ' ' <<<"$card_ids_bottom")" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      union of both dumps = 12 cards: OK"

# Status-bar top inset from the system (parsed, never hardcoded): a downward
# drag STARTING inside [0, inset) opens the notification shade instead of
# scrolling the list — observed at wm size 1080x1600, where the top-most
# visible card's center (y=50) sat inside the gesture zone. Fallback 0 keeps
# the previous behavior whenever the inset cannot be parsed.
status_inset="$("$adb_bin" -s "$serial" shell dumpsys window displays 2>/dev/null |
  sed -E -n 's/.*overrideNonDecorInsets=\[[0-9]+,([0-9]+)\]\[[0-9]+,[0-9]+\].*/\1/p' | head -1)"
case "$status_inset" in
  ''|*[!0-9]*) status_inset=0 ;;
esac
echo "      status-bar top inset: ${status_inset}px (scroll-back drags start below it)"

# Steps [9]/[10] tap card-formula-add / card-sleep-start, which sit near the top
# of the list and may be off-screen after the scroll -> swipe back down until
# both tap targets are visible again. Start on the top-most visible card and end
# on the bottom-most one (a downward drag scrolls the list back up); the loop is
# bounded and every coordinate stays dump-parsed.
back_done=0
for attempt in 1 2 3; do
  if has_testid card-formula-add && has_testid card-sleep-start; then
    back_done=1
    break
  fi
  back_from="$(card_bounds_sorted "$ui_xml" | head -1)"
  back_to="$(card_bounds_sorted "$ui_xml" | tail -1)"
  if [ -z "$back_from" ] || [ -z "$back_to" ]; then
    echo "FAIL: no visible card container to anchor the scroll-back swipe" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  read -r fx1 fy1 fx2 fy2 <<<"$back_from"
  read -r tx1 ty1 tx2 ty2 <<<"$back_to"
  back_x=$(( (fx1 + fx2) / 2 ))
  back_from_y=$(( (fy1 + fy2) / 2 ))
  # On a short (or edge-to-edge) screen the top-most visible card can be cut
  # off so far that its CENTER sits inside the status-bar pull-down gesture
  # zone: a drag starting there opens the notification shade instead of
  # scrolling (observed at wm size 1080x1600), and the next dump then contains
  # only systemui nodes. Clamp the start below the system-reported inset.
  if [ "$back_from_y" -le "$status_inset" ]; then
    echo "      clamping scroll-back start y $back_from_y -> $status_inset (status-bar pull-down gesture zone)"
    back_from_y=$status_inset
  fi
  back_to_y=$(( (ty1 + ty2) / 2 ))
  if [ "$back_to_y" -le "$back_from_y" ]; then
    echo "FAIL: scroll-back geometry looks wrong (start y $back_from_y must be above end y $back_to_y)" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      swiping back down (attempt $attempt): ($back_x, $back_from_y) -> ($back_x, $back_to_y) ..."
  "$adb_bin" -s "$serial" shell input swipe "$back_x" "$back_from_y" "$back_x" "$back_to_y" 600
  sleep 1
  if ! fresh_dump; then exit 1; fi
done
if [ "$back_done" -ne 1 ]; then
  echo "FAIL: card-formula-add / card-sleep-start not visible after 3 scroll-back attempts" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      back at top; card-formula-add / card-sleep-start visible: OK"

# --- [9/13] quick record: formula +100 ml via the modal ---
echo "[9/13] quick record: formula 100 ml via modal ..."
# Today's formula amount BEFORE the new record (for the state-aware delta
# assert on a reused device; on the fresh emulator path it is 0)
before_text="$(text_of_testid card-formula-today)"
before_num="$(sed -E -n 's/^今天 ([0-9]+) .*/\1/p' <<<"$before_text")"
tap_testid card-formula-add
sleep 2
if ! fresh_dump; then exit 1; fi
if ! assert_testid_exists "$ui_xml" record-form; then dump_fail_summary "$ui_xml"; exit 1; fi
if ! assert_testid_exists "$ui_xml" field-amount; then dump_fail_summary "$ui_xml"; exit 1; fi
echo "      record-form + field-amount present: OK"

tap_testid field-amount
sleep 1
"$adb_bin" -s "$serial" shell input text 100
sleep 1
# BACK only hides the IME (it is guaranteed open after typing); verify it is
# really gone before dumping/tapping, because a lingering IME window would
# swallow the tap aimed at the save button.
"$adb_bin" -s "$serial" shell input keyevent 4
ime_closed=0
for attempt in 1 2 3; do
  sleep 2
  shown="$("$adb_bin" -s "$serial" shell dumpsys input_method 2>/dev/null | grep -c 'mInputShown=true' || true)"
  if [ "$shown" = "0" ]; then
    ime_closed=1
    break
  fi
  echo "      IME still shown (attempt $attempt), sending BACK again..."
  "$adb_bin" -s "$serial" shell input keyevent 4
done
if [ "$ime_closed" -ne 1 ]; then
  echo "FAIL: soft IME still shown after BACK x3 (it would cover the save button)" >&2
  exit 1
fi
echo "      IME hidden: OK"
if ! fresh_dump; then exit 1; fi
if ! assert_testid_exists "$ui_xml" record-form; then
  echo "FAIL: record-form gone after hiding the IME (modal dismissed unexpectedly?)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
tap_testid record-save
sleep 3
if ! fresh_dump; then exit 1; fi

# The modal must really be gone before the home assertions are meaningful.
if ! assert_testid_absent "$ui_xml" record-form; then
  dump_fail_summary "$ui_xml"
  exit 1
fi

# The record must be in the DB AND the card stats must have refreshed.
# - fresh/onboarding path (emulator): exactly the task-mandated check —
#   card-formula-today goes from "今天 0 ml" to a text containing "100".
# - reused-state path (physical device): existing records may already
#   contribute to today's sum, so assert the exact +100 delta instead
#   ("今天 100 ml" -> "今天 200 ml" is a CORRECT refresh there).
after_text="$(text_of_testid card-formula-today)"
after_num="$(sed -E -n 's/^今天 ([0-9]+) .*/\1/p' <<<"$after_text")"
if [ "$onboarding_ran" -eq 1 ]; then
  if ! assert_testid_text "$ui_xml" card-formula-today 100; then
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      card-formula-today contains 100 (record saved + stats refreshed): OK"
else
  if [ -z "$before_num" ] || [ -z "$after_num" ]; then
    echo "FAIL: unexpected card-formula-today format: '$before_text' -> '$after_text' (expected 今天 N <unit>)" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  expected_num=$((before_num + 100))
  if [ "$after_num" -ne "$expected_num" ]; then
    echo "FAIL: card-formula-today '$before_text' -> '$after_text', expected today amount $before_num + 100 = $expected_num" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      card-formula-today '$before_text' -> '$after_text' (+100, record saved + stats refreshed): OK"
fi

# --- [10/13] sleep timer: start -> ongoing bar -> stop -> bar gone ---
echo "[10/13] sleep timer: start -> ongoing-bar -> stop -> gone ..."
tap_testid card-sleep-start
# The ongoing bar ticks EVERY second (spec: 每秒刷新), and a per-second text
# update keeps the accessibility stream busy: uiautomator can only reach idle
# in the quiet window right after the bar mounts, BEFORE the first tick fires
# (~1s). Race it: fire dumps back-to-back with no sleep and accept the first
# one that contains ongoing-bar. (Verified empirically: first attempt succeeds
# consistently; once ticking, every dump fails with "could not get idle state".)
bar_found=0
for a in 1 2 3 4 5; do
  if "$adb_bin" -s "$serial" shell "rm -f $DEVICE_XML; uiautomator dump $DEVICE_XML && test -s $DEVICE_XML" >/dev/null 2>&1; then
    ui_xml="$("$adb_bin" -s "$serial" shell cat "$DEVICE_XML" | tr -d '\r')"
    if has_testid ongoing-bar; then
      bar_found=1
      break
    fi
  fi
done
if [ "$bar_found" -ne 1 ]; then
  echo "FAIL: ongoing-bar not captured in any dump (timer ticking blocks uiautomator idle)" >&2
  exit 1
fi
if ! assert_testid_exists "$ui_xml" ongoing-elapsed; then dump_fail_summary "$ui_xml"; exit 1; fi
if ! assert_testid_exists "$ui_xml" ongoing-stop; then dump_fail_summary "$ui_xml"; exit 1; fi
elapsed_text="$(text_of_testid ongoing-elapsed)"
if ! grep -qE '^[0-9]{2,}:[0-5][0-9]:[0-5][0-9]$' <<<"$elapsed_text"; then
  echo "FAIL: ongoing-elapsed text is '$elapsed_text', expected HH:MM:SS" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      ongoing-bar present, elapsed '$elapsed_text': OK"

tap_testid ongoing-stop
sleep 2
# timer stopped -> per-second updates stop -> UI is idle again -> normal dump
if ! fresh_dump; then exit 1; fi
if ! assert_testid_absent "$ui_xml" ongoing-bar; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      ongoing-bar gone after stop: OK"

# --- [11/13] measure home-hero width from bounds (no eyeballing) ---
echo "[11/13] parse home-hero bounds ..."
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

# --- [12/13] crash / ANR check in logcat (snapshot before exit) ---
# Pattern is intentionally narrower than 'FATAL|AndroidRuntime|ANR|Force finishing':
#  - our own adb shell tools (uiautomator/am/dumpsys) emit benign D/I 'AndroidRuntime'
#    startup lines, so only ERROR-priority 'E AndroidRuntime' (crash traces) count;
#  - bare 'ANR' substring-matched unrelated lines (e.g. 'canReshow...'), hence \bANR\b.
echo "[12/13] logcat -d -t 3000 | grep crash keywords ..."
log_hits="$("$adb_bin" -s "$serial" logcat -d -t 3000 2>/dev/null |
  grep -iE 'FATAL|E AndroidRuntime|\bANR\b|Force finishing' || true)"
if [ -n "$log_hits" ]; then
  fail_reason="logcat hit crash/ANR keywords"
  echo "FAIL: logcat contains FATAL/AndroidRuntime/ANR/Force-finishing lines:" >&2
  echo "$log_hits" | head -30 | sed 's/^/        /' >&2
fi

# --- [13/13] screenshot (also kept as evidence on failure) ---
echo "[13/13] screenshot ..."
ts="$(date +%Y%m%d-%H%M%S)"
shot="$OUT_DIR/smoke-$ts.png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke.png "$shot" >/dev/null

if [ -n "$fail_reason" ]; then
  echo "FAIL: $fail_reason (screenshot: $shot)"
  exit 1
fi

echo "PASS: install/launch/onboarding-or-state-aware/hero+age/12-cards-via-union/quick-record/timer OK - hero(${hero_width}px), cards union=12 (first dump: ${card_count_top}), formula-today contains 100, ongoing bar start/stop verified, logcat clean, screenshot: $shot"
