# Android APK 开发经验沉淀（来自「竹简」离线记账 App）

> 来源：竹简（React Native / Expo，纯离线记账 App）v1.4.9 → v1.4.15 的实际开发过程。
> 用途：后续做 Android APK 项目时直接借鉴。**结论都来自本项目实测**；标「本机」的是当前机器的具体值，换机器要调整。
> 一句话总纲：**把「改动 → 验证」的链路做短，把「不可逆的事」在第一天做对（密钥、.gitignore、提交身份、版本号）。**

---

## 目录

1. [第一天就要做对的事](#1-第一天就要做对的事)
2. [本机环境布局](#2-本机环境布局)
3. [开发循环：把验证做短](#3-开发循环把验证做短)
4. [UI 自动化手册（真机/模拟器）](#4-ui-自动化手册真机模拟器)
5. [数据层与迁移](#5-数据层与迁移最容易造成不可逆损失)
6. [发布流程](#6-发布流程脚本化别手写)
7. [脱敏：推送前 + 推送后都能查](#7-脱敏推送前--推送后都能查)
8. [UI/设计：靠测量不靠眼睛](#8-ui设计靠测量不靠眼睛)
9. [协作与流程](#9-协作与流程)
10. [踩坑速查表](#10-踩坑速查表)
11. [可直接复用的命令片段](#11-可直接复用的命令片段)

---

## 1. 第一天就要做对的事

### 1.1 `.gitignore` 必须先写好

本项目实际使用的忽略项（按类）：

```gitignore
# 签名密钥与凭据（绝不入库）
/private/
*.jks
*.keystore
/release-signing.properties

# 构建产物 / 依赖（可再生成）
node_modules/
/android/app/build/
/android/build/
/android/.gradle/
/android/.cxx/
**/build/

# 本机配置
/android/local.properties
/scripts/.local.env

# 体积大的分发物：APK 只放 Release，不入库
/*.apk

# 测试数据与截图
test.xlsx
docs/screenshots/
```

自检：`git ls-files | grep -E '\.apk$|\.keystore$|release-signing|local\.properties'` **必须为空**。

> **教训**：本项目最初把 `android/gradle.properties`（内含本机 JDK 绝对路径）和构建脚本一起提交了，
> 结果 `/Users/<用户名>`、`/Volumes/<硬盘名>` 进了 git 历史，事后只能改写历史来清。

### 1.2 提交身份

```bash
git config user.email "NNNNNN+用户名@users.noreply.github.com"   # 只对本仓库设置
git log --all --pretty='%an <%ae> | %cn <%ce>' | sort -u        # 检查有没有真名/主机名
```

> **教训**：早期提交用了 `真实姓名 <name@Host.local>`，一推到公开仓库就等于把**真名 + 本机主机名**发出去了。

### 1.3 签名密钥与它的备份

- 生成一次，**永远不入库**；用 `git ls-files` 复核。
- **必须离机备份 ≥2 份**。原因：key 丢了就无法再给「已安装用户」发更新——签名不一致只能卸载重装，**用户数据全丢**。
- 自检：`apksigner verify --print-certs app-release.apk`（需 JDK）。
- 装包报 `INSTALL_FAILED_UPDATE_INCOMPATIBLE` = 签名不一致 → **千万不要卸载**，先查签名。
- 同一个 key 可以给「不同技术栈的同一产品」签名（本项目 Kotlin 版与 RN 版用的是同一把 key）。

### 1.4 权限最小化：写进配置，并在 APK 里复验

```json
// app.json (Expo)
"android": { "permissions": [], "blockedPermissions": ["android.permission.INTERNET", "..."] }
```

复验（**不要只看 manifest 源文件**）：

```bash
aapt2 dump badging app-release.apk | grep uses-permission
```

> 离线应用的「零网络权限」是可验证卖点，必须实测。

### 1.5 版本号必须改两处（RN/Expo 特有）

| 位置 | 字段 |
|---|---|
| `app.json` | `expo.version`、`expo.android.versionCode` |
| `android/app/build.gradle` | `versionCode`、`versionName` |

原因：`android/` 目录被提交进仓库，发布时**不会跑 prebuild**，所以 build.gradle 不会自动同步。

复验：`aapt2 dump badging app-release.apk | grep package:` → 看 `versionCode/versionName`。

> **教训**：只改一处 → 装出来的 APK 版本号和预期不符（本项目差点踩到）。

---

## 2. 本机环境布局

目标：**内盘保持干净**，构建依赖放外置盘。

本机做法（可直接照搬）：

```bash
# SDK 软链 → 外置盘（内盘占用 0 字节）
~/Library/Android/sdk        -> /Volumes/<盘>/AndroidDev/sdk
# AVD 也软链 → 外置盘（AVD 单个 5.5G，别放内盘）
~/.android/avd               -> /Volumes/<盘>/AndroidDev/avd
# Gradle 全局缓存也在外置盘 → 构建几乎不用联网
```

构建脚本固定 JDK，且**不把本机路径写进仓库**：

```bash
# scripts/build-android.sh 的解析顺序
#   1) 已设置的 JAVA_HOME
#   2) 本机未提交的 scripts/.local.env（已 gitignore）
#   3) 都找不到 → 报错退出（绝不静默降级）
```

`.local.env` 内容形如：`export JAVA_HOME='/Volumes/<盘>/.../jbr/Contents/Home'`。

**清理时的安全边界**：

| 可以删（可再生成） | 不能删 |
|---|---|
| `node_modules/`（本项目 3.5G） | `*.keystore` + `release-signing.properties` |
| `android/app/build/`（1.6~3.9G） | `scripts/.local.env` |
| `android/app/.cxx/`、`android/.gradle/` | 已构建的正式 APK、GitHub Release 资产 |
| `.git/refs/original/`（历史改写残留） | —— |

---

## 3. 开发循环：把验证做短

固定四步：**构建 → 覆盖安装 → 自动化走查 → 截图/读图**。

### 3.1 必做：把类型检查接进构建

> **教训（很值钱）**：Metro/Hermes **不做类型检查**。本项目一个**真实且有害**的类型错误
> （`editingRecord !== null` 漏判 `undefined`，可能导致运行时报错）活过了**好几轮构建和真机测试**，
> 直到某次顺手跑 `npx tsc --noEmit` 才发现。

做法：在构建脚本里加 `npx tsc --noEmit`（或 CI 里加），失败即中断。

### 3.2 一条命令的烟测（强烈建议第一天就建）

把「启动 → 关键路径 → 断言 → 截图」固化成脚本，目标是**改完 1 分钟内有结论**。

本项目有先例：`scripts/verify-add-layout.sh` 用 `uiautomator dump` 解析控件 `bounds`，断言按钮宽度（布局是否退化）。

> **未做但强烈建议**：把纯逻辑（日期解析、金额换算、去重、分类识别、汇总）抽成**不依赖设备**的模块 + 单测。
> 这是把「10 分钟手工验证」降到「1 分钟」的第一杠杆，也是后续所有重构的前提。

---

## 4. UI 自动化手册（真机/模拟器）

### 4.1 基本命令

```bash
A=$ANDROID_HOME/platform-tools/adb
$A devices -l                                   # 多设备时看 serial
$A -s <serial> install -r app-release.apk       # -r 覆盖安装，保数据（不要 uninstall / pm clear）
$A -s <serial> shell am start -W -n <pkg>/.MainActivity
$A -s <serial> shell uiautomator dump /sdcard/ui.xml
$A -s <serial> shell cat /sdcard/ui.xml
$A -s <serial> shell input tap X Y
$A -s <serial> shell input swipe X1 Y1 X2 Y2 300
$A -s <serial> exec-out screencap -p > shot.png
$A -s <serial> logcat -d -t 3000 | grep -iE 'FATAL|AndroidRuntime|ANR|Force finishing'
```

### 4.2 坐标必须从 `bounds` 解析，**不要凭截图估**

> **教训**：我按缩放后的截图目测坐标 → 点错位置，白跑一轮。

正确做法：dump XML → 取 `bounds="[l,t][r,b]"` → 算中心点：

```bash
XY=$(printf '%s' "$B" | sed -E 's/[^0-9]+/ /g' | awk '{print int(($1+$3)/2), int(($2+$4)/2)}')
```

### 4.3 判定「真的装上了」

```bash
dumpsys package <pkg> | grep -E 'versionName|versionCode|lastUpdateTime'
```

`lastUpdateTime` **必须晚于 APK 的构建时间**，这才是替换成功的证据。

### 4.4 中文输入：别用 `input text`

`input text` **只支持 ASCII**。要测中文或批量数据：**推一个 CSV 进 `/sdcard/Download/`，走应用内的系统文件选择器导入**——还能顺便把导入链路一起测了。

要点：UTF-8（带 BOM 更稳）；日期要落在**被测月份内**（否则不进流水页）；分类列故意留一个「未识别」的值来测兜底提示。

### 4.5 深色模式

```bash
$A -s <serial> shell cmd uimode night yes      # 或 no
$A -s <serial> shell am force-stop <pkg> && $A -s <serial> shell am start -W -n <pkg>/.MainActivity
```

主题通常在**启动时读取**，必须重启应用才生效。

### 4.6 坑清单

- `uiautomator dump` 偶尔超时 → **重试一次**
- **改了布局/顺序后旧坐标全部失效** → 重新 dump（本项目改底栏顺序后就是如此）
- 模拟器不稳 → 加 `-no-snapshot`（本项目崩过两次，加了这个才稳）
- `adb emu kill` 后会短暂留下 `emulator -kill <pid> -sleep 20` 辅助进程（自己会退出），**不是没杀掉**
- **release 包不可调试**（无 `run-as`、读不到 DB）→ 验证只能依赖**界面上显示的数字**（所以界面要把「笔数、总额」这类可核对信息显示出来）
- Hermes bundle 里的**中文用 `strings -el` 搜不到** → 用 python 做字节搜索（UTF-8 / UTF-16LE 都试，确认 Hermes magic）
- 多设备并存时**永远显式 `-s <serial>`**；漏了会打到另一台设备上

---

## 5. 数据层与迁移（最容易造成不可逆损失）

### 5.1 一个结构性选择会长期影响迁移成本

本项目分类**按文本存储**（`records.primary_name` / `secondary_name` 存字符串，无 id 外键）。
直接后果：**改一个分类名就要写一次数据迁移**。

- 若沿用文本方案：**第一天就准备**「声明式改名映射表 + 迁移 runner」
- **不要**为了这个上 id 外键重构（离线单机 + 分类集稳定的场景，收益远小于风险）

### 5.2 迁移的三条硬规则（本项目验证过）

1. **幂等**：一次性标记（本项目用 `settings` 里的键；更规范是 `PRAGMA user_version` + 迁移数组）
2. **顺序明确且不能错**：本项目顺序是
   `migrateCategoryNamesV1 → preserveLegacyCustomizedBuiltins → reconcileBuiltinCategories`
   —— 顺序错了会**静默失效**（迁移跑了但被后面的步骤覆盖）
3. **只软删，绝不硬删**：
   - `UPDATE categories SET is_deleted = 1 ...` ✅
   - `DELETE FROM records ...` ❌（任何情况下都不要）
   - 覆盖表迁移要处理**主键冲突**：`UPDATE OR IGNORE` 之后再 `DELETE` 残留旧行

另外：**保护用户意图**——用户改过/删过的内置项（`is_builtin=0` / `category_overrides`）不能被迁移或模板对账复活。

### 5.3 怎么验证迁移没丢数据

release 包读不到 DB → 用**界面上的总数与总额**做前后对比：流水笔数、当月支出、分类笔数。
本项目就是这么验的（迁移前后都是 `34 笔 / ¥3,073.82`，一分不差）。

> 建议：把「总笔数 + 总金额」作为迁移验证的固定指标；上线前先在模拟器上用**真实规模数据**跑一遍。

### 5.4 加载规模

- 全量 `SELECT * FROM records ORDER BY ...` 在几千条没问题
- **记得建索引**：`records(date)`、`records(type, date)`、`categories(type, primary_name)`
- 到几万条再考虑按月分页 / 懒加载

---

## 6. 发布流程（脚本化，别手写）

本项目实际发布是 **7 步手写流程**（做了两遍，每遍都有漏改风险）：

1. 改版本号（`app.json` ×2 + `build.gradle` ×2）
2. `./scripts/build-android.sh`
3. 校验产物：APK 时间 > 源码时间；`aapt2 dump badging` 看版本与权限
4. APK 改名 / 放置
5. README 下载链接改版本号
6. `git add/commit/push`
7. `git tag -a vX && git push origin vX` + `gh release create vX <apk>`

→ **写成 `scripts/release.sh <version>`**，把这些固化成一条命令。

### 6.1 APK 放哪里：只放 Release，不入库

> **教训**：一开始把 81MB 的 APK 提交进主分支，`.git` 涨到 **450M**，GitHub 每次推送都警告「>50MB，建议 Git LFS」。

改成「**APK 只作为 Release 资产，不入库**」后：分支体积 **450M → 4.3M**。

关键认知：**下载链接指向 Release（`/releases/download/vX/<file>.apk`），与分支无关**——所以不入库**不影响任何下载**。

### 6.2 首次推送前先看远端（否则可能白干）

```bash
git ls-remote https://github.com/<user>/<repo>
gh repo view <user>/<repo> --json defaultBranchRef,visibility
```

> **教训**：本项目本地是全新初始化的历史，远端却是「只放 APK 的发布仓」→ 两条**无共同祖先**的历史。
> 正确做法是 `git merge --allow-unrelated-histories`（保留远端历史），**不要**直接强推。

---

## 7. 脱敏：推送前 + 推送后都能查

### 7.1 推送前清单

- `git ls-files` 里没有密钥 / APK / 测试数据
- 历史里没有本机路径、真名、主机名、邮箱
- **合成测试数据也要处理**：本项目删掉了工作区的测试 CSV，但它**仍在历史里**（后来又得清一次）

### 7.2 可靠的扫描方法（这里吃过亏，重点看）

> **教训（假阴性）**：把多个 rev 用**变量**传给 `git grep`，zsh 默认**不做变量分词**，
> 结果变成一个带空格的参数 → 命令直接报错；而我同时把 stderr 丢进了 `/dev/null` →
> 得到一份**「全空」的假结论**，差点据此告诉用户「仓库完全干净」。

可靠做法：

```bash
# 单进程，覆盖所有分支的全部补丁内容
git log --all -p --no-color --pretty=format: | grep -aE '<模式>'

# 或者逐 blob 全量扫（放到变量里逐个传，不要一次塞多个 rev）
git rev-list --objects --all | while IFS= read -r line; do
  sha=${line%% *}; path=${line#* }
  [ "$(git cat-file -t "$sha")" = blob ] || continue
  git cat-file blob "$sha" | grep -aoE '<模式>' && echo "  ^ $path"
done
```

建议模式：

```
/Users/[A-Za-z0-9._-]+
/Volumes/[A-Za-z0-9._-]+
PRIVATE KEY|ssh-rsa|ssh-ed25519
AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20}|sk-[A-Za-z0-9]{20}
storePassword|keyPassword|keyAlias
```

> 注意：`storePassword 'android'` / `keyAlias 'androiddebugkey'` 是 **Android 调试密钥库的公共默认值**，
> 不是泄漏；`releaseSigningProperties['storePassword']` 只是**属性名**。别把它们当事故。

### 7.3 已经推上去了：急救流程（本项目跑过两轮）

1. **先备份**：`git clone --mirror . /tmp/backup.git`
   （本地克隆走**硬链接**，0.1 秒完成、几乎不占空间，是很好的后悔药）
2. 改写：

```bash
# 删文件（最快）：--index-filter
FILTER_BRANCH_SQUELCH_WARNING=1 git filter-branch --force \
  --index-filter 'git rm -r --cached --ignore-unmatch "*.apk"' \
  --tag-name-filter cat -- --all

# 改身份 + 改文件内容：--env-filter + --tree-filter（二者可以同时用）
FILTER_BRANCH_SQUELCH_WARNING=1 git filter-branch --force \
  --env-filter 'export GIT_AUTHOR_NAME="Luxn"; export GIT_AUTHOR_EMAIL="NNNN+user@users.noreply.github.com"; export GIT_COMMITTER_NAME="Luxn"; export GIT_COMMITTER_EMAIL="NNNN+user@users.noreply.github.com"' \
  --tree-filter 'sh scrub.sh' \
  --tag-name-filter cat -- --all
```

- **`--tag-name-filter cat` 必须加**，否则 tag 还指向被丢弃的旧提交
- **不要用 `--prune-empty`**：会让「变成空提交、但有 tag 指向」的提交被剪掉 → tag 断裂
- `--tree-filter` 里的脚本**任何一步失败都会中断整个改写** → 每个 `rm/sed` 都要 `|| true` / 结尾 `exit 0`，并**先用 `git archive <commit> | tar -x` 在临时目录试跑一遍**
- 只对**文本文件**做 sed（先 `grep -rlI`，`-I` 跳过二进制，避免把 PNG 改坏）

3. **验证时必须排除 `refs/original/*`**

filter-branch 会留下 `refs/original/*` 指向改写前的提交，里面当然是旧内容。
不排除就会误判「没清掉」：

```bash
git log main v1.0.0 v1.1.0 --pretty='%an <%ae>' | sort -u      # 显式列 ref，不要写 --all
```

4. 回收空间：

```bash
rm -rf .git/refs/original
git reflog expire --expire=now --all
git gc --prune=now
```

5. 强推：`git push --force origin main` + `git push --force origin --tags`
6. **从远端全新克隆复核**（不要只看本地）：

```bash
git clone --mirror https://github.com/<user>/<repo> /tmp/verify.git
# 再在 /tmp/verify.git 上跑一遍 7.2 的扫描
```

7. 确认无误后删备份

**要说清楚的副作用**：
- GitHub 侧可能**短期仍保留不可达对象**（由他们 GC 回收），仓库页面体积不一定立刻下降
- 已 clone / fork 的人**手上仍有旧内容**
- **历史哈希全变**，协作者需要重新 clone（tag 名不变，但指向新提交）

---

## 8. UI/设计：靠测量，不靠眼睛

### 8.1 对比度必须复算

> **教训**：品牌绿/橙当 **16px 文字**用时，对比度只有 **3.76 / 3.47**（AA 要求 ≥4.5）；
> 而 42px 的大数字只要 ≥3。肉眼看「还行」，量出来就是不达标。
> 「白字放在品牌色填充上」同理（3.83 / 3.52 → 把品牌色加深后 5.90 / 5.20）。

- 写个小脚本算 WCAG 对比度，把**数值**写进交付说明
- 别忘透明叠加（`opacity` 文字压在彩色底上）要按**混合后的颜色**算
- 常用目标：正文 ≥4.5，大字（≥18.66px 粗体 或 ≥24px）≥3

### 8.2 深色模式不是「反色」

- 一个颜色**不可能**同时满足「深底上做文字（要浅）」和「做填充底配白字（要深）」
  → 需要**成对的 token**：`primary` + `onFill`（Material 3 的 `on*` 思路）
- 深色下**别用同一色相承载多个语义**：本项目 `danger`(#CE9F8C, H17°) 与 `muted`(#C39C86, H22°)
  色相/饱和度几乎重合，用户分不出「危险」和「次要文字」→ 把 `muted` 改成**中性灰**解决
- 一旦深色的填充元素变「浅底」，其上文字要跟着变深：**键盘主键、胶囊、分段控件、英雄卡**都要一起检查

### 8.3 图表要处理异常值

> **教训**：日支出图用「当日 ÷ 当月最高日 × 固定高度」+ **12px 最小柱高**；
> 出现一个超大额日后，其余各天全被压到 12px 下限 → 看起来「所有柱子一样高」，图等于失效。

- 解法：**平方根刻度**（或按分位数封顶 + 溢出标记）
- 验证：截图 + **像素测量**（直接量柱高），不要凭肉眼断言「拉开了」
- 同理：环形图的分段颜色要**色相拉开**（本项目原来是 8 个近似绿/橙，无法区分占比）

### 8.4 设计 token 要能检查、也要如实报告残留

- 字号 / 间距 / 圆角全部走 token，检查命令：

```bash
grep -nE '(fontSize|borderRadius|gap|padding[A-Za-z]*|margin[A-Za-z]*): -?[0-9]' App.tsx
```

- **如实报告残留**：本项目最后只剩 4 处 `letterSpacing` 与 1 处有意的 `paddingVertical: 1`。
  （我一开始用的命令行把 `letterSpacing` 过滤掉了，导致过度声称「0 魔数」——报告要与实际口径一致）
- **清死代码**：本项目一次清掉 **23 个零引用样式** + 1 个死配色 token；
  检查方式：对每个样式名 `grep -c "styles\.<name>"`，为 0 即死
- **卡片套卡片**：内层去掉边框改「凹陷底色」（用页面底色），外层保留边框 → 层级清楚、减少「线框感」

---

## 9. 协作与流程

本项目验证有效的做法：

- **改前只读定位**：先用 `grep -n` / `sed -n 'x,y p'` 取 ±N 行看清现状，**不猜着改**
- 主 agent 负责需求澄清、拆分、验收；执行派子代理；子任务用**固定格式回报**
  （`DONE|BLOCKED` + 改了哪些文件 + 行为 + 验证 + 偏差），便于快速判断可信度
- **涉及数据变更的改动必须独立只读复核**（本项目靠复核才发现「迁移顺序错了会静默失效」）
- 每个改动都跑**最小可验证检查**，并**如实标注未验证项**（例如「配色好不好看、真机手感未验证」）
- **模糊需求先给选项让用户选**（例如「兜底分类改不改」「深色填充怎么处理」），不要替用户做产品决策
- 交付时区分「已确认 / 推断 / 未验证」，不要把局部通过说成整体没问题

---

## 10. 踩坑速查表

| 症状 | 原因 | 做法 |
|---|---|---|
| `./gradlew` 起不来 / 找不到 java | 启动脚本需要 `JAVA_HOME`，`gradle.properties` 的 `org.gradle.java.home` 只管守护进程 | 构建脚本里固定 `JAVA_HOME`（可读不入库的 `.local.env`） |
| 装完版本号还是旧的 | 版本号只改了一处 | `app.json` + `build.gradle` 两处都改，用 `aapt2 dump badging` 复验 |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | 签名不一致 | **不要卸载**；先查签名（`apksigner verify --print-certs`） |
| 类型错误活了很久没人发现 | Metro **不做类型检查** | 把 `tsc --noEmit` 接进构建/CI |
| 自动化点击点错位置 | 凭缩放截图估坐标 | 从 `uiautomator dump` 的 `bounds` 算中心点 |
| 改了布局后自动化全失效 | 旧坐标/旧 dump | 每次重新 dump，别复用坐标 |
| 中文测不了 | `input text` 只支持 ASCII | 推 CSV 进 `/sdcard/Download/` 走文件选择器导入 |
| 截图里搜索/图表看起来「没反应」 | 过滤只作用于屏幕外的部分 | 让整页数据都响应过滤；并把关键数字显示在首屏 |
| 柱状图所有柱子一样高 | 最大值定标 + 最小柱高夹紧，被异常值压平 | 平方根刻度 / 分位数封顶 + 溢出标记 |
| 深色模式下文字看不见 | 一个颜色同时当文字和填充底 | 拆 `primary` / `onFill` 成对 token |
| 深色下两个语义分不清 | 同一色相区间塞了多个语义 | 其中一个改中性灰 |
| 分类改名后统计「裂成两套」 | 分类按文本存，改模板不动历史数据 | 写幂等迁移，并用「总笔数/总金额」前后对比验证 |
| 迁移跑了但没生效 | 迁移顺序错，被后续步骤覆盖 | 固定顺序并用独立复核确认 |
| 仓库莫名变 450M | 每版 81MB 的 APK 提交进了主分支 | APK 只放 Release；`.gitignore` 加 `/*.apk` |
| 推送被拒（non-fast-forward） | 本地与远端是**无共同祖先**的两条历史 | `git merge --allow-unrelated-histories`，别强推 |
| 扫描「全干净」但实际有泄漏 | 变量传多 rev 被 zsh 拒绝分词 + stderr 被丢弃 → 假阴性 | 单进程 `git log --all -p` 或逐 blob 扫描；保留 stderr |
| 改写历史后验证「没清掉」 | `refs/original/*` 还指向旧提交 | 验证时显式列 ref，别用 `--all`；之后删 `refs/original` 并 gc |
| 改写历史后 tag 断了 | 用了 `--prune-empty`，空提交被剪 | 不加 `--prune-empty`；加 `--tag-name-filter cat` |
| 摘要里宣称「0 魔数」但还有 | 过滤命令把某类值排除了 | 报告口径与命令一致，如实列出残留 |

---

## 11. 可直接复用的命令片段

```bash
# ---- 构建（固定 JDK，不把本机路径写进仓库）----
./scripts/build-android.sh              # 默认 assembleRelease
npx tsc --noEmit                        # 建议接进构建脚本

# ---- 产物校验 ----
ls -l android/app/build/outputs/apk/release/app-release.apk      # 时间须晚于源码
aapt2 dump badging <apk> | grep -E 'package:|uses-permission'    # 版本 + 权限（确认无 INTERNET）

# ---- 安装与启动（多设备务必 -s）----
A=$ANDROID_HOME/platform-tools/adb
$A -s <serial> install -r <apk>
$A -s <serial> shell am start -W -n <pkg>/.MainActivity
$A -s <serial> shell dumpsys package <pkg> | grep -E 'versionName|lastUpdateTime'   # 真装上的证据

# ---- 自动化走查 ----
$A -s <serial> shell uiautomator dump /sdcard/ui.xml && $A -s <serial> shell cat /sdcard/ui.xml
$A -s <serial> shell input tap <x> <y>
$A -s <serial> exec-out screencap -p > shot.png
$A -s <serial> logcat -d -t 3000 | grep -iE 'FATAL|AndroidRuntime|ANR|Force finishing'

# ---- 深色模式 ----
$A -s <serial> shell cmd uimode night yes|no && $A -s <serial> shell am force-stop <pkg>

# ---- 模拟器 ----
emulator -avd <name> -no-window -no-audio -no-boot-anim -no-snapshot
$A -s emulator-5554 emu kill            # 之后会短暂残留一个辅助进程，自己会退出

# ---- 发布（建议脚本化成 ./scripts/release.sh <version>）----
git tag -a vX -m "<产品名> vX" && git push origin vX
gh release create vX <apk> --title "<产品名> vX" --notes-file -
gh release edit vX --notes-file -       # 事后修正说明

# ---- 脱敏扫描 ----
git ls-files | grep -E '\.apk$|\.keystore$|release-signing|local\.properties'   # 应为空
git log --all --pretty='%an <%ae> | %cn <%ce>' | sort -u                       # 看身份
git log --all -p --no-color --pretty=format: | grep -aE '/Users/[^ ]+|/Volumes/[^ ]+|PRIVATE KEY|AKIA[0-9A-Z]{16}'

# ---- 历史改写（先备份！）----
git clone --mirror . /tmp/backup.git                                            # 硬链接，秒级
FILTER_BRANCH_SQUELCH_WARNING=1 git filter-branch --force \
  --index-filter 'git rm -r --cached --ignore-unmatch "*.apk"' \
  --tag-name-filter cat -- --all
rm -rf .git/refs/original && git reflog expire --expire=now --all && git gc --prune=now
git push --force origin main && git push --force origin --tags
git clone --mirror https://github.com/<user>/<repo> /tmp/verify.git             # 从远端复核
```

---

## 附：本项目关键数据（作为量级参考）

| 指标 | 值 |
|---|---|
| 主源码 | `App.tsx` 单文件 **4079 行**（DB/迁移/13 个页面/全部样式都在这一个文件里） |
| 依赖目录 | `node_modules` **3.5G**；`android/app/build` 1.6~**3.9G**；`.cxx` 112~297M |
| 仓库体积 | 分支 450M → **4.3M**（APK 移出 + 历史清理） |
| 发布版本 | v1.4.15（versionCode 85）；APK **81MB**（每版都会触发 GitHub 的 >50MB 警告） |
| 迁移风险点 | 分类按文本存 → 改名需迁移；**27 条改名/合并映射**，靠「34 笔/¥3,073.82」验证无丢失 |
| 对比度修复 | 9 处不达标 → 0（文字 3.76/3.47 → 5.80/5.12；填充上白字 3.83/3.52 → 5.90/5.20） |
