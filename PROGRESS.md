# 项目进度（PROGRESS.md）

> 所有会话 / agent 的共享进度表。**开工前先读本文件；每完成一项任务，在本文件更新进度后再汇报。**
> 口径：✅ 已完成已提交 / 🟡 已完成未提交 / ⬜ 待办 / ❓ 待用户决定。未验证的写「未验证」，不写推断。
> 历史背景（截至 2026-11-25 opencode 交接）见 `enen-life-journal-handoff.md`（本地文件，不入库，部分内容已过时，以本文件为准）。

## 当前状态（最后更新：2026-11-26）
- 分支 `main`，HEAD 为本文件首次入库的提交（紧接 `742bfbe` 之后），领先 `origin/main` 28 个 commit，均未推送。
- 版本：`app.json` version 1.0.0 / versionCode 20。
- `dist/enen-journal-v1.0.0-release.apk`：文件时间 2026-11-24 16:08，SHA-256 `c01b89a98a695c448685c046e0351efedf8305acf3f841933b6122632c75d526`。它是在 `a709794` 和 `125bd7c` 提交之前构建的，是否包含这两批改动：未验证。真机发布前要重新构建。
- 真机：用户 2026-11-26 在真机上测了 `0524fe8` 的包（vc20）并提了反馈（见下）。之后的 3 个提交在真机上：未验证。用户要求：真机测试由用户主动提出时才打包。

## 进行中 / 未提交
- 无。

## 真机反馈（2026-11-26，用户测 vc20 / 0524fe8 包后提出）
- ✅ 已提交（见「已完成」）：① 倒数日取消内置派生项「<宝宝名>出生第 N 天」，大卡只显示用户置顶项；没有条目时显示空状态「还没有倒数日，点右上角「+ 新增」…」，备忘摘要为「还没有倒数日，点进去添加」。② 去掉备份提醒（首页 `home-backup-reminder` 和数据页 `backup-reminder`，用户选两处都去），删除 `src/logic/backupReminder.ts` 及其测试；`LAST_EXPORT_KEY` 移到 `app/data.tsx`，导出时仍写 `lastExportAt`。改了 PRD/DESIGN（标注「2026-11-26 取消」）、冒烟 [11k]、`tests/countdown.test.ts`（删除 4 条派生项测试，因需求取消；新增负例）。主 agent 复核：tsc 0 错误；npm test 531/531；Python 迁移测试 OK；app/src/tests 里已无「出生第 / backupReminder」；冒烟日志 0 FAIL 且以 PASS 结尾；看过空状态截图。新 APK（2026-11-25 23:57 构建，46,794,225 B，SHA-256 `e43e229b…d915`，arm64 守卫 OK）包含工作区里全部未提交改动（含撤销保持原位），尚未放进 Downloads。真机：未验证。

- ✅ 已提交（见「已完成」）：备忘录列表时间一律显示完整日期「YYYY-MM-DD 时:分」（用户选择）。`src/logic/note.ts` 新增 `noteUpdatedAtLabel`，`app/notes/index.tsx` 改用它（不再依赖 nowMs），新增 `tests/noteUpdatedAt.test.ts`（5 条），PRD.md:635 与 DESIGN §6.13 同步并注明 2026-11-26 改。主 agent 复核：tsc 0 错误；npm test 536/536；在临时副本里去掉年份做变异，5 条全失败。冒烟里没有断言时间格式。模拟器与真机：未验证（当前构建目录里的 APK 不含这项）。

- ✅ 已核实、无需改动（2026-11-26）：现有「导出完整备份（JSON）」已包含倒数日和备忘录，导入时一起恢复。主 agent 实测：在内存库写入 1 条备忘录和 1 条倒数日，执行 buildBackup，再 JSON 序列化，再 parseBackup，然后 restoreBackup 到空库，两条都恢复，置顶状态也保留；现有测试 tests/backup.test.ts:783、:870 与 tests/countdownDb.test.ts 的备份往返用例也覆盖了这一点。用户随即取消「拆成两个文件」的需求，执行代理在改任何文件之前就已停止。CSV 导出不含备忘录（只导出成长记录）。

- ✅ 已提交（见「已完成」）：备份页改版（用户选择）。页面改成「备份全部数据」「从备份恢复」两张大卡片，加一个默认收起的「更多」（里面是导出表格）；备份卡片显示「上次备份：今天 / N 天前 / 还没有备份过」（新增 `src/logic/backupStatus.ts` 及 11 条测试）；成功提示为「备份好了 ✓」，导出条数写进 accessibilityLabel，冒烟从 content-desc 读取，等价核对 base+3；确认框和结果改成大白话；「数据库文件大小」挪到关于页技术信息（testID db-file-size）。改了 `app/data.tsx`、`app/about.tsx`、`src/logic/backup.ts`（仅注释）、冒烟、PRD、DESIGN。备份、恢复、CSV 的逻辑都没改。主 agent 复核：tsc 0 错误；npm test 547/547；冒烟日志 0 FAIL 且以 PASS 结尾（导出 3 条 == base+3、上次备份「今天」、CSV 23 个文件、恢复新加入 2 条）；看过 4 张截图（浅色、展开更多、恢复确认框、深色）。已知：恢复确认框用的是系统弹窗，按钮是系统的青绿色，和 App 配色不一致。真机：未验证。

- ✅ 已提交（见「已完成」）：备份页两处微调（用户要求）。恢复确认框从系统 Alert 换成自绘 `ConfirmDialog`，组件新增可选 `variant`（默认 danger，删除确认外观和 testID 不变；恢复用 primary 主色填充按钮），配色逻辑在新文件 `src/theme/confirmVariant.ts`，测试 `tests/confirmVariant.test.ts`（4 条）；三张卡片标题前加 MaterialCommunityIcons（cloud-upload-outline / backup-restore / file-table-outline）；冒烟改按 testID `confirm-ok` 点击，先断言标题「确认恢复数据」与「不会删除任何数据」；冒烟新增可选 `SHOT_DIR` 环境变量（默认不变）；DESIGN 同步。主 agent 复核：tsc 0 错误；npm test 551/551；冒烟日志 0 FAIL、以 PASS 结尾（恢复确认断言 OK、新加入 2 条、删除确认仍是红色描边）；看过浅色、恢复确认框、删除确认框、深色 4 张截图。用户要求：这一轮不打包到 Downloads。真机：未验证。

## 待办 / 待决定
- 🔄 真机测试：2026-11-26 应用户要求，把 APK 复制到 `~/Downloads/enen-journal-v1.0.0-vc20-0524fe8-arm64.apk`（46,798,729 B，SHA-256 `5ed7f505…c061`，2026-11-25 21:12 构建，源码与 `0524fe8` 一致，不含之后未提交的「撤销删除保持原位」改动；不是 build-release.sh 产出的发布包）。用户自己在真机上测试，结果待反馈。原先的说明：手机里有真实数据：只能用 `adb install -r`，绝不 `pm clear`。
- ❓ 推送 28 个 commit、是否发布 v1.0.1（打 tag 并附 Release）：需要用户单独授权。
- ⬜ 调优候选（2026-11-25 只读摸底，均未动手、未在真机测量）：
  - 运行 `scripts/check-progress.ts` 时 Node 会打印 ES module 重新解析的警告（仅开发工具，无功能影响）。
- ⬜ P2：入口再提前、隐藏的长按操作显性化、数量快捷按钮（排在上面几项之后）。

## 已完成（新 → 旧，只记里程碑）
- ✅ 2026-11-26 `PROGRESS.md` 首次纳入 git（用户 2026-11-25 决定），同一提交里登记了下面 3 个提交。
- ✅ 2026-11-26 `742bfbe` 真机反馈 + 备份页改版：倒数日取消内置「出生第 N 天」，无条目时显示空状态；去掉首页和数据页的备份提醒；备份页改成两张大卡片 +「更多」，加「上次备份」与大白话文案；恢复确认改用自绘 ConfirmDialog（variant=primary），卡片加图标；PRD 补 arm64 段与各项「2026-11-26 取消 / 改」说明；冒烟同步。这几项在 `app/data.tsx`、冒烟、PRD、DESIGN 里交织，所以合成一个提交。模拟器浅色冒烟 PASS，看过截图。深色完整冒烟、真机：未验证。
- ✅ 2026-11-26 `cb4f621` 备忘录列表时间一律显示完整日期（`noteUpdatedAtLabel`，5 条测试）。
- ✅ 2026-11-26 `4d3f47a` 撤销删除后保持原位置：备忘录软删 / 恢复不刷新 updated_at；倒数日软删保留置顶（新增 4 条测试）。
- 提交前，主 agent 把每个提交的暂存树单独导出跑了检查：tsc 均为 0 错误，npm test 依次为 545 / 550 / 551 全部通过；第 3 个提交另跑了 Python 迁移测试，通过。
- ✅ 2026-11-25 `0524fe8` APK 只打包 arm64-v8a（用户决定；armeabi-v7a 版本缺 `libexpo-sqlite.so`）。新增 `plugins/withAndroidAbis.js` 与 `scripts/check-apk-abis.ts`（接入 build-release.sh 第 4e 步），配 11 条测试。模拟器包从 108,472,397 B 降到 46,798,729 B；浅色冒烟 PASS。32 位手机将无法安装。R8 没开。深色冒烟和真机：未验证。PRD.md:958 仍写「老设备加 armeabi-v7a」，未同步。
- ✅ 2026-11-25 `5c6edb8` 单项记录页「今天 / 昨天」标签跨零点后刷新：新增 `todayAndYesterdayKeys`，配 8 条测试。页面刷新逻辑没在模拟器上实测跨零点。
- 提交前，主 agent 把这两个提交的暂存树分别单独导出跑了检查：tsc 均为 0 错误，npm test 依次为 530 / 541 全部通过。
- ✅ 2026-11-25 `19416ed` 历史记录页按整天分页 + FlatList 虚拟化（含「全部加载后刷新从 0 重读」修复）。模拟器验证：浅色冒烟 PASS；1 万条数据时页面 view 数从 2523 降到 48，Janky 帧从 1.73% 降到 1.52%。深色冒烟和真机：未验证。已知取舍：较早的天卡展开后滑走再回来，可能变回收起状态。
- ✅ 2026-11-25 `cad6b56` 进度文档约定（CLAUDE.md §6 / AGENTS.md 硬规则 7）+ `scripts/check-progress.ts` 过期守卫，挂在 Stop hook 上，配 12 条测试。用户决定暂不引入 rpamis/comet。
- ✅ 2026-11-25 `bed56b3` 收紧 `updateNote`：拒绝更新已软删 / 不存在的备忘录，配 2 条负例。
- 提交前，主 agent 把每个提交的暂存树单独导出后跑了检查：tsc 均为 0 错误，npm test 依次为 497 / 509 / 522 全部通过。
- ✅ 2026-11-25 `125bd7c` 易用性第一批：首页备份提醒、「我的」列表行、关于页技术信息、生长曲线直达按钮；`updateCountdown` 拒绝已软删 / 不存在的行。
- ✅ `a709794` 备忘 tab：倒数日 + 备忘录（迁移 v2/v3）。
- ✅ `9518058` / `fbff7d1` 接入 Claude Code 配置；沟通语言约定。
- ✅ `92a9476` 及更早：v1.0.0 发布（`b2c2d17`，versionCode 3）、搜索、疫苗计划表、两轮前端改版、项目管理、修改和删除历史记录、滚轮时间录入等，详见 `git log`。

## 更新规则
- 每完成一项任务（不管提交没提交）都更新「当前状态」「进行中」「待办」，并改「最后更新」日期。
- 提交后把对应条目从 🟡 改成 ✅，写上 commit 短哈希。
- 只写看过运行结果的验证；子代理报告里的数字要先复核再写。
- 不写密钥、keystore 路径细节、个人信息。
