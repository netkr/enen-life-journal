#!/usr/bin/env bash
# Publish a release of Enen Life Journal: commit + annotated tag + push + GitHub release.
#
# ⚠️⚠️⚠️ 不可逆操作集中在本脚本 ⚠️⚠️⚠️
# git push / git tag（进远端历史）/ gh release create 一旦执行，无法在本机撤销。
# 重要背景：权限系统看到的是外层命令（./scripts/publish-release.sh ...），
# 看不到脚本内部的 git push —— 所以 `ask` 规则不会触发，显式确认门必须由
# 本脚本自己强制：
#
#   - 不带 --yes：只打印将要执行的不可逆操作清单，然后退出非零，【不执行任何一步】；
#   - 带 --yes：先做全部预检（远端 / 工作区 / 忽略规则 / 防泄漏门 / APK 存在），
#     任一不过即退出非零；全部通过才按清单顺序执行，每步执行前先打印它要做什么。
#
# Usage:
#   scripts/publish-release.sh <version>           # 干跑：只打印清单，退出非零
#   scripts/publish-release.sh <version> --yes     # 用户已明确确认，真正执行
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"

version="${1:-}"
if ! grep -qE '^[0-9]+\.[0-9]+\.[0-9]+$' <<<"$version"; then
  echo "Usage: scripts/publish-release.sh <version> [--yes]  (e.g. 1.0.0 --yes)" >&2
  exit 1
fi

apk_rel="dist/enen-journal-v${version}-release.apk"

# ---------------------------------------------------------------------------
# 不可逆操作清单（两种模式下都打印）
# ---------------------------------------------------------------------------
cat <<EOF
将执行的不可逆操作（推送 / 打 tag / 创建 release，执行后无法在本机撤销）：
  1. git add -A && git commit          （提交消息含版本号 v${version}）
  2. git tag -a v${version}              （本地 annotated tag）
  3. git push origin HEAD              （把提交推到远端）
  4. git push origin v${version}         （把 tag 推到远端）
  5. gh release create v${version} $apk_rel （创建 GitHub Release 并上传 APK）
EOF

if [ "${2:-}" != "--yes" ]; then
  echo "" >&2
  echo "未提供 --yes：以上操作【不会执行】。人工确认无误后，加 --yes 重新运行。" >&2
  exit 1
fi

echo ""
echo "== 预检（全部通过才会执行不可逆操作）=="

# --- 预检 1：远端必须已配置（没有就明确报错并给出配置方法，绝不静默跳过）---
if ! git remote get-url origin >/dev/null 2>&1; then
  echo "ERROR: 没有配置 origin 远端，无法推送。请先执行：" >&2
  echo "  git remote add origin git@github.com:<你的用户名>/<仓库名>.git" >&2
  echo "（或用 HTTPS 地址），确认能 push 后再重新运行本脚本。" >&2
  exit 1
fi
echo "  origin: $(git remote get-url origin)"

# --- 预检 2：tag 不得已存在（防重复发布把流程打断在半路）---
if git rev-parse -q --verify "refs/tags/v$version" >/dev/null 2>&1; then
  echo "ERROR: tag v$version 已存在（重复发布？）。如确需重发，先人工删除该 tag。" >&2
  exit 1
fi
echo "  tag v$version 不存在: OK"

# --- 预检 3：工作区不得有未跟踪文件（git add -A 会把它们一并吞进提交）---
# 已修改的已跟踪文件（例如 app.json 的版本号变更）正是本脚本要提交的内容，
# 允许存在并在提交前打印出来；未跟踪文件则一律拒绝。
untracked="$(git status --porcelain | grep '^??' || true)"
if [ -n "$untracked" ]; then
  echo "ERROR: 工作区存在未跟踪文件（git add -A 会把它们一并提交）——先删除或加入 .gitignore：" >&2
  printf '%s\n' "$untracked" | sed 's/^/  /' >&2
  exit 1
fi
echo "  无未跟踪文件: OK"

# --- 预检 4：dist/ 与 android/ 必须被忽略（否则产物会进库）---
if ! git check-ignore -q dist/; then
  echo "ERROR: dist/ 未被 .gitignore 忽略，构建产物不能入库" >&2
  exit 1
fi
if ! git check-ignore -q android/; then
  echo "ERROR: android/ 未被 .gitignore 忽略（CNG：原生目录是 prebuild 生成物）" >&2
  exit 1
fi
echo "  dist/ 与 android/ 均被忽略: OK"

# --- 预检 5：防泄漏门——git ls-files 里不得出现敏感/产物文件 ---
leaks="$(git ls-files | grep -E '\.apk$|\.keystore$|release-signing\.properties$|恩恩数据\.xlsx$|^migration-out/' || true)"
if [ -n "$leaks" ]; then
  echo "ERROR: 以下敏感文件已被 git 跟踪（防泄漏门）：" >&2
  printf '%s\n' "$leaks" | sed 's/^/  /' >&2
  exit 1
fi
echo "  git ls-files 无 .apk/.keystore/release-signing.properties/恩恩数据.xlsx/migration-out/: OK"

# --- 预检 6：发布产物必须已构建 ---
if [ ! -f "$apk_rel" ]; then
  echo "ERROR: 找不到 $apk_rel —— 先运行 scripts/build-release.sh $version 构建并校验产物。" >&2
  exit 1
fi
echo "  APK 存在: $apk_rel"

echo "预检全部通过。"
echo ""

# ---------------------------------------------------------------------------
# 不可逆操作（每步先打印再执行）
# ---------------------------------------------------------------------------
git add -A
if git diff --cached --quiet; then
  echo "NOTE: 暂存区为空（工作区本已干净，发布变更已提交过）——跳过 commit"
else
  echo "提交内容（git diff --cached --name-status）："
  git diff --cached --name-status | sed 's/^/  /'
  echo "+ git commit -m \"release: v$version\""
  git commit -m "release: v$version"
fi

echo "+ git tag -a v$version -m 'Enen Life Journal v$version'"
git tag -a "v$version" -m "Enen Life Journal v$version"

echo "+ git push origin HEAD"
git push origin HEAD

echo "+ git push origin v$version"
git push origin "v$version"

echo "+ gh release create v$version $apk_rel"
gh release create "v$version" "$apk_rel" \
  --title "恩恩日记 v$version" \
  --notes "签名 release 构建；零网络权限，数据仅保存在本机。变更内容见 tag v$version 的提交记录。"

echo ""
echo "发布完成：tag v$version 已推送，GitHub Release 已创建并附 APK。"
