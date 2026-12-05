![恩恩日记产品介绍](./assets/readme-banner.jpg)

# 恩恩日记（Enen Life Journal）

给自家宝宝写的一个纯本地 Android 照护记录 App。

市面上的育儿记录工具大多要求注册账号、联网同步，而宝宝的作息和健康数据我只想留在自己手机里。这个 App 没有账号体系、没有广告，也不申请网络权限，打开就能记。

## 平时能做什么

- 日常记录：喂奶、睡眠计时、大小便、换尿布、辅食、喝水、体温、用药等，也可以在首页按习惯隐藏或新增自定义项目。
- 回看与查找：按天归档的时间轴，支持按关键词和日期范围搜索。
- 成长与计划：内置 WHO 2006 生长曲线（身高/体重/头围）、国家免疫规划疫苗表，以及倒数日和备忘录。
- 数据备份：支持导出完整 JSON 备份，或者按项目拆分的 CSV 表格；恢复 JSON 时按记录 id 合并，不会把已有记录整库冲掉。
- 外观设置：支持浅色 / 深色模式和 12 / 24 小时制。

## 隐私与数据

- APK 不声明 `android.permission.INTERNET`（构建脚本会自动用 `aapt2` 复验），应用本身不联网、不接入统计 SDK，也不会主动上传任何内容。
- 数据全部保存在本机 SQLite（`expo-sqlite`）中。需要留意的是，手机系统自带的云备份是否包含本应用数据，取决于手机自身的备份设置。
- 卸载 App 会清空本机数据，换手机或重装前请先在「我的 → 备份与恢复」里导出 JSON。

## 安装使用

可以直接在 [Releases](https://github.com/netkr/enen-life-journal/releases) 页面下载最新 APK（目前仅支持 64 位 Android 设备）：

1. 传到手机上点击安装（需允许「安装未知来源应用」），或连接电脑执行：
   ```bash
   adb install -r enen-journal-v1.1.0-release.apk
   ```
2. 升级新版本时直接覆盖安装即可，不要先卸载，否则会丢掉本地记录。

## 本地构建与开发

技术栈：Expo (SDK 57) + React Native + expo-router + expo-sqlite + TypeScript。

### 环境配置

- **JDK**：在 `scripts/.local.env`（已 gitignore）里写一行 `export JAVA_HOME='/path/to/jdk'`。
- **签名密钥**：release 签名配置放在仓库外的 `~/.config/enen-life-journal/release-signing.properties`，keystore 绝不入库。记得自行做好离机备份，丢了密钥就无法对已安装的 App 覆盖升级。

### 常用命令

```bash
# 运行单测与类型检查
npm test
npx tsc --noEmit

# 构建本地签名 release APK（会先跑 tsc 和 expo prebuild）
./scripts/build-android.sh

# 发布构建与校验（更新版本号、校验权限与签名、输出 SHA-256）
./scripts/build-release.sh 1.1.0

# 推送 tag 并创建 GitHub Release（不带 --yes 时只打印清单，不执行）
./scripts/publish-release.sh 1.1.0 --yes
```

其他开发检查：依赖健康可看 `npx expo-doctor` 与 `npm ls`；UI 冒烟测试可在启动模拟器后运行 `scripts/smoke-android.sh [serial]`（默认 `emulator-5554`，加 `SMOKE_NIGHT=1` 会跑深色路径；注意脚本会在模拟器上 `pm clear`，不要直接对存有真实数据的手机执行）。

## 参考来源与免责声明

- 生长曲线参考线取自 WHO Child Growth Standards (2006)（世界卫生组织儿童生长标准）。
- 本应用不是医疗器械，也不提供医疗建议。生长曲线和疫苗计划仅作日常参考，具体健康问题请咨询医生。
