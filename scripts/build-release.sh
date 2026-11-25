#!/usr/bin/env bash
# Build a release APK for Enen Life Journal and verify it end-to-end.
#
# Usage: scripts/build-release.sh <version>      (e.g. scripts/build-release.sh 1.0.0)
#
# 本脚本【不做任何 git / 网络 / gh 操作】——发布（commit / tag / push / gh release）
# 一律走 scripts/publish-release.sh，且需要显式 --yes。
#
# 版本号设计前提（只改一处）：本脚本只改 app.json 的 expo.version 与
# expo.android.versionCode（旧值 +1）；原生 android/ 目录是 prebuild 的生成物
# （已 gitignore），build-android.sh 里的 `npx expo prebuild -p android` 会从
# app.json 重新生成它，versionName / versionCode 随之同步进
# android/app/build.gradle。因此版本号永远只改 app.json 一处，绝不手改
# build.gradle；第 4 步会交叉验证这个同步真的发生了。
#
# 步骤：
#   1. 校验版本号形如 X.Y.Z，否则报错退出
#   2. 仅修改 app.json：expo.version=<version>，expo.android.versionCode=旧值+1
#   3. 调用 scripts/build-android.sh（tsc --noEmit + expo prebuild + 签名 release 构建）
#   4. 校验产物（任一不通过即退出非零）：
#      a. APK 存在且时间晚于最新源码改动时间（app.json package.json app/ src/
#         plugins/ assets/，防陈旧产物）
#      b. aapt2 dump badging：包名 com.luxn.enenlifejournal、versionName /
#         versionCode 与 app.json 一致、uses-permission 不含
#         android.permission.INTERNET
#      c. apksigner verify --print-certs：证书 DN = CN=Enen Life Journal, O=Luxn, C=CN
#      d. 交叉验证 prebuild 同步：android/app/build.gradle 里的 versionName /
#         versionCode 必须与 app.json 一致
#      e. APK 只含期望 ABI（arm64-v8a），多出 armeabi-v7a / x86 / x86_64 或缺项即失败
#   5. 复制 APK 到 dist/enen-journal-v<version>-release.apk，打印绝对路径 / 体积 / SHA-256
#   6. 打印下一步提示
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"

# --- 1. version argument ---
if [ $# -ne 1 ]; then
  echo "Usage: scripts/build-release.sh <version> (e.g. 1.0.0)" >&2
  exit 1
fi
version="$1"
if ! grep -qE '^[0-9]+\.[0-9]+\.[0-9]+$' <<<"$version"; then
  echo "ERROR: version '$version' is not in the X.Y.Z form (e.g. 1.0.0)" >&2
  exit 1
fi

# --- JAVA_HOME（与 build-android.sh 同一约定；apksigner 需要 java）---
if [ -z "${JAVA_HOME:-}" ] && [ -f "$PROJECT_DIR/scripts/.local.env" ]; then
  # Local machine config (gitignored). Contains `export KEY=...` lines only.
  # shellcheck source=/dev/null
  source "$PROJECT_DIR/scripts/.local.env"
fi
if [ -z "${JAVA_HOME:-}" ] || [ ! -x "$JAVA_HOME/bin/java" ]; then
  echo "ERROR: JAVA_HOME is not set (or \$JAVA_HOME/bin/java is missing); define it in scripts/.local.env" >&2
  exit 1
fi
export PATH="$JAVA_HOME/bin:$PATH"

# --- 2. app.json: version + versionCode(old+1) — the ONLY place versions are edited ---
new_version_code="$(node -e '
const fs = require("fs");
const p = "app.json";
const raw = fs.readFileSync(p, "utf8");
const j = JSON.parse(raw);
j.expo.version = process.argv[1];
j.expo.android = j.expo.android ?? {};
j.expo.android.versionCode =
  (typeof j.expo.android.versionCode === "number" ? j.expo.android.versionCode : 0) + 1;
fs.writeFileSync(p, JSON.stringify(j, null, 2) + (raw.endsWith("\n") ? "\n" : ""));
process.stdout.write(String(j.expo.android.versionCode));
' "$version")"
app_version="$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync("app.json","utf8")).expo.version)')"
echo "app.json updated: version=$app_version versionCode=$new_version_code (android/ will be re-synced by prebuild)"

# --- 3. build (tsc + prebuild + signed release) ---
./scripts/build-android.sh

APK="$PROJECT_DIR/android/app/build/outputs/apk/release/app-release.apk"
if [ ! -f "$APK" ]; then
  echo "ERROR: APK not found after the build: $APK" >&2
  exit 1
fi

# --- 4a. freshness: no source file may be newer than the APK ---
stale="$(find app.json package.json app src plugins assets -type f -newer "$APK" 2>/dev/null | head -5 || true)"
if [ -n "$stale" ]; then
  echo "ERROR: APK is OLDER than these source files (stale artifact):" >&2
  printf '%s\n' "$stale" | sed 's/^/  - /' >&2
  exit 1
fi
echo "check: APK is newer than every source file (app.json package.json app/ src/ plugins/ assets/): OK"

# --- locate aapt2 / apksigner in the newest build-tools that has them ---
ANDROID_SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
find_tool() {
  local tool="$1" bt
  for bt in $(ls -1 "$ANDROID_SDK/build-tools" 2>/dev/null | sort -r); do
    if [ -x "$ANDROID_SDK/build-tools/$bt/$tool" ]; then
      echo "$ANDROID_SDK/build-tools/$bt/$tool"
      return 0
    fi
  done
  return 1
}
aapt2_bin="$(find_tool aapt2)" || { echo "ERROR: aapt2 not found under $ANDROID_SDK/build-tools" >&2; exit 1; }
apksigner_bin="$(find_tool apksigner)" || { echo "ERROR: apksigner not found under $ANDROID_SDK/build-tools" >&2; exit 1; }
echo "aapt2: $aapt2_bin"
echo "apksigner: $apksigner_bin"

# --- 4b. aapt2 dump badging: package / version / permissions ---
badging="$("$aapt2_bin" dump badging "$APK")"
pkg_name="$(sed -nE "s/^package: name='([^']*)'.*/\1/p" <<<"$badging" | head -1)"
pkg_vc="$(sed -nE "s/^package: name='[^']*' versionCode='([^']*)'.*/\1/p" <<<"$badging" | head -1)"
pkg_vn="$(sed -nE "s/^package: name='[^']*' versionCode='[^']*' versionName='([^']*)'.*/\1/p" <<<"$badging" | head -1)"
echo "badging: package='$pkg_name' versionCode='$pkg_vc' versionName='$pkg_vn'"
if [ "$pkg_name" != "com.luxn.enenlifejournal" ]; then
  echo "ERROR: package name is '$pkg_name', expected com.luxn.enenlifejournal" >&2
  exit 1
fi
if [ "$pkg_vn" != "$app_version" ]; then
  echo "ERROR: APK versionName '$pkg_vn' != app.json version '$app_version'" >&2
  exit 1
fi
if [ "$pkg_vc" != "$new_version_code" ]; then
  echo "ERROR: APK versionCode '$pkg_vc' != app.json versionCode '$new_version_code'" >&2
  exit 1
fi
if grep -F 'uses-permission' <<<"$badging" | grep -qF 'android.permission.INTERNET'; then
  echo "ERROR: APK requests android.permission.INTERNET — the app must stay offline-only" >&2
  grep -F 'uses-permission' <<<"$badging" | sed 's/^/  /' >&2
  exit 1
fi
echo "check: package/version match app.json, uses-permission has NO android.permission.INTERNET: OK"
grep -F 'uses-permission' <<<"$badging" | sed 's/^/  uses-permission: /' || true

# --- 4c. signing certificate DN ---
certs="$("$apksigner_bin" verify --print-certs "$APK")"
echo "$certs" | grep -F 'certificate DN' | sed 's/^/  /' || true
if ! grep -qF 'certificate DN: CN=Enen Life Journal, O=Luxn, C=CN' <<<"$certs"; then
  echo "ERROR: signing certificate DN mismatch (expected CN=Enen Life Journal, O=Luxn, C=CN)" >&2
  exit 1
fi
echo "check: apksigner certificate DN = CN=Enen Life Journal, O=Luxn, C=CN: OK"

# --- 4d. cross-check: prebuild really synced app.json into android/app/build.gradle ---
gradle_vc="$(sed -nE 's/^[[:space:]]*versionCode[[:space:]]+([0-9]+)[[:space:]]*$/\1/p' android/app/build.gradle | head -1)"
gradle_vn="$(sed -nE 's/^[[:space:]]*versionName[[:space:]]+"([^"]*)"[[:space:]]*$/\1/p' android/app/build.gradle | head -1)"
if [ -z "$gradle_vc" ] || [ -z "$gradle_vn" ]; then
  echo "ERROR: cannot parse versionCode/versionName from android/app/build.gradle (got: '$gradle_vc' / '$gradle_vn')" >&2
  exit 1
fi
if [ "$gradle_vc" != "$new_version_code" ] || [ "$gradle_vn" != "$app_version" ]; then
  echo "ERROR: android/app/build.gradle (versionName=$gradle_vn versionCode=$gradle_vc) is OUT OF SYNC with app.json (version=$app_version versionCode=$new_version_code) — the prebuild sync assumption is broken" >&2
  exit 1
fi
echo "check: android/app/build.gradle versionName/versionCode match app.json (prebuild sync verified): OK"

# --- 4e. APK ABI set: only the shipped ABI (arm64-v8a) ---
if ! node scripts/check-apk-abis.ts "$APK"; then
  echo "ERROR: APK contains unexpected or missing ABIs (expected arm64-v8a) — see plugins/withAndroidAbis.js" >&2
  exit 1
fi
echo "check: APK ABI set = {arm64-v8a}: OK"

# --- 5. copy to dist/ and report ---
mkdir -p dist
dest_rel="dist/enen-journal-v${version}-release.apk"
cp "$APK" "$dest_rel"
dest_abs="$PROJECT_DIR/$dest_rel"
size_bytes="$(stat -f %z "$dest_rel")"
sha256="$(shasum -a 256 "$dest_rel" | awk '{print $1}')"
echo ""
echo "Release APK ready:"
echo "  path:    $dest_abs"
echo "  size:    $size_bytes bytes ($(du -h "$dest_rel" | cut -f1))"
echo "  SHA-256: $sha256"

# --- 6. next step ---
echo ""
echo "下一步：确认无误后运行 scripts/publish-release.sh $version --yes 发布"
