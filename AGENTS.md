# AGENTS.md — 工作约定

> 给 opencode 读的项目指令。规则分两层：
> - **本文件**：给模型的指令（会尽量遵守，但可能漂移）
> - **全局 `~/.config/opencode/opencode.json` 里的 `permissions`**：机制约束（可靠）
>
> 两者要一起用。下面「角色分工」靠权限保证，其余靠指令。
> 经验来源见同目录 `android-apk-开发经验沉淀.md`。

## 角色分工：主 agent 规划，子 agent 执行

- **主 agent**（`orchestrator`）：理解需求、**只读定位**、拆分任务、验收结果、向用户汇报与确认。
- **执行**：实际改动交给 `executor` 子代理（全局定义在 `~/.config/opencode/agents/executor.md`）。
- 主 agent 的 `edit` 权限已在全局配置里关闭，所以它**改不了文件**，必须派活。

## 硬规则

1. **先只读定位，再动手**：用 grep / sed 看清上下文与调用方，不猜着改。
2. **最小可验证检查**：每处改动都要跑一个能证明它有效的检查（构建 / 类型检查 / 测试 / 复算 / 实际运行），并给出结果。
3. **如实报告**：区分「已确认 / 推断 / 未验证」；没跑的检查要说明原因，不要把局部通过说成整体没问题。
4. **不可逆操作要先说清**：数据迁移、发布、删除、改写历史，先说范围与影响，再独立复核后执行。
5. **授权边界**：commit / push / tag / 发布 / 删数据 / 改写历史，必须先得到用户明确授权（全局配置已把这类命令设为 `ask`）。
6. **不做未被要求的额外工作**：不加功能、不做无关重构、不顺手改格式。
7. **进度文档**：开工前先读根目录 `PROGRESS.md`，避免重复任务；每完成一项任务（含未提交的），由主 agent 更新 `PROGRESS.md` 后再向用户汇报。提交或结束前可运行 `node scripts/check-progress.ts` 自检。

## 复盘沉淀的 7 条硬规则（每条都有机器守卫或明确执行点）

1. **产物必须可溯源**：任何交付的 APK/构建产物，必须能对应到 commit + `versionCode` + SHA-256；发布用 tag + Release 附件，产物不进 git。
   → scripts/build-release.sh（构建时校验包名/版本/权限/签名并打印 SHA-256）；commit ↔ 产物对应关系 → 人工检查点（无机器守卫）。
2. **跨层/跨语言数据契约只有一个权威定义**：TS 与 Python 两侧共享的结构，必须对着同一份金标准文件断言（`tests/golden/`），不允许两边各写一份"期望结构"。
   → tests/golden/backup-min.shape.json + tests/backupShape.test.ts + scripts/test_migrate_babylife_xlsx.py。
3. **每个校验函数必须有负例**：新增 `assert_*` / `validate*` / `parse*` 校验，必须同时给一条"故意违反 → 必须失败"的测试；元守卫会检查无人引用的校验函数。
   → tests/（各负例测试）+ scripts/test_migrate_babylife_xlsx.py 元守卫。
4. **禁止真空通过**：断言"0 命中"之前，先证明**同一段代码在存在违规时能报出 >0**；检查条件必须与实际数据类型一致（`detail` 是字符串就别按 dict 检查）。
   → 各校验的负例测试（见第 3 条）；"先证明能报出 >0"这一步本身 → 人工检查点（无机器守卫）。
5. **不夸大验证范围**：没跑的检查写"未验证"；局部通过不说成整体通过；子代理报告里的数字/时间/路径，引用前必须自己复核一次。
   → 人工检查点（无机器守卫）。
6. **承诺必须是可验证的**：对外文案里的"保证/绝不/永远/一定/100%"必须在 `docs/PROMISES.md` 登记并给出验证命令；无验证方式的，删掉绝对化措辞。
   → tests/promises.test.ts。
7. **不可逆操作先说明范围再执行**：删除、迁移、改写历史、发布、推送，先报范围与影响；提交用显式路径 `git add`，提交前 `git status --short` 必须为空。
   → 人工检查点（无机器守卫）；机制约束见全局 `~/.config/opencode/opencode.json` 的 `permissions`。

## 子代理回报格式（硬要求）

`DONE|BLOCKED` + 改了哪些文件 + 一句话行为 + 验证了什么及结果 + 技术偏差。

## 项目特定

- 项目是什么：恩恩日记（Enen Life Journal），纯本地离线的宝宝照护记录 Android App；Expo SDK 57 + React Native + expo-router + expo-sqlite + TypeScript；零网络权限。
- 测试：`npm test`（node:test，测试在 `tests/`）；迁移脚本测试：`python3 scripts/test_migrate_babylife_xlsx.py`。
- 类型检查：`npx tsc --noEmit`（即 `npm run typecheck`）。
- 构建：`./scripts/build-android.sh`（会跑 tsc 与 expo prebuild，`android/` 由 prebuild 生成）；发布构建：`./scripts/build-release.sh <version>`。
- 最小检查默认：改 TS 代码跑 `npx tsc --noEmit` + `npm test`；改迁移脚本跑对应 Python 测试；构建/真机冒烟（`scripts/smoke-android.sh`）仅在任务明确要求时跑。
- 敏感文件（不要读 / 不要写）：`~/.config/enen-life-journal/`（签名 keystore 与密码）、`scripts/.local.env`；`scripts/publish-release.sh` 含不可逆操作，不得执行。
