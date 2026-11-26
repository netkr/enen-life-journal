#!/usr/bin/env bash
# UI smoke test for Enen Life Journal on a running Android device/emulator.
#
# Proves: APK installs (overwrite), app launches, first-run onboarding saves a
# baby profile to real expo-sqlite (emulator: pm clear every run so the
# first-run flow is always exercised; physical device: state-aware, NEVER
# pm clear), home renders the hero + the 12-card activity stream, a real quick
# record (formula 120 ml picked through amount-preset-120) lands in the DB and
# refreshes the card stats, and the
# sleep timer starts/stops with the ongoing bar appearing and disappearing
# (the ticking bar is verified via a raw-screencap pixel diff: measured 3/3,
# the per-second setText keeps uiautomator from ever reaching idle, so no dump
# is attempted while the bar is on screen).
# M3a additions: the all-activities entry (23 rows, the ONLY entry for
# weight/height/head-circumference etc.) records a real 9.5 kg weight; the
# growth page is entered with a genderless profile first (growth-need-gender
# branch), the gender is then set via the profile page and the chart branch is
# asserted (three curve tabs + point count); because SVG curves never enter the
# a11y tree, the five WHO reference lines + the data point are proven by PIXEL
# statistics over a raw screencap bounded to the growth-chart view.
# M4a additions: the mine page gains a 备份与恢复（导出 / 导入）entry; the data page
# exports a full JSON backup whose record count is asserted AGAINST the
# about-page 记录 N text parsed in [7] plus the exactly-3 records this script writes
# after that point ([9] formula, [10] sleep timer, [11c] weight — never merely
# non-zero), exports all-type CSVs as a zip (>= 23 files asserted, the fixed
# all-types output), and imports a SYNTHETIC 2-record backup pushed to
# /sdcard/Download (never real data): DocumentsUI is driven by dump-parsed taps
# (file row + the restore confirm Alert) and 新加入 2 条 is asserted; if the
# system picker cannot be driven reliably the script falls back to asserting
# the picker opened and says so in the PASS line. After the import the home tab
# is revisited to assert ongoing-bar is ABSENT ([11e2]): an imported record
# with endedAt:null would pin a forever-ticking ghost timer there (the app
# treats ended_at IS NULL as ongoing; PRD §5 实现约定). The script then returns
# to the about page WITHOUT restarting the app and RE-PARSES db-record-count
# ([11e3]: base+3+2 on the automated import path; the no-restart focus re-read
# regression guard for the 1986421 fix) and db-activity-types (still 23).
# M5a additions: the mine page gains a 设置（外观、时间格式）entry -> the
# settings screen switches themeMode (theme-system/light/dark pills) and
# timeFormat (timeformat-system/12/24). The theme switch is verified with
# PIXEL evidence (mean background luminance of the settings screen must drop
# on theme-dark and climb back on theme-light — a color change cannot be
# asserted from the a11y tree); the time-format switch is verified on the
# timeline's record rows (上午/下午 under '12', plain HH:mm under '24').
# SMOKE_NIGHT=1 forces system-level dark (cmd uimode night yes, restored to
# no on exit) so themeMode='system' also exercises the dark palette.
# M5b additions: a one-time first-launch disclaimer banner on the HOME tab
# (root-layout overlay, testID disclaimer-banner) — the emulator's pm clear
# wipes the persisted disclaimerSeen setting, so every emulator run sees it;
# [6b] dismisses it via disclaimer-dismiss (writes disclaimerSeen='1') BEFORE
# any later step (card taps, pixel diffs, luminance scans) can be affected.
# A reused device that already dismissed it takes the has_testid-free path.
# The mine page also gains an 关于 entry (mine-about-link) -> the new about
# screen asserts: about-version matches ^vX.Y.Z (N)$ (read from
# expo-constants, proving app.json's version/versionCode reached the build),
# about-privacy + about-disclaimer present, about-sources contains WHO, a
# status-bar guard on the about page, and an about-page screenshot.
#
# 2026-11-24 additions: the tab bar gains a middle 备忘 tab (content-desc suffix
# `, 备忘`; the existing `, 首页` / `, 我的` suffix anchors are unchanged), which
# opens the memo page -> 倒数日. [11k] asserts the EMPTY state before adding
# (2026-11-26: the built-in derived item 「<baby>出生第 N 天」 was removed, so no
# 出生第 text may appear and countdown-hero / countdown-row-derived must be
# absent on a pm-cleared emulator), then adds one countdown through the
# year/month/day wheel (target = today + 10), asserts its row shows 10 天, and
# asserts the memo summary line now shows the new title. Status-bar guards are
# added for the memo / countdown / countdown-edit screens. Only assertions are
# added; none of the earlier steps are relaxed.
#
# 2026-11-25 additions: the memo page gains a second sub-project 备忘录
# (memo-notes-link -> /notes). [11l] is EMULATOR-ONLY (it creates two notes and
# soft-deletes / undoes one; the "共 2 条" summary assumes the pm-clear empty
# start, and a physical device holds real user notes): empty summary + empty
# list, the "不能都为空" save error, the IME regression guard (while the soft
# keyboard is up, note-save's bottom edge must stay above the measured
# `type=ime frame` top, and the save is tapped with the IME STILL OPEN),
# body-first-line-as-title, newest-first ordering, long-press delete -> undo
# window, and the final memo summary. Only assertions are added; nothing
# earlier is relaxed.
#
# 2026-11-25 (我的 page rework): the mine page becomes a plain list of entries
# (new top row mine-profile-link -> /profile, plus the renamed 备份与恢复 /
# 首页显示哪些项目 / 疫苗计划 / 设置 / 关于 rows); the database-status card
# (db-user-version / db-activity-types / db-record-count / 宝宝档案) moved
# VERBATIM to the BOTTOM of the about page as 「技术信息（排查问题用）」. [7] and
# [11e3] therefore go 我的 -> mine-about-link -> about -> scroll_until_visible
# db-user-version / db-record-count -> the SAME asserts and 记录 N parsing ->
# about-back. New assertions: mine-profile-link exists in [7] and
# db-user-version exists on the about page in [11g]. No assert is removed or
# relaxed. [7] also asserts the profile-row subtitle (mine-profile-subtitle):
# on the emulator path the birthday was just set to $birthday_label and no
# gender was picked, so the text must equal that birthday; on a physical
# device the real birthday is unknown, so presence only.
#
# Usage: scripts/smoke-android.sh [serial]   (default serial: emulator-5554)
# Env overrides: ADB_BIN, SMOKE_NIGHT=1
#
# Hard rules:
#  - NEVER uninstall; `pm clear` ONLY when ro.kernel.qemu=1 (emulator), never
#    on a physical device;
#  - all adb calls use -s "$serial";
#  - every tap coordinate is parsed from `uiautomator dump` bounds — except
#    the ongoing-bar stop tap, which cannot be dump-parsed (the ticking bar
#    blocks uiautomator idle): its y is measured from raw screencap frames
#    (changed-pixel bbox v-center) and its x is round(0.92 * the dump-measured
#    screen width) — proportions and measurements, never hardcoded pixels.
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
# 额外证据截图目录（可选）：默认与 OUT_DIR 相同；需要把截图放到别处时用
# SHOT_DIR=... ./scripts/smoke-android.sh 覆盖，不改变默认行为。
SHOT_DIR="${SHOT_DIR:-$OUT_DIR}"
DEVICE_XML="/sdcard/enen-smoke.xml"

if [ ! -f "$APK" ]; then
  echo "FAIL: APK not found: $APK (run scripts/build-android.sh first)" >&2
  exit 1
fi
if ! "$adb_bin" -s "$serial" get-state >/dev/null 2>&1; then
  echo "FAIL: device '$serial' not reachable (is the emulator running?)" >&2
  exit 1
fi

mkdir -p "$OUT_DIR" "$SHOT_DIR"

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

# --- [3b] SMOKE_NIGHT=1 (optional): force system-level dark (ui night mode) ---
# With night mode ON, themeMode='system' resolves to dark, so the WHOLE run
# exercises the dark palette through the default theme path. Restored to `no`
# on exit (trap below) so the emulator is left as we found it.
night_restore_needed=0
if [ "${SMOKE_NIGHT:-}" = "1" ]; then
  echo "[3b] SMOKE_NIGHT=1 -> cmd uimode night yes (before launch) ..."
  if "$adb_bin" -s "$serial" shell cmd uimode night yes 2>&1 | tr -d '\r' | grep -q 'Night mode'; then
    night_restore_needed=1
    echo "      ui night mode: ON (themeMode='system' now renders dark)"
  else
    echo "FAIL: cmd uimode night yes did not report success" >&2
    exit 1
  fi
fi
restore_night_mode() {
  if [ "$night_restore_needed" -eq 1 ]; then
    echo "      restoring ui night mode -> no (SMOKE_NIGHT cleanup)"
    "$adb_bin" -s "$serial" shell cmd uimode night no >/dev/null 2>&1 || true
  fi
}
trap restore_night_mode EXIT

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

# center "x y" of the first node whose resource-id matches regex $1 in the
# CURRENT $ui_xml, but ONLY when its bounds sit fully inside the measured
# screen: off-screen nodes still appear in dumps with out-of-viewport bounds
# (RN ScrollView renders children beyond the viewport), and tapping those
# coordinates would miss. Prints nothing when missing/off-screen.
visible_center_match() {
  local node bounds cy
  node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E "resource-id=\"$1\"" | head -1)"
  if [ -z "$node" ]; then return 1; fi
  bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$node")"
  if [ -z "$bounds" ]; then return 1; fi
  read -r vx1 vy1 vx2 vy2 <<<"$bounds"
  if [ "$vy1" -lt 0 ] || [ "$vy2" -gt "$screen_h" ] || [ "$vx1" -lt 0 ] || [ "$vx2" -gt "$screen_w" ]; then
    return 1
  fi
  # 中心落在系统状态栏条 [0, inset) 内的节点不是「可点击的可见元素」：系统的
  # 状态栏会把点击吞掉（2026-11-26 实测 ongoing-stop 中心 y=113 < 136 点不动）。
  # 与 assert_no_clickable_in_status_bar / [10] 的点击守卫同一口径；这里返回 1
  # 让调用方（滚动循环）继续找，而不是拿一个点不到的中心去点。只打 NOTE 不打
  # FAIL：这是滚动过程中的中间状态，最终找不到才由滚动函数 FAIL。
  cy=$(( (vy1 + vy2) / 2 ))
  if ! ensure_status_bar_inset; then
    echo "      NOTE: '$1' center y=${cy}px cannot be checked against the status bar (inset unparsable) -> not clickable" >&2
    return 1
  fi
  if [ "$cy" -lt "$_status_bar_inset_px" ]; then
    echo "      NOTE: '$1' center y=${cy}px is inside the ${_status_bar_inset_px}px status-bar strip -> not clickable, keep scrolling" >&2
    return 1
  fi
  echo "$(( (vx1 + vx2) / 2 )) $cy"
}

# center "x y" of the first node whose resource-id matches regex $1 in the
# CURRENT $ui_xml, but ONLY when the node is FULLY inside the measured screen
# (not cut by any window edge). Prints nothing when missing/cut/off-screen.
# 2026-11-25 实测：[7/13] 在关于页误判「已可见」——about-tech-info 的
# bounds="[42,2283][1038,2400]"、db-user-version 的 bounds="[74,2374][1005,2400]"
# 都贴着 screen_h=2400 被截断（uiautomator 把越界节点的 bounds 钳到屏幕边缘），
# visible_center_match 只要求 bounds 在屏幕内，于是判定可见并立即返回，一次都
# 没滚动；被截断节点的下边正好等于 screen_h，所以这里必须用严格小于
# (vy2 < screen_h) 才能把「被钳到边缘」与「真正完整可见」区分开。
fully_visible_center_match() {
  local node bounds cy
  node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E "resource-id=\"$1\"" | head -1)"
  if [ -z "$node" ]; then return 1; fi
  bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$node")"
  if [ -z "$bounds" ]; then return 1; fi
  read -r vx1 vy1 vx2 vy2 <<<"$bounds"
  if [ "$vy1" -lt 0 ] || [ "$vy2" -ge "$screen_h" ] || [ "$vx1" -lt 0 ] || [ "$vx2" -gt "$screen_w" ]; then
    return 1
  fi
  # 与 visible_center_match 同一状态栏口径：中心在 [0, inset) 内的节点即使
  # bounds 完整也不可点（系统的状态栏会吞掉点击），不当作「可见」返回。
  cy=$(( (vy1 + vy2) / 2 ))
  if ! ensure_status_bar_inset; then
    echo "      NOTE: '$1' center y=${cy}px cannot be checked against the status bar (inset unparsable) -> not clickable" >&2
    return 1
  fi
  if [ "$cy" -lt "$_status_bar_inset_px" ]; then
    echo "      NOTE: '$1' center y=${cy}px is inside the ${_status_bar_inset_px}px status-bar strip -> not clickable, keep scrolling" >&2
    return 1
  fi
  echo "$(( (vx1 + vx2) / 2 )) $cy"
}

# tap the center of a testID's node in the CURRENT $ui_xml (bounds-parsed).
# 状态栏守卫（共用一处）：中心 y 落在系统状态栏条 [0, inset) 内时点击会被系统
# 吞掉，这里直接拒绝并打印原因，绝不盲点——调用方要么先滚动（
# scroll_until_visible 会把这类节点判为不可见继续滚），要么像 [10] 那样先回顶部。
# 与 visible_center_match 同一口径；inset 量不出时同样拒绝（不假装它不存在）。
tap_testid() {
  local coords tap_x tap_y
  coords="$(center_of "$ui_xml" "$1")" || return 1
  read -r tap_x tap_y <<<"$coords"
  if ! center_clear_of_status_bar "tap $1" "$tap_y"; then
    echo "FAIL: refusing to tap '$1' at (${tap_x}, ${tap_y}): the center is inside the system status-bar strip - scroll the target clear of the status bar first" >&2
    return 1
  fi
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

# text of a testID's node with newlines flattened to spaces first: a multi-line
# Text node (e.g. the timeline day-summary joins per-type lines with \n) would
# otherwise truncate the line-based extraction at its first newline. Works
# whether uiautomator writes the newline literally or as a character reference.
text_of_testid_flat() {
  local flat node
  flat="$(printf '%s' "$ui_xml" | tr '\n' ' ')"
  node="$(printf '%s\n' "$flat" | sed 's/></>\n</g' | grep "resource-id=\"$1\"" | head -1)"
  sed -E -n 's/.* text="([^"]*)".*/\1/p' <<<"$node"
}

# content-desc of a testID's node in the CURRENT $ui_xml (RN accessibilityLabel);
# empty string when the node is missing or has no label. 2026-11-26 数据页改版：
# 备份结果行只显示「备份好了 ✓」，条数放进 accessibilityLabel，冒烟从这里读 N。
content_desc_of_testid() {
  local node
  node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep "resource-id=\"$1\"" | head -1)"
  sed -E -n 's/.* content-desc="([^"]*)".*/\1/p' <<<"$node"
}

# fresh uiautomator dump into $ui_xml (retry once, same strategy as [5/13])
fresh_dump() {
  dump_ok=0
  dump_err=""
  for attempt in 1 2; do
    # rm -f first: a failed dump must never be mistaken for the previous,
    # stale dump; retries here are ordinary robustness against transient dump
    # hiccups, not a way to outrun an animation (see the idle diagnosis below)
    dump_err="$("$adb_bin" -s "$serial" shell "rm -f $DEVICE_XML; uiautomator dump $DEVICE_XML && test -s $DEVICE_XML" 2>&1 | tr -d '\r')" && dump_ok=1 && break
    echo "      attempt $attempt failed, retrying..."
    sleep 3
  done
  if [ "$dump_ok" -ne 1 ]; then
    # Measured failure mode of uiautomator on a continuously animated UI
    # (e.g. the ongoing bar's per-second setText): the idle wait never
    # completes, the tool exits 0 WITHOUT writing the file, and only stderr
    # reveals why ("ERROR: could not get idle state."). `&& test -s` alone
    # would degrade this into a generic "dump failed", so name the cause
    # explicitly: the next persistent animation gets diagnosed on sight.
    if grep -q 'could not get idle state' <<<"$dump_err"; then
      echo "FAIL: dump 被 idle 等待阻塞（界面有持续动画）: $dump_err" >&2
    else
      echo "FAIL: uiautomator dump failed twice: ${dump_err:-<no output>}" >&2
    fi
    return 1
  fi
  ui_xml="$("$adb_bin" -s "$serial" shell cat "$DEVICE_XML" | tr -d '\r')"
}

# scroll the CURRENT screen until testID $1 becomes visible (center inside the
# viewport); swipes use proportions of the measured screen size, never fixed
# pixels. Prints the center "x y" when found. Caller re-dumps between attempts.
# 2026-11-25：定义从 [11c] 前移到 [6] 之前——[7] 起就要用（关于页的技术信息
# 在页面最底部）。[7] 执行时还没有 [10] 量出的 screen_w/screen_h，此时从当前
# dump 的根节点 bounds 现取视口尺寸（与 [10] 的推导同一口径），不写死像素。
scroll_until_visible() {
  local id="$1" coords sw_x sw_from sw_to attempt root_bounds
  # 可选第 2 参：最大尝试次数（默认 6）。疫苗页因「记录」按钮热区扩到 48dp、
  # 行主信息 14->16px，整页更高，固定 6 次在惯性滚动下余量不足（2026-11-20
  # 色彩角色分层提交）；只加耐心，不弱化任何断言（免责/来源文案断言不变）。
  local max_attempts="${2:-6}"
  if [ -z "${screen_w:-}" ] || [ -z "${screen_h:-}" ]; then
    root_bounds="$(printf '%s\n' "$ui_xml" | grep -m1 -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"')" || true
    read -r _r_vp_x _r_vp_y screen_w screen_h <<<"$(sed -E 's/^bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]"$/\1 \2 \3 \4/' <<<"$root_bounds")"
    if ! [[ "${screen_w:-}" =~ ^[0-9]+$ ]] || [ "$screen_w" -le 0 ] || \
       ! [[ "${screen_h:-}" =~ ^[0-9]+$ ]] || [ "$screen_h" -le 0 ]; then
      echo "FAIL: $id: cannot derive the viewport size from the current dump" >&2
      return 1
    fi
  fi
  for attempt in $(seq 1 "$max_attempts"); do
    if coords="$(visible_center_match "$id")"; then
      echo "$coords"
      return 0
    fi
    sw_x=$((screen_w / 2))
    # 目标存在但中心被状态栏盖住：内容已经滑到状态栏底下，再上滑只会更糟
    # （点不到，见 visible_center_match 的状态栏口径），这里反向下拉把内容
    # 拽回状态栏下方。
    if node_center_in_status_bar "$id"; then
      sw_from=$((screen_h / 4))
      sw_to=$(( (screen_h * 3) / 4 ))
      echo "      $id center is inside the status bar (attempt $attempt), swiping DOWN ($sw_x, $sw_from) -> ($sw_x, $sw_to) ..." >&2
    else
      sw_from=$(( (screen_h * 3) / 4 ))
      sw_to=$((screen_h / 4))
      echo "      $id not visible yet (attempt $attempt), swiping up ($sw_x, $sw_from) -> ($sw_x, $sw_to) ..." >&2
    fi
    "$adb_bin" -s "$serial" shell input swipe "$sw_x" "$sw_from" "$sw_x" "$sw_to" 500
    sleep 1
    if ! fresh_dump; then
      return 1
    fi
  done
  echo "FAIL: $id not visible after $max_attempts scroll attempts (a center inside the ${_status_bar_inset_px:-?}px status-bar strip does not count as visible; the target must be scrolled clear of the status bar)" >&2
  return 1
}

# scroll the CURRENT screen until testID $1 is FULLY visible (its bounds not cut
# by any window edge; see fully_visible_center_match for why the strict test is
# required); swipes use proportions of the measured screen size, never fixed
# pixels. Prints the center "x y" when found. Caller re-dumps between attempts.
# 与 scroll_until_visible 同签名/同行为，只把判定换成严格版：用于断言节点本身
# 内容的步骤（例如关于页最底部的技术信息），被截断的节点不能算「可见」。
scroll_until_fully_visible() {
  local id="$1" coords sw_x sw_from sw_to attempt root_bounds
  local max_attempts="${2:-6}"
  if [ -z "${screen_w:-}" ] || [ -z "${screen_h:-}" ]; then
    root_bounds="$(printf '%s\n' "$ui_xml" | grep -m1 -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"')" || true
    read -r _r_vp_x _r_vp_y screen_w screen_h <<<"$(sed -E 's/^bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]"$/\1 \2 \3 \4/' <<<"$root_bounds")"
    if ! [[ "${screen_w:-}" =~ ^[0-9]+$ ]] || [ "$screen_w" -le 0 ] || \
       ! [[ "${screen_h:-}" =~ ^[0-9]+$ ]] || [ "$screen_h" -le 0 ]; then
      echo "FAIL: $id: cannot derive the viewport size from the current dump" >&2
      return 1
    fi
  fi
  for attempt in $(seq 1 "$max_attempts"); do
    if coords="$(fully_visible_center_match "$id")"; then
      echo "$coords"
      return 0
    fi
    sw_x=$((screen_w / 2))
    # 与 scroll_until_visible 同一状态栏处理：中心被状态栏盖住时反向下拉。
    if node_center_in_status_bar "$id"; then
      sw_from=$((screen_h / 4))
      sw_to=$(( (screen_h * 3) / 4 ))
      echo "      $id center is inside the status bar (attempt $attempt), swiping DOWN ($sw_x, $sw_from) -> ($sw_x, $sw_to) ..." >&2
    else
      sw_from=$(( (screen_h * 3) / 4 ))
      sw_to=$((screen_h / 4))
      echo "      $id not fully visible yet (attempt $attempt), swiping up ($sw_x, $sw_from) -> ($sw_x, $sw_to) ..." >&2
    fi
    "$adb_bin" -s "$serial" shell input swipe "$sw_x" "$sw_from" "$sw_x" "$sw_to" 500
    sleep 1
    if ! fresh_dump; then
      return 1
    fi
  done
  echo "FAIL: $id not fully visible after $max_attempts scroll attempts (a center inside the ${_status_bar_inset_px:-?}px status-bar strip does not count as visible)" >&2
  return 1
}

# System status-bar height (top inset, px) parsed from dumpsys — never
# hardcoded. Prints an empty string when unparsable; callers decide whether
# that is fatal (the status-bar guard below treats it as fatal, the scroll
# clamp in [8] keeps its fallback-0 behavior).
parse_status_inset() {
  "$adb_bin" -s "$serial" shell dumpsys window displays 2>/dev/null |
    sed -E -n 's/.*overrideNonDecorInsets=\[[0-9]+,([0-9]+)\]\[[0-9]+,[0-9]+\].*/\1/p' |
    head -1 | tr -d '\r'
}

# 状态栏 inset 的进程内缓存：parse_status_inset 每次都要跑一遍 adb dumpsys，而
# 点击 / 可见性守卫现在挂在每个 tap_testid 与滚动判定上，逐次解析会明显拖慢
# 冒烟。display 级 inset（状态栏高度）在一次运行中不变，缓存一次即可。
# 解析失败 -> 返回 1 且不缓存，调用方决定后果（守卫一律 FAIL，不盲点）。
# 注意：在 $(...) 子 shell 里调用时缓存不会写回父进程，结果仍正确，只是没省下
# 那次 dumpsys —— 与改动前完全同价。
ensure_status_bar_inset() {
  if [ -n "${_status_bar_inset_px:-}" ]; then return 0; fi
  local v
  v="$(parse_status_inset)"
  case "$v" in
    ''|*[!0-9]*) return 1 ;;
  esac
  _status_bar_inset_px="$v"
  return 0
}

# 单个坐标点（点击中心 / 节点中心）的状态栏守卫，唯一实现：
#   - inset 解析失败 -> FAIL 并返回 1（与 assert_no_clickable_in_status_bar
#     同一口径：量不出状态栏就不假装它不存在，绝不盲点）；
#   - 中心 y 落在 [0, inset) -> 点击会被系统吞掉，打印原因并返回 1；
#   - 否则返回 0（成功时不打印，调用方自己决定是否输出 OK 行）。
# 参数：$1 = 标签（报错定位用），$2 = 中心 y。
center_clear_of_status_bar() {
  local label="$1" y="$2"
  if ! ensure_status_bar_inset; then
    echo "FAIL: status-bar guard ($label): status-bar height unparsable from dumpsys - refusing to treat y=${y} as clickable" >&2
    return 1
  fi
  if ! [[ "$y" =~ ^-?[0-9]+$ ]]; then
    echo "FAIL: status-bar guard ($label): center y '$y' is not an integer - refusing to treat it as clickable" >&2
    return 1
  fi
  if [ "$y" -lt "$_status_bar_inset_px" ]; then
    echo "      status-bar guard ($label): center y=${y}px is inside the ${_status_bar_inset_px}px status-bar strip (0..$((_status_bar_inset_px - 1))) - the system would swallow this tap; scroll the target clear of the status bar first" >&2
    return 1
  fi
  return 0
}

# 目标节点是否「存在但中心被状态栏盖住」——决定滚动方向：内容已经滑到状态栏
# 底下时继续上滑只会更糟，必须把内容往下拉。0 = 需要下拉，1 = 走常规上滑。
# 视口外的节点（RN 保留在 dump 里、bounds 被钳到屏幕边缘）不在这里处理。
node_center_in_status_bar() {
  local node bounds x1 y1 x2 y2 cy
  node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E "resource-id=\"$1\"" | head -1)"
  [ -z "$node" ] && return 1
  bounds="$(sed -E -n 's/.*bounds="\[(-?[0-9]+),(-?[0-9]+)\]\[(-?[0-9]+),(-?[0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$node")"
  [ -z "$bounds" ] && return 1
  read -r x1 y1 x2 y2 <<<"$bounds"
  [ "$y2" -le 0 ] && return 1
  ensure_status_bar_inset || return 1
  cy=$(( (y1 + y2) / 2 ))
  [ "$cy" -ge 0 ] && [ "$cy" -lt "$_status_bar_inset_px" ]
}

# 启动时在主 shell 里解析一次并缓存（见 ensure_status_bar_inset）：后续
# $(...) 子 shell 会继承该变量，可见性判定因此不必每次 dumpsys。解析失败不
# 在这里退出——真正要用它做判断的守卫会各自 FAIL（口径不变），这里只提示。
if ensure_status_bar_inset; then
  echo "      status-bar inset (parsed once, cached): ${_status_bar_inset_px}px"
else
  echo "NOTE: status-bar inset unparsable at startup - the tap / visibility guards will FAIL rather than tap blind" >&2
fi

# --- status-bar guard (safe-area regression canary) --------------------------
# With edge-to-edge rendering, a clickable control whose CENTER lies inside
# the system status-bar strip [0, status_inset) is covered by the status bar,
# and taps aimed at it are swallowed by the system before they reach the app
# (measured in M2c: the edit modal's header button at center y=88 was
# untappable with a 136px status bar — the bug this guard exists to catch,
# proven by a controlled before/after experiment).
# Asserts, on the CURRENT dump $ui_xml, that NO clickable node of this app has
# its center inside the strip:
#   - the strip height comes from parse_status_inset (never hardcoded); an
#     unparsable inset FAILS instead of silently disabling the assertion;
#   - nodes entirely outside the viewport are skipped (RN keeps scrolled-out
#     children in dumps with out-of-viewport bounds — same rule as
#     visible_center_match); a node CUT by the top edge still counts, because
#     its center then sits in the strip exactly like the measured bug;
#   - on violation it prints the offending nodes (resource-id, bounds, center
#     y, strip height) and FAILS.
assert_no_clickable_in_status_bar() {
  local label="$1" inset line rid bounds x1 y1 x2 y2 cy violations
  inset="$(parse_status_inset)"
  case "$inset" in
    ''|*[!0-9]*)
      echo "FAIL: status-bar guard ($label): status-bar height unparsable from dumpsys - refusing to assert blind" >&2
      return 1
      ;;
  esac
  # viewport from the dump root (the first bounds attribute = the app window,
  # same derivation as [10/13])
  read -r _rx _ry guard_w guard_h <<<"$(printf '%s\n' "$ui_xml" |
    grep -m1 -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"' |
    sed -E 's/^bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]"$/\1 \2 \3 \4/')"
  if ! [[ "$guard_w" =~ ^[0-9]+$ ]] || [ "$guard_w" -le 0 ] || \
     ! [[ "$guard_h" =~ ^[0-9]+$ ]] || [ "$guard_h" -le 0 ]; then
    echo "FAIL: status-bar guard ($label): no parsable root bounds in the dump (cannot derive the viewport)" >&2
    return 1
  fi
  violations=""
  # ' clickable="true"' with the leading space: 'long-clickable="true"' must
  # not match; package filter keeps system windows out should a future dump
  # ever contain more than the app window.
  while IFS= read -r line; do
    rid="$(sed -E -n 's/.*resource-id="([^"]*)".*/\1/p' <<<"$line")"
    bounds="$(sed -E -n 's/.*bounds="\[(-?[0-9]+),(-?[0-9]+)\]\[(-?[0-9]+),(-?[0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$line")"
    [ -z "$bounds" ] && continue
    read -r x1 y1 x2 y2 <<<"$bounds"
    if [ "$y2" -le 0 ] || [ "$y1" -ge "$guard_h" ] || [ "$x2" -le 0 ] || [ "$x1" -ge "$guard_w" ]; then
      continue
    fi
    cy=$(( (y1 + y2) / 2 ))
    if [ "$cy" -ge 0 ] && [ "$cy" -lt "$inset" ]; then
      violations+="  - resource-id='${rid:-<none>}' bounds=[${x1},${y1}][${x2},${y2}] center_y=${cy} (status-bar strip: 0..$((inset - 1)))"$'\n'
    fi
  done < <(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep "package=\"$package\"" | grep ' clickable="true"')
  if [ -n "$violations" ]; then
    echo "FAIL: status-bar guard ($label): clickable node(s) centered inside the status-bar strip (height=${inset}px):" >&2
    printf '%s' "$violations" >&2
    return 1
  fi
  echo "      status-bar guard ($label): no clickable node centered inside the ${inset}px status-bar strip: OK"
}

# --- mean background luminance of a raw screencap region ---------------------
# Prints the mean relative luminance (0..1, WCAG weights 0.2126/0.7152/0.0722,
# normalized by 255) of rectangle (x1,y1)-(x2,y2) in a RAW `adb exec-out
# screencap` frame. Same frame reader as the other pixel steps (12B or 16B
# header disambiguated by total size). Used by the [11f] settings dark-mode
# step: the background region of the settings screen is pure tokens.bg, so its
# mean luminance is honest pixel evidence that the theme really switched.
mean_lum() {
  python3 - "$1" "$2" "$3" "$4" "$5" <<'PYEOF'
import sys, struct

def read_frame(path):
    with open(path, 'rb') as f:
        blob = f.read()
    if len(blob) < 12:
        raise SystemExit(f"FAIL: {path}: only {len(blob)} bytes, no screencap header")
    w, h, fmt = struct.unpack('<III', blob[:12])
    if not (0 < w < 20000 and 0 < h < 20000):
        raise SystemExit(f"FAIL: {path}: implausible header {w}x{h} fmt={fmt}")
    payload = None
    for hdr_bytes in (16, 12):
        if len(blob) == hdr_bytes + w * h * 4:
            payload = blob[hdr_bytes:]
            break
    if payload is None:
        raise SystemExit(
            f"FAIL: {path}: size {len(blob)}B matches neither 12+{w * h * 4}B "
            f"nor 16+{w * h * 4}B for {w}x{h} fmt={fmt}")
    return w, h, payload

w, h, pix = read_frame(sys.argv[1])
x1, y1, x2, y2 = (int(v) for v in sys.argv[2:6])
x2 = min(x2, w)
y2 = min(y2, h)
if not (0 <= x1 < x2 <= w and 0 <= y1 < y2 <= h):
    raise SystemExit(f"FAIL: region [{x1},{y1}][{x2},{y2}] outside frame {w}x{h}")
total = 0.0
n = 0
stride = w * 4
for y in range(y1, y2):
    off = y * stride + x1 * 4
    row = pix[off:off + (x2 - x1) * 4]
    for px in range(0, len(row), 4):
        total += 0.2126 * row[px] + 0.7152 * row[px + 1] + 0.0722 * row[px + 2]
        n += 1
print(f"{(total / (n * 255)) if n else 0.0:.4f}")
PYEOF
}

# --- birthday wheel driver (profile page: year / month / day columns) --------
# The birthday field is now a bottom wheel sheet (DateWheelSheet) instead of a
# YYYY-MM-DD text input, so the onboarding fill drives it the way a user does:
# open the sheet, then move each column until the sheet's own preview line
# (wheel-preview, e.g. "2024年6月25日") shows the target date. Every move is
# followed by a fresh dump, so nothing assumes how far a fling went - an
# overshoot is simply corrected on the next pass. Row pitch is derived from the
# column's measured bounds (5 visible rows per column), never hardcoded pixels,
# same rule as every other tap / swipe in this script.

# bounds "x1 y1 x2 y2" of a testID in the CURRENT dump (fails when missing)
bounds_of() {
  local node bounds
  node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep "resource-id=\"$1\"" | head -1)"
  if [ -z "$node" ]; then
    echo "FAIL: testID '$1' missing from uiautomator dump" >&2
    return 1
  fi
  bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$node")"
  if [ -z "$bounds" ]; then
    echo "FAIL: testID '$1' node has no parsable bounds: $node" >&2
    return 1
  fi
  echo "$bounds"
}

# current birthday-wheel selection "Y M D" parsed from wheel-preview
# (the sheet renders the selected date as "2024年6月25日"; empty when the
# preview is missing or still animating)
wheel_preview_ymd() {
  local txt
  txt="$(text_of_testid wheel-preview)"
  [ -z "$txt" ] && return 1
  sed -E -n 's/^([0-9]{4})年([0-9]{1,2})月([0-9]{1,2})日$/\1 \2 \3/p' <<<"$txt"
}

# move ONE wheel column by $2 rows (positive = later items, i.e. larger values)
wheel_spin_col() {
  local col="$1" rows="$2" b x1 y1 x2 y2 cx cy row_px dist
  b="$(bounds_of "$col")" || return 1
  read -r x1 y1 x2 y2 <<<"$b"
  row_px=$(( (y2 - y1) / 5 ))
  if [ "$row_px" -lt 1 ]; then
    echo "FAIL: wheel column '$col' is only $((y2 - y1))px tall - cannot derive a row" >&2
    return 1
  fi
  cx=$(( (x1 + x2) / 2 ))
  cy=$(( (y1 + y2) / 2 ))
  dist=$(( rows * row_px ))
  # at most 3 rows per gesture, so the finger never leaves the column
  if [ "$dist" -gt $(( 3 * row_px )) ]; then dist=$(( 3 * row_px )); fi
  if [ "$dist" -lt $(( -3 * row_px )) ]; then dist=$(( -3 * row_px )); fi
  # rows > 0 (later items) => content scrolls up => finger moves up
  echo "      wheel '$col': swipe $((dist / row_px)) row(s) (${row_px}px/row) at x=$cx ..."
  "$adb_bin" -s "$serial" shell input swipe "$cx" "$(( cy + dist / 2 ))" "$cx" "$(( cy - dist / 2 ))" 500
  sleep 1
}

# drive the three columns until the preview shows the target "YYYY-MM-DD"
# (year first, then month, then day - a month change may clamp the day)
wheel_set_birthday() {
  local target="$1" ty tm td attempt cur cy cm cd col delta
  ty="$((10#$(printf '%s' "$target" | cut -d- -f1)))"
  tm="$((10#$(printf '%s' "$target" | cut -d- -f2)))"
  td="$((10#$(printf '%s' "$target" | cut -d- -f3)))"
  for attempt in $(seq 1 40); do
    if ! fresh_dump; then return 1; fi
    cur="$(wheel_preview_ymd)" || cur=""
    if [ -z "$cur" ]; then
      echo "      wheel-preview unparsable (sheet still animating?), retrying..."
      sleep 2
      continue
    fi
    read -r cy cm cd <<<"$cur"
    if [ "$cy" -eq "$ty" ] && [ "$cm" -eq "$tm" ] && [ "$cd" -eq "$td" ]; then
      echo "      birthday wheel shows ${cy}年${cm}月${cd}日: OK"
      return 0
    fi
    if [ "$cy" -ne "$ty" ]; then
      col="wheel-year"; delta=$(( ty - cy ))
    elif [ "$cm" -ne "$tm" ]; then
      col="wheel-month"; delta=$(( tm - cm ))
    else
      col="wheel-day"; delta=$(( td - cd ))
    fi
    wheel_spin_col "$col" "$delta" || return 1
  done
  echo "FAIL: birthday wheel never reached ${ty}年${tm}月${td}日 (last preview: '$(text_of_testid wheel-preview)')" >&2
  return 1
}

# --- [6/13] first-run onboarding (STATE-AWARE) -> home hero asserts ---
# Emulator: pm clear in [3/13] guarantees profile-name is present here.
# Physical device: if the profile already exists, SKIP the fill (never wipe
# real data) and assert the already-onboarded home instead.
echo "[6/13] first-run onboarding (state-aware) -> home hero asserts ..."
# The birthday is picked with the year / month / day wheel, so the ASCII-only
# limit of `input text` no longer matters for it (the name is still ASCII).
birthday_target="2025-04-25"
birthday_y="$((10#$(printf '%s' "$birthday_target" | cut -d- -f1)))"
birthday_m="$((10#$(printf '%s' "$birthday_target" | cut -d- -f2)))"
birthday_d="$((10#$(printf '%s' "$birthday_target" | cut -d- -f3)))"
birthday_label="${birthday_y}年${birthday_m}月${birthday_d}日"
onboarding_ran=0
if has_testid profile-name; then
  onboarding_ran=1
  echo "      profile-name present -> running onboarding fill"
  tap_testid profile-name
  sleep 1
  "$adb_bin" -s "$serial" shell input text Enen
  sleep 1
  # BACK only hides the IME here because it is guaranteed open after tapping
  # the field; it never reaches the app as a navigation event.
  "$adb_bin" -s "$serial" shell input keyevent 4
  sleep 1

  # birthday: open the bottom wheel sheet, drive year / month / day to
  # $birthday_target, confirm. (No IME is involved, so no BACK here - BACK with
  # the sheet open would dismiss the panel and lose the pick.)
  tap_testid profile-birthday
  sleep 2
  if ! fresh_dump; then
    exit 1
  fi
  if ! assert_testid_exists "$ui_xml" wheel-sheet; then
    echo "FAIL: the birthday wheel sheet did not open" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  if ! wheel_set_birthday "$birthday_target"; then
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  tap_testid wheel-confirm
  sleep 1
  if ! fresh_dump; then
    exit 1
  fi
  # the field must now read the picked date - proof the wheel (not a stale
  # value) wrote the birthday it was driven to
  birthday_desc="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' \
    | grep 'resource-id="profile-birthday"' | head -1 \
    | sed -E -n 's/.*content-desc="([^"]*)".*/\1/p')"
  if ! grep -qF -- "$birthday_label" <<<"$birthday_desc"; then
    echo "FAIL: profile-birthday shows '$birthday_desc', expected it to contain '$birthday_label'" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      profile-birthday now reads '$birthday_label': OK"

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

# --- [6b/13] one-time first-launch disclaimer banner (M5b) ---
# The emulator's pm clear wipes the persisted disclaimerSeen setting, so EVERY
# emulator run sees the banner on the home tab; a reused device that already
# dismissed it does not. Dismiss it HERE so no later step (card taps, the [10]
# pixel diff, the [11f] luminance scans, status-bar guards) can be affected by
# the overlay. The banner is home-only (it disappears on every other route).
echo "[6b/13] one-time first-launch disclaimer banner ..."
if has_testid disclaimer-banner; then
  echo "      disclaimer-banner present -> tapping disclaimer-dismiss"
  if ! tap_testid disclaimer-dismiss; then
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  sleep 1
  if ! fresh_dump; then
    exit 1
  fi
  if ! assert_testid_absent "$ui_xml" disclaimer-banner; then
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      disclaimer-banner dismissed (disclaimerSeen='1' persisted): OK"
else
  echo "      disclaimer-banner not shown (already dismissed on this device): OK"
fi

# --- [7/13] DB assertions on the 我的 tab -> 关于 page (2026-11-25 moved) ---
# db-user-version "schema v3" + db-activity-types "活动类型 23" are the only
# on-device proof that the migrations (v1 + v2 + v3) and the 23-row seed really
# ran against real expo-sqlite.
# 2026-11-25：「我的」页改版，数据库状态卡（schema / 活动类型 / 记录 / 宝宝档案）
# 整块挪到「关于」页最底部的「技术信息（排查问题用）」。本步因此改为：
# 我的 tab -> mine-profile-link 存在 -> 点 mine-about-link -> 关于页 ->
# 向下滚到 db-user-version / db-record-count 可见 -> 断言与解析（数值与格式
# 完全不变）-> 点 about-back 回到我的 tab（mine-data-link 存在为证）。
echo "[7/13] 我的 tab -> 关于页: db-user-version v3 + db-activity-types 23 ..."
# 底栏 tab 的 content-desc 形如 "<图标字形>, 我的" / "<图标字形>, 首页"（实测）。
# 2026-11-23：定位从子串 `[^"]*我的` / `[^"]*首页` 收紧为 `[^"]*, 我的` /
# `[^"]*, 首页`（后缀锚定）——「我的」页新增的「项目管理（…首页显示）」入口
# content-desc 里也含「首页」，子串匹配会先命中它而点错页面（实测：冒烟在
# [8] 落到了项目管理页）。只改定位方式，断言与流程不变。
mine_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*, 我的"' | head -1)"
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

# 新增断言（2026-11-25，只加不减）：我的页最上面一行「宝宝档案」入口存在
if ! assert_testid_exists "$ui_xml" mine-profile-link; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      mine-profile-link present: OK"

# 新增断言（2026-11-25，只加不减）：档案行副标题显示实际值，不再是固定「生日、性别」。
# 模拟器路径本步刚把生日设为 $birthday_label 且还没选性别 → 副标题应等于该生日；
# 真机路径实际生日未知 → 只断言存在。
if [ "$onboarding_ran" -eq 1 ]; then
  assert_testid_text "$ui_xml" mine-profile-subtitle "$birthday_label" || { dump_fail_summary "$ui_xml"; exit 1; }
  echo "      mine-profile-subtitle shows the actual birthday '$birthday_label': OK"
else
  assert_testid_exists "$ui_xml" mine-profile-subtitle || { dump_fail_summary "$ui_xml"; exit 1; }
  echo "      mine-profile-subtitle present (physical device, birthday value unknown): OK"
fi

# 数据库状态卡已挪到关于页：点 mine-about-link 进入关于页
about_coords="$(scroll_until_visible mine-about-link)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r ab_x ab_y <<<"$about_coords"
echo "      tapping mine-about-link at ($ab_x, $ab_y) ..."
"$adb_bin" -s "$serial" shell input tap "$ab_x" "$ab_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" about-screen; then
  echo "FAIL: mine-about-link did not open the about screen" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      about-screen present: OK"

# 技术信息在关于页最底部：向下滚动直到 db-record-count 完全可见。
# 用严格版（fully）而不是 db-user-version：实测被截断节点的 bounds 会被钳到
# screen_h，旧判定会「立即成功」而一次都不滚。db-record-count 完整可见 ⇒ 它
# 上面的 db-user-version / db-activity-types 必然在 dump 树中；宝宝档案在它
# 下面，本步不断言。
scroll_until_fully_visible db-record-count 10 >/dev/null || { dump_fail_summary "$ui_xml"; exit 1; }

assert_fail=0
# 2026-11-24：迁移 v2 新增 countdown 表 → user_version 从 1 变成 2；
# 2026-11-25：迁移 v3 新增 note 表 → user_version 变成 3（断言同步收紧为 v3，
# 不是放宽：仍然要求该字段文本包含确切的 schema 版本号）
assert_testid_text "$ui_xml" db-user-version v3 || assert_fail=1
assert_testid_text "$ui_xml" db-activity-types 23 || assert_fail=1
if [ "$assert_fail" -ne 0 ]; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      db-user-version contains v3, db-activity-types contains 23: OK"

# Independent record-count source for the M4a data-page asserts ([11e]): parse
# 记录 N from db-record-count NOW. Exactly 3 more record ROWS are written after
# this point by the script itself ([9] formula +1, [10] sleep timer +1, [11c]
# weight +1; the [11b] edit/delete/undo steps change values, not row counts, and
# the soft-deleted row is restored), so the data page's JSON export must report
# base+3 — a parsed number, never just "non-zero". COUNT(*) counts soft-deleted
# rows too, which matches buildBackup's SELECT * FROM record on purpose.
scroll_until_fully_visible db-record-count 10 >/dev/null || { dump_fail_summary "$ui_xml"; exit 1; }
mine_record_text="$(text_of_testid db-record-count || true)"
mine_record_base="$(sed -E -n 's/^记录 ([0-9]+)$/\1/p' <<<"$mine_record_text")"
if [ -z "$mine_record_base" ]; then
  echo "FAIL: cannot parse 记录 N from db-record-count (text: '$mine_record_text')" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      db-record-count '$mine_record_text' parsed (base=$mine_record_base): OK"

# 回我的 tab（照 [11g] 的 about-back 写法；mine-data-link 存在 = 确实回到了我的页）
if ! tap_testid about-back; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" mine-data-link; then
  echo "FAIL: about-back did not return to the mine tab (mine-data-link missing)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      about-back -> mine tab: OK"

# switch back to the 首页 tab and re-dump, so the home steps parse fresh bounds
home_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*, 首页"' | head -1)"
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

# status-bar guard: home (at rest, top of the list)
if ! assert_no_clickable_in_status_bar "home"; then
  dump_fail_summary "$ui_xml"
  exit 1
fi

# --- [7b] 2026-11-26 P2: 首页入口行前移到今日概览正下方 -------------------------
# 目标用户不需要滑到底才找得到 搜索 / 更多项目 / 生长曲线 / 疫苗计划 / 历史记录。
# 这里不滚动、直接在当前 dump（首页顶部）里逐个要求节点完整可见；旧布局把这些
# 入口放在 12 张卡片之后，同一条断言必然 FAIL —— 因此它就是「前移生效」的证明。
for entry_id in search-entry home-all-activities-link home-growth-link home-vaccines-link home-timeline-link; do
  if ! visible_center_match "$entry_id" >/dev/null; then
    echo "FAIL: $entry_id 在首页顶部不滚动时不可见（入口行必须紧跟今日概览）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
done
echo "      home entries visible WITHOUT scrolling (all 5, below TodayOverview): OK"
if [ "${SMOKE_NIGHT:-}" = "1" ]; then
  shot_home_entries="$SHOT_DIR/p2-home-dark.png"
else
  shot_home_entries="$SHOT_DIR/p2-home.png"
fi
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-p2-home.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-p2-home.png "$shot_home_entries" >/dev/null
echo "      home entries evidence: $shot_home_entries"

# STATE-AWARE guard (matters on a reused physical device): a pre-existing
# ongoing record would (a) make [10] pop the "先结束上一条?" Alert instead of
# starting a timer and (b) shift the card layout so the 12th card falls off
# screen in [8]. End it first — the smoke already writes records on every
# path — with a loud NOTE so the operator knows.
if has_testid ongoing-bar; then
  echo "NOTE: pre-existing ongoing record found -> ending it (ongoing-stop) for deterministic asserts"
  # Same status-bar tap guard as [10]: a pre-existing bar can sit in the
  # status-bar strip right after launch (the 2026-11-26 bug); never tap blind.
  # Capture the bar's center before tapping (the dump is at rest here, no
  # ticking yet, so uiautomator idle is reachable).
  pre_stop_center="$(center_of "$ui_xml" ongoing-stop)" || { dump_fail_summary "$ui_xml"; exit 1; }
  read -r _pre_x pre_stop_y <<<"$pre_stop_center"
  if ! assert_tap_below_status_bar "ongoing-stop (pre-existing)" "$pre_stop_y"; then
    dump_fail_summary "$ui_xml"
    exit 1
  fi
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
# 2026-11-23 flake: after the swipe card-bath was occasionally missing from the
# dump (a scroll that settles late, or a dump that lands mid-settle), which made
# this step fail without any product regression. Hardened by BOUNDED polling:
# re-dump up to 4 times, and once in the middle add a small extra swipe (1/4 of
# the measured drag) to finish a short scroll. The assertion itself is NOT
# relaxed — a card-bath that is still missing after the budget FAILS exactly as
# before (dump_fail_summary + exit 1).
bath_attempts=4
bath_found=0
bath_attempt=0
while [ "$bath_attempt" -lt "$bath_attempts" ]; do
  bath_attempt=$((bath_attempt + 1))
  if has_testid card-bath; then
    bath_found=1
    break
  fi
  if [ "$bath_attempt" -eq 2 ]; then
    # One small extra swipe: a quarter of the original drag, same x, still
    # bounded to the measured hero/table geometry (no hardcoded pixels).
    extra_to_y=$(( swipe_from_y - (swipe_from_y - swipe_to_y) / 4 ))
    echo "      card-bath still absent (attempt $bath_attempt/$bath_attempts) -> extra small swipe ($swipe_x, $swipe_from_y) -> ($swipe_x, $extra_to_y) ..."
    "$adb_bin" -s "$serial" shell input swipe "$swipe_x" "$swipe_from_y" "$swipe_x" "$extra_to_y" 400
  else
    echo "      card-bath still absent (attempt $bath_attempt/$bath_attempts) -> re-dump ..."
  fi
  sleep 1
  if ! fresh_dump; then exit 1; fi
done
# The loop can exit on its budget right after a dump: check once more so the
# last dump is never discarded unread.
if [ "$bath_found" -ne 1 ] && has_testid card-bath; then
  bath_found=1
fi
if [ "$bath_found" -ne 1 ]; then
  echo "FAIL: card-bath still missing after $bath_attempts dumps (incl. one extra swipe) - scroll did not reach the last card" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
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
status_inset="$(parse_status_inset)"
case "$status_inset" in
  ''|*[!0-9]*) status_inset=0 ;;
esac
echo "      status-bar top inset: ${status_inset}px (scroll-back drags start below it)"

# Steps [9]/[10] tap card-formula-add / card-sleep-start, which sit near the top
# of the list and may be off-screen after the scroll -> swipe back down until
# both tap targets are visible again. Start on the top-most visible card and end
# on the bottom-most one (a downward drag scrolls the list back up); the loop is
# bounded and every coordinate stays dump-parsed.
# 2026-11-22 首页改版：卡片变高（名称 + 两行副信息）且加了分组小标题，一次下滑
# 可能停在卡片流中段——此时 hero 在视口上方、被 removeClippedSubviews 裁出 dump，
# 而 [10] 要用 hero 底边做像素 diff 的下界（hero 缺失会让脚本在 read 处静默退出）。
# 因此把「hero 完整回到视口顶部」并入同一个回滚条件：只改定位，不弱化任何断言。
# 注意不能只判「hero 在 dump 里」或「hero 的 y1 >= 0」：hero 被滚进状态栏时
# 进行中计时条会被挤进状态栏手势区（y < status inset），[10] 的 stop 点击会被
# 系统吞掉（2026-11-22 SMOKE_NIGHT 实测 hero bottom 仅 9px → ongoing-stop 点
# (994,116) 无效）；而 uiautomator 会把越界 bounds 钳到屏幕边缘（实测
# scrollY=247 时 home-hero 变成 bounds="[0,0][1080,89]"，y1 看起来仍是 0）。
# 判据改用 statusbar-cover 是否出现：遮挡条只在 scrollY > heroHeight − insetTop
# 时渲染（src/logic/statusBarCover.ts），它的缺失正好等价于「头区下方内容还没
# 进入状态栏、结束按钮可以在状态栏外点到」。2026-11-26 修复：[10] 点
# card-sleep-start 之前必须满足这个条件。
home_hero_at_top() {
  has_testid home-hero && ! has_testid statusbar-cover
}

# 点击首页元素前的状态栏守卫：按钮中心 y 落在系统状态栏条 [0, inset) 内时
# 系统会吞掉这次点击（冒烟 [10] 实测 ongoing-stop 中心 y=113 < 136 点不动）。
# 参数：$1 = 标签，$2 = 中心 y。判定统一走 center_clear_of_status_bar（与
# tap_testid / 可见性判定的同一实现），这里只补一行 OK 输出，保持既有日志。
assert_tap_below_status_bar() {
  local label="$1" y="$2"
  if ! center_clear_of_status_bar "$label" "$y"; then
    echo "FAIL: status-bar tap guard ($label): tap center y=${y}px is not clear of the system status-bar strip - the system would swallow this tap; scroll the target clear of the status bar first" >&2
    return 1
  fi
  echo "      status-bar tap guard ($label): tap center y=${y}px below the ${_status_bar_inset_px}px status-bar strip: OK"
}

# home may have been left scrolled to the bottom (the entry links live under
# the 12-card stream): swipe DOWN until home-hero is VISIBLE again (center
# inside the viewport), re-dumping between attempts. Never hardcodes pixels.
# Optional 1st arg "strict": require home_hero_at_top (no statusbar-cover),
# i.e. the content below the hero has not scrolled into the status bar —
# merely "centered in the viewport" is satisfied even when uiautomator clamps
# the scrolled-out hero's bounds to the screen edge (the 2026-11-26 bug).
scroll_home_to_top() {
  local attempt sw_x sw_from sw_to mode="${1:-}"
  for attempt in 1 2 3 4; do
    if [ "$mode" = "strict" ]; then
      if home_hero_at_top; then return 0; fi
    elif visible_center_match home-hero >/dev/null 2>&1; then
      return 0
    fi
    sw_x=$((screen_w / 2))
    sw_from=$((screen_h / 4))
    sw_to=$(( (screen_h * 3) / 4 ))
    echo "      home-hero not visible (attempt $attempt), swiping down ($sw_x, $sw_from) -> ($sw_x, $sw_to) ..."
    "$adb_bin" -s "$serial" shell input swipe "$sw_x" "$sw_from" "$sw_x" "$sw_to" 500
    sleep 1
    if ! fresh_dump; then
      return 1
    fi
  done
  echo "FAIL: home-hero not visible after scrolling back to top" >&2
  return 1
}


back_done=0
for attempt in 1 2 3 4 5; do
  if has_testid card-formula-add && has_testid card-sleep-start && home_hero_at_top; then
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
  echo "FAIL: card-formula-add / card-sleep-start / home-hero at top not reached after 5 scroll-back attempts" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      back at top (home-hero fully visible); card-formula-add / card-sleep-start visible: OK"

# --- [9/13] quick record: formula +120 ml via the amount preset ---
echo "[9/13] quick record: formula 120 ml via amount-preset-120 ..."
# Today's formula amount BEFORE the new record (for the state-aware delta
# assert on a reused device; on the fresh emulator path it is 0).
# 2026-11-24: an EMPTY card no longer renders the stats row at all (the
# 「还没有记录，点 + 开始」 line already says it; see showStatsRow in
# src/logic/format.ts), so on the fresh/onboarding path card-formula-today does
# NOT exist before the record. That absence is only accepted together with the
# empty-state text on card-formula-last — a missing stats row for any OTHER
# reason (layout regression, wrong card) still FAILS.
if has_testid card-formula-today; then
  before_text="$(text_of_testid card-formula-today)"
  before_num="$(sed -E -n 's/^今天 ([0-9]+) .*/\1/p' <<<"$before_text")"
  if [ -z "$before_num" ]; then
    echo "FAIL: unexpected card-formula-today format: '$before_text' (expected 今天 N <unit>)" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
else
  if ! assert_testid_text "$ui_xml" card-formula-last "还没有记录，点 + 开始"; then
    echo "FAIL: card-formula-today is absent but card-formula-last is not the empty-state text (expected the stats row to be hidden ONLY on a never-recorded card)" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  before_text="(no stats row: empty card)"
  before_num=0
  echo "      card-formula-today absent + card-formula-last = 「还没有记录，点 + 开始」 (empty card) -> before_num=0"
fi
tap_testid card-formula-add
sleep 2
if ! fresh_dump; then exit 1; fi
if ! assert_testid_exists "$ui_xml" record-form; then dump_fail_summary "$ui_xml"; exit 1; fi
if ! assert_testid_exists "$ui_xml" field-amount; then dump_fail_summary "$ui_xml"; exit 1; fi
echo "      record-form + field-amount present: OK"

# status-bar guard: record modal (quick-add)
if ! assert_no_clickable_in_status_bar "record modal (quick-add)"; then
  dump_fail_summary "$ui_xml"
  exit 1
fi

# 2026-11-26 P2: 数量快捷值。点 amount-preset-120 直接填入 120（不再手输），再
# 断言 field-amount 的值确实是 120 —— 证明快捷值写进了输入框，而不只是画了按钮。
preset_coords="$(scroll_until_visible amount-preset-120)" || { dump_fail_summary "$ui_xml"; exit 1; }
for preset_value in 60 90 120 150 180; do
  if ! assert_testid_exists "$ui_xml" "amount-preset-$preset_value"; then
    echo "FAIL: formula 录入缺少快捷值 amount-preset-$preset_value" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
done
echo "      amount presets 60/90/120/150/180 present: OK"
read -r preset_x preset_y <<<"$preset_coords"
echo "      tapping amount-preset-120 at ($preset_x, $preset_y) ..."
"$adb_bin" -s "$serial" shell input tap "$preset_x" "$preset_y"
sleep 1
if ! fresh_dump; then exit 1; fi
if ! assert_testid_text "$ui_xml" field-amount 120; then
  echo "FAIL: 点 amount-preset-120 后 field-amount 不是 120" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      amount-preset-120 -> field-amount 120: OK"
# 证据截图：快捷值一排可见，且 120 高亮（输入框值 = 120）
shot_presets="$SHOT_DIR/p2-amount-presets.png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-p2-presets.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-p2-presets.png "$shot_presets" >/dev/null
echo "      amount presets evidence: $shot_presets"
if ! assert_testid_exists "$ui_xml" record-form; then
  echo "FAIL: record-form gone after tapping the amount preset" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
scroll_until_visible record-save >/dev/null || { dump_fail_summary "$ui_xml"; exit 1; }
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
#   card-formula-today goes from "今天 0 ml" to a text containing "120".
# - reused-state path (physical device): existing records may already
#   contribute to today's sum, so assert the exact +120 delta instead
#   ("今天 120 ml" -> "今天 240 ml" is a CORRECT refresh there).
# AFTER the save the card HAS a record, so the stats row must be back: its
# existence is asserted explicitly (both paths) before the value is parsed.
if ! assert_testid_exists "$ui_xml" card-formula-today; then
  echo "FAIL: card-formula-today missing after saving a record (stats row must be rendered once the card has a record)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
after_text="$(text_of_testid card-formula-today)"
after_num="$(sed -E -n 's/^今天 ([0-9]+) .*/\1/p' <<<"$after_text")"
if [ -z "$after_num" ]; then
  echo "FAIL: unexpected card-formula-today format after the save: '$after_text' (expected 今天 N <unit>)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
expected_num=$((before_num + 120))
if [ "$after_num" -ne "$expected_num" ]; then
  echo "FAIL: card-formula-today '$before_text' -> '$after_text', expected today amount $before_num + 120 = $expected_num" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
if [ "$onboarding_ran" -eq 1 ]; then
  if ! assert_testid_text "$ui_xml" card-formula-today 120; then
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      card-formula-today contains 120 (record saved + stats refreshed): OK"
else
  echo "      card-formula-today '$before_text' -> '$after_text' (+120, record saved + stats refreshed): OK"
fi

# --- [10/13] sleep timer: start -> ongoing bar -> stop -> bar gone ---
# Verification channel (measured on this emulator, 3/3 runs): while the bar
# ticks (setText every second) uiautomator can NEVER reach idle — it exits 0,
# prints "ERROR: could not get idle state." to stderr and writes NO file. So
# no dump is attempted while the bar is on screen. The bar is instead verified
# through a channel that does not depend on idle at all: two raw
# `adb exec-out screencap` frames (no -p: width/height/format header followed
# by raw RGBA pixels; on this API-35 emulator the header is measured to be
# 16B — one u32 more than the classic 12B — see the python reader below)
# taken ~2s apart, diffed per pixel. The changed-pixel
# bounding box is the per-second-ticking digits — that both proves the timer
# really ticks and locates the bar for the stop tap below.
echo "[10/13] sleep timer: start -> ongoing-bar -> stop -> gone ..."

# Pre-flight dump (no bar on screen yet -> idle reachable): the measured
# screen size + hero bottom edge become the reference frame for the asserts
# below, and the bar must be absent before the timer starts.
if ! fresh_dump; then
  exit 1
fi
first_bounds="$(printf '%s\n' "$ui_xml" | grep -m1 -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"')" || true
if [ -z "$first_bounds" ]; then
  echo "FAIL: no bounds attribute in the dump (cannot derive the screen size)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
# The dump's first bounds attribute belongs to the root node = the app window;
# its width always equals the display width, and uiautomator bounds, `input
# tap` and screencap all live in the same display-pixel space.
read -r _root_x _root_y screen_w screen_h <<<"$(sed -E 's/^bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]"$/\1 \2 \3 \4/' <<<"$first_bounds")"
# 2026-11-26: 点 card-sleep-start 之前头区必须完整可见。[9] 的录入弹窗关闭后
# 首页可能停在「头区被下边缘截断」的位置：那时 [10] 的 hero_bottom 会被
# uiautomator 钳到屏幕底边（像素 diff 的下界失真），计时条也会被挤进状态栏
# 手势区，结束按钮点不动（实测：头区只剩 6px，结束按钮中心 y=113 < 136）。
# 复用 [8] 的回滚做法（scroll_home_to_top strict：按视口比例下滑、每轮重新
# dump，直到 statusbar-cover 消失 = 头区内容退回到状态栏下方）与已测量的
# 状态栏 inset；仍不满足就 FAIL，不盲点。
# 必须先滚动、再解析 hero_bounds：否则 hero_bottom 是滚动前的陈旧值，
# 像素 diff 的下界会与滚动后的画面不符。
if ! home_hero_at_top; then
  echo "      home-hero not fully visible before card-sleep-start (statusbar-cover present) -> scrolling back to top ..." >&2
  if ! scroll_home_to_top strict; then
    dump_fail_summary "$ui_xml"
    exit 1
  fi
fi
if ! home_hero_at_top; then
  echo "FAIL: home-hero still not fully visible before card-sleep-start (status-bar inset ${status_inset}px, statusbar-cover still present) - the timer bar could land in the status-bar gesture zone" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
hero_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep 'resource-id="home-hero"' | head -1)"
hero_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\].*/\1 \2 \3 \4/p' <<<"$hero_node")"
if ! [[ "$screen_w" =~ ^[0-9]+$ ]] || [ "$screen_w" -le 0 ] || [ -z "$hero_bounds" ]; then
  echo "FAIL: cannot derive screen width / hero bounds (root: '$first_bounds', hero: '$hero_bounds')" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
read -r _hx1 _hy1 _hx2 hero_bottom <<<"$hero_bounds"
if ! assert_testid_absent "$ui_xml" ongoing-bar; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      pre-start: screen ${screen_w}x${screen_h}, hero bottom ${hero_bottom}px, ongoing-bar absent: OK"
echo "      pre-start: home-hero at top (statusbar-cover absent, hero bottom ${hero_bottom}px > inset ${status_inset}px): OK"


tap_testid card-sleep-start
sleep 1 # the bar mounts within this window; frame 1 then shows it ticking
raw_ts="$(date +%Y%m%d-%H%M%S)"
raw1="$OUT_DIR/ongoing-frame1-$raw_ts.raw"
raw2="$OUT_DIR/ongoing-frame2-$raw_ts.raw"
"$adb_bin" -s "$serial" exec-out screencap > "$raw1"
sleep 2 # ~2s between the frames: the per-second tick guarantees changed pixels
"$adb_bin" -s "$serial" exec-out screencap > "$raw2"

# Per-pixel diff of the two raw frames: RGB only (alpha ignored), a pixel
# counts as changed when any channel differs by more than 8 — raw frames are
# uncompressed, so real render changes are far larger and the threshold only
# filters sub-threshold dithering. The scan is bounded BELOW the measured hero
# bottom edge: the status-bar clock is a legitimate once-per-minute change
# that would otherwise pollute a whole-screen bbox and shift the measured
# v-center, while the bar itself is asserted to sit below the hero — bounding
# the scan by that measured edge only removes false positives and never masks
# a real failure (no ticking below the hero => zero changed pixels => FAIL).
diff_line="$(python3 - "$raw1" "$raw2" "$hero_bottom" "$screen_w" <<'PYEOF'
import sys, struct

def read_frame(path):
    with open(path, 'rb') as f:
        blob = f.read()
    if len(blob) < 12:
        raise SystemExit(f"FAIL: {path}: only {len(blob)} bytes, no screencap header")
    w, h, fmt = struct.unpack('<III', blob[:12])
    if not (0 < w < 20000 and 0 < h < 20000):
        raise SystemExit(f"FAIL: {path}: implausible header {w}x{h} fmt={fmt} (not a raw screencap?)")
    # Measured on this API-35 emulator: the raw header is 16 bytes — an extra
    # u32 (dataspace/colorspace field) after width/height/format; older
    # devices use the classic 12-byte header. Disambiguate by measured size.
    payload = None
    for hdr_bytes in (16, 12):
        if len(blob) == hdr_bytes + w * h * 4:
            payload = blob[hdr_bytes:]
            break
    if payload is None:
        raise SystemExit(
            f"FAIL: {path}: size {len(blob)}B matches neither 12+{w * h * 4}B "
            f"nor 16+{w * h * 4}B for {w}x{h} fmt={fmt} (PNG output or truncated?)")
    return w, h, fmt, payload

w, h, fmt, a = read_frame(sys.argv[1])
w2, h2, fmt2, b = read_frame(sys.argv[2])
if (w, h, fmt) != (w2, h2, fmt2):
    raise SystemExit(f"FAIL: frame headers differ: {w}x{h} fmt={fmt} vs {w2}x{h2} fmt={fmt2}")
if w != int(sys.argv[4]):
    raise SystemExit(f"FAIL: raw frame width {w} != dump-derived screen width {sys.argv[4]} (coordinate spaces disagree)")
hero_bottom = int(sys.argv[3])
if hero_bottom >= h:
    raise SystemExit(f"FAIL: hero bottom {hero_bottom}px >= frame height {h}px")

TH = 8  # per-channel threshold (see rationale in the surrounding comment)
changed = 0
minx = miny = 1 << 30
maxx = maxy = -1
stride = w * 4
for y in range(hero_bottom + 1, h):
    off = y * stride
    ra = a[off:off + stride]
    rb = b[off:off + stride]
    if ra == rb:  # byte-wise compare in C: skip identical rows cheaply
        continue
    for x in range(w):
        o = x * 4
        dr = ra[o] - rb[o]
        dg = ra[o + 1] - rb[o + 1]
        db = ra[o + 2] - rb[o + 2]
        if dr > TH or dr < -TH or dg > TH or dg < -TH or db > TH or db < -TH:
            changed += 1
            if x < minx: minx = x
            if x > maxx: maxx = x
            if y < miny: miny = y
            if y > maxy: maxy = y

if maxx < 0:
    print(f"{w} {h} 0 0 0 0 0")
else:
    print(f"{w} {h} {minx} {miny} {maxx} {maxy} {changed}")
PYEOF
)" || {
  echo "FAIL: raw-frame diff aborted (see the python diagnostic above)" >&2
  exit 1
}
read -r frame_w frame_h tb_x1 tb_y1 tb_x2 tb_y2 diff_pixels <<<"$diff_line"
if [ "$diff_pixels" -le 0 ]; then
  echo "FAIL: 0 changed pixels below the hero bottom (${hero_bottom}px) between the two raw frames — nothing is ticking where the bar should be (frames: $raw1 / $raw2)" >&2
  exit 1
fi
tick_w=$((tb_x2 - tb_x1 + 1))
tick_h=$((tb_y2 - tb_y1 + 1))
vcenter=$(((tb_y1 + tb_y2) / 2))
# Asserts (all values measured, printed on failure):
#  - something IS ticking (diff_pixels > 0);
#  - it ticks where the bar lives: v-center strictly below the hero bottom and
#    within the spec'd 400px band below it;
#  - it is the digits, not the whole bar: width well under half the screen
#    (measured tick bboxes are a few percent of the screen width).
if [ "$vcenter" -le "$hero_bottom" ] || [ "$vcenter" -gt "$((hero_bottom + 400))" ]; then
  echo "FAIL: changed-region v-center ${vcenter}px is outside (hero bottom ${hero_bottom}px, +400px]: bbox=(${tb_x1},${tb_y1})-(${tb_x2},${tb_y2}) ${tick_w}x${tick_h}, ${diff_pixels}px changed" >&2
  exit 1
fi
if [ "$tick_w" -ge "$((screen_w / 2))" ]; then
  echo "FAIL: changed-region width ${tick_w}px is not clearly narrower than the ${screen_w}px screen: bbox=(${tb_x1},${tb_y1})-(${tb_x2},${tb_y2}), ${diff_pixels}px changed — expected a digits-sized region" >&2
  exit 1
fi
echo "      tick diff: ${diff_pixels}px changed, bbox=(${tb_x1},${tb_y1})-(${tb_x2},${tb_y2}) ${tick_w}x${tick_h}, v-center ${vcenter}px, hero bottom ${hero_bottom}px: OK"

# Visual evidence with the bar on screen: `screencap` never waits for idle, so
# it works while the timer ticks ([13/13] runs after the bar is gone and thus
# cannot show it).
shot_ongoing="$OUT_DIR/ongoing-bar-$(date +%Y%m%d-%H%M%S).png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-ongoing.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-ongoing.png "$shot_ongoing" >/dev/null
echo "      ongoing-bar on-screen evidence: $shot_ongoing"

# Stop tap: y = the measured v-center of the ticking digits (digits and button
# are both vertically centered in the bar row); x = round(screen_w * 0.92) —
# the right-edge button position derived from the MEASURED screen width by
# proportion, not a hardcoded pixel value. Self-checking: if this tap misses
# the button, the bar keeps ticking, the fresh_dump below is blocked by the
# idle wait (reported as such) and the bar-absent asserts fail loudly.
stop_x=$(((screen_w * 92 + 50) / 100))
# Guard BEFORE the blind tap: if the measured v-center sits inside the system
# status-bar strip, the system swallows the tap (measured 2026-10/11: center
# y=113 < 136px inset -> the 结束 tap did nothing). FAIL loudly with the
# measured geometry instead of tapping and mis-diagnosing later.
if ! assert_tap_below_status_bar "ongoing-stop" "$vcenter"; then
  echo "      (tick bbox: (${tb_x1},${tb_y1})-(${tb_x2},${tb_y2}), hero bottom ${hero_bottom}px)" >&2
  exit 1
fi
echo "      tapping ongoing-stop at (${stop_x}, ${vcenter}) ..."
"$adb_bin" -s "$serial" shell input tap "$stop_x" "$vcenter"
sleep 1 # unmount settles; the timer has stopped, so idle is reachable again
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_absent "$ui_xml" ongoing-bar; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      ongoing-bar gone after stop: OK"
# The record now has ended_at set, so the static 上次 line must no longer read
# 进行中, and it must show the just-ended session's duration (shape-checked;
# formatDurationText renders N秒 / N分钟 / ..., so a ~5s session is N秒).
if ! assert_testid_exists "$ui_xml" card-sleep-last; then dump_fail_summary "$ui_xml"; exit 1; fi
sleep_last_after="$(text_of_testid card-sleep-last)"
if grep -qF '进行中' <<<"$sleep_last_after"; then
  echo "FAIL: card-sleep-last still contains 进行中 after stop: '$sleep_last_after'" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      card-sleep-last '$sleep_last_after' no longer contains 进行中: OK"
if ! grep -qE '[0-9]+秒|[0-9]+分钟' <<<"$sleep_last_after"; then
  echo "FAIL: card-sleep-last '$sleep_last_after' contains no duration shape ([0-9]+秒|[0-9]+分钟)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      card-sleep-last '$sleep_last_after' contains a duration: OK"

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

# --- [11b/13] timeline (M2c): entry -> today's day-card -> summary -> expand -> edit -> delete/undo ---
# 2026-11-26 P2 前，入口在 12 张卡片之下、可能需要滚动；现在入口行在今日概览
# 正下方（页面顶部即可见），scroll_until_visible 一般立即返回。仍保留滚动循环
# 以兼容前面步骤留下的滚动位置；每一步坐标都由 dump bounds 解析，滑动手势按
# 实测屏幕比例，不写死像素。时间轴页没有持续动画，普通 dump 可用（[10] 的例外
# 不适用）。
echo "[11b/13] timeline: home-timeline-link -> /timeline ..."
case "${before_num:-}" in
  ''|*[!0-9]*) before_num=0 ;;
esac
# State-aware totals for today's formula summary (ml): [9] inserted a 120 ml
# record via the amount preset; editing it to 150 ml shifts the total by +30.
formula_total_before=$((before_num + 120))
formula_total_after=$((before_num + 150))

link_coords=""
link_seen=0
for attempt in 1 2 3 4 5; do
  if link_coords="$(visible_center_match 'home-timeline-link')"; then
    link_seen=1
    break
  fi
  sw_x=$((screen_w / 2))
  sw_from=$(( (screen_h * 3) / 4 ))
  sw_to=$((screen_h / 4))
  echo "      home-timeline-link not visible yet (attempt $attempt), swiping up ($sw_x, $sw_from) -> ($sw_x, $sw_to) ..."
  "$adb_bin" -s "$serial" shell input swipe "$sw_x" "$sw_from" "$sw_x" "$sw_to" 500
  sleep 1
  if ! fresh_dump; then
    exit 1
  fi
done
if [ "$link_seen" -ne 1 ]; then
  echo "FAIL: home-timeline-link not visible after 5 scroll attempts" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
read -r link_x link_y <<<"$link_coords"
echo "      tapping home-timeline-link at ($link_x, $link_y) ..."
"$adb_bin" -s "$serial" shell input tap "$link_x" "$link_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" timeline-screen; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      timeline-screen present: OK"

# status-bar guard: timeline (at rest, top of the list)
if ! assert_no_clickable_in_status_bar "timeline"; then
  dump_fail_summary "$ui_xml"
  exit 1
fi

# Today's date as the APP sees it: the device's timezone drives local-day
# grouping, so derive the YYYY-MM-DD key from the device tz (never hardcoded).
today_ymd="$(TZ="$device_tz" date '+%Y-%m-%d')"
if ! assert_testid_exists "$ui_xml" "day-card-$today_ymd"; then
  echo "FAIL: no day-card for device-local today ($today_ymd)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      day-card-$today_ymd present: OK"

# The quick-recorded 120 ml formula must appear in today's per-type summary
# (multi-line Text -> flattened-text assert; "contains" semantics per spec).
summary_text="$(text_of_testid_flat "day-summary-$today_ymd")"
if [ -z "$summary_text" ] || ! grep -qF -- "$formula_total_before" <<<"$summary_text"; then
  echo "FAIL: day-summary-$today_ymd text '$summary_text' does not contain $formula_total_before" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      day-summary-$today_ymd contains $formula_total_before: OK ('${summary_text:0:80}')"

# Expand today's details: the date row + summary row are one Pressable.
head_coords="$(center_of "$ui_xml" "day-head-$today_ymd")" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r head_x head_y <<<"$head_coords"
echo "      tapping day-head at ($head_x, $head_y) ..."
"$adb_bin" -s "$serial" shell input tap "$head_x" "$head_y"
sleep 1
if ! fresh_dump; then
  exit 1
fi
rec_count="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -oE 'resource-id="rec-[a-z0-9-]+"' | sort -u | grep -c . || true)"
if [ "$rec_count" -lt 1 ]; then
  echo "FAIL: no rec-<recordId> entries after expanding today's day-card" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      expanded: $rec_count rec- entries visible: OK"

# Visual evidence: timeline day-summary card with expanded details.
shot_timeline="$OUT_DIR/timeline-card-$(date +%Y%m%d-%H%M%S).png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-timeline.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-timeline.png "$shot_timeline" >/dev/null
echo "      timeline day-card evidence: $shot_timeline"

# Tap the formula record's row (the node carries BOTH the rec-<id> testID and
# the row text; matching by text keeps this state-aware on a reused device
# where several formula records may exist). Its amount = whatever the row
# shows; on the fresh path that is exactly the 120 ml from [9].
rec_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' |
  grep -E 'resource-id="rec-[a-z0-9-]+"' | grep -F '配方奶' | head -1)"
if [ -z "$rec_node" ]; then
  echo "FAIL: no rec- row with 配方奶 found in today's details" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
rec_id="$(sed -E -n 's/.*resource-id="(rec-[a-z0-9-]+)".*/\1/p' <<<"$rec_node")"
rec_text="$(sed -E -n 's/.* text="([^"]*)".*/\1/p' <<<"$rec_node")"
rec_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$rec_node")"
if [ -z "$rec_id" ] || [ -z "$rec_bounds" ]; then
  echo "FAIL: formula rec node lacks id/bounds: $rec_node" >&2
  exit 1
fi
read -r rx1 ry1 rx2 ry2 <<<"$rec_bounds"
rec_x=$(( (rx1 + rx2) / 2 ))
rec_y=$(( (ry1 + ry2) / 2 ))
echo "      tapping $rec_id ('$rec_text') at ($rec_x, $rec_y) ..."
"$adb_bin" -s "$serial" shell input tap "$rec_x" "$rec_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" record-form; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
# status-bar guard: record modal (edit)
if ! assert_no_clickable_in_status_bar "record modal (edit)"; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
# Prefill proof: the amount field must already carry the record's value.
rec_num="$(sed -E -n 's/.*配方奶 ([0-9]+) ml.*/\1/p' <<<"$rec_text")"
if [ -z "$rec_num" ]; then
  echo "FAIL: cannot parse the formula amount from the row text '$rec_text'" >&2
  exit 1
fi
if ! assert_testid_text "$ui_xml" field-amount "$rec_num"; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      edit form prefilled (field-amount contains $rec_num): OK"

# Change the value to 150: select-all-free clearing via MOVE_END + DEL x5
# (the field holds at most 3 digits here), then type the new value.
tap_testid field-amount
sleep 1
"$adb_bin" -s "$serial" shell input keyevent 123 # KEYCODE_MOVE_END
for _ in 1 2 3 4 5; do
  "$adb_bin" -s "$serial" shell input keyevent 67 # KEYCODE_DEL (backspace)
done
sleep 1
"$adb_bin" -s "$serial" shell input text 150
sleep 1
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_text "$ui_xml" field-amount 150; then
  echo "FAIL: field-amount does not contain 150 after clearing + retyping" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      field-amount now contains 150: OK"

# Hide the IME exactly like [9] (a lingering IME would swallow the save tap).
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
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" record-form; then
  echo "FAIL: record-form gone after hiding the IME (modal dismissed unexpectedly?)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
tap_testid record-save
sleep 3
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_absent "$ui_xml" record-form; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_exists "$ui_xml" timeline-screen; then
  echo "FAIL: saving the edit did not return to the timeline" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
summary_text="$(text_of_testid_flat "day-summary-$today_ymd")"
if [ -z "$summary_text" ] || ! grep -qF -- "$formula_total_after" <<<"$summary_text"; then
  echo "FAIL: day-summary-$today_ymd '$summary_text' does not contain $formula_total_after after the edit" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
# Negative check only where it cannot collide with the expected value: on the
# fresh path the old total is exactly 120 and the new one 150.
if [ "$onboarding_ran" -eq 1 ] && grep -qF -- "$formula_total_before" <<<"$summary_text"; then
  echo "FAIL: day-summary-$today_ymd '$summary_text' still contains $formula_total_before after the edit" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      back on timeline; day-summary contains $formula_total_after (no longer $formula_total_before on fresh path): OK"

# --- delete -> undo-bar -> undo (soft delete + 5s undo window) ---
# The details may still be expanded (the timeline stays mounted under the
# modal); re-expand defensively if the rec- rows are gone.
if ! printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -qE 'resource-id="rec-[a-z0-9-]+"'; then
  head_coords="$(center_of "$ui_xml" "day-head-$today_ymd")" || { dump_fail_summary "$ui_xml"; exit 1; }
  read -r head_x head_y <<<"$head_coords"
  echo "      details collapsed, re-tapping day-head at ($head_x, $head_y) ..."
  "$adb_bin" -s "$serial" shell input tap "$head_x" "$head_y"
  sleep 1
  if ! fresh_dump; then
    exit 1
  fi
fi
rec_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' |
  grep -E 'resource-id="rec-[a-z0-9-]+"' | grep -F '配方奶' | head -1)"
if [ -z "$rec_node" ]; then
  echo "FAIL: no rec- row with 配方奶 found before the delete step" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
rec_id="$(sed -E -n 's/.*resource-id="(rec-[a-z0-9-]+)".*/\1/p' <<<"$rec_node")"
rec_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$rec_node")"
read -r rx1 ry1 rx2 ry2 <<<"$rec_bounds"
rec_x=$(( (rx1 + rx2) / 2 ))
rec_y=$(( (ry1 + ry2) / 2 ))
echo "      tapping $rec_id at ($rec_x, $rec_y) to re-open the editor ..."
"$adb_bin" -s "$serial" shell input tap "$rec_x" "$rec_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" record-form; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
tap_testid record-delete
# 2026-11-23：删除前加了二次确认框（防误删）。这里只补「点删除确认」这一步的
# 定位——删掉的断言一条不少，undo-bar 仍在 5 秒窗口内断言（计时从确认删除算起）。
sleep 1
if ! fresh_dump; then
  exit 1
fi
del_confirm_line="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -F 'text="删除"' | head -1 || true)"
if [ -z "$del_confirm_line" ]; then
  echo "FAIL: 删除确认框的「删除」按钮（text=\"删除\"）未出现" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
del_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$del_confirm_line")"
if [ -z "$del_bounds" ]; then
  echo "FAIL: 删除确认按钮没有可解析的 bounds: $del_confirm_line" >&2
  exit 1
fi
read -r dcx1 dcy1 dcx2 dcy2 <<<"$del_bounds"
del_x=$(( (dcx1 + dcx2) / 2 ))
del_y=$(( (dcy1 + dcy2) / 2 ))
echo "      tapping 删除 (confirm) at ($del_x, $del_y) ..."
"$adb_bin" -s "$serial" shell input tap "$del_x" "$del_y"
# NO sleep: the undo bar auto-dismisses 5s after the delete — the dump must
# land inside that window (uiautomator waits for idle on its own).
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" undo-bar; then
  echo "FAIL: undo-bar did not appear after record-delete" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      undo-bar appeared after delete: OK"
tap_testid undo-button
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_absent "$ui_xml" undo-bar; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
summary_text="$(text_of_testid_flat "day-summary-$today_ymd")"
if [ -z "$summary_text" ] || ! grep -qF -- "$formula_total_after" <<<"$summary_text"; then
  echo "FAIL: day-summary-$today_ymd '$summary_text' does not contain $formula_total_after after undo (record not restored?)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      undo-bar gone and the record is back (summary contains $formula_total_after): OK"

# hide the soft IME after typing into a field (same measured routine as [9]:
# BACK, then verify via dumpsys that it is really gone before dumping/tapping —
# a lingering IME window would swallow the tap aimed at a button below it).
hide_ime_or_fail() {
  "$adb_bin" -s "$serial" shell input keyevent 4
  local ime_closed=0 attempt shown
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
    return 1
  fi
  echo "      IME hidden: OK"
}


# --- [11c/13] all activities (M3a): entry -> screen -> weight row -> record 9.5 kg ---
# 身高/体重/头围等非首页活动没有首页卡片，这里是它们唯一的录入入口。
echo "[11c/13] all-activities: home-all-activities-link -> activity-row-weight -> 9.5 kg ..."
# [11b] ended on the timeline; go home first (back link is dump-parsed).
# 入口行已前移到首页顶部（2026-11-26 P2），仍统一先回顶部再定位。
if has_testid timeline-screen; then
  tap_testid timeline-back
  sleep 3
  if ! fresh_dump; then
    exit 1
  fi
fi
scroll_home_to_top || { dump_fail_summary "$ui_xml"; exit 1; }
if ! assert_testid_exists "$ui_xml" home-hero; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      back on home (top visible): OK"
link_coords="$(scroll_until_visible home-all-activities-link)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r link_x link_y <<<"$link_coords"
echo "      tapping home-all-activities-link at ($link_x, $link_y) ..."
"$adb_bin" -s "$serial" shell input tap "$link_x" "$link_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" all-activities-screen; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      all-activities-screen present: OK"
# RN clips rows scrolled out of the viewport (removeClippedSubviews), so
# activity-row-weight may be absent from a top-of-list dump entirely — the
# presence+visibility proof is the scroll-until-visible loop below (it re-dumps
# after every swipe and returns the dump-parsed center once the row is on
# screen). Failing there IS the missing-row failure.
row_coords="$(scroll_until_visible activity-row-weight)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r row_x row_y <<<"$row_coords"
echo "      activity-row-weight visible at ($row_x, $row_y): OK"

# status-bar guard: all-activities (at rest, top of the list)
if ! assert_no_clickable_in_status_bar "all-activities"; then
  dump_fail_summary "$ui_xml"
  exit 1
fi

# the weight row sits low in the 23-row list and is clipped out of dumps until
# scrolled near; its dump-parsed center came from the loop above
echo "      tapping activity-row-weight at ($row_x, $row_y) ..."
"$adb_bin" -s "$serial" shell input tap "$row_x" "$row_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" record-form; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_exists "$ui_xml" field-amount; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      record-form + field-amount present (weight, unit kg): OK"
# 负例（2026-11-26 P2）：体重是 measure/kg，不是 ml 奶量类项目，不能出现快捷值。
if ! assert_testid_absent "$ui_xml" amount-preset-60; then
  echo "FAIL: 体重录入（measure/kg）不应显示 ml 快捷值 amount-preset-60" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      no amount presets for weight (measure/kg): OK"

# status-bar guard: record modal opened from all-activities
if ! assert_no_clickable_in_status_bar "record modal (from all-activities)"; then
  dump_fail_summary "$ui_xml"
  exit 1
fi

tap_testid field-amount
sleep 1
"$adb_bin" -s "$serial" shell input text 9.5
sleep 1
if ! hide_ime_or_fail; then
  exit 1
fi
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" record-form; then
  echo "FAIL: record-form gone after hiding the IME (modal dismissed unexpectedly?)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
tap_testid record-save
sleep 3
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_absent "$ui_xml" record-form; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_exists "$ui_xml" all-activities-screen; then
  echo "FAIL: saving the weight record did not return to all-activities" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      weight 9.5 kg saved via all-activities entry (record-form gone, back on the list): OK"

# visual evidence: all-activities list
shot_allact="$OUT_DIR/all-activities-$(date +%Y%m%d-%H%M%S).png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-allact.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-allact.png "$shot_allact" >/dev/null
echo "      all-activities evidence: $shot_allact"

tap_testid all-activities-back
sleep 3
if ! fresh_dump; then
  exit 1
fi
# home position may vary after the previous steps — still scroll back to top
scroll_home_to_top || { dump_fail_summary "$ui_xml"; exit 1; }
if ! assert_testid_exists "$ui_xml" home-hero; then
  echo "FAIL: all-activities-back did not return to home" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      back on home: OK"

# --- [11d/13] growth (M3a): entry -> gender-aware branch -> curves + pixel evidence ---
# The 9.5 kg weight record from [11c] gives the chart a real data point.
# The emulator profile starts WITHOUT a gender (onboarding [6] fills name and
# birthday only), so the first visit exercises the growth-need-gender branch;
# the script then sets the gender via the profile page and lands on the chart.
echo "[11d/13] growth: home-growth-link -> /growth (gender-branch aware) ..."
link_coords="$(scroll_until_visible home-growth-link)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r link_x link_y <<<"$link_coords"
echo "      tapping home-growth-link at ($link_x, $link_y) ..."
"$adb_bin" -s "$serial" shell input tap "$link_x" "$link_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" growth-screen; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      growth-screen present: OK"

# status-bar guard: growth (both branches render this screen)
if ! assert_no_clickable_in_status_bar "growth"; then
  dump_fail_summary "$ui_xml"
  exit 1
fi

growth_branch="chart"
if has_testid growth-need-gender; then
  growth_branch="no-gender-first"
  echo "      gender missing -> growth-need-gender branch hit: OK"
  # visual evidence of the no-gender state
  shot_growth_nogender="$OUT_DIR/growth-nogender-$(date +%Y%m%d-%H%M%S).png"
  "$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-growth-ng.png
  "$adb_bin" -s "$serial" pull /sdcard/enen-smoke-growth-ng.png "$shot_growth_nogender" >/dev/null
  echo "      growth need-gender evidence: $shot_growth_nogender"
  # fix the branch precondition through the app itself: profile (pushed from
  # growth) -> pick 男宝 -> save returns here (useFocusEffect re-reads the baby)
  tap_testid growth-goto-profile
  sleep 2
  if ! fresh_dump; then
    exit 1
  fi
  tap_testid profile-gender-boy
  sleep 1
  tap_testid profile-save
  sleep 3
  if ! fresh_dump; then
    exit 1
  fi
  if ! assert_testid_exists "$ui_xml" growth-screen; then
    echo "FAIL: saving the profile did not return to the growth screen" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  if has_testid growth-need-gender; then
    echo "FAIL: growth-need-gender still present after setting the gender" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      gender set via profile -> chart branch now: OK"
else
  echo "      profile already has a gender -> chart branch directly: OK"
fi
growth_branch="$growth_branch->chart"
echo "      branch taken this run: $growth_branch"

# chart branch asserts: three indicator pills + the point-count line
for tab in curve-tab-weight curve-tab-height curve-tab-head; do
  if ! assert_testid_exists "$ui_xml" "$tab"; then
    dump_fail_summary "$ui_xml"
    exit 1
  fi
done
echo "      curve-tab-weight / curve-tab-height / curve-tab-head present: OK"
count_text="$(text_of_testid growth-point-count)"
if ! grep -qE '^[0-9]+ 个测量点$' <<<"$count_text"; then
  echo "FAIL: growth-point-count '$count_text' does not match '^[0-9]+ 个测量点$'" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
count_num="$(sed -E 's/^([0-9]+) 个测量点$/\1/' <<<"$count_text")"
if [ "$count_num" -lt 1 ]; then
  echo "FAIL: growth-point-count '$count_text' is 0, but [11c] saved a 9.5 kg weight record" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      growth-point-count '$count_text' (>= 1, the weight record from [11c]): OK"

# visual evidence: the chart WITH curves and the data point
shot_growth="$OUT_DIR/growth-curve-$(date +%Y%m%d-%H%M%S).png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-growth.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-growth.png "$shot_growth" >/dev/null
echo "      growth chart evidence: $shot_growth"

# --- pixel evidence for the reference lines (SVG does not enter the a11y tree,
# so uiautomator CANNOT see the curves — pixels are the only honest channel).
# The line colors come from tokens.chart (light/dark variants; the chart follows
# the app theme, which during the growth step is themeMode='system' -> the
# system night mode), so BOTH palettes are scanned and the per-color count is
# the sum of the light+dark hits (the two palettes are far apart in RGB, no
# overlap within the ±24 tolerance); the P50 count must exceed a lower bound
# derived from the MEASURED chart width (a solid 3px line spans ~80% of the
# plot width, so anything below chartW/8 means the line is not actually drawn).
chart_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep 'resource-id="growth-chart"' | head -1)"
chart_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$chart_node")"
if [ -z "$chart_bounds" ]; then
  echo "FAIL: growth-chart node has no parsable bounds: $chart_node" >&2
  exit 1
fi
read -r cx1 cy1 cx2 cy2 <<<"$chart_bounds"
raw_chart="$OUT_DIR/growth-chart-$(date +%Y%m%d-%H%M%S).raw"
"$adb_bin" -s "$serial" exec-out screencap > "$raw_chart"
pix_line="$(python3 - "$raw_chart" "$cx1" "$cy1" "$cx2" "$cy2" <<'PYEOF'
import sys, struct

def read_frame(path):
    with open(path, 'rb') as f:
        blob = f.read()
    if len(blob) < 12:
        raise SystemExit(f"FAIL: {path}: only {len(blob)} bytes, no screencap header")
    w, h, fmt = struct.unpack('<III', blob[:12])
    if not (0 < w < 20000 and 0 < h < 20000):
        raise SystemExit(f"FAIL: {path}: implausible header {w}x{h} fmt={fmt}")
    payload = None
    for hdr_bytes in (16, 12):
        if len(blob) == hdr_bytes + w * h * 4:
            payload = blob[hdr_bytes:]
            break
    if payload is None:
        raise SystemExit(
            f"FAIL: {path}: size {len(blob)}B matches neither 12+{w * h * 4}B "
            f"nor 16+{w * h * 4}B for {w}x{h} fmt={fmt} (PNG output or truncated?)")
    return w, h, payload

w, h, pix = read_frame(sys.argv[1])
x1, y1, x2, y2 = (int(v) for v in sys.argv[2:6])
if not (0 <= x1 < x2 <= w and 0 <= y1 < y2 <= h):
    raise SystemExit(f"FAIL: chart bounds [{x1},{y1}][{x2},{y2}] outside frame {w}x{h}")

# GrowthChart.tsx 的 tokens.chart 配色（RGB，容差 ±24/通道；抗锯齿边缘像素向
# 背景过渡，线芯像素始终精确命中）。L/D 后缀 = light/dark 变体，两套同扫、
# 各颜色计数取二者之和（两套色值 RGB 相距远，±24 容差内无重叠）：
#   light: p3 #7B4EA8  p15 #1E7874  p50 #C33F58  p85 #B45309  p97 #2563EB
#          point #8F5200
#   dark:  p3 #A587C4  p15 #62A09E  p50 #D07874  p85 #B78B5C  p97 #848FD7
#          point #FFB020
COLORS = [
    ('P3L',   (0x7B, 0x4E, 0xA8)),
    ('P3D',   (0xA5, 0x87, 0xC4)),
    ('P15L',  (0x1E, 0x78, 0x74)),
    ('P15D',  (0x62, 0xA0, 0x9E)),
    ('P50L',  (0xC3, 0x3F, 0x58)),
    ('P50D',  (0xD0, 0x78, 0x74)),
    ('P85L',  (0xB4, 0x53, 0x09)),
    ('P85D',  (0xB7, 0x8B, 0x5C)),
    ('P97L',  (0x25, 0x63, 0xEB)),
    ('P97D',  (0x84, 0x8F, 0xD7)),
    ('pointL', (0x8F, 0x52, 0x00)),
    ('pointD', (0xFF, 0xB0, 0x20)),
]
TOL = 24
counts = {name: 0 for name, _ in COLORS}
stride = w * 4
for y in range(y1, y2):
    off = y * stride + x1 * 4
    row = pix[off:off + (x2 - x1) * 4]
    for px in range(0, len(row), 4):
        r, g, b = row[px], row[px + 1], row[px + 2]
        for name, (cr, cg, cb) in COLORS:
            if abs(r - cr) <= TOL and abs(g - cg) <= TOL and abs(b - cb) <= TOL:
                counts[name] += 1
print(' '.join(f'{name}={counts[name]}' for name, _ in COLORS))
PYEOF
)" || {
  echo "FAIL: pixel evidence scan aborted (see the python diagnostic above)" >&2
  exit 1
}
echo "      pixel counts inside growth-chart bounds ($cx1,$cy1)-($cx2,$cy2): $pix_line"
p50_light="$(sed -E -n 's/.*P50L=([0-9]+).*/\1/p' <<<"$pix_line")"
p50_dark="$(sed -E -n 's/.*P50D=([0-9]+).*/\1/p' <<<"$pix_line")"
point_light="$(sed -E -n 's/.*pointL=([0-9]+).*/\1/p' <<<"$pix_line")"
point_dark="$(sed -E -n 's/.*pointD=([0-9]+).*/\1/p' <<<"$pix_line")"
# the python block prints every name=NN (0 included); default missing to 0
# only as arithmetic hygiene, never to pass a scan that aborted
p50_count=$(( ${p50_light:-0} + ${p50_dark:-0} ))
point_count=$(( ${point_light:-0} + ${point_dark:-0} ))
chart_w=$((cx2 - cx1))
p50_bound=$((chart_w / 8))
[ "$p50_bound" -lt 30 ] && p50_bound=30
if [ "$p50_count" -le "$p50_bound" ]; then
  echo "FAIL: P50-colored pixels = ${p50_count} (light+dark sum), expected > ${p50_bound} (lower bound = max(30, chartW/8), chartW=${chart_w}px) — the reference line is not drawn" >&2
  exit 1
fi
if [ "$point_count" -le 0 ]; then
  echo "FAIL: data-point-colored pixels = ${point_count} (light+dark sum), expected > 0 — the measurement point is not drawn" >&2
  exit 1
fi
echo "      pixel evidence: P50 line ${p50_count}px > bound ${p50_bound}px, data point ${point_count}px > 0: OK"

tap_testid growth-back
sleep 3
if ! fresh_dump; then
  exit 1
fi
# home position may vary after the previous steps — still scroll back to top
scroll_home_to_top || { dump_fail_summary "$ui_xml"; exit 1; }
if ! assert_testid_exists "$ui_xml" home-hero; then
  echo "FAIL: growth-back did not return to home" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      growth-back -> home: OK"

# --- [11e/13] data page (M4a): mine entry -> export JSON/CSV -> import 2-record backup ---
# The system share sheet is another app's window: while it is focused the dump
# contains no app nodes, so the export result testID disappears. Dismiss it with
# BACK only when the result is NOT visible — BACK is harmful when no sheet
# appeared (it would pop /data itself), hence the state-aware detection first.
#
# set -e note: every grep-based extraction below can legitimately find nothing
# (picker on another root, share sheet up, ...), and under `set -euo pipefail`
# a failing pipeline inside $( ) kills the script SILENTLY — so each of those
# substitutions ends in `|| true` and emptiness is then handled by explicit
# checks that print a real FAIL message.
dismiss_share_sheet_if_up() {
  local result_id="$1" xml
  xml=""
  if "$adb_bin" -s "$serial" shell "rm -f $DEVICE_XML; uiautomator dump $DEVICE_XML && test -s $DEVICE_XML" >/dev/null 2>&1; then
    xml="$("$adb_bin" -s "$serial" shell cat "$DEVICE_XML" | tr -d '\r')"
  fi
  if grep -q "resource-id=\"$result_id\"" <<<"$xml"; then
    echo "      $result_id already visible (no share sheet in front) - no BACK sent"
    return 0
  fi
  echo "      $result_id not visible -> share sheet likely focused, sending BACK ..."
  "$adb_bin" -s "$serial" shell input keyevent 4
  sleep 1
}

# tap that reports instead of dying silently under set -e (tap_testid returns 1
# when the testID is missing from the dump)
tap_testid_or_fail() {
  if ! tap_testid "$1"; then
    echo "FAIL: cannot tap testID '$1' (missing from the current dump)" >&2
    dump_fail_summary "$ui_xml"
    return 1
  fi
}

echo "[11e/13] data page: mine-data-link -> /data (export json/csv + import) ..."
expected_export_records=$((mine_record_base + 3))
echo "      expected JSON record count: $expected_export_records (mine base $mine_record_base + 3 from [9]/[10]/[11c])"

# [11d] ended on home; switch to the 我的 tab (same content-desc pattern as [7]).
if ! fresh_dump; then
  exit 1
fi
mine_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*, 我的"' | head -1 || true)"
if [ -z "$mine_node" ]; then
  echo "FAIL: 我的 tab node not found in dump" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
mine_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$mine_node")"
read -r tap_x1 tap_y1 tap_x2 tap_y2 <<<"$mine_bounds"
tap_x=$(( (tap_x1 + tap_x2) / 2 ))
tap_y=$(( (tap_y1 + tap_y2) / 2 ))
echo "      tapping 我的 tab at (${tap_x}, ${tap_y}) ..."
"$adb_bin" -s "$serial" shell input tap "$tap_x" "$tap_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" mine-data-link; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      mine-data-link present: OK"
tap_testid_or_fail mine-data-link || exit 1
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" data-screen; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      data-screen present: OK"

# status-bar guard: data page (two big cards + collapsed 更多, at rest)
if ! assert_no_clickable_in_status_bar "data"; then
  dump_fail_summary "$ui_xml"
  exit 1
fi

# Visual evidence 1/4: the data page at rest (two icon-titled cards + collapsed 更多)
# 截图在下面显式切到 theme-light 之后再拍，避免 SMOKE_NIGHT=1 时把深色画面
# 命名成「light」。
# 深色截图的亮度基线：同一块无内容空白条（左侧内边距区，卡片从 x≈48px 起）。
# SMOKE_NIGHT=1 时系统本来就是深色，themeMode='system' 下这里截到的「浅色
# 基线」其实也是深色（实测两边都是 0.0781），对比会失真 —— 所以先像 [11f]
# 那样在设置里显式切到 theme-light（App 自己的浅色调色板）再截基线，截完
# 立刻切回 theme-dark；深色帧由下面的 [11e] 深色步骤在 theme-dark 下截取。
# 两种 SMOKE_NIGHT 下都得到真实的「浅色 vs 深色」对比，阈值不变、检查不跳过。
raw_data_light="$OUT_DIR/data-light-pixel-$(date +%Y%m%d-%H%M%S).raw"
data_baseline_theme_switch() {
  # $1 = theme-light | theme-dark
  local want="$1"
  tap_testid_or_fail data-back || return 1
  sleep 2
  if ! fresh_dump; then return 1; fi
  mine_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*, 我的"' | head -1 || true)"
  if [ -z "$mine_node" ]; then
    echo "FAIL: 我的 tab node not found while switching the data-page baseline to $want" >&2
    dump_fail_summary "$ui_xml"
    return 1
  fi
  mine_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$mine_node")"
  read -r mk_x1 mk_y1 mk_x2 mk_y2 <<<"$mine_bounds"
  "$adb_bin" -s "$serial" shell input tap $(( (mk_x1 + mk_x2) / 2 )) $(( (mk_y1 + mk_y2) / 2 ))
  sleep 2
  if ! fresh_dump; then return 1; fi
  tap_testid_or_fail mine-settings-link || return 1
  sleep 2
  if ! fresh_dump; then return 1; fi
  if ! tap_testid "$want"; then
    echo "FAIL: cannot tap $want on the settings screen while switching the data-page baseline" >&2
    dump_fail_summary "$ui_xml"
    return 1
  fi
  sleep 1
  tap_testid_or_fail settings-back || return 1
  sleep 2
  if ! fresh_dump; then return 1; fi
  if ! assert_testid_exists "$ui_xml" mine-data-link; then
    echo "FAIL: settings-back did not return to the mine tab after switching to $want" >&2
    dump_fail_summary "$ui_xml"
    return 1
  fi
  tap_testid_or_fail mine-data-link || return 1
  sleep 2
  if ! fresh_dump; then return 1; fi
  if ! assert_testid_exists "$ui_xml" data-screen; then
    echo "FAIL: could not return to the data page after switching to $want" >&2
    dump_fail_summary "$ui_xml"
    return 1
  fi
}
echo "      switching the app theme to theme-light for the data-page brightness baseline ..."
if ! data_baseline_theme_switch theme-light; then
  exit 1
fi
echo "      data page baseline theme: theme-light (App palette, independent of the system night mode): OK"
shot_data_light="$SHOT_DIR/data-v2-light.png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-data-light.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-data-light.png "$shot_data_light" >/dev/null
echo "      data page evidence (light, at rest, theme-light): $shot_data_light"
"$adb_bin" -s "$serial" exec-out screencap > "$raw_data_light"
echo "      switching the app theme to theme-dark (the dark frame is captured below) ..."
if ! data_baseline_theme_switch theme-dark; then
  exit 1
fi
echo "      data page dark theme: theme-dark (set before the dark frame): OK"

# --- export JSON: the result number must equal the DB record count ---
# 2026-11-26 数据页改版：结果行只显示「备份好了 ✓」，条数改放在
# accessibilityLabel（content-desc「备份好了，共 N 条记录」）里。原先
# 「导出条数 == 库中条数」的核对保持等价（从 content-desc 读 N），不弱化。
tap_testid_or_fail export-json || exit 1
sleep 3
dismiss_share_sheet_if_up export-json-result
if ! fresh_dump; then
  exit 1
fi
json_result_text="$(text_of_testid export-json-result || true)"
json_result_desc="$(content_desc_of_testid export-json-result || true)"
json_n="$(sed -E -n 's/^备份好了，共 ([0-9]+) 条记录$/\1/p' <<<"$json_result_desc")"
if [ -z "$json_n" ]; then
  echo "FAIL: export-json-result content-desc '$json_result_desc' does not match 备份好了，共 N 条记录 (text: '$json_result_text')" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! grep -qF '备份好了' <<<"$json_result_text"; then
  echo "FAIL: export-json-result text '$json_result_text' does not show 备份好了 ✓" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
if [ "$json_n" -ne "$expected_export_records" ]; then
  echo "FAIL: export-json-result reports $json_n records, expected $expected_export_records (mine db-record-count base $mine_record_base + 3 records written by [9]/[10]/[11c])" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      export-json-result '$json_result_text' / '$json_result_desc' == mine base($mine_record_base)+3: OK"

# 「上次备份」信息行：导出成功后必须立刻刷新为「今天」（只是一行中性信息，
# 不是提醒；这里只核对它真的读到了刚写入的 lastExportAt）
last_backup_text="$(text_of_testid last-backup || true)"
if ! grep -qF '上次备份：今天' <<<"$last_backup_text"; then
  echo "FAIL: last-backup '$last_backup_text' does not show 上次备份：今天 after export" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      last-backup '$last_backup_text' refreshed after export: OK"

# --- export CSV: fixed all-types output, one file per type (23 seeded types) ---
# 2026-11-26 改版：CSV 收进默认收起的「更多」，先展开再导出；结果文案改成
# 大白话，文件个数照旧保留并断言 >= 23。
more_coords="$(scroll_until_visible data-more-toggle)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r more_x more_y <<<"$more_coords"
echo "      expanding 更多 (data-more-toggle) at ($more_x, $more_y) ..."
"$adb_bin" -s "$serial" shell input tap "$more_x" "$more_y"
sleep 1
if ! fresh_dump; then
  exit 1
fi
csv_coords="$(scroll_until_visible export-csv)" || { dump_fail_summary "$ui_xml"; exit 1; }
# Visual evidence 2/4: 更多 expanded (icon-titled 导出表格 card + its button)
shot_data_more="$SHOT_DIR/data-v2-more.png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-data-more.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-data-more.png "$shot_data_more" >/dev/null
echo "      data page evidence (更多 expanded): $shot_data_more"
read -r csv_x csv_y <<<"$csv_coords"
echo "      tapping export-csv at ($csv_x, $csv_y) ..."
"$adb_bin" -s "$serial" shell input tap "$csv_x" "$csv_y"
sleep 3
dismiss_share_sheet_if_up export-csv-result
if ! fresh_dump; then
  exit 1
fi
scroll_until_visible export-csv-result >/dev/null || true
csv_result_text="$(text_of_testid export-csv-result || true)"
csv_n="$(sed -E -n 's/^表格导出好了 ✓ 共 ([0-9]+) 个文件.*/\1/p' <<<"$csv_result_text")"
if [ -z "$csv_n" ]; then
  echo "FAIL: export-csv-result '$csv_result_text' does not match 表格导出好了 ✓ 共 N 个文件" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
if [ "$csv_n" -lt 23 ]; then
  echo "FAIL: export-csv-result reports $csv_n files, expected >= 23 (fixed output covers all 23 seeded types)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      export-csv-result '$csv_result_text' ($csv_n >= 23): OK"

# 下一步要回到页面上方点「选择备份文件」：先向下拖回顶部（数据页无下拉刷新，
# 拖到顶部不会触发别的操作），避免上一步展开「更多」后内容超出一屏。
"$adb_bin" -s "$serial" shell input swipe $((screen_w / 2)) $((screen_h / 4)) $((screen_w / 2)) $(( (screen_h * 3) / 4 )) 300
sleep 1
"$adb_bin" -s "$serial" shell input swipe $((screen_w / 2)) $((screen_h / 4)) $((screen_w / 2)) $(( (screen_h * 3) / 4 )) 300
sleep 1
if ! fresh_dump; then
  exit 1
fi

# --- import JSON: push a SYNTHETIC minimal valid 2-record backup (never real
# data from migration-out/), open the picker via import-json, drive DocumentsUI
# with dump-parsed taps, confirm the restore Alert, assert 新加入 2 条.
# endedAt MUST equal startedAt (instant events, the app's own invariant for
# non-duration types): M5a run 1 measured that endedAt:null records become
# "ongoing" after the import, and the home ongoing bar's per-second ticking
# then blocks EVERY later uiautomator dump on the home tab (could not get idle
# state) — exactly the [10] failure mode, self-inflicted by the fixture. ---
import_json="$OUT_DIR/enen-smoke-import.json"
cat > "$import_json" <<'JSON'
{
  "format": "enen-life-journal-backup",
  "schemaVersion": 1,
  "exportedAt": "2026-01-15T00:00:00.000Z",
  "appVersion": "smoke",
  "baby": null,
  "activityTypes": [],
  "records": [
    {
      "id": "smoke-imp-1", "typeId": "formula", "startedAt": 1768435200000,
      "endedAt": 1768435200000, "amount": 55, "unit": "ml", "count": null, "side": null,
      "detail": null, "note": "smoke import A", "createdAt": 1768435200000,
      "updatedAt": 1768435200000, "isDeleted": 0
    },
    {
      "id": "smoke-imp-2", "typeId": "water", "startedAt": 1768435260000,
      "endedAt": 1768435260000, "amount": 30, "unit": "ml", "count": null, "side": null,
      "detail": null, "note": "smoke import B", "createdAt": 1768435260000,
      "updatedAt": 1768435260000, "isDeleted": 0
    }
  ],
  "reminders": [],
  "settings": []
}
JSON
"$adb_bin" -s "$serial" push "$import_json" /sdcard/Download/enen-smoke-import.json >/dev/null
echo "      pushed synthetic 2-record backup -> /sdcard/Download/enen-smoke-import.json (no real data)"

tap_testid_or_fail import-json || exit 1
sleep 4
if ! fresh_dump; then
  exit 1
fi
import_automated=0
picker_open=0
picked_file=0
drawer_opened=0
for attempt in 1 2 3 4; do
  if printf '%s\n' "$ui_xml" | grep -qE 'package="(com\.android\.documentsui|com\.google\.android\.documentsui)"'; then
    picker_open=1
  fi
  # Tap the file's ROW, not its preview: on this DocumentsUI image each file is
  # a CardView tile whose small clickable "Preview the file <name>" overlay
  # (top-right) does NOT return the file — the tile's android:id/title TextView
  # (inside the clickable item_root card) is the reliable target. Match the
  # title line first; fall back to any non-preview node carrying the name.
  file_line="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep 'resource-id="android:id/title"' | grep -F 'enen-smoke-import.json' | head -1 || true)"
  if [ -z "$file_line" ]; then
    file_line="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -F 'enen-smoke-import.json' | grep -v 'preview_icon' | head -1 || true)"
  fi
  file_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$file_line")"
  if [ -n "$file_bounds" ]; then
    read -r fx1 fy1 fx2 fy2 <<<"$file_bounds"
    file_x=$(( (fx1 + fx2) / 2 ))
    file_y=$(( (fy1 + fy2) / 2 ))
    echo "      tapping enen-smoke-import.json row at ($file_x, $file_y) (attempt $attempt) ..."
    "$adb_bin" -s "$serial" shell input tap "$file_x" "$file_y"
    picked_file=1
    break
  fi
  # Open the roots drawer once (Show roots = the hamburger), then pick the
  # Downloads root — the picker usually opens on Recents, where a freshly
  # pushed non-media file does NOT appear.
  if [ "$drawer_opened" -eq 0 ]; then
    roots_line="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*Show roots[^"]*"' | head -1 || true)"
    roots_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$roots_line")"
    if [ -n "$roots_bounds" ]; then
      read -r ox1 oy1 ox2 oy2 <<<"$roots_bounds"
      echo "      opening the roots drawer at ($(( (ox1 + ox2) / 2 )), $(( (oy1 + oy2) / 2 ))) (attempt $attempt) ..."
      "$adb_bin" -s "$serial" shell input tap $(( (ox1 + ox2) / 2 )) $(( (oy1 + oy2) / 2 ))
      drawer_opened=1
      sleep 2
      if ! fresh_dump; then
        exit 1
      fi
    fi
  fi
  downloads_line="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E '(text|content-desc)="[^"]*(Downloads|下载)[^"]*"' | head -1 || true)"
  dl_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$downloads_line")"
  if [ -n "$dl_bounds" ]; then
    read -r dx1 dy1 dx2 dy2 <<<"$dl_bounds"
    echo "      navigating to Downloads at ($(( (dx1 + dx2) / 2 )), $(( (dy1 + dy2) / 2 ))) (attempt $attempt) ..."
    "$adb_bin" -s "$serial" shell input tap $(( (dx1 + dx2) / 2 )) $(( (dy1 + dy2) / 2 ))
    sleep 2
  fi
  sleep 1
  if ! fresh_dump; then
    exit 1
  fi
done

if [ "$picked_file" -eq 1 ]; then
  # The picker resolves -> the app copies/reads the file -> strict parse passes
  # -> the restore confirm DIALOG must be up. 2026-11-26: the confirm is no
  # longer a system Alert but the app-drawn ConfirmDialog (variant='primary'),
  # so it is located by testID confirm-ok (not by the system button text) and
  # the dialog text is asserted first: title 确认恢复数据 + the 不会删除任何数据
  # promise (the confirm body lists both sides' counts; 新加入 2 条 after the tap
  # still proves the counts).
  sleep 4
  if ! fresh_dump; then
    exit 1
  fi
  if ! assert_testid_exists "$ui_xml" confirm-dialog; then
    echo "FAIL: restore-confirm dialog (confirm-dialog) not found in the dump after picking the file" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  if ! assert_testid_text "$ui_xml" confirm-title 确认恢复数据; then
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  confirm_message="$(text_of_testid_flat confirm-message || true)"
  if [ -z "$confirm_message" ] || ! grep -qF '不会删除任何数据' <<<"$confirm_message"; then
    echo "FAIL: restore-confirm message is '$confirm_message', expected it to contain 不会删除任何数据" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  # 两侧条数都要如实列出（备份里 2 条记录；手机上条数 = 导入前的库中条数）
  if ! grep -qF '备份里有 2 条记录' <<<"$confirm_message"; then
    echo "FAIL: restore-confirm message '$confirm_message' does not list 备份里有 2 条记录" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  if ! grep -qF "手机上现在有 $expected_export_records 条记录" <<<"$confirm_message"; then
    echo "FAIL: restore-confirm message '$confirm_message' does not list 手机上现在有 $expected_export_records 条记录" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      restore-confirm dialog: title 确认恢复数据 + 不会删除任何数据 + both-side counts: OK"
  shot_confirm="$SHOT_DIR/data-v2-confirm.png"
  "$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-data-confirm.png
  "$adb_bin" -s "$serial" pull /sdcard/enen-smoke-data-confirm.png "$shot_confirm" >/dev/null
  echo "      restore-confirm evidence: $shot_confirm"
  confirm_bounds="$(center_of "$ui_xml" confirm-ok)" || { dump_fail_summary "$ui_xml"; exit 1; }
  read -r confirm_x confirm_y <<<"$confirm_bounds"
  echo "      tapping confirm-ok (确认恢复) at ($confirm_x, $confirm_y) ..."
  "$adb_bin" -s "$serial" shell input tap "$confirm_x" "$confirm_y"
  sleep 3
  if ! fresh_dump; then
    exit 1
  fi
  if has_testid confirm-dialog; then
    echo "FAIL: confirm-dialog is still up after tapping confirm-ok" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  if ! assert_testid_text "$ui_xml" import-result "新加入 2 条"; then
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  import_automated=1
  echo "      import-result contains 新加入 2 条 (synthetic backup merged by id): OK"
elif [ "$picker_open" -eq 1 ]; then
  # Task-specified fallback: the system picker cannot be driven reliably on this
  # image. The picker WAS opened (DocumentsUI package seen in the dump above) —
  # assert that fact, close it, and let tests/backup.test.ts carry the import
  # round-trip correctness (the PASS line reports the fallback honestly).
  echo "NOTE: DocumentsUI opened but the pushed file could not be tapped reliably (see dump evidence above)."
  echo "      Fallback: picker-open asserted; import correctness covered by tests/backup.test.ts."
  "$adb_bin" -s "$serial" shell input keyevent 4
  sleep 2
else
  echo "FAIL: import-json did not open the system file picker (no DocumentsUI nodes in dump)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi

# Visual evidence 3/4: the data page after the import (result lines on screen).
shot_data="$OUT_DIR/data-page-$(date +%Y%m%d-%H%M%S).png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-data.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-data.png "$shot_data" >/dev/null
echo "      data page evidence: $shot_data"

# Visual evidence 4/4: the SAME data page in dark mode, then back to light.
# The theme switch is the real user setting (mine -> settings -> theme-dark /
# theme-light), not `cmd uimode night`, so the app's own palette is what gets
# captured. The dark screenshot is taken with 更多 still expanded (the icon
# colors of all three card titles must stay legible); theme-light restores the
# setting before the run continues.
tap_testid_or_fail data-back || exit 1
sleep 2
if ! fresh_dump; then
  exit 1
fi
mine_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*, 我的"' | head -1 || true)"
if [ -z "$mine_node" ]; then
  echo "FAIL: 我的 tab node not found for the dark-mode data screenshot" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
mine_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$mine_node")"
read -r mk_x1 mk_y1 mk_x2 mk_y2 <<<"$mine_bounds"
"$adb_bin" -s "$serial" shell input tap $(( (mk_x1 + mk_x2) / 2 )) $(( (mk_y1 + mk_y2) / 2 ))
sleep 2
if ! fresh_dump; then
  exit 1
fi
tap_testid_or_fail mine-settings-link || exit 1
sleep 2
if ! fresh_dump; then
  exit 1
fi
tap_testid theme-dark
sleep 1
tap_testid_or_fail settings-back || exit 1
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" mine-data-link; then
  echo "FAIL: settings-back did not return to the mine tab (mine-data-link missing)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
tap_testid_or_fail mine-data-link || exit 1
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" data-screen; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
# 展开「更多」，让三张卡片的标题图标同屏（深色下都要看得清）
more_coords="$(scroll_until_visible data-more-toggle)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r more_x more_y <<<"$more_coords"
"$adb_bin" -s "$serial" shell input tap "$more_x" "$more_y"
sleep 1
if ! fresh_dump; then
  exit 1
fi
scroll_until_visible export-csv >/dev/null || true
shot_data_dark="$SHOT_DIR/data-v2-dark.png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-data-dark.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-data-dark.png "$shot_data_dark" >/dev/null
echo "      data page evidence (dark, 更多 expanded): $shot_data_dark"
# 证明截图确实是深色（不是主题没切成功）：同一块左侧空白条的亮度必须明显下降。
# 区域口径与 [11f] 相同：卡片左内边距区（x=8..40），避开状态栏与手势区。
data_inset="$(parse_status_inset)"
case "$data_inset" in
  ''|*[!0-9]*) data_inset=0 ;;
esac
dm_x1=8
dm_x2=40
dm_y1=$((data_inset + 120))
dm_y2=$((screen_h - 120))
raw_data_dark="$OUT_DIR/data-dark-pixel-$(date +%Y%m%d-%H%M%S).raw"
"$adb_bin" -s "$serial" exec-out screencap > "$raw_data_dark"
lum_data_light="$(mean_lum "$raw_data_light" "$dm_x1" "$dm_y1" "$dm_x2" "$dm_y2")" || {
  echo "FAIL: mean_lum aborted on the light data-page frame" >&2
  exit 1
}
lum_data_dark="$(mean_lum "$raw_data_dark" "$dm_x1" "$dm_y1" "$dm_x2" "$dm_y2")" || {
  echo "FAIL: mean_lum aborted on the dark data-page frame" >&2
  exit 1
}
echo "      data-page background luminance: light=$lum_data_light dark=$lum_data_dark"
if ! awk -v d="$lum_data_dark" -v l="$lum_data_light" 'BEGIN{exit !(d < l * 0.35 && d < 0.30)}'; then
  echo "FAIL: theme-dark did not reach the data page: luminance $lum_data_dark is not clearly below the light baseline $lum_data_light (need < 0.35x and < 0.30 abs)" >&2
  exit 1
fi
echo "      data page in dark mode (luminance $lum_data_dark << light $lum_data_light): OK"
# 切回浅色（后续步骤沿用浅色主题；也是设置页切换的第二次回归）
tap_testid_or_fail data-back || exit 1
sleep 2
if ! fresh_dump; then
  exit 1
fi
mine_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*, 我的"' | head -1 || true)"
if [ -z "$mine_node" ]; then
  echo "FAIL: 我的 tab node not found after the dark screenshot" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
mine_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$mine_node")"
read -r mk_x1 mk_y1 mk_x2 mk_y2 <<<"$mine_bounds"
"$adb_bin" -s "$serial" shell input tap $(( (mk_x1 + mk_x2) / 2 )) $(( (mk_y1 + mk_y2) / 2 ))
sleep 2
if ! fresh_dump; then
  exit 1
fi
tap_testid_or_fail mine-settings-link || exit 1
sleep 2
if ! fresh_dump; then
  exit 1
fi
tap_testid theme-light
sleep 1
tap_testid_or_fail settings-back || exit 1
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" mine-data-link; then
  echo "FAIL: theme-light did not restore the light palette (mine-data-link missing)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      theme restored to light after the dark data screenshot: OK"

# 回到数据页，后续 [11e2] 仍按「当前在 /data 上」的前提执行 data-back
tap_testid_or_fail mine-data-link || exit 1
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" data-screen; then
  echo "FAIL: could not return to the data page after the dark screenshot" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      back on the data page after the dark screenshot: OK"


if [ "$import_automated" -eq 1 ]; then
  import_note="automated (import-result 新加入 2 条 asserted)"
else
  import_note="picker NOT reliably automated - picker-open asserted, import correctness covered by tests/backup.test.ts"
fi

# --- [11e2/13] home AFTER the import: no ghost ongoing-bar (endedAt invariant) ---
# Regression guard for the App invariant "ended_at IS NULL 唯一表示进行中"
# (PRD §5 实现约定): a record imported with endedAt:null is rendered as an
# ongoing timer pinned to the home tab (observed as 喝水 · 进行中 3053:08:54
# after a real-data import), and its per-second ticking then blocks EVERY later
# uiautomator dump (could not get idle state). The synthetic fixture above
# already writes endedAt == startedAt for both records, so this proves the
# import path leaves NO ongoing bar behind. A regression fails twice over:
# via this explicit assert_testid_absent, and via the home fresh_dump's idle
# wait below never completing.
echo "[11e2/13] home after import: ongoing-bar must be absent ..."
tap_testid_or_fail data-back || exit 1
sleep 2
if ! fresh_dump; then
  exit 1
fi
home_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*, 首页"' | head -1 || true)"
if [ -z "$home_node" ]; then
  echo "FAIL: 首页 tab node not found after the import" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
home_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$home_node")"
read -r tap_x1 tap_y1 tap_x2 tap_y2 <<<"$home_bounds"
tap_x=$(( (tap_x1 + tap_x2) / 2 ))
tap_y=$(( (tap_y1 + tap_y2) / 2 ))
echo "      tapping 首页 tab at (${tap_x}, ${tap_y}) ..."
"$adb_bin" -s "$serial" shell input tap "$tap_x" "$tap_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_absent "$ui_xml" ongoing-bar; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      ongoing-bar absent on home after import: OK"

# back to the mine tab for [11f] (which no longer leaves /data itself)
mine_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*, 我的"' | head -1 || true)"
if [ -z "$mine_node" ]; then
  echo "FAIL: 我的 tab node not found after the post-import home assert" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
mine_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$mine_node")"
read -r tap_x1 tap_y1 tap_x2 tap_y2 <<<"$mine_bounds"
"$adb_bin" -s "$serial" shell input tap $(( (tap_x1 + tap_x2) / 2 )) $(( (tap_y1 + tap_y2) / 2 ))
sleep 2
if ! fresh_dump; then
  exit 1
fi

# --- [11e3/13] about page AFTER the import: no-restart focus re-read (1986421 guard) ---
# 1986421 fixed "the mine page goes stale after the import" (useMemo([]) ->
# useFocusEffect re-read) but no smoke assert guarded it: db-record-count was
# parsed ONCE in [7] as the export base and never re-parsed afterwards. This
# step runs WITHOUT restarting the app (that is the whole point: the assert
# only proves a refresh if the SAME process re-reads on focus), so re-parse it
# now.
# 2026-11-25: the database-status card moved from the 我的 tab to the bottom of
# the 关于 page (技术信息), so this step now goes mine-about-link -> about ->
# scroll to db-record-count -> re-parse -> about-back, WITHOUT an app restart.
#   - automated import path: exactly 2 records arrived (the synthetic backup),
#     so the count must read base + 3 ([9]/[10]/[11c]) + 2 = base + 5; a stale
#     page would still show base + 3 here.
#   - fallback path (picker not automated): nothing was imported, so the count
#     must still read base + 3 — the no-restart re-parse is still exercised.
# db-activity-types must still read 23 (the import must not disturb the
# seeded types).
echo "[11e3/13] about page after import: db-record-count re-parsed WITHOUT an app restart ..."
about_coords="$(scroll_until_visible mine-about-link)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r ab_x ab_y <<<"$about_coords"
echo "      tapping mine-about-link at ($ab_x, $ab_y) ..."
"$adb_bin" -s "$serial" shell input tap "$ab_x" "$ab_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" about-screen; then
  echo "FAIL: mine-about-link did not open the about screen after the import" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
# 技术信息在关于页最底部：滚动到 db-record-count / db-activity-types 可见
scroll_until_fully_visible db-record-count 10 >/dev/null || { dump_fail_summary "$ui_xml"; exit 1; }
after_import_text="$(text_of_testid db-record-count || true)"
after_import_n="$(sed -E -n 's/^记录 ([0-9]+)$/\1/p' <<<"$after_import_text")"
if [ "$import_automated" -eq 1 ]; then
  expected_after_import=$((mine_record_base + 5))
  if [ "$after_import_n" != "$expected_after_import" ]; then
    echo "FAIL: after the import db-record-count is '$after_import_text' (parsed: '$after_import_n'), expected 记录 $expected_after_import (base $mine_record_base + 3 from [9]/[10]/[11c] + 2 imported) — the mine page did not refresh on focus (1986421 regression) or the import wrote an unexpected count" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  mine_guard_note="db-record-count re-read $after_import_n == base($mine_record_base)+3+2 (no restart)"
  echo "      $mine_guard_note: OK"
else
  expected_after_import=$((mine_record_base + 3))
  if [ "$after_import_n" != "$expected_after_import" ]; then
    echo "FAIL: fallback run (no automated import) db-record-count is '$after_import_text' (parsed: '$after_import_n'), expected 记录 $expected_after_import (base $mine_record_base + 3, nothing imported)" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  mine_guard_note="fallback run: db-record-count re-read $after_import_n == base($mine_record_base)+3 (no import)"
  echo "      $mine_guard_note: OK"
fi
if ! assert_testid_text "$ui_xml" db-activity-types 23; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      db-activity-types still 23 after import: OK"

# 回我的 tab（[11f] 从 mine-settings-link 开始；about-back 后 mine-data-link 为证）
if ! tap_testid about-back; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" mine-data-link; then
  echo "FAIL: about-back did not return to the mine tab (mine-data-link missing)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      about-back -> mine tab (before [11f]): OK"

# --- [11f/13] settings (M5a): mine entry -> theme dark/light PIXEL evidence ---
# -> time format 12h/24h asserts on the timeline -> settings restored.
# Theme switching is proven the only honest way a color change can be proven
# from outside the app: the settings screen paints tokens.bg edge to edge, so
# the mean relative luminance of a content-free LEFT strip of the raw
# screencap must drop sharply on theme-dark and climb back on theme-light.
# Thresholds derived from MEASUREMENT on this emulator (API 35, 1080x2400,
# M5a run 1): light tokens.bg #F6F6F8 -> mean luminance 0.9653; dark
# #121316 -> 0.0745 (ratio ~0.077). Asserts keep wide margins around those
# anchors (dark < 0.35 x light AND < 0.30 absolute; switch-back > 2 x dark
# AND > 0.50 absolute).
echo "[11f/13] settings: mine-settings-link -> theme pixel evidence -> timeformat asserts ..."
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" mine-settings-link; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      mine-settings-link present: OK"
tap_testid_or_fail mine-settings-link || exit 1
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" settings-screen; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      settings-screen present: OK"

# status-bar guard: settings (self-drawn header, at rest)
if ! assert_no_clickable_in_status_bar "settings"; then
  dump_fail_summary "$ui_xml"
  exit 1
fi

settings_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep 'resource-id="settings-screen"' | head -1)"
settings_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$settings_node")"
if [ -z "$settings_bounds" ]; then
  echo "FAIL: settings-screen node has no parsable bounds: $settings_node" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
read -r sx1 sy1 sx2 sy2 <<<"$settings_bounds"
settings_inset="$(parse_status_inset)"
case "$settings_inset" in
  ''|*[!0-9]*) settings_inset=0 ;;
esac
# content-free strip: x = [sx1+8, sx1+40] (container/cards pad spacing.lg = 16dp
# ~ 48px at this density, so nothing paints there), y = below the system status
# bar, above the gesture area.
lum_x1=$((sx1 + 8))
lum_x2=$((sx1 + 40))
lum_y1=$((settings_inset + 60))
lum_y2=$((sy2 - 80))
ts_settings="$(date +%Y%m%d-%H%M%S)"

# theme-light FIRST: fixes the "before" baseline regardless of the run's system
# mode (a SMOKE_NIGHT=1 run starts with system dark, so a naive before/after
# dark tap would show no change; forcing light->dark->light works in both runs).
tap_testid theme-light
sleep 1
shot_settings_light="$OUT_DIR/settings-light-$ts_settings.png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-settings-light.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-settings-light.png "$shot_settings_light" >/dev/null
raw_light1="$OUT_DIR/settings-light1-$ts_settings.raw"
"$adb_bin" -s "$serial" exec-out screencap > "$raw_light1"
lum_light1="$(mean_lum "$raw_light1" "$lum_x1" "$lum_y1" "$lum_x2" "$lum_y2")" || {
  echo "FAIL: mean_lum aborted on the light frame" >&2
  exit 1
}

tap_testid theme-dark
sleep 1
shot_settings_dark="$OUT_DIR/settings-dark-$ts_settings.png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-settings-dark.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-settings-dark.png "$shot_settings_dark" >/dev/null
raw_dark="$OUT_DIR/settings-dark-$ts_settings.raw"
"$adb_bin" -s "$serial" exec-out screencap > "$raw_dark"
lum_dark="$(mean_lum "$raw_dark" "$lum_x1" "$lum_y1" "$lum_x2" "$lum_y2")" || {
  echo "FAIL: mean_lum aborted on the dark frame" >&2
  exit 1
}

tap_testid theme-light
sleep 1
raw_light2="$OUT_DIR/settings-light2-$ts_settings.raw"
"$adb_bin" -s "$serial" exec-out screencap > "$raw_light2"
lum_light2="$(mean_lum "$raw_light2" "$lum_x1" "$lum_y1" "$lum_x2" "$lum_y2")" || {
  echo "FAIL: mean_lum aborted on the switch-back frame" >&2
  exit 1
}

echo "      background luminance (region x=$lum_x1..$lum_x2 y=$lum_y1..$lum_y2): light1=$lum_light1 dark=$lum_dark light2=$lum_light2"
if ! awk -v d="$lum_dark" -v l="$lum_light1" 'BEGIN{exit !(d < l * 0.35 && d < 0.30)}'; then
  echo "FAIL: dark-mode background luminance $lum_dark is not clearly below the light baseline $lum_light1 (need < 0.35x and < 0.30 abs; measured anchors: light 0.9653, dark 0.0745)" >&2
  exit 1
fi
echo "      theme-dark: luminance $lum_dark << light $lum_light1: OK"
if ! awk -v d="$lum_dark" -v l2="$lum_light2" 'BEGIN{exit !(l2 > d * 2 && l2 > 0.50)}'; then
  echo "FAIL: switching back to light did not restore brightness: $lum_dark -> $lum_light2 (need > 2x dark and > 0.50 abs)" >&2
  exit 1
fi
echo "      theme-light switch-back: luminance climbed back to $lum_light2: OK"

# --- timeformat-12 -> timeline: some record's time text carries 上午/下午 ---
tap_testid timeformat-12
sleep 1
tap_testid settings-back
sleep 2
if ! fresh_dump; then
  exit 1
fi
home_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*, 首页"' | head -1 || true)"
if [ -z "$home_node" ]; then
  echo "FAIL: 首页 tab node not found after leaving settings" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
home_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$home_node")"
read -r tap_x1 tap_y1 tap_x2 tap_y2 <<<"$home_bounds"
"$adb_bin" -s "$serial" shell input tap $(( (tap_x1 + tap_x2) / 2 )) $(( (tap_y1 + tap_y2) / 2 ))
sleep 2
if ! fresh_dump; then
  exit 1
fi
tf_link_coords="$(scroll_until_visible home-timeline-link)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r tf_link_x tf_link_y <<<"$tf_link_coords"
"$adb_bin" -s "$serial" shell input tap "$tf_link_x" "$tf_link_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" timeline-screen; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_exists "$ui_xml" "day-card-$today_ymd"; then
  echo "FAIL: no day-card-$today_ymd on the timeline (timeformat step)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
tf_head_coords="$(center_of "$ui_xml" "day-head-$today_ymd")" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r tf_head_x tf_head_y <<<"$tf_head_coords"
"$adb_bin" -s "$serial" shell input tap "$tf_head_x" "$tf_head_y"
sleep 1
if ! fresh_dump; then
  exit 1
fi
tf_rec_line="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'resource-id="rec-[a-z0-9-]+"' | head -1 || true)"
tf_rec_text="$(sed -E -n 's/.* text="([^"]*)".*/\1/p' <<<"$tf_rec_line")"
if [ -z "$tf_rec_text" ] || ! grep -qE '上午|下午' <<<"$tf_rec_text"; then
  echo "FAIL: timeformat-12 active but the timeline record text '$tf_rec_text' contains neither 上午 nor 下午" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      timeformat-12: timeline record text '$tf_rec_text' contains 上午/下午: OK"
# visual evidence: the timeline in the CURRENT theme with the 12h time text
shot_tf12="$OUT_DIR/timeline-timeformat12-$(date +%Y%m%d-%H%M%S).png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-tf12.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-tf12.png "$shot_tf12" >/dev/null
echo "      timeformat-12 evidence: $shot_tf12"

# --- timeformat-24 -> back to the timeline: the time token must be HH:mm ---
tap_testid timeline-back
sleep 3
if ! fresh_dump; then
  exit 1
fi
mine_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*, 我的"' | head -1 || true)"
if [ -z "$mine_node" ]; then
  echo "FAIL: 我的 tab node not found after timeline-back (timeformat step)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
mine_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$mine_node")"
read -r tap_x1 tap_y1 tap_x2 tap_y2 <<<"$mine_bounds"
"$adb_bin" -s "$serial" shell input tap $(( (tap_x1 + tap_x2) / 2 )) $(( (tap_y1 + tap_y2) / 2 ))
sleep 2
if ! fresh_dump; then
  exit 1
fi
tap_testid_or_fail mine-settings-link || exit 1
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" settings-screen; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
tap_testid timeformat-24
sleep 1
tap_testid settings-back
sleep 2
if ! fresh_dump; then
  exit 1
fi
home_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*, 首页"' | head -1 || true)"
if [ -z "$home_node" ]; then
  echo "FAIL: 首页 tab node not found after the 24h switch" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
home_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$home_node")"
read -r tap_x1 tap_y1 tap_x2 tap_y2 <<<"$home_bounds"
"$adb_bin" -s "$serial" shell input tap $(( (tap_x1 + tap_x2) / 2 )) $(( (tap_y1 + tap_y2) / 2 ))
sleep 2
if ! fresh_dump; then
  exit 1
fi
tf_link_coords="$(scroll_until_visible home-timeline-link)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r tf_link_x tf_link_y <<<"$tf_link_coords"
"$adb_bin" -s "$serial" shell input tap "$tf_link_x" "$tf_link_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" timeline-screen; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
tf_head_coords="$(center_of "$ui_xml" "day-head-$today_ymd")" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r tf_head_x tf_head_y <<<"$tf_head_coords"
"$adb_bin" -s "$serial" shell input tap "$tf_head_x" "$tf_head_y"
sleep 1
if ! fresh_dump; then
  exit 1
fi
tf_rec_line="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'resource-id="rec-[a-z0-9-]+"' | head -1 || true)"
tf_rec_text="$(sed -E -n 's/.* text="([^"]*)".*/\1/p' <<<"$tf_rec_line")"
tf_rec_token="${tf_rec_text%% *}"
if [ -z "$tf_rec_text" ] || ! [[ "$tf_rec_token" =~ ^[0-9]{2}:[0-9]{2}$ ]]; then
  echo "FAIL: timeformat-24 active but the timeline record text '$tf_rec_text' does not start with an HH:mm token ('$tf_rec_token')" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      timeformat-24: timeline record text '$tf_rec_text' starts with HH:mm token: OK"

# --- restore the defaults (physical-device hygiene: never leave the user's
# theme/timeformat switched; on the emulator pm clear wipes them anyway) ---
tap_testid timeline-back
sleep 3
if ! fresh_dump; then
  exit 1
fi
mine_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*, 我的"' | head -1 || true)"
if [ -n "$mine_node" ]; then
  mine_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$mine_node")"
  read -r tap_x1 tap_y1 tap_x2 tap_y2 <<<"$mine_bounds"
  "$adb_bin" -s "$serial" shell input tap $(( (tap_x1 + tap_x2) / 2 )) $(( (tap_y1 + tap_y2) / 2 ))
  sleep 2
  if ! fresh_dump; then
    exit 1
  fi
fi
if has_testid mine-settings-link; then
  tap_testid_or_fail mine-settings-link || exit 1
  sleep 2
  if ! fresh_dump; then
    exit 1
  fi
  tap_testid theme-system
  tap_testid timeformat-system
  sleep 1
  tap_testid settings-back
  sleep 2
  if ! fresh_dump; then
    exit 1
  fi
  echo "      settings restored (themeMode=system, timeFormat=system): OK"
fi

# --- [11g/13] about page (M5b): mine entry -> version/privacy/disclaimer/sources ---
echo "[11g/13] about page: mine-about-link -> about-screen asserts ..."
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" mine-about-link; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      mine-about-link present: OK"
if ! tap_testid mine-about-link; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" about-screen; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      about-screen present: OK"

# status-bar guard: about page (self-drawn header, at rest)
if ! assert_no_clickable_in_status_bar "about"; then
  dump_fail_summary "$ui_xml"
  exit 1
fi

# Version text must be exactly "vX.Y.Z (N)": it is read from expo-constants
# (app.json embedded at build time), so this also proves the version bump
# really reached the installed APK. Shape-only: the value changes per release.
about_version_text="$(text_of_testid about-version)"
if ! grep -qE '^v[0-9]+\.[0-9]+\.[0-9]+ \([0-9]+\)$' <<<"$about_version_text"; then
  echo "FAIL: about-version '$about_version_text' does not match ^v[0-9]+\.[0-9]+\.[0-9]+ \([0-9]+\)$" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      about-version '$about_version_text' matches the vMAJOR.MINOR.PATCH (code) shape: OK"

if ! assert_testid_exists "$ui_xml" about-privacy; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_exists "$ui_xml" about-disclaimer; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_exists "$ui_xml" about-sources; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
# about-sources may render as a multi-line Text node -> flatten-extract first
# (same trick as the timeline day-summary asserts), then require WHO.
sources_text="$(text_of_testid_flat about-sources)"
if ! grep -qF 'WHO' <<<"$sources_text"; then
  echo "FAIL: about-sources '$sources_text' does not contain WHO" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      about-privacy / about-disclaimer present, about-sources contains WHO: OK"

# visual evidence: the about page
shot_about="$OUT_DIR/about-page-$(date +%Y%m%d-%H%M%S).png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-about.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-about.png "$shot_about" >/dev/null
echo "      about page evidence: $shot_about"

# 2026-11-25 新增断言（只加不减）：技术信息（数据库状态卡）在关于页最底部，
# db-user-version 必须能在关于页上滚动到并读到（原在「我的」页，已挪到这里）
scroll_until_visible db-user-version 10 >/dev/null || { dump_fail_summary "$ui_xml"; exit 1; }
if ! assert_testid_exists "$ui_xml" db-user-version; then
  echo "FAIL: about page is missing the technical info block (db-user-version)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      db-user-version present on the about page (technical info at the bottom): OK"

if ! tap_testid about-back; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" mine-data-link; then
  echo "FAIL: about-back did not return to the mine tab (mine-data-link missing)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      about-back -> mine tab: OK"

# --- [11h/13] search (PRD §4.8): home tab -> search-entry -> initial guide ---
# Empty-query semantics (chosen, documented in PRD §4.8): the initial state shows
# a guide text and does NOT list the whole table; search-result-count stays a
# verifiable "共 0 条". `adb shell input text` is ASCII-only, so the keyword
# path is exercised with 'zzzsmoke' (cannot match anything in the seeded data):
# debounce (300ms) then the empty state 没有匹配的记录 must appear. Chinese
# keyword matching is covered by tests/search.test.ts (not automatable here).
echo "[11h/13] search: home tab -> search-entry -> empty guide -> zzzsmoke no-hit ..."
home_node2="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*, 首页"' | head -1)"
if [ -z "$home_node2" ]; then
  echo "FAIL: 首页 tab node not found in dump" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
home_bounds2="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$home_node2")"
if [ -z "$home_bounds2" ]; then
  echo "FAIL: 首页 tab node has no parsable bounds: $home_node2" >&2
  exit 1
fi
read -r tap_x1 tap_y1 tap_x2 tap_y2 <<<"$home_bounds2"
tap_x=$(( (tap_x1 + tap_x2) / 2 ))
tap_y=$(( (tap_y1 + tap_y2) / 2 ))
echo "      tapping 首页 tab at (${tap_x}, ${tap_y}) ..."
"$adb_bin" -s "$serial" shell input tap "$tap_x" "$tap_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" search-entry; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      search-entry present on home: OK"
if ! tap_testid search-entry; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" search-screen; then
  echo "FAIL: tapping search-entry did not open the search screen" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      search-entry -> search-screen: OK"

# status-bar guard: search page (self-drawn header, at rest)
if ! assert_no_clickable_in_status_bar "search"; then
  dump_fail_summary "$ui_xml"
  exit 1
fi

# Initial state: guide + count exactly 共 0 条 (a verifiable number, never a
# full-table listing — see PRD §4.8 实施状态)
search_count_text="$(text_of_testid search-result-count)"
if [ "$search_count_text" != "共 0 条" ]; then
  echo "FAIL: initial search-result-count is '$search_count_text', expected exactly '共 0 条'" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_exists "$ui_xml" search-empty-guide; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      initial state: search-result-count '共 0 条' + search-empty-guide present: OK"

shot_search_init="$OUT_DIR/search-initial-$(date +%Y%m%d-%H%M%S).png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-search-init.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-search-init.png "$shot_search_init" >/dev/null
echo "      search initial-state evidence: $shot_search_init"

# ASCII no-hit keyword: focus the input, type zzzsmoke, wait out the 300ms
# debounce + query, then require count 共 0 条 AND the empty state text.
kw_coords="$(center_of "$ui_xml" search-keyword)"
if [ -z "$kw_coords" ]; then
  echo "FAIL: search-keyword has no parsable center" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
read -r kw_x kw_y <<<"$kw_coords"
"$adb_bin" -s "$serial" shell input tap "$kw_x" "$kw_y"
sleep 1
"$adb_bin" -s "$serial" shell input text zzzsmoke
sleep 2
if ! fresh_dump; then
  exit 1
fi
search_count_text="$(text_of_testid search-result-count)"
if [ "$search_count_text" != "共 0 条" ]; then
  echo "FAIL: after typing zzzsmoke search-result-count is '$search_count_text', expected exactly '共 0 条'" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_exists "$ui_xml" search-empty; then
  echo "FAIL: no-hit search must render the empty state (search-empty missing)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
search_empty_text="$(text_of_testid search-empty)"
if ! grep -qF '没有匹配的记录' <<<"$search_empty_text"; then
  echo "FAIL: search-empty is '$search_empty_text', expected it to contain 没有匹配的记录" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      zzzsmoke -> search-result-count '共 0 条' + empty state '没有匹配的记录': OK"

shot_search_empty="$OUT_DIR/search-empty-$(date +%Y%m%d-%H%M%S).png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-search-empty.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-search-empty.png "$shot_search_empty" >/dev/null
echo "      search empty-state evidence: $shot_search_empty"

# clear the input (backspace x9 > 8 chars); the guide must come back, proving
# the state restore path (not just the first-render one)
for _clear_i in 1 2 3 4 5 6 7 8 9; do
  "$adb_bin" -s "$serial" shell input keyevent 67
done
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" search-empty-guide; then
  echo "FAIL: clearing the keyword did not restore the initial guide state" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      keyword cleared -> guide restored: OK"

if ! tap_testid search-back; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" search-entry; then
  echo "FAIL: search-back did not return to the home tab (search-entry missing)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      search-back -> home tab: OK"

# --- [11i/13] vaccines (PRD §4.6 / D5): home entry -> plan page asserts ---
# 2026 年版国家免疫规划疫苗计划表页：自绘头部 + 汇总行 + 剂次行 + P4 免责文案。
# 冒烟档案（2025-04-25 出生、男生）下 HPV 不纳入、多条逾期 / 未到期行并存，
# 这里证明页面真的渲染：标题、汇总、免责（仅供参考）、来源行、至少 1 行剂次。
echo "[11i/13] vaccines: home-vaccines-link -> /vaccines ..."
vax_link_coords="$(scroll_until_visible home-vaccines-link)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r vax_x vax_y <<<"$vax_link_coords"
echo "      tapping home-vaccines-link at ($vax_x, $vax_y) ..."
"$adb_bin" -s "$serial" shell input tap "$vax_x" "$vax_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" vaccines-screen; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      vaccines-screen present: OK"

# status-bar guard: vaccines page (self-drawn header, at rest)
if ! assert_no_clickable_in_status_bar "vaccines"; then
  dump_fail_summary "$ui_xml"
  exit 1
fi

if ! assert_testid_text "$ui_xml" vaccines-title 疫苗计划; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_exists "$ui_xml" vaccines-summary; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      vaccines-title / vaccines-summary present: OK"

# Dose rows: RN ScrollView clips off-screen children (removeClippedSubviews), so
# rows are proven by a state-aware wait at the top of the list (re-dump between
# attempts in case the first dump raced the render); failing here IS the
# missing-rows failure.
vaccine_row_count=0
for attempt in 1 2 3; do
  vaccine_row_count="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -oE 'resource-id="vaccine-row-[a-z0-9-]+"' | sort -u | grep -c . || true)"
  if [ "$vaccine_row_count" -ge 1 ]; then
    break
  fi
  echo "      no vaccine-row- node yet (attempt $attempt), waiting and re-dumping..."
  sleep 2
  if ! fresh_dump; then
    exit 1
  fi
done
if [ "$vaccine_row_count" -lt 1 ]; then
  echo "FAIL: no vaccine-row-<id> node in the dump (expected at least 1 dose row)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      $vaccine_row_count vaccine-row- nodes in the top-of-list dump: OK"

# The P4 disclaimer + source line sit below all dose rows: scroll down until the
# disclaimer is visible, then assert its text and the source line there.
scroll_until_visible vaccines-disclaimer 12 >/dev/null || { dump_fail_summary "$ui_xml"; exit 1; }
# P4 承诺（docs/PROMISES.md）：免责文案必须逐字在场且含「仅供参考」
if ! assert_testid_text "$ui_xml" vaccines-disclaimer 仅供参考; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
# source 行紧贴 disclaimer 下方：disclaimer 压屏幕底缘时 source 可能被
# removeClippedSubviews 裁剪出 dump（2026-11-20 run5、2026-11-22 run3 实测）——
# 先按 dump 解析的坐标滚动到 source 完整可见（只改定位方式），再断言存在；
# 断言本身（exists）不弱化，随后仍保留 state-aware 重 dump 兜底。
scroll_until_visible vaccines-source 6 >/dev/null || { dump_fail_summary "$ui_xml"; exit 1; }
for attempt in 1 2 3; do
  if assert_testid_exists "$ui_xml" vaccines-source; then
    break
  fi
  if [ "$attempt" = "3" ]; then
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      vaccines-source not in dump yet (attempt $attempt), waiting and re-dumping..."
  sleep 2
  if ! fresh_dump; then
    exit 1
  fi
done
vax_bottom_rows="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -oE 'resource-id="vaccine-row-[a-z0-9-]+"' | sort -u | grep -c . || true)"
if [ "$vax_bottom_rows" -ge "$vaccine_row_count" ]; then
  vaccine_row_count="$vax_bottom_rows"
fi
echo "      vaccines-disclaimer(仅供参考) / vaccines-source present, $vaccine_row_count dose rows seen overall: OK"

# visual evidence: the vaccines page (bottom = disclaimer + source in frame)
shot_vaccines="$OUT_DIR/vaccines-$(date +%Y%m%d-%H%M%S).png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-vaccines.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-vaccines.png "$shot_vaccines" >/dev/null
echo "      vaccines page evidence: $shot_vaccines"

if ! tap_testid vaccines-back; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
sleep 2
if ! fresh_dump; then
  exit 1
fi
# home position may vary after the previous steps — still scroll back to top
scroll_home_to_top || { dump_fail_summary "$ui_xml"; exit 1; }
if ! assert_testid_exists "$ui_xml" home-hero; then
  echo "FAIL: vaccines-back did not return to home (home-hero missing)" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      vaccines-back -> home: OK"

# --- [11j/13] history-edit entries (2026-11-23: 修改 / 删除任意一条历史记录) ---
# 入口验证（只新增断言，不改动任何既有断言）：
#  - 首页卡片主体（card-<id>-open）→ 单项目记录列表（点一行改、长按删）；
#  - 时间轴日卡收起时的提示行（day-hint-<date>）；
#  - 生长曲线历史行的「编辑」（growth-history-edit-<recordId>）；
#  - 新增保存后的底部提示条（saved-bar / saved-edit / saved-undo）。
# 本步会新增 1 条 30 ml 配方奶：它排在 [11e]/[11e3] 的记录计数断言之后，
# 不会改变任何既有计数的期望值。
echo "[11j/13] history-edit entries: card-open -> /records/formula ..."
# 回到首页顶部（[11i] 结束时已在顶部，这里再保证一次）
scroll_home_to_top || { dump_fail_summary "$ui_xml"; exit 1; }
open_coords="$(scroll_until_visible card-formula-open)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r open_x open_y <<<"$open_coords"
echo "      tapping card-formula-open at ($open_x, $open_y) ..."
"$adb_bin" -s "$serial" shell input tap "$open_x" "$open_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" type-records-screen; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_text "$ui_xml" type-records-title 配方奶记录; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
rec_row_count="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -oE 'resource-id="type-rec-[a-z0-9-]+"' | sort -u | grep -c . || true)"
if [ "$rec_row_count" -lt 1 ]; then
  echo "FAIL: 单项目记录列表没有任何 type-rec-<id> 行" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      type-records-screen + title 配方奶记录 + $rec_row_count rows: OK"

# 2026-11-26 P2：列表非空时顶部常驻一行操作提示（三个列表页共用同一文案）。
if ! assert_testid_exists "$ui_xml" list-hint-records; then
  echo "FAIL: 单项目记录列表（非空）没有操作提示行 list-hint-records" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_text "$ui_xml" list-hint-records 长按; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      list-hint-records present (non-empty list): OK"
shot_records_hint="$SHOT_DIR/p2-records-hint.png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-p2-records-hint.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-p2-records-hint.png "$shot_records_hint" >/dev/null
echo "      records hint evidence: $shot_records_hint"

# 证据截图 1/5：从首页卡片进入的单项目记录列表
shot_type_list="$OUT_DIR/edit-type-list.png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-typelist.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-typelist.png "$shot_type_list" >/dev/null
echo "      type-records list evidence: $shot_type_list"

# 长按第一行 → 删除确认框（只验证弹框出现，取消后列表不变）
first_rec_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'resource-id="type-rec-[a-z0-9-]+"' | head -1)"
first_rec_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$first_rec_node")"
if [ -z "$first_rec_bounds" ]; then
  echo "FAIL: 第一行 type-rec- 没有可解析的 bounds: $first_rec_node" >&2
  exit 1
fi
read -r frx1 fry1 frx2 fry2 <<<"$first_rec_bounds"
fr_x=$(( (frx1 + frx2) / 2 ))
fr_y=$(( (fry1 + fry2) / 2 ))
echo "      long-pressing the first row at ($fr_x, $fr_y) ..."
"$adb_bin" -s "$serial" shell input swipe "$fr_x" "$fr_y" "$fr_x" "$fr_y" 900
sleep 1
if ! fresh_dump; then
  exit 1
fi
if ! printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -qF 'text="删除这条记录？"'; then
  echo "FAIL: 长按一行后没有出现删除确认框（text=\"删除这条记录？\"）" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      long-press confirm dialog up: OK"

# 证据截图 2/5：长按后的删除确认框
shot_longpress="$OUT_DIR/edit-longpress-delete.png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-longpress.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-longpress.png "$shot_longpress" >/dev/null
echo "      long-press confirm evidence: $shot_longpress"

# 删除确认框（danger variant）的固定证据：ConfirmDialog 新增 variant 后，
# 默认 danger 的外观与 testID 必须不变（confirm-title / confirm-ok / confirm-cancel）。
if ! assert_testid_exists "$ui_xml" confirm-dialog || \
   ! assert_testid_exists "$ui_xml" confirm-ok || \
   ! assert_testid_exists "$ui_xml" confirm-cancel; then
  echo "FAIL: 删除确认框缺少 confirm-dialog / confirm-ok / confirm-cancel testID" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
# 按钮文案不变（按钮文字可能挂在子 Text 节点上，按全文匹配而非节点属性）
if ! printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -qF 'text="删除"'; then
  echo "FAIL: 删除确认框的确认按钮文案不是「删除」（variant 默认值被改动？）" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -qF 'text="取消"'; then
  echo "FAIL: 删除确认框缺少「取消」按钮" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      delete confirm keeps confirm-dialog/confirm-ok(删除)/confirm-cancel: OK"
shot_delete_confirm="$SHOT_DIR/delete-confirm-after.png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-delete-confirm.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-delete-confirm.png "$shot_delete_confirm" >/dev/null
echo "      delete confirm evidence: $shot_delete_confirm"

# 取消：列表与记录都不变
cancel_line="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -F 'text="取消"' | head -1 || true)"
cancel_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$cancel_line")"
if [ -z "$cancel_bounds" ]; then
  echo "FAIL: 删除确认框没有「取消」按钮: $ui_xml" >&2
  exit 1
fi
read -r cx1 cy1 cx2 cy2 <<<"$cancel_bounds"
"$adb_bin" -s "$serial" shell input tap "$(( (cx1 + cx2) / 2 ))" "$(( (cy1 + cy2) / 2 ))"
sleep 1
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" type-records-screen; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
rec_row_count_after_cancel="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -oE 'resource-id="type-rec-[a-z0-9-]+"' | sort -u | grep -c . || true)"
if [ "$rec_row_count_after_cancel" -ne "$rec_row_count" ]; then
  echo "FAIL: 取消删除后行数从 $rec_row_count 变成 $rec_row_count_after_cancel（列表被误改）" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      cancel keeps the list unchanged ($rec_row_count rows): OK"

# 点一行 → 编辑表单（标题为「编辑…」）
first_rec_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'resource-id="type-rec-[a-z0-9-]+"' | head -1)"
first_rec_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$first_rec_node")"
read -r frx1 fry1 frx2 fry2 <<<"$first_rec_bounds"
"$adb_bin" -s "$serial" shell input tap "$(( (frx1 + frx2) / 2 ))" "$(( (fry1 + fry2) / 2 ))"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" record-form; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_text "$ui_xml" record-title 编辑; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      row tap opens the edit form (record-title contains 编辑): OK"
if ! tap_testid record-cancel; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" type-records-screen; then
  echo "FAIL: 取消编辑后没有回到单项目记录列表" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! tap_testid type-records-back; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
sleep 2
if ! fresh_dump; then
  exit 1
fi
scroll_home_to_top || { dump_fail_summary "$ui_xml"; exit 1; }
if ! assert_testid_exists "$ui_xml" home-hero; then
  echo "FAIL: type-records-back 没有回到首页" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      back on home: OK"

# 时间轴：收起状态下每天卡片下方有提示行「点开查看明细，可修改或删除」
tl_coords="$(scroll_until_visible home-timeline-link)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r tl_x tl_y <<<"$tl_coords"
"$adb_bin" -s "$serial" shell input tap "$tl_x" "$tl_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" timeline-screen; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_exists "$ui_xml" "day-hint-$today_ymd"; then
  echo "FAIL: 时间轴 today 日卡收起时没有提示行 day-hint-$today_ymd" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_text "$ui_xml" "day-hint-$today_ymd" 可修改或删除; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      timeline collapsed hint day-hint-$today_ymd (可修改或删除): OK"
# 证据截图 3/5：时间轴上的提示行
shot_hint="$OUT_DIR/edit-timeline-hint.png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-hint.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-hint.png "$shot_hint" >/dev/null
echo "      timeline hint evidence: $shot_hint"
if ! tap_testid timeline-back; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
sleep 2
if ! fresh_dump; then
  exit 1
fi
scroll_home_to_top || { dump_fail_summary "$ui_xml"; exit 1; }

# 生长曲线：测量历史每行右侧有「编辑」按钮
gr_coords="$(scroll_until_visible home-growth-link)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r gr_x gr_y <<<"$gr_coords"
"$adb_bin" -s "$serial" shell input tap "$gr_x" "$gr_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" growth-screen; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
edit_coords="$(scroll_until_visible 'growth-history-edit-.*')" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r ge_x ge_y <<<"$edit_coords"
echo "      growth-history-edit visible at ($ge_x, $ge_y): OK"
# 证据截图 4/5：生长历史行的编辑按钮
shot_growth_edit="$OUT_DIR/edit-growth-edit.png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-growthedit.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-growthedit.png "$shot_growth_edit" >/dev/null
echo "      growth history edit evidence: $shot_growth_edit"
if ! tap_testid growth-back; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
sleep 2
if ! fresh_dump; then
  exit 1
fi
scroll_home_to_top || { dump_fail_summary "$ui_xml"; exit 1; }

# 「已记录」提示条：新增 30 ml 配方奶 → 保存 → 底部提示条（5 秒窗口内断言 + 截图）
add_coords="$(scroll_until_visible card-formula-add)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r ad_x ad_y <<<"$add_coords"
"$adb_bin" -s "$serial" shell input tap "$ad_x" "$ad_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" record-form; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
tap_testid field-amount
sleep 1
"$adb_bin" -s "$serial" shell input text 30
sleep 1
if ! hide_ime_or_fail; then
  exit 1
fi
if ! fresh_dump; then
  exit 1
fi
tap_testid record-save
# 先 dump 再截图：一次 dump 实测约 3 秒，提示条只有 5 秒——先 dump 才能保证
# 断言落在窗口内；截图紧随其后（仍在窗口内），顺序反过来断言就贴到边缘了。
sleep 0.7
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" saved-bar; then
  echo "FAIL: 新增记录保存后没有出现底部提示条 saved-bar" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_text "$ui_xml" saved-bar-text 已记录; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_exists "$ui_xml" saved-edit; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_exists "$ui_xml" saved-undo; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
# 证据截图 5/5：保存后底部的「已记录」提示条（5 秒内）
shot_saved="$OUT_DIR/edit-saved-bar.png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-savedbar.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-savedbar.png "$shot_saved" >/dev/null
echo "      saved-bar / saved-edit / saved-undo present after saving: OK ($shot_saved)"
# 记下 saved-edit 的中心坐标：下面第二段要在这个 5 秒窗口里点击，来不及再 dump 一次
sd_coords="$(center_of "$ui_xml" saved-edit)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r sd_x sd_y <<<"$sd_coords"
echo "      saved-edit center captured at ($sd_x, $sd_y) ..."

# 5 秒自动消失（提示条自身的计时器在 store 里；6 秒后必须不在 dump 里）
sleep 6
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_absent "$ui_xml" saved-bar; then
  echo "FAIL: saved-bar 在 5 秒窗口过后仍然存在（自动消失失效）" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      saved-bar auto-dismissed after the 5s window: OK"

# 第二段：再存一条，保存后**立刻**点 saved-edit。
# 提示条只有 5 秒，而一次 uiautomator dump 实测约 3 秒——保存后再 dump 再点会
# 卡在窗口边缘（首跑实测：tap 落在提示条消失后露出的卡片上）。所以这里不再
# 第二次 dump：直接复用上面同一个提示条的 dump 坐标（提示条布局与文案长度
# 一致，位置同一），仍然全部来自 dump 解析，没有任何硬编码像素。
add_coords="$(scroll_until_visible card-formula-add)" || { dump_fail_summary "$ui_xml"; exit 1; }
read -r ad_x ad_y <<<"$add_coords"
"$adb_bin" -s "$serial" shell input tap "$ad_x" "$ad_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
tap_testid field-amount
sleep 1
"$adb_bin" -s "$serial" shell input text 40
sleep 1
if ! hide_ime_or_fail; then
  exit 1
fi
if ! fresh_dump; then
  exit 1
fi
tap_testid record-save
sleep 1
echo "      tapping saved-edit at ($sd_x, $sd_y) (coords parsed from the first saved-bar dump) ..."
"$adb_bin" -s "$serial" shell input tap "$sd_x" "$sd_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" record-form; then
  echo "FAIL: saved-edit 没有打开编辑表单（提示条可能已超时消失）" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_text "$ui_xml" record-title 编辑; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! tap_testid record-cancel; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_absent "$ui_xml" saved-bar; then
  echo "FAIL: 点「修改」后 saved-bar 仍然存在（应已消失）" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      saved-edit -> edit form, saved-bar dismissed: OK"

# --- [11k/13] 备忘 tab + 倒数日（2026-11-24；2026-11-26 改为断言空状态） ---
# 覆盖：底栏新增的「备忘」tab（content-desc 后缀锚定 `, 备忘`）→ 备忘页 → 倒数日页
# → **新建前是空状态**（2026-11-26 取消内置派生项「出生第 N 天」，不再出现「出生第」）
# → 新增一条倒数日（年 / 月 / 日滚轮选目标日期）→ 断言出现在列表且天数正确
# → 返回备忘页断言摘要行显示新条目标题 → 回首页。
# 原 `, 首页` / `, 我的` 后缀锚定不受第三个 tab 影响（本步前后都在用）。
# 本步新增的倒数日排在 [11e]/[11e3] 的记录计数断言之后，不改变任何既有期望值。
echo "[11k/13] 备忘 tab -> 倒数日: 空状态 + 新增一条 ..."
scroll_home_to_top || { dump_fail_summary "$ui_xml"; exit 1; }
if ! assert_testid_exists "$ui_xml" home-hero; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
memo_tab_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*, 备忘"' | head -1 || true)"
if [ -z "$memo_tab_node" ]; then
  echo "FAIL: 备忘 tab node not found in dump" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
memo_tab_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$memo_tab_node")"
if [ -z "$memo_tab_bounds" ]; then
  echo "FAIL: 备忘 tab node has no parsable bounds: $memo_tab_node" >&2
  exit 1
fi
read -r mtx1 mty1 mtx2 mty2 <<<"$memo_tab_bounds"
memo_tab_x=$(( (mtx1 + mtx2) / 2 ))
memo_tab_y=$(( (mty1 + mty2) / 2 ))
echo "      tapping 备忘 tab at (${memo_tab_x}, ${memo_tab_y}) ..."
"$adb_bin" -s "$serial" shell input tap "$memo_tab_x" "$memo_tab_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" memo-screen; then
  echo "FAIL: 备忘 tab 没有打开备忘页（memo-screen 缺失）" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_text "$ui_xml" memo-title 备忘; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
assert_no_clickable_in_status_bar "memo" || { dump_fail_summary "$ui_xml"; exit 1; }
echo "      memo page + title 备忘: OK"

# 备忘页子项目摘要（在备忘页读，别等到进了倒数日页才读）
# 2026-11-26 取消内置派生项：没有用户自建项时，摘要显示空态文案（不含「出生第」）
memo_summary_text="$(text_of_testid memo-countdown-summary || true)"
echo "      memo summary line: '${memo_summary_text:-<missing>}'"
if [ -z "$memo_summary_text" ]; then
  echo "FAIL: memo-countdown-summary 缺失（应显示空态文案）" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
if grep -qF '出生第' <<<"$memo_summary_text"; then
  echo "FAIL: memo-countdown-summary '$memo_summary_text' 仍含已取消的派生项文案「出生第」" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi

# **设备本地今天**（用于算新增条目的目标日期）。设备日期直接取自设备自身的 date，
# 避免主机与模拟器时钟/时区不一致；日期差用纯日期算术（两端都按 UTC 读零点）。
today_dev="$("$adb_bin" -s "$serial" shell date +%Y-%m-%d | tr -d '\r\n')"
if ! [[ "$today_dev" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]; then
  echo "FAIL: could not read the device local date (got '$today_dev')" >&2
  exit 1
fi
echo "      device today=$today_dev"

tap_testid_or_fail memo-countdown-link || exit 1
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" countdown-screen; then
  echo "FAIL: 备忘 → 倒数日 没有打开倒数日页（countdown-screen 缺失）" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_text "$ui_xml" countdown-title 倒数日; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
assert_no_clickable_in_status_bar "countdown" || { dump_fail_summary "$ui_xml"; exit 1; }

# 2026-11-26 取消内置派生项：新建前必须是空状态（不出现「出生第」，也没有大卡）
# 只在模拟器上断言（pm clear 保证从空库开始）；真机可能已有用户自建条目。
if [ "$device_kind" = "emulator" ]; then
  if ! assert_testid_exists "$ui_xml" countdown-empty; then
    echo "FAIL: 倒数日页新建前没有空状态（countdown-empty 缺失）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  assert_testid_absent "$ui_xml" countdown-hero || { dump_fail_summary "$ui_xml"; exit 1; }
  assert_testid_absent "$ui_xml" countdown-row-derived || { dump_fail_summary "$ui_xml"; exit 1; }
  countdown_empty_text="$(text_of_testid countdown-empty)"
  if grep -qF '出生第' <<<"$countdown_empty_text"; then
    echo "FAIL: 倒数日空状态文案 '$countdown_empty_text' 含已取消的派生项「出生第」" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  # 2026-11-26 P2：空列表不显示操作提示行（有内容才显示）。
  if ! assert_testid_absent "$ui_xml" list-hint-countdown; then
    echo "FAIL: 倒数日空状态时不应显示 list-hint-countdown" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      countdown empty state (no 出生第, no list hint): OK"
else
  echo "NOTE: 物理设备 -> 跳过「新建前为空状态」断言（可能已有用户自建条目）"
fi

# 证据截图：倒数日页（浅色 / 深色由 SMOKE_NIGHT 决定，命名带标记）
shot_countdown="$OUT_DIR/countdown-page.png"
if [ "${SMOKE_NIGHT:-}" = "1" ]; then shot_countdown="$OUT_DIR/countdown-page-dark.png"; fi
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-countdown.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-countdown.png "$shot_countdown" >/dev/null
echo "      countdown page evidence: $shot_countdown"

# 新增一条倒数日：目标日期 = 设备今天 + 10 天（未来 → 文案「距<标题>还有 10 天」）
countdown_target="$(TZ=UTC date -j -v+10d -f '%Y-%m-%d' "$today_dev" '+%Y-%m-%d' 2>/dev/null || true)"
if [ -z "$countdown_target" ]; then
  echo "FAIL: cannot compute a +10d target date from $today_dev" >&2
  exit 1
fi
echo "      adding a countdown with target $countdown_target ..."
tap_testid_or_fail countdown-add || exit 1
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" countdown-edit-screen; then
  echo "FAIL: 点「+ 新增」没有打开编辑页（countdown-edit-screen 缺失）" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
assert_no_clickable_in_status_bar "countdown-edit" || { dump_fail_summary "$ui_xml"; exit 1; }
tap_testid_or_fail countdown-title-input || exit 1
sleep 1
"$adb_bin" -s "$serial" shell input text Trip
sleep 1
if ! hide_ime_or_fail; then
  exit 1
fi
if ! fresh_dump; then
  exit 1
fi
tap_testid_or_fail countdown-date-field || exit 1
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" wheel-sheet; then
  echo "FAIL: 目标日期滚轮面板没有打开（wheel-sheet 缺失）" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
# 复用生日滚轮的驱动函数：面板预览行同样是「YYYY年M月D日」，逐列拨到目标日期
if ! wheel_set_birthday "$countdown_target"; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
tap_testid_or_fail wheel-confirm || exit 1
sleep 1
if ! fresh_dump; then
  exit 1
fi
tap_testid_or_fail countdown-save || exit 1
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" countdown-screen; then
  echo "FAIL: 保存后没有回到倒数日列表（countdown-screen 缺失）" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
row_title_text="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'resource-id="countdown-row-title-[^"]*"' | head -1 | sed -E -n 's/.* text="([^"]*)".*/\1/p')"
row_days_text="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'resource-id="countdown-row-days-[^"]*"' | head -1 | sed -E -n 's/.* text="([^"]*)".*/\1/p')"
if ! grep -qF 'Trip' <<<"$row_title_text"; then
  echo "FAIL: 新增的倒数日没有出现在列表（第一行标题 '$row_title_text' 不含 Trip）" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
if [ "$row_days_text" != "10" ]; then
  echo "FAIL: 新倒数日的天数显示 '$row_days_text'，期望 10（目标 $countdown_target - 今天 $today_dev）" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      new countdown row: '$row_title_text' / $row_days_text 天: OK (target $countdown_target)"
# 2026-11-26 P2：列表非空后操作提示行出现（空→有 的负例已在上面的空状态断言）。
if ! assert_testid_exists "$ui_xml" list-hint-countdown; then
  echo "FAIL: 倒数日列表非空后没有操作提示行 list-hint-countdown" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
if ! assert_testid_text "$ui_xml" list-hint-countdown 长按; then
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      list-hint-countdown present after adding a row: OK"
shot_countdown_new="$OUT_DIR/countdown-with-row.png"
"$adb_bin" -s "$serial" shell screencap -p /sdcard/enen-smoke-countdown2.png
"$adb_bin" -s "$serial" pull /sdcard/enen-smoke-countdown2.png "$shot_countdown_new" >/dev/null

# 回首页：倒数日返回 → 备忘页；再点首页 tab
tap_testid_or_fail countdown-back || exit 1
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" memo-screen; then
  echo "FAIL: 倒数日返回没有回到备忘页（memo-screen 缺失）" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
# 备忘页的摘要行应显示刚新增的条目（2026-11-26：不再有派生项，摘要来自用户条目）
memo_summary_after="$(text_of_testid memo-countdown-summary || true)"
if ! grep -qF 'Trip' <<<"$memo_summary_after"; then
  echo "FAIL: 新增后 memo-countdown-summary '$memo_summary_after' 不含新条目标题 'Trip'" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
echo "      memo summary after add: '$memo_summary_after': OK"
home_tab_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*, 首页"' | head -1 || true)"
if [ -z "$home_tab_node" ]; then
  echo "FAIL: 首页 tab node not found after the countdown step" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
home_tab_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$home_tab_node")"
read -r htx1 hty1 htx2 hty2 <<<"$home_tab_bounds"
home_tab_x=$(( (htx1 + htx2) / 2 ))
home_tab_y=$(( (hty1 + hty2) / 2 ))
echo "      tapping 首页 tab at (${home_tab_x}, ${home_tab_y}) ..."
"$adb_bin" -s "$serial" shell input tap "$home_tab_x" "$home_tab_y"
sleep 2
if ! fresh_dump; then
  exit 1
fi
if ! assert_testid_exists "$ui_xml" home-hero; then
  echo "FAIL: 从备忘 tab 点首页没有回到首页（home-hero 缺失）" >&2
  dump_fail_summary "$ui_xml"
  exit 1
fi
countdown_note="countdown: empty-before-add ($memo_summary_text), new row '$row_title_text'=$row_days_text 天 (target $countdown_target, device today $today_dev), memo summary after add '$memo_summary_after'"
echo "      $countdown_note"

# --- [11l/13] 备忘 tab + 备忘录（2026-11-25，只新增断言） ---
# 覆盖：备忘页「备忘录」子项目（空态摘要）→ 备忘录列表（空态 + 状态栏守卫）
# → 新增页空输入保存报错「不能都为空」→ 键盘不遮挡保存按钮（回归守卫：键盘
# 仍打开时 note-save 的下边不得越过 dumpsys window 里 type=ime frame 的顶边，
# 并在键盘仍然打开的状态下直接点保存）→ 无标题时正文首行当标题 → 再建一条
# （标题 + 正文）→ 最近修改的排在最前 → 长按删除 + 5 秒撤销条 → 撤销恢复
# → 回备忘页读摘要 → 回首页 tab。
# 只在模拟器上跑：本步会新建两条、软删并撤销一条；真机上那是用户的真实数据，
# 且「共 2 条」等断言依赖每轮 pm clear 的空起点（见注释）。
echo "[11l/13] 备忘 tab -> 备忘录: 空态 + 键盘不遮挡保存 + 新建两条 + 长按删除/撤销 ..."
if [ "$device_kind" != "emulator" ]; then
  echo "NOTE: 物理设备 -> [11l] 跳过（会新建 / 软删真实备忘录；断言依赖 pm clear 的空起点）"
  memo_notes_note="notes: skipped on physical device"
else
  # [11k] 结束在首页 tab；重新点进「备忘」tab（content-desc 后缀锚定，同 11k）。
  if ! fresh_dump; then
    exit 1
  fi
  if ! assert_testid_exists "$ui_xml" home-hero; then
    echo "FAIL: [11l] 起点不在首页（home-hero 缺失；[11k] 应已回到首页）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  memo_tab_node_notes="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*, 备忘"' | head -1 || true)"
  if [ -z "$memo_tab_node_notes" ]; then
    echo "FAIL: [11l] 备忘 tab node not found in dump" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  memo_tab_bounds_notes="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$memo_tab_node_notes")"
  if [ -z "$memo_tab_bounds_notes" ]; then
    echo "FAIL: [11l] 备忘 tab node has no parsable bounds: $memo_tab_node_notes" >&2
    exit 1
  fi
  read -r ntmx1 ntmy1 ntmx2 ntmy2 <<<"$memo_tab_bounds_notes"
  notes_tab_x=$(( (ntmx1 + ntmx2) / 2 ))
  notes_tab_y=$(( (ntmy1 + ntmy2) / 2 ))
  echo "      tapping 备忘 tab at (${notes_tab_x}, ${notes_tab_y}) ..."
  "$adb_bin" -s "$serial" shell input tap "$notes_tab_x" "$notes_tab_y"
  sleep 2
  if ! fresh_dump; then
    exit 1
  fi
  if ! assert_testid_exists "$ui_xml" memo-screen; then
    echo "FAIL: [11l] 备忘 tab 没有打开备忘页（memo-screen 缺失）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  if ! assert_testid_exists "$ui_xml" memo-notes-link; then
    echo "FAIL: [11l] 备忘页没有「备忘录」子项目（memo-notes-link 缺失）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  memo_notes_summary_text="$(text_of_testid memo-notes-summary)"
  echo "      memo notes summary (before): '${memo_notes_summary_text:-<missing>}'"

  # 进入备忘录列表
  tap_testid_or_fail memo-notes-link || exit 1
  sleep 2
  if ! fresh_dump; then
    exit 1
  fi
  if ! assert_testid_exists "$ui_xml" notes-screen; then
    echo "FAIL: [11l] 备忘 → 备忘录 没有打开列表页（notes-screen 缺失）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  existing_note_rows="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -cE 'resource-id="note-row-title-[^"]*"' || true)"
  echo "      existing note rows: $existing_note_rows"
  # 本步只在模拟器上跑（每轮 pm clear），空库是「共 2 条」等断言的前提。
  # 非空时直接 FAIL，不让空态断言在「已有数据」上真空通过或误报。
  if [ "$existing_note_rows" -ne 0 ]; then
    echo "FAIL: [11l] 空库前提不成立：备忘录列表已有 $existing_note_rows 行（模拟器每轮应 pm clear）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  if [ "$memo_notes_summary_text" != "还没有备忘录，点进去添加" ]; then
    echo "FAIL: [11l] 空库时 memo-notes-summary 是 '$memo_notes_summary_text'，期望「还没有备忘录，点进去添加」" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  if ! assert_testid_exists "$ui_xml" notes-empty; then
    echo "FAIL: [11l] 空库时列表页没有空态（notes-empty 缺失）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  # 2026-11-26 P2：空列表不显示操作提示行。
  if ! assert_testid_absent "$ui_xml" list-hint-notes; then
    echo "FAIL: [11l] 备忘录空列表时不应显示 list-hint-notes" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      notes empty state (no list hint): OK"
  assert_no_clickable_in_status_bar "notes" || { dump_fail_summary "$ui_xml"; exit 1; }

  # 空输入保存 → 页面内校验错误（不写库）
  tap_testid_or_fail notes-add || exit 1
  sleep 2
  if ! fresh_dump; then
    exit 1
  fi
  if ! assert_testid_exists "$ui_xml" note-edit-screen; then
    echo "FAIL: [11l] 点「＋」没有打开新增备忘录页（note-edit-screen 缺失）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  tap_testid_or_fail note-save || exit 1
  sleep 1
  if ! fresh_dump; then
    exit 1
  fi
  if ! assert_testid_text "$ui_xml" note-error "不能都为空"; then
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      empty save -> note-error contains 不能都为空: OK"

  # --- 键盘回归守卫：键盘打开时保存按钮必须完全在键盘上方 ---
  tap_testid_or_fail note-body-input || exit 1
  sleep 1
  "$adb_bin" -s "$serial" shell input text SmokeNote1
  sleep 1
  notes_ime_shown=0
  for notes_ime_attempt in 1 2 3 4 5; do
    notes_ime_shown="$("$adb_bin" -s "$serial" shell dumpsys input_method 2>/dev/null | grep -c 'mInputShown=true' || true)"
    if [ "$notes_ime_shown" != "0" ]; then
      break
    fi
    echo "      soft IME not shown yet (attempt $notes_ime_attempt), waiting ..."
    sleep 1
  done
  if [ "$notes_ime_shown" = "0" ]; then
    echo "FAIL: [11l] 点正文框并输入后软键盘没有弹出（dumpsys input_method 无 mInputShown=true）——无法验证保存按钮是否被遮挡，按失败处理" >&2
    exit 1
  fi
  echo "      soft IME shown (mInputShown=true): OK"
  # 键盘顶部 = dumpsys window 里 IME 窗口 frame 的 y1（从 dump 解析，不写死像素）。
  # 取「最小的正 y1」：IME 可能同时有隐藏 source（frame 顶边 = 屏幕底部或 0），
  # 选第一个可能选到整屏高的隐藏 frame，从而让被遮挡的按钮真空通过。
  notes_ime_top=""
  while IFS= read -r notes_ime_line; do
    [ -z "$notes_ime_line" ] && continue
    notes_ime_candidate="$(sed -E -n 's/.*[Ff]rame=\[[0-9]+,([0-9]+)\]\[[0-9]+,[0-9]+\].*/\1/p' <<<"$notes_ime_line")"
    case "$notes_ime_candidate" in
      ''|*[!0-9]*) continue ;;
    esac
    if [ "$notes_ime_candidate" -gt 0 ]; then
      if [ -z "$notes_ime_top" ] || [ "$notes_ime_candidate" -lt "$notes_ime_top" ]; then
        notes_ime_top="$notes_ime_candidate"
      fi
    fi
  done < <("$adb_bin" -s "$serial" shell dumpsys window 2>/dev/null | tr -d '\r' |
    grep -iE 'type=ime' | grep -E '[Ff]rame=\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]' || true)
  if [ -z "$notes_ime_top" ]; then
    echo "FAIL: [11l] 从 dumpsys window 取不到 IME 的 type=ime frame=[x1,y1][x2,y2]（y1>0）——拒绝盲判" >&2
    exit 1
  fi
  echo "      keyboard top (type=ime frame y1): ${notes_ime_top}px"
  if ! fresh_dump; then
    exit 1
  fi
  notes_save_bounds="$(bounds_of note-save)" || { dump_fail_summary "$ui_xml"; exit 1; }
  read -r notes_save_x1 notes_save_y1 notes_save_x2 notes_save_y2 <<<"$notes_save_bounds"
  echo "      note-save bounds (keyboard open): [${notes_save_x1},${notes_save_y1}][${notes_save_x2},${notes_save_y2}]"
  if [ "$notes_save_y2" -gt "$notes_ime_top" ]; then
    echo "FAIL: [11l] 键盘打开时 note-save 被遮挡：note-save 下边 y2=${notes_save_y2} > 键盘顶部 y1=${notes_ime_top}（bounds [${notes_save_x1},${notes_save_y1}][${notes_save_x2},${notes_save_y2}]）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      note-save y2=${notes_save_y2} <= keyboard top ${notes_ime_top}: OK (keyboard does not cover save)"
  # 键盘仍然打开，直接点保存（先不 hide_ime —— 这是用户实际会走的那条路径）
  tap_testid_or_fail note-save || exit 1
  sleep 2
  if ! fresh_dump; then
    exit 1
  fi
  if ! assert_testid_exists "$ui_xml" notes-screen; then
    echo "FAIL: [11l] 键盘打开时点保存没有回到备忘录列表（notes-screen 缺失）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      save with IME still open -> notes list: OK"
  notes_ime_after_save="$("$adb_bin" -s "$serial" shell dumpsys input_method 2>/dev/null | grep -c 'mInputShown=true' || true)"
  if [ "$notes_ime_after_save" != "0" ]; then
    echo "      soft IME still shown after save, hiding before list assertions ..."
    if ! hide_ime_or_fail; then
      exit 1
    fi
    if ! fresh_dump; then
      exit 1
    fi
    if ! assert_testid_exists "$ui_xml" notes-screen; then
      echo "FAIL: [11l] 隐藏键盘后不在备忘录列表（notes-screen 缺失）" >&2
      dump_fail_summary "$ui_xml"
      exit 1
    fi
  fi

  # 无标题 + 正文 SmokeNote1 → 正文首行当标题
  note1_title_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'resource-id="note-row-title-[^"]*"' | grep -F 'text="SmokeNote1"' | head -1 || true)"
  if [ -z "$note1_title_node" ]; then
    echo "FAIL: [11l] 列表中找不到标题为 SmokeNote1 的行（无标题时应以正文首行当标题）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  note1_id="$(sed -E -n 's/.*resource-id="note-row-title-([^"]*)".*/\1/p' <<<"$note1_title_node")"
  if [ -z "$note1_id" ]; then
    echo "FAIL: [11l] 无法从 dump 解析 SmokeNote1 行的 id: $note1_title_node" >&2
    exit 1
  fi
  if ! assert_testid_text "$ui_xml" "note-row-title-$note1_id" SmokeNote1; then
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      note row id=$note1_id title=SmokeNote1 (body first line used as title): OK"

  # 2026-11-26 P2：列表非空后操作提示行出现（空→有的负例见空状态断言）。
  if ! assert_testid_exists "$ui_xml" list-hint-notes; then
    echo "FAIL: [11l] 备忘录列表非空后没有操作提示行 list-hint-notes" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  if ! assert_testid_text "$ui_xml" list-hint-notes 长按; then
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      list-hint-notes present after the first note: OK"

  # 再建一条：标题 SmokeT / 正文 SmokeB（最近修改的排在最前）
  tap_testid_or_fail notes-add || exit 1
  sleep 2
  if ! fresh_dump; then
    exit 1
  fi
  if ! assert_testid_exists "$ui_xml" note-edit-screen; then
    echo "FAIL: [11l] 第二次点「＋」没有打开新增页（note-edit-screen 缺失）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  tap_testid_or_fail note-title-input || exit 1
  sleep 1
  "$adb_bin" -s "$serial" shell input text SmokeT
  sleep 1
  if ! hide_ime_or_fail; then
    exit 1
  fi
  if ! fresh_dump; then
    exit 1
  fi
  tap_testid_or_fail note-body-input || exit 1
  sleep 1
  "$adb_bin" -s "$serial" shell input text SmokeB
  sleep 1
  if ! hide_ime_or_fail; then
    exit 1
  fi
  if ! fresh_dump; then
    exit 1
  fi
  tap_testid_or_fail note-save || exit 1
  sleep 2
  if ! fresh_dump; then
    exit 1
  fi
  if ! assert_testid_exists "$ui_xml" notes-screen; then
    echo "FAIL: [11l] 保存第二条后没有回到备忘录列表（notes-screen 缺失）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  note2_title_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'resource-id="note-row-title-[^"]*"' | head -1 || true)"
  if [ -z "$note2_title_node" ]; then
    echo "FAIL: [11l] 保存第二条后列表里没有任何 note-row-title- 节点" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  note2_id="$(sed -E -n 's/.*resource-id="note-row-title-([^"]*)".*/\1/p' <<<"$note2_title_node")"
  if [ -z "$note2_id" ] || [ "$note2_id" = "$note1_id" ]; then
    echo "FAIL: [11l] 第一行不是刚建的 SmokeT（note1_id=$note1_id, top_id=${note2_id:-<empty>}）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  if ! assert_testid_text "$ui_xml" "note-row-title-$note2_id" SmokeT; then
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  if ! assert_testid_text "$ui_xml" "note-row-preview-$note2_id" SmokeB; then
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      two notes: top row id=$note2_id title=SmokeT preview=SmokeB (most recently edited first): OK"

  # --- 长按删除 → 5 秒撤销条 → 撤销恢复（软删，绝不 DELETE） ---
  note1_row_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -F "resource-id=\"note-row-$note1_id\"" | head -1 || true)"
  if [ -z "$note1_row_node" ]; then
    echo "FAIL: [11l] 列表里找不到第一条备忘录的行（note-row-$note1_id）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  note1_row_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$note1_row_node")"
  if [ -z "$note1_row_bounds" ]; then
    echo "FAIL: [11l] note-row-$note1_id 没有可解析的 bounds: $note1_row_node" >&2
    exit 1
  fi
  read -r note1_row_x1 note1_row_y1 note1_row_x2 note1_row_y2 <<<"$note1_row_bounds"
  note1_row_x=$(( (note1_row_x1 + note1_row_x2) / 2 ))
  note1_row_y=$(( (note1_row_y1 + note1_row_y2) / 2 ))
  echo "      long-pressing SmokeNote1 row at (${note1_row_x}, ${note1_row_y}) ..."
  "$adb_bin" -s "$serial" shell input swipe "$note1_row_x" "$note1_row_y" "$note1_row_x" "$note1_row_y" 900
  sleep 1
  if ! fresh_dump; then
    exit 1
  fi
  notes_confirm_lines="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g')"
  if ! grep -qF 'text="删除这条备忘录？"' <<<"$notes_confirm_lines"; then
    echo "FAIL: [11l] 长按备忘录后没有出现删除确认框（text=\"删除这条备忘录？\"）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      long-press confirm dialog up: OK"
  notes_del_line="$(grep -F 'text="删除"' <<<"$notes_confirm_lines" | head -1 || true)"
  if [ -z "$notes_del_line" ]; then
    echo "FAIL: [11l] 删除确认框里没有 text=\"删除\" 按钮" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  notes_del_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$notes_del_line")"
  if [ -z "$notes_del_bounds" ]; then
    echo "FAIL: [11l] 删除确认按钮没有可解析的 bounds: $notes_del_line" >&2
    exit 1
  fi
  read -r notes_del_x1 notes_del_y1 notes_del_x2 notes_del_y2 <<<"$notes_del_bounds"
  notes_del_x=$(( (notes_del_x1 + notes_del_x2) / 2 ))
  notes_del_y=$(( (notes_del_y1 + notes_del_y2) / 2 ))
  echo "      tapping 删除 (confirm) at ($notes_del_x, $notes_del_y) ..."
  "$adb_bin" -s "$serial" shell input tap "$notes_del_x" "$notes_del_y"
  # NO sleep：撤销条 5 秒后自动消失，dump 必须落在窗口内（uiautomator 自己会等 idle）
  if ! fresh_dump; then
    exit 1
  fi
  if ! assert_testid_exists "$ui_xml" undo-bar; then
    echo "FAIL: [11l] 删除后没有出现 undo-bar（5 秒撤销窗口）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      undo-bar appeared after delete: OK"
  tap_testid_or_fail undo-button || exit 1
  sleep 2
  if ! fresh_dump; then
    exit 1
  fi
  if ! assert_testid_absent "$ui_xml" undo-bar; then
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  if ! assert_testid_exists "$ui_xml" "note-row-$note1_id"; then
    echo "FAIL: [11l] 撤销后 SmokeNote1 那一行没有回来（note-row-$note1_id 缺失）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  notes_title_nodes_after_undo="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'resource-id="note-row-title-[^"]*"' || true)"
  notes_row_count_after_undo="$(printf '%s\n' "$notes_title_nodes_after_undo" | grep -c 'resource-id="note-row-title-' || true)"
  if [ "$notes_row_count_after_undo" != "2" ]; then
    echo "FAIL: [11l] 撤销后列表应有 2 行，实际=$notes_row_count_after_undo" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  notes_first_title_after_undo="$(printf '%s\n' "$notes_title_nodes_after_undo" | head -1 | sed -E -n 's/.* text="([^"]*)".*/\1/p')"
  echo "      undo restored SmokeNote1; list has 2 rows (top display title '$notes_first_title_after_undo'): OK"

  # --- 回备忘页：摘要 count = 现有 + 2，且「最近」与列表第一行口径一致 ---
  tap_testid_or_fail notes-back || exit 1
  sleep 2
  if ! fresh_dump; then
    exit 1
  fi
  if ! assert_testid_exists "$ui_xml" memo-screen; then
    echo "FAIL: [11l] 备忘录返回没有回到备忘页（memo-screen 缺失）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  notes_summary_text="$(text_of_testid memo-notes-summary)"
  echo "      memo notes summary after undo: '${notes_summary_text:-<missing>}'"
  notes_expected_total=$(( existing_note_rows + 2 ))
  notes_summary_prefix="共 ${notes_expected_total} 条 · 最近："
  case "$notes_summary_text" in
    "$notes_summary_prefix"*) notes_summary_recent="${notes_summary_text#"$notes_summary_prefix"}" ;;
    *)
      echo "FAIL: [11l] memo-notes-summary '$notes_summary_text' 不是「${notes_summary_prefix}...」（期望 $notes_expected_total 条）" >&2
      dump_fail_summary "$ui_xml"
      exit 1
      ;;
  esac
  # 撤销会把该条 updated_at 刷新为当前时间，所以「最近」不一定是最后新建的
  # SmokeT；这里断言摘要与列表第一行（同一 updated_at 倒序口径）完全一致，
  # 两条独立读取路径对齐，而不是假定某个固定标题。
  if [ -z "$notes_first_title_after_undo" ] || [ "$notes_summary_recent" != "$notes_first_title_after_undo" ]; then
    echo "FAIL: [11l] 摘要「最近」='$notes_summary_recent' 与撤销后列表第一行标题 '$notes_first_title_after_undo' 不一致" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  echo "      summary '$notes_summary_text' matches the list's top row: OK"

  # 回首页 tab，保证 [12]/[13] 的前提（与 [11k] 结尾一致）
  home_tab_node="$(printf '%s\n' "$ui_xml" | sed 's/></>\n</g' | grep -E 'content-desc="[^"]*, 首页"' | head -1 || true)"
  if [ -z "$home_tab_node" ]; then
    echo "FAIL: [11l] 首页 tab node not found after the notes step" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi
  home_tab_bounds="$(sed -E -n 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' <<<"$home_tab_node")"
  read -r htx1 hty1 htx2 hty2 <<<"$home_tab_bounds"
  home_tab_x=$(( (htx1 + htx2) / 2 ))
  home_tab_y=$(( (hty1 + hty2) / 2 ))
  echo "      tapping 首页 tab at (${home_tab_x}, ${home_tab_y}) ..."
  "$adb_bin" -s "$serial" shell input tap "$home_tab_x" "$home_tab_y"
  sleep 2
  if ! fresh_dump; then
    exit 1
  fi
  if ! assert_testid_exists "$ui_xml" home-hero; then
    echo "FAIL: [11l] 从备忘 tab 点首页没有回到首页（home-hero 缺失）" >&2
    dump_fail_summary "$ui_xml"
    exit 1
  fi

  memo_notes_note="notes: empty->2 (id $note1_id 'SmokeNote1' via body-first-line, $note2_id 'SmokeT'/'SmokeB' newest-first), IME top ${notes_ime_top}px vs note-save y2 ${notes_save_y2}px (not covered, saved with IME open), long-press delete + undo, summary '$notes_summary_text'"
  echo "      $memo_notes_note"
fi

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

echo "PASS: install/launch/onboarding-or-state-aware/hero+age/disclaimer-banner/12-cards-via-union/quick-record/timer/timeline/all-activities-record/growth(+$growth_branch)+pixel-evidence/data-page(+more-toggle+last-backup)/import/post-import-ongoing-bar-absent/settings/theme-lum($lum_light1->$lum_dark->$lum_light2)/timeformat(12h+24h asserted)/about($about_version_text)/search(entry->screen + initial guide + count '共 0 条' + zzzsmoke no-hit empty state + clear->guide + back)/vaccines(title+summary+disclaimer+source, $vaccine_row_count dose rows, back->home)/history-edit(card-open type-records-screen + $rec_row_count rows + long-press confirm + cancel + row->edit + timeline day-hint + growth-history-edit + saved-bar/saved-edit)/memo-countdown($countdown_note)/memo-notes($memo_notes_note) OK - hero(${hero_width}px), cards union=12 (first dump: ${card_count_top}), formula-today contains 120, ongoing bar start/stop verified, timeline day-card+summary+expand+edit(150)+delete(confirm)/undo verified, weight 9.5 kg via all-activities, growth branch=$growth_branch (point count: $count_text, P50 pixels ${p50_count}px > ${p50_bound}px bound), export-json $json_n == mine-base($mine_record_base)+3, export-csv $csv_n files (>= 23), import $import_note, post-import mine re-read: $mine_guard_note, settings: dark bg luminance $lum_dark << light $lum_light1 (switch-back $lum_light2), timeline record '$tf_rec_text' under both time formats, about page: version shape + privacy + disclaimer + WHO source + status-bar guard, search: initial '$search_count_text' + guide + ASCII 'zzzsmoke' -> no-hit empty state, vaccines page: $vaccine_row_count dose rows visible, history-edit: type-records list $rec_row_count rows (long-press confirm 删除这条记录？ + cancel unchanged), saved-bar after 30 ml, home entries visible without scrolling (5), amount presets 60/90/120/150/180 (picked 120), list hints records/countdown/notes, status-bar guards OK (home/record-modal/timeline/all-activities/record-from-all-activities/growth/data/settings/about/search/vaccines/memo/countdown/countdown-edit/notes), logcat clean, screenshots: $shot_timeline / $shot_allact / ${shot_growth_nogender:-<none>} / $shot_growth / $shot_data / $shot_settings_light / $shot_settings_dark / $shot_tf12 / ${shot_about:-<none>} / ${shot_search_init:-<none>} / ${shot_search_empty:-<none>} / $shot_vaccines / $shot_type_list / $shot_longpress / $shot_hint / $shot_growth_edit / $shot_saved / $shot"
