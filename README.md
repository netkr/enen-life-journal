# 恩恩日记（Enen Life Journal）

一个为宝宝日常照护设计的纯本地记录 App：喂奶、换尿布、睡眠计时、生长曲线……所有数据只保存在手机本机。

## 核心特点

- **零网络权限**：APK 不申请 `android.permission.INTERNET`（并在构建时校验），应用不联网、不主动上传数据；手机系统自带的云备份是否包含本应用数据，由手机设置决定；
- **纯离线**：数据保存在本机 SQLite（expo-sqlite），无账号、无云端、无统计 SDK；
- 记录与时间轴、WHO 参考线生长曲线、JSON / CSV 导出与导入、深色模式。

技术栈：Expo (SDK 57) + React Native + expo-router + expo-sqlite + TypeScript。

## 构建（生成签名 release APK）

```bash
./scripts/build-android.sh
```

- 构建前会自动跑 `npx tsc --noEmit` 与 `npx expo prebuild -p android`（从 app.json 生成原生 `android/` 目录，不入库）；
- **JDK**：从 `scripts/.local.env` 解析（该文件被 gitignore，写入一行 `export JAVA_HOME='/path/to/jdk'`）；
- **签名**：release 使用 `~/.config/enen-life-journal/release-signing.properties` 指向的 keystore（见下方 🔒）；
- 产物：`android/app/build/outputs/apk/release/app-release.apk`。

## 安装到手机（两种方式）

1. USB + adb：`adb install -r android/app/build/outputs/apk/release/app-release.apk`
2. 把 APK 文件传到手机（数据线拷贝 / 网盘 / 隔空投送均可），在手机上点击安装（需允许「安装未知应用」）。

## 发布一个版本

```bash
./scripts/build-release.sh 1.0.0        # 构建并逐项校验，产出 dist/enen-journal-v1.0.0-release.apk
# 人工确认无误后：
./scripts/publish-release.sh 1.0.0 --yes
```

- `build-release.sh` 只改 `app.json`（`expo.version` 与 `expo.android.versionCode` 旧值 +1），原生工程由 prebuild 同步；脚本会校验包名、版本一致、无 INTERNET 权限、签名证书、build.gradle 与 app.json 的一致性，并打印 SHA-256；
- `publish-release.sh` 集中了全部不可逆操作（commit / tag / push / gh release create）：**不带 `--yes` 只打印操作清单并退出，不执行任何一步**；没有配置 origin 远端时会明确报错并给出配置方法。

## 数据与备份

- 所有数据仅保存在本机；**卸载 App 会丢失全部数据**；
- 备份：「我的 → 数据 → 导出」，生成 JSON（全量）或按类型拆分的 CSV zip；
- 恢复：导入 JSON，**按 id 合并**（相同 id 的记录更新、新 id 新增，不会整库覆盖，适合多设备/多次导入）。

## 数据来源

- 生长曲线参考线：WHO Child Growth Standards (2006)（世界卫生组织儿童生长标准）。

## 免责声明

本应用不是医疗器械，不提供医疗建议；生长曲线仅作参考，任何健康问题请咨询医生。

## 开发

- 测试：`npm test`（node:test，零额外依赖）；
- 类型检查：`npx tsc --noEmit`；
- 依赖健康：`npx expo-doctor` 与 `npm ls` 都要看（后者不应出现 invalid）；
- UI 冒烟：启动模拟器后运行 `scripts/smoke-android.sh [serial]`（默认 `emulator-5554`；模拟器每轮 `pm clear` 走首启流程，真机绝不 `pm clear`；`SMOKE_NIGHT=1` 强制系统深色跑一遍全深色路径）。

## 🔒 签名密钥

签名 keystore 与密码放在仓库外（`~/.config/enen-life-journal/`），**绝不入库**；请自行做离机备份——密钥丢失将无法再对同一应用签名升级。
