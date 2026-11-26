# DESIGN.md — 设计规范（frontend-aesthetics 评审产出）

> 本文按 `frontend-aesthetics` 技能第 4 步输出（token 提案表 + 验收清单），内容与代码一致、可复核。
> 权威实现：`src/theme/tokens.ts`；对比度守卫：`tests/contrast.test.ts`；色彩角色守卫：`tests/themeRoles.test.ts`。
> 最后核对：2026-11-26（第十轮：备份与恢复页面向不熟悉手机的用户改版，见 §6.15；第九轮为易用性第一批，见 §6.14；第八轮为「备忘录」子项目，见 §6.13；第七轮为底栏「备忘」tab 与倒数日页，见 §6.12）。

## 1. 风格定位

**1 主风格：暖色极简**——低饱和暖粉橙（primary #C33F58 及 hero 渐变）+ 暖中性色阶（bg/surface/sunken/border 四级）+ 发丝边框（`StyleSheet.hairlineWidth`）。结构与层级靠留白与字号阶梯，不靠装饰。
**1 辅助风格：柔和马卡龙**——只体现在**配色、圆角、图标、空状态**：分组色是低饱和马卡龙 tint（`group.*.tint`）配同色相深色 glyph（`group.*.deep`），圆角统一 `radius.xl`（20）。**不**使用插画 / 贴纸 / 渐变按钮 / 阴影 / 霓虹 / 动效。
**1 辅助风格：Material 3 状态模型**——填充（primary）/ 描边（border / primary）/ 文字（primaryText / danger / onPrimary）三态分离，只影响组件状态表达，不改整体观感。

排除项及理由（门禁：医疗健康记录 + 高频录入）：

- **霓虹 / 高饱和**：医疗场景要求信息可信、扫读优先，高饱和色干扰状态辨识，且深色模式靠表面明度阶梯分层而非发光（硬规则 6）。
- **玻璃拟态（blur/translucent）**：高频录入页每帧模糊开销大、低端机掉帧，且半透明层破坏对比度可计算性（守卫按不透明色复算）。
- **实验排印（超大标题 / 混排字重）**：记录表单与疫苗表是信息密集页，排印实验牺牲扫读效率，与「装饰 ≤3 类」冲突。

## 2. 色彩角色表

权威实现 `src/theme/tokens.ts`（light/dark 同 key 异值），守卫 `tests/contrast.test.ts`（118 对配对）。

| token | light | dark | 角色 | 使用限制 | 对比度阈值 | 实测（浅/深） |
|---|---|---|---|---|---|---|
| `bg` | #FFF8F5 | #171314 | 页面底色 | 不做大面积纯黑/纯白 | — | — |
| `surface` | #FFFFFF | #221D1E | 卡片 / 输入框底 | 长篇正文不用纯白（浅色 surface 即近白，深色为阶梯面） | — | — |
| `sunken` | #FBEEEA | #1C1718 | 凹陷区 / 次级底 | 只作底，不做文字色 | — | — |
| `border` | #EBD9D4 | #3A3033 | 发丝边框 | 1px 发丝线，低对比 | 装饰线，不承载信息，不设对比度门槛 | — |
| `textPrimary` | #3B2F2F | #F2E9E7 | 正文 / 行标题 | 正文一律用它 | ≥4.5 | on bg 12.24 / 15.43；on surface 12.85 / 13.93 |
| `textSecondary` | #6B5A58 | #B8AAA7 | 次级说明 | 辅助信息 | ≥4.5 | on bg 6.19 / 8.20；on surface 6.50 / 7.40 |
| `textMuted` | #7A6966 | #9C8E8B | 弱化注脚 | 仅 ≥12px 注脚 | ≥4.5 | on bg 4.95 / 5.84；on surface 5.20 / 5.27 |
| `primary` | #C33F58 | #C33F58 | **填充 / 图形**：按钮底、选中描边、图表 P50 线 | ⚠️ 只按图形守卫（对 sunken 不足 4.5）；`color:` 一律禁用（themeRoles 守卫） | ≥3.0（图形） | onPrimary 白字 5.03 / 5.03 |
| `primaryText` | #B0364C | #E8899B | **可读强调文字**：链接、返回键、选中胶囊文字、计时数字 | 品牌色相的「文字版」；文字一律用它，不用 primary | ≥4.5 | bg 5.75 / 7.44；surface 6.04 / 6.72；sunken 5.32 / 7.16 |
| `danger` | #B3261E | #D07874 | **危险语义**：错误文案、删除、逾期徽标 | 语义色一对一，不复用品牌色 | ≥4.5 | bg 6.22 / 5.81；surface 6.54 / 5.24；sunken 5.76 / 5.59 |
| `onPrimary` | #FFFFFF | #FFFFFF | primary 填充上的文字 | 只压在 primary 填充上 | ≥4.5 | 5.03 / 5.03 |
| `group.*` | — | — | 7 个记录分组 tint（卡片底 / 图标圆底）+ deep（图标 / 强调文字） | deep 只压在自家 tint 与第二底色上；通用文字（textPrimary / primaryText）也压在 tint 上 | deep ≥4.5；textPrimary / primaryText 压 tint ≥4.5 | 见 contrast.test.ts 逐对 |
| `hero.*` | — | — | 首页头区渐变两端 + 两级文字 | 文字压渐变两端与中点 | ≥4.5 | 见 contrast.test.ts 逐对 |
| `chart.*` | — | — | 生长曲线 5 参考线 / 测量点 / 越界点 | lines 兼作线尾 P* 标签文字，故按 4.5；point 是焦点也按 4.5 | ≥4.5 | 见 contrast.test.ts 逐对 |

> 注：textPrimary/textSecondary/textMuted 与 onPrimary 的实测值摘自 tests/contrast.test.ts 的公式（同 WCAG 2.x 复算），
> group/hero/chart 逐对数值由守卫全量断言，此处不逐项抄数（避免两处数字漂移）。
>
> `border` 行的修正（2026-11-22）：原文写「≥3.0（图形）」，实测仅约 1.3——它是**装饰发丝线**，
> 不承载信息（卡片边界由底色差与留白共同表达），因此不设对比度门槛；门槛只对承载语义的图形 / 文字生效。

**三种角色不可混用**：`primary` = 填充/图形；`primaryText` = 文字；`danger` = 危险语义。
根因记录：contrast.test.ts 原本只按「图形 3.0」守卫 primary，而全站 32 处把它当小字用（记录按钮 4.39 浅/3.53 深、逾期徽标 3.24 深、返回键 3.69 深，均 <4.5），2026-11-20 按「语义替换」修复：链接→primaryText，错误/删除/逾期→danger，填充与描边、GrowthChart stroke 不动。

## 3. 字号阶梯（fontSize token）

| token | px | 使用场景 |
|---|---|---|
| `xs` | 12 | 注脚 / 免责 / 来源行（辅助信息下限） |
| `sm` | 13 | 副行（参考日期）、徽标、按钮文字 |
| `md` | 14 | 次级正文（提示卡、表单标签） |
| `lg` | 16 | **正文基准**：行主信息（疫苗行标题）、返回键、选中胶囊 |
| `xl` | 18 | 页面标题 |
| `xxl` | 20 | 强调数字 / 区块标题 |
| `title` | 24 | 大标题（预留） |
| `display` | 32 | 大数字展示（预留） |
| `hero` | 40 | 首页头区昵称 |

- **正文 16**，辅助信息 ≥12；疫苗页行主信息已从 14 → 16（semibold 不变），形成 16/13/12 阶梯。
- 每个字号必须来自本阶梯，不写一次性魔数（`lineHeight` 的 +5/+6 为行高派生，非新字号）。

## 4. 间距 / 圆角 / 热区

- 间距阶梯 `spacing`：xs 4 / sm 8 / md 12 / lg 16 / xl 20 / xxl 24 / xxxl 32。
- 圆角阶梯 `radius`：sm 8 / md 12 / lg 16 / xl 20 / pill 999。首页卡片 / 概览卡 / 入口块统一用 `xl`（20）。
- **触控热区：最小 44×44；Android 推荐 48×48。**
  - 疫苗页「记录」按钮：实测曾为 38×21dp，现为 `minWidth: 64` + `minHeight: 48` 的幽灵按钮（surface 底 + 发丝描边 + textPrimary 文字），≥48dp。
  - **返回键用 hitSlop 补偿**（9 处）：`hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}`——字高约 19–21dp，上下各扩 14 → 有效触控高度 ≥47dp（≥44）。**hitSlop 是触控扩展，不是视觉尺寸**：不改 `minHeight`，头部高度不变，既有冒烟坐标不受影响。
  - 首页卡片按钮（`+` / 开始计时）：视觉 40dp + `hitSlop={4}` → 有效 48dp；两按钮视觉间距 12dp（圆心距 52dp > 48dp），触控区不重叠。
  - 首页入口行（2026-11-26 P2 前移到今日概览下方）：一排 5 项，每项 `minHeight: 56`、`flex:1`（360dp 屏约 60dp 宽），点击区 ≥48dp。
- 触控目标与视觉尺寸的关系：热区不足时优先扩 hitSlop（不改布局），仍不足才改视觉尺寸。

## 5. 动效

- **现状如实**：无自定义动画，沿用系统转场（RN 原生导航 + Android 系统过渡）。
- 未实现 `prefers-reduced-motion` / 系统「减弱动态效果」降级 → **已知限制**：当前没有自定义动效可关，风险为零；将来引入任何自定义动画时必须同步实现 reduces-motion 降级并登记进本文件。
- 交互反馈 ≤200ms 的要求：现有反馈（按压态、计时条秒级刷新）不涉及自定义动效时长。

## 6. 反模式核对结论（frontend-aesthetics 第 3 步清单，逐类 A–F）

| 类 | 结论 | 依据 |
|---|---|---|
| A. 高饱和 / 霓虹 | **无** | 全部色值见 §2，primary 饱和度低且按图形守卫 |
| B. 渐变文字 / 发光 | **无** | 渐变仅 hero 头区背景（LinearGradient），文字用 hero.text* 纯色 |
| C. 玻璃拟态 / blur | **无** | 全仓无 blur / translucent 组件（grep 可核） |
| D. 卡片套卡片 | **无** | 卡片仅一层（surface + hairline 边框），凹陷区用 sunken 而非嵌套卡片 |
| E. 装饰效果 >3 类 | **≤3 类** | 全站装饰仅：发丝边框、hero 渐变、按压态变底色，共 3 类（分组色 tint 属于配色，不是新增装饰；无阴影 / 无贴纸 / 无插画） |
| F. 字重 / 中性色 / 语义色 | **字重 3 种**（fontWeight regular/semibold/bold）；**中性色 4 级**（bg/surface/sunken/border）；**语义色一对一**（danger 独立色相，不复用品牌色） | tokens.ts |

## 6.1 首页结构（2026-11-22 改版，对应 `app/(tabs)/index.tsx`）

自上而下（PRD §4.3 已同步）：

1. **头区**：hero 渐变（`hero.*`）+ 头像圆 56dp + 昵称 + 精确年龄；整块可点击进档案页。
2. ~~**备份提醒条**（`home-backup-reminder`，2026-11-25 新增）~~ —— **2026-11-26 取消（用户真机反馈）**：
   首页头区下方不再渲染任何备份提醒条，`src/logic/backupReminder.ts` 已删除；导出入口仍在
   「我的 → 备份与恢复」。
3. **进行中计时条**：仅有进行中记录时出现（`OngoingBar`，每秒刷新）。
4. **今日概览卡**（`TodayOverview`，testID `home-overview`）：三等分，每栏 = 分类色小圆图标 + 大号数字 + 小标签。
   - 奶量（`overview-milk`）= 今天 `formula` + `breastmilk_bottle` 的 ml 合计（不含 water / pump / 亲喂）；
   - 睡眠（`overview-sleep`）= 今天 `sleep` 时长合计，按本地自然日裁剪，进行中算到当前时刻，格式「X小时Y分」；
   - 换尿布（`overview-diaper`）= 今天 `diaper` 条数。
   - 计算在 `src/logic/overview.ts`（纯函数 + `tests/overview.test.ts`），数据经 store.refresh() 同一路径刷新。
5. **入口行（2026-11-26 P2（用户选择）前移）**：今日概览正下方一排 5 个图标按钮
   （搜索 / 更多项目 / 生长曲线 / 疫苗计划 / 历史记录），图标在上、文字在下、
   单行不换行；`flex:1` 平分宽度、`minHeight: 56`（点击区 ≥48dp），12px semibold
   文字、图标 `primaryText`、文字 `textPrimary`、surface 底 + 发丝边框 + `radius.md`。
   宽屏文案「更多项目」（无障碍标签保留完整「更多记录项目」）。testID 不变
   `search-entry` / `home-all-activities-link` / `home-growth-link` /
   `home-vaccines-link` / `home-timeline-link`；**底部原来的 2 列网格已删除**。
6. **活动卡片流**：按 `group_key` 分组（组顺序 = 组内最小 `sort_order`，见 `src/logic/groups.ts`），每组上方 13px textSecondary 小标题（喂养 / 睡眠 / 排便 / 补充剂 / 护理 / 健康 / 生长）。卡片 = 分组色圆底图标（44dp / 图标 24px）+ 活动名称（16px semibold）+ 上次距今 + 今天 · 最近24小时；没有记录时副行为「还没有记录，点 + 开始」（textMuted），图标圆底降透明度，**且第三行「今天 / 最近24小时」整行不渲染**（2026-11-24：那行只会是「今天 0 次 · 最近24小时 0 次」，与副行重复；判定抽成纯函数 `showStatsRow`，`tests/format.test.ts` 含负例）。

## 6.2 生长曲线页结构（2026-11-22 第二轮，对应 `app/growth.tsx`）

自上而下：

1. **指标胶囊**（`curve-tab-weight` / `curve-tab-height` / `curve-tab-head`，不变）。
2. **记录按钮**（2026-11-25 新增，`growth-add-height` / `growth-add-weight` / `growth-add-head`）：
   图表卡上方一排三个等宽按钮「记身高 / 记体重 / 记头围」，最小高 48dp（§6.14）；点击直达
   对应录入表单。对应项目被软删时置灰（`sunken` 底 + `textMuted` 文字）并禁用，下方一行
   13px `textSecondary` 提示 `growth-add-deleted-hint`。
3. **图表卡**（`GrowthChart`，`growth-chart`，不变：5 条参考线 + 测量点，冒烟按像素统计校验）。
4. **测量点数行**（`growth-point-count`，文案格式 `^[0-9]+ 个测量点$` 不许改，冒烟正则匹配）。
5. **最新一次测量卡**（`growth-latest`，本轮新增）：主行「9.5 kg · 约 P12」（数值 + 单位 + 约 P 几），
   副行「2026-11-20 · 18.9 月龄」，末行小字「仅供参考，不作诊断」。
   百分位为 null（WHO 月龄越界等）时不显示百分位、也不出现「约」字。
6. **测量历史**（`growth-history`，本轮新增）：只列当前指标，日期倒序；每行 `growth-history-row-${recordId}`，
   点行与点图上测量点同效（复用同一个 `selectedId`）；超过 10 条只显示前 10 条 + 「查看全部」跳时间轴。
7. **来源行**（`参考线数据来源：WHO Child Growth Standards (2006)`，不变）。

**空态**（`growth-empty`，图表上叠加）：2026-11-25 文案改为引导点上面的按钮——
「还没有测量记录。点上面的按钮记一次身高或体重，这里就会画出宝宝的曲线。」

**百分位措辞约定（本轮新增，全局适用）**：

- 页面上的百分位一律写「约 P12」——带「约」字，表示按 WHO LMS 模型估算，不是诊断结论；
- 取整：四舍五入到整数；舍入后 `<1` 显示「<P1」、`>99` 显示「>P99」——P0 / P100 统计上不可达，
  直接显示会被误读成「垫底 / 最高」这类极端读数；
- 只要页面出现百分位，就配一行小字「仅供参考，不作诊断」；不得出现「正常 / 异常 / 偏瘦 / 超重」这类结论词；
- 实现：`src/logic/growthSummary.ts`（`percentileLabel` / `headlineText` / `sublineText`），守卫 `tests/growthSummary.test.ts`。

## 6.3 疫苗计划页结构（2026-11-22 第二轮，对应 `app/vaccines.tsx`）

1. **顶部汇总卡**（`vaccines-summary-card`）：三格大数字 + 小标签——已接种（`group.care.deep`）、
   逾期（`danger`）、未到期（`textSecondary`）；下方细进度条（`vaccines-progress`，底 `sunken`、
   填充 `group.care.deep`、高 6、圆角 pill）= 已接种占总剂次的比例。
   原汇总文案「已接种 N · 逾期 N · 未到期 N」保留为卡片底部辅助行（`vaccines-summary`，小字 `textMuted`）。
2. **按月龄分组**：组标题 13px `textSecondary`（`vaccines-group-${ageMonths}`）。标题规则
   `src/logic/vaccineSchedule.ts` 的 `ageGroupLabel`：0 →「出生」；1–23 →「N 月龄」；
   ≥24 整岁 →「N 周岁」（24→2 周岁、72→6 周岁、HPV 156→13 周岁）；≥24 非整岁 →「N岁M个月」（162→13岁6个月）。
3. **剂次行**（`vaccine-row-*`，圆角 `radius.xl`）：左侧 44dp 圆底 + 24px needle 图标，颜色按状态区分
   （已接种 care tint/deep；逾期 `sunken` 底 + `textSecondary` 图标（中性色，2026-11-24 改，
   见下）；未到期 `sunken` 底 + `textMuted` 图标）；
   右侧状态徽标 + 「记录」幽灵按钮（48dp，不变）。
   - **2026-11-24 修「整页一片红」**：逾期行原本用 `group.health`（樱粉 tint + 红系 deep），
     20 剂全逾期时整页偏红、宝妈看着紧张。逾期行左侧图标改为中性色
     （`sunken` 底 + `textSecondary` 图标，与「未到期」同一套中性 token，只靠明度差区分），
     **只有右侧「逾期 N 天」文字保持 `danger`**；顶部汇总三格的逾期数字仍是 `danger`。
     没有新增色值：`textSecondary` 压 `sunken` 两套主题均 ≥ 4.5（`tests/contrast.test.ts`
     另加一条 ≥3.0 图形门槛的专项断言）。
4. 免责声明（`vaccines-disclaimer`）、来源行（`vaccines-source`）、文案、排序逻辑全部不变。

## 6.4 更多记录项目页结构（2026-11-22 第二轮；2026-11-25 由「全部活动」改名，对应 `app/all-activities.tsx`）

1. 按 `group_key` 分组（复用 `src/logic/groups.ts` 的 `groupHomeTypes`：组名映射 + 组顺序 = 组内最小 `sort_order`），
   每组上方 13px `textSecondary` 小标题。
2. 组内 **2 列网格方块**（每块宽 48%、最小高度 88dp、圆角 `radius.xl`、surface 底 + 发丝边框）：
   44dp 分类色圆底图标 + 活动名称（16px semibold）+ 单位小字（有单位时）。
3. 整块都是点击热区（`activity-row-${id}` 挂在 Pressable 上），点任意位置进对应录入弹窗。

## 6.5 录入表单的时间选择与数量快捷值（2026-11-23；2026-11-26 加数量快捷值，对应 `app/record/[typeId].tsx` + `src/components/DateTimeWheelSheet.tsx`）

**动机（用户真机反馈）**：旧实现点「今天 21:54」会先弹系统日期、再弹系统时钟（两步、
配色是系统青绿，与 App 不搭），旁边还并排 -5 / -10 / -15 分钟快捷按钮，结束时间靠
`HH:MM` 手输框——三套交互并存。用户原话：「添加时间的设计太不科学，应该是内置的
日期 / 时间选择器，日期格式太严格」。改为**一次点开、底部滚轮面板**。

1. **时间框（所有 metric_kind 都有）**：标签 `duration` 为「开始时间」、其余为「时间」。
   一个**整行可点**的时间框（`field-start`，surface 底 + 发丝边框 + 圆角 `radius.md`，
   最小高度 44dp），显示「今天 22:30」/「昨天 09:05」/「3月1日 07:00」（跨年带年份），
   钟点跟随设置里的 12 / 24 小时制（复用 `formatClock`）。点开底部滚轮面板。
   **已删除**：`time-minus-*` 快捷按钮（需求变更：用户要求去掉）。
2. **结束时间（仅 duration）**：同一个整行可点的时间框（`field-end`）。
   未设置时显示「进行中（点此设置结束时间）」（`textMuted`）；已设置时显示
   「今天 06:10」或「次日 06:10」（跨零点措辞复用 `formatEndLabel`），右侧小「清除」
   按钮（`field-end-clear`，44dp 高，`textSecondary`）回到进行中。
   **已删除**：`HH:MM` 文本输入、`field-end-pick`「选择时间」按钮、`parseEndText` 文本
   兜底分支（需求变更：用户要求去掉手输）。
3. **底部滚轮面板**（`DateTimeWheelSheet`，`wheel-sheet`）：
   - 半透明遮罩（`rgba(0,0,0,0.45)`，两套主题共用）+ surface 底面板、顶部圆角 `radius.xl`；
   - 顶部一行：左「取消」（`wheel-cancel`）、中标题（`wheel-title`：「开始时间」/
     「结束时间」/「时间」）、右「确定」（`wheel-confirm`，**`primaryText`** 文字，
     禁止 `color: tokens.primary`）；下方一行预览选中时刻（`wheel-preview`）；
   - 三列滚轮：**日期**（`wheel-col-day`：今天 / 昨天 / 11月21日 周五，跨年带年份，
     范围 = 宝宝生日当天（无生日则往前 2 年）到今天）、**时**（`wheel-col-hour`，00–23）、
     **分**（`wheel-col-minute`，00–59 逐分钟）；行高 48dp、可见 5 行，选中行居中
     （sunken 底条 + 上下两条发丝线），`snapToInterval` 松手吸附整行；
   - 开始时间 / 瞬时记录：选中时刻晚于现在时「确定」禁用（`textMuted`）并显示提示行
     （`wheel-hint`，`danger` 色），口径与 `recordTime.ts` 的 `FUTURE_TOLERANCE_MS`
     完全一致；**结束时间不判未来**（半夜补记「22:30 → 次日 06:10」是正常用法）；
   - 系统返回键 / 点遮罩 = 取消（`onRequestClose` / `wheel-overlay`）。
   - 结束时间面板默认定位「现在」，但不早于「开始时间 + 1 分钟」（新增时即现在）；
     确认后走 `resolveEndMs` 归一（同日本地日且不晚于开始 → 顺延一天）。
   - 索引 ↔ 时间戳、日期列表、下界、未来判定全部是纯函数
     （`src/logic/wheelPicker.ts`，单测 `tests/wheelPicker.test.ts`，含月末 / 跨年 /
     生日下界 / 未来时刻 / 闰日收敛 / 超长跨度截断负例）。
4. 校验失败在表单尾部以 `record-error`（`danger` 色）呈现，不写库、不关闭弹窗；
   校验仍全部走 `src/logic/recordTime.ts`，不另写一套。
5. 本页与面板只用既有 token（surface / sunken / border / textPrimary / textSecondary /
   textMuted / primaryText / danger），没有引入新色值，对比度守卫对数不变。
6. **外壳与滚轮列已抽出**（2026-11-24，`src/components/WheelSheet.tsx` 的
   `WheelSheetShell` + `WheelCol`）：宝宝档案的出生日期面板（§6.10）与本面板是同一份
   实现，testID（`wheel-sheet` / `wheel-overlay` / `wheel-cancel` / `wheel-title` /
   `wheel-confirm` / `wheel-preview` / `wheel-hint`）与本页行为均未变化。

**数量快捷值（2026-11-26 P2（用户选择），数量框下方）**：`volume` 且单位为
ml 的内置奶量项目显示一排快捷按钮（`amount-preset-N`，文案「N ml」）：
配方奶 / 母乳瓶喂 / 挤奶 60 / 90 / 120 / 150 / 180，喝水 30 / 60 / 90 / 120。
按钮 `flexGrow:1`、`minHeight:48`（点击区 ≥48dp）、`radius.md` + 发丝边框；
未选中 = surface 底 + textPrimary 文字，当前值等于该档 = `primary` 填充 +
`onPrimary` 文字（primary 只作填充，不作小字色）。点一下把数值填进 `field-amount`，
之后仍可手改；新增与编辑都显示。其他类型（含用户自定义 `volume` 类型）
不显示。规则唯一权威 `src/logic/amountPresets.ts`（单测含负例）。

## 6.6 首页显示哪些项目页（2026-11-23；2026-11-25 由「项目管理」改名，对应 `app/activity-types.tsx`）

1. **顶部**：返回（`activity-types-back`，hitSlop 补偿）+ 标题「首页显示哪些项目」（`activity-types-title`）。
2. **新增卡**（`activity-type-add`，surface 底 + 发丝边框 + `radius.xl`）：名称输入
   （`type-add-name`，44dp 高）、记录方式胶囊（次数 / 时长 / 数值 / 文字，`type-add-kind-*`）、
   单位输入（仅数值方式，`type-add-unit`）、分组胶囊（`type-add-group-*`，7 个内置分组，
   名称来自 `src/logic/groups.ts`）、图标网格（`type-add-icon-*`，12 个预设图标，
   选中态用当前分组色的 tint 底 + deep 描边）、提交按钮（`type-add-submit`，primary 填充）。
   **颜色跟随分组**（`groupColor` 的 tint / deep），不提供自选颜色——对比度守卫继续成立。
3. **分组列表**：按 `group_key` 分组，组顺序 = 组内最小 `sort_order`（与首页一致）；
   组标题 13px `textSecondary`。每行（`type-row-${id}`，圆角 `radius.xl`、surface 底 +
   发丝边框、最小高 56dp）= 40dp 分组色圆底图标 + 名称（16px semibold）+ 「首页显示」开关
   （`type-toggle-home-${id}`，轨道色 sunken / primary）+ 删除（`type-delete-${id}`，
   `danger` 文字，44dp 热区）。
4. **已删除区**：底部折叠按钮（`type-deleted-toggle`，文案「已删除的项目（N）」），
   展开后（`type-deleted-list`）每行带「恢复」（`type-restore-${id}`，`primaryText` 文字）。
5. **删除确认**用自绘 `ConfirmDialog`（§6.8：Android 系统 Alert 无法给按钮上色），
   文案说明「历史记录会保留，可在时间轴查看」。
6. 对比度：本页只使用既有 token（surface / border / textPrimary / textSecondary /
   textMuted / primaryText / danger / primary 填充 / group.*），没有引入新色值，
   现有 118 对守卫不变。

## 6.7 单项目记录列表与历史编辑入口（2026-11-23，对应 `app/records/[typeId].tsx`）

1. **单项目记录列表**（`type-records-screen`）：标题「{项目名}记录」（`type-records-title`），
   返回键 `type-records-back`（hitSlop 补偿）。记录按本地自然日分组、日期倒序，
   每天一个小标题（`type-day-{YYYY-MM-DD}`：今天 / 昨天 / M月D日 周X）。
   每行（`type-rec-{id}`，surface 底 + 发丝边框 + `radius.lg`，最小高 52dp）=
   `HH:mm`（tabular-nums）+ 关键值（复用 `format.ts` 的 `lastValueText`），
   结束时间与备注为 12px `textSecondary` 小字（口径见下方第 6 条：瞬时记录不显示结束）。点一行进编辑表单，
   长按弹自绘确认弹窗（§6.8）「删除这条记录？」→ 软删 + 撤销条（`undo-bar` / `undo-button`，
   与时间轴共用 `src/components/UndoBar.tsx`，逻辑在 store）。首屏 200 条
   （`TYPE_RECORDS_PAGE_SIZE`），底部「加载更多」按 offset 追加；空状态「还没有记录」。
   **操作提示行（2026-11-26 P2（用户选择））**：列表非空时，标题栏下方常驻一行
   12px `textSecondary` 小字「点一下修改，长按可以删除」（`list-hint-records`）；
   空列表不显示。文案常量在 `src/logic/listHint.ts`，三个列表页共用。
2. **入口**：首页卡片主体（`card-{id}-open`）→ 列表；更多记录项目页（当时叫「全部活动」）方块右上角 44dp
   图标按钮（`activity-list-{id}`）→ 列表（点方块本身仍是新增记录）；生长曲线
   历史行右侧「编辑」（`growth-history-edit-{recordId}`）→ 编辑表单；时间轴日卡
   收起时一行 `textMuted` 提示（`day-hint-{date}`）「点开查看明细，可修改或删除」。
3. **保存后提示条**（`saved-bar`）：新增记录保存成功回到首页后出现在底部导航栏上方，
   「修改」（`saved-edit`）/「撤销」（`saved-undo`），5 秒自动消失；外层与条内都是
   `pointerEvents="box-none"`，只有两个按钮接收触摸，不拦截下层点击。
4. 编辑表单标题「编辑{项目名} · M月D日 HH:mm」；「删除这条记录」前加自绘确认弹窗（§6.8）。
5. 本页只用既有 token（surface / border / textPrimary / textSecondary / textMuted /
   primaryText / danger / primary 填充 / group.*），对比度守卫 118 对不变。
6. **行次要行文案（2026-11-23 修）**：纯函数 `recordSubLineText`
   （`src/logic/typeRecords.ts`，单测 `tests/typeRecords.test.ts`）——
   只有 `metric_kind === 'duration'` 且 `ended_at !== null && ended_at !== started_at`
   才显示结束时间（跨本地零点写「次日 HH:MM」，与录入表单结束时间框同措辞）；
   进行中（`ended_at === null`）写「进行中」；备注去首尾空格后非空才拼在末尾。
   **瞬时记录**（配方奶 / 换尿布等，保存时 `ended_at === started_at`）不再出现
   「结束 14:11」这类与主行 HH:mm 重复的噪音。

## 6.8 删除确认弹窗（2026-11-23，对应 `src/components/ConfirmDialog.tsx`）

**动机**：Android 系统 `Alert` 的按钮无法上色（`style: 'destructive'` 只对 iOS 生效），
「删除」与「取消」同为系统默认色，危险操作没有视觉区分。改用 RN 自带 `Modal` 自绘
（**不新增依赖、不引入 UI 组件库**）。

1. **结构**：半透明遮罩（`rgba(0,0,0,0.45)`，两套主题共用，不承载文字故不设对比度门槛）
   + surface 底卡片（`radius.xl`、发丝边框、`maxWidth: 340`）+ 标题 18px bold `textPrimary`
   + 说明 14px `textSecondary`（空串时不渲染）+ 两个等宽按钮。
2. **按钮**：
   - 「取消」= 幽灵按钮：透明底 + 发丝 `border` 描边 + `textPrimary` 文字；
   - 确认按钮默认 `variant='danger'`：`danger` 文字 + `danger` 发丝描边（幽灵危险按钮）。
     **不用** `tokens.primary`：primary 是填充 / 图形色，文字语义一律 `danger`
     （`tests/themeRoles.test.ts` 守卫）。
   - 2026-11-26 新增可选 `variant`（`'danger' | 'primary'`，默认 `'danger'`，配色集中在
     `src/theme/confirmVariant.ts`，单测 `tests/confirmVariant.test.ts`）：`'primary'`
     用于**非危险**确认（恢复备份）——主色填充按钮（`primary` 底 + `onPrimary` 文字，
     与页面「立即备份」主按钮同款），不用红色。不传 variant 时外观与改版前完全一致。
   - 两者 `minHeight: 48`（Android 推荐热区）、`radius.xl`、`fontSize.lg` semibold。
3. **交互**：系统返回键 = 取消（`onRequestClose`）；`visible=false` 时不渲染节点、不拦截触摸。
4. **适用范围**：记录编辑页 `record-delete`、单项目列表长按删除、首页显示哪些项目页（原「项目管理」）删除项目，
   以及备份与恢复页的恢复二次确认（`variant='primary'`，§6.15）。**非确认类** Alert
   （如「已有进行中记录」）不动——它们没有「取消 / 确认」两个动作。
5. **冒烟兼容**：`scripts/smoke-android.sh` 按 `text="删除这条记录？"` / `text="删除"` /
   `text="取消"` 定位，标题与按钮文案必须保持原文；按钮另有 testID
   `confirm-ok` / `confirm-cancel`，卡片 `confirm-dialog`。

## 6.9 首页状态栏遮挡条（2026-11-23，对应 `app/(tabs)/index.tsx`）

**问题**：首页头区渐变 edge-to-edge 顶到屏幕顶端；下滑后分组小标题会滑进状态栏条，
压在系统时间上（浅色底上尤其明显）。

**修法**：`onLayout` 量出头区实际高度（不写死 padding 之和），`onScroll` 记
`contentOffset.y > heroHeight` 的布尔状态（只在跨阈值时 `setState`，**不做动画**）。
超过后渲染一条**贴顶悬浮（`position: 'absolute'`, `top: 0`）、高度 = `insets.top`、背景 `tokens.bg`、
`pointerEvents="none"`** 的遮挡条（testID `statusbar-cover`）。未滚动时不渲染，
头区观感不变；**不改头区布局高度**（冒烟 `hero_at_top` 依赖 `home-hero` bounds）。

**其他页面已核查（2026-11-23）**：records 列表 / timeline / vaccines / growth /
all-activities / activity-types / search / data / settings / about / mine / profile 的
顶栏都在 `ScrollView` **之外**，且容器带 `paddingTop: insets.top + spacing.md`
（mine / profile 无 ScrollView），滚动内容不会进入状态栏条 —— 无同类问题，未改。

## 6.10 宝宝档案的出生日期改为滚轮（2026-11-24，对应 `app/profile.tsx` + `src/components/DateWheelSheet.tsx`）

**动机（用户反馈）**：出生日期原本是 `YYYY-MM-DD` 手填的 `TextInput`，格式太严格；
录入表单的时间已经是底部滚轮，档案页应该一致，不要手填。

1. **字段**：整行可点的框（`profile-birthday`，surface 底 + 发丝边框 + `radius.md`，
   `minHeight: 44`）。已设置显示「2024年6月25日」，未设置显示「点此选择出生日期」
   （`textMuted`）。点击弹出底部面板，不再有 `TextInput`。
2. **面板**（`DateWheelSheet`，复用 §6.5 的 `WheelSheetShell` + `WheelCol`，
   **没有第二套滚轮实现**）：标题「出生日期」；三列
   **年**（`wheel-year`，今年往前 10 年 → 今年）/ **月**（`wheel-month`，1–12）/
   **日**（`wheel-day`，随年月变化）；预览行显示选中的「2024年6月25日」。
   每行也有 testID（`wheel-year-2025` / `wheel-month-6` / `wheel-day-25`）供冒烟定位。
3. **规则**（纯函数 `src/logic/birthdayWheel.ts`，单测 `tests/birthdayWheel.test.ts`
   每条都配负例）：
   - 年份范围 = 今年往前 10 年到今年（11 个选项，升序，末项是今年）；
   - 日列随年月变化：2 月按闰年 28 / 29 天（百年不闰、四百年再闰），小月 30 天；
     换月 / 换年后原来选的日超出新月份天数 → 收敛到月末（3 月 31 日切到 2 月 = 28/29 日）；
   - 默认定位：已有生日 → 定位到生日；没有（或脏数据）→ 定位到今天；
   - 不能选未来：选中日期的**本地日零点**晚于现在 + 1 分钟 → 禁用「确定」并显示提示
     （`wheel-hint`，`danger`），复用 `wheelPicker.ts` 的 `isFutureWheelPick`，与记录表单同口径；
   - 确认后由 `composeBirthday` 输出 `YYYY-MM-DD`——**存储格式、数据层、备份契约不变**。
4. **兜底校验**：`validateBirthday` 保留（复用 `age.ts` 的 `diffCalendar`：格式、真实日历日、
   不晚于今天），保存前仍会拦下导出的旧备份里手填的脏数据。
5. **冒烟兼容**：`scripts/smoke-android.sh` 的首次引导改成「点开面板 → 按 wheel-preview
   逐列拨到目标日期 → 确定 → 断言字段显示该日期」，目标日期仍是原来那个 `YYYY-MM-DD`，
   后续 `hero-name` / `hero-age` 断言一条未改。

## 6.11 首页宝宝头像（2026-11-24，对应 `src/components/BabyAvatar.tsx` + `src/components/babyAvatarShapes.ts`）

**动机（用户原话）**：头区用 `MaterialCommunityIcons baby-face-outline` 放在灰圆底里，
「实在太丑」。改为自绘的扁平小头像，男宝 / 女宝 / 未设置三种形象。

1. **实现**：`react-native-svg`（已是依赖，**未新增依赖**）手写纯几何，viewBox
   `0 0 100 100`，由 `BabyAvatar` 渲染 `gender` + `size`（首页 56dp、档案页性别按钮 32dp）。
2. **三种形象共用同一张脸**：暖杏色脸 `#FFE1D2`、两个深棕小圆眼 `#4A342C`、
   两个半透明粉色椭圆腮红、一条小弧线微笑。只靠发型 / 配饰 / 圆底色区分：
   - 男宝：头顶一撮翘起的深棕小卷毛，圆底浅蓝紫 `#DCE4FB`；
   - 女宝：头顶两个小揪揪 + 品牌树莓红（`#C33F58`）蝴蝶结，圆底柔粉 `#F7BFCB`；
   - 未设置：一小撮胎毛（小发旋），圆底蜜桃 `#FFD3B0`。
3. **深色模式**：单独一套圆底（更暗的 tint：`#333C63` / `#5A3240` / `#5A4331`），
   脸与头发两套相同——脸在深色头区渐变上依然清楚。
4. **色值归属**：头像颜色是**插画用色、不承载文字**，因此不进 `ThemeTokens`，
   `tokens.ts` 与 `tests/contrast.test.ts` 的对比度配对数都不变。全部颜色常量集中在
   `src/components/babyAvatarShapes.ts`（与几何同一份数据，组件与 256px PNG 预览都从
   这里导出，不会出现两份几何）。禁止渐变 / 阴影 / 高光 / 粗描边。
5. **首页头区**：头像换成 `BabyAvatar`（`hero-avatar`，`accessibilityLabel` 为
   「男宝头像」/「女宝头像」/「宝宝头像」），**尺寸仍是 56dp、头区布局高度不变**
   （冒烟 `hero_at_top` 依赖 `home-hero` 的 bounds）；`home-hero` / `hero-name` /
   `hero-age` 不变。档案页性别按钮旁也显示 32dp 对应头像。
6. **预览**：用 macOS `sips` 把同一份几何离线渲染成 `smoke-out/avatar-preview-{boy,girl,none}.png`
   （256px，不入库），并在 56px 下自检可辨识。

## 6.12 备忘 / 倒数日（2026-11-24，对应 `app/(tabs)/memo.tsx`、`app/countdown/*`）

**底栏**：3 个 tab（首页 / 备忘 / 我的），图标 `home-variant*` / `notebook-heart*` /
`account*`（MaterialCommunityIcons，均在包内 glyphmap 里确认存在）。选中色
`primary`、未选中 `textMuted`，底条 `surface` + 顶部发丝线（既有 `tabBarStyle` 不变）。

**备忘页**：标题 20px bold `textPrimary`；子项目行 = surface 底 + 发丝边框 +
`radius.xl`，44dp `group.supplement.tint` 圆底 + 24px `group.supplement.deep` 图标 +
名称 16px semibold + 一行 13px 摘要（有数据 `textSecondary`、空态 `textMuted`），
右侧 `chevron-right` 用 `textMuted`。没有数据时下方补一行 13px `textMuted` 空态说明。

**倒数日页**：

1. **置顶大卡**（`countdown-hero`）：surface 底 + 发丝边框 + `radius.xl`，左侧标题
   20px semibold `textPrimary`、下一行 13px `textSecondary` 日期说明
   （`起始日: 2025-4-25 星期五`）；右侧超大数字 `fontSize.hero`（40）bold
   `group.supplement.deep` + 「天」胶囊徽标（`group.supplement.tint` 底 + 同色系深字
   `fontSize.sm`）。今天不显示数字，直接显示「今天」。
2. **横条列表**（`countdown-row-<id>`）：surface 底 + 发丝边框 + `radius.xl`，最小高 72，
   左侧标题 16px semibold + 13px 日期行，右侧色块（`group.supplement.tint` 底、
   `radius.lg`、最小宽 68）= 20px bold `group.supplement.deep` 数字 + 12px「天」。
   ~~用户置顶项占了大卡时，内置派生项以同样的横条行（`countdown-row-derived`）出现在列表最上方~~
   —— **2026-11-26 取消内置派生项**：不再有 `countdown-row-derived`；大卡只来自用户置顶项，
   没有置顶项时不显示大卡。没有任何条目时显示 13px `textMuted` 空状态（`countdown-empty`）。
3. **新增 / 编辑页**：标题输入框与日期框沿用 `radius.md` + 发丝边框 + 最小高 44；
   两个开关行用 surface 卡片 + `Switch`（轨道 `sunken` / `primary`，拇指 `onPrimary`）；
   保存按钮 primary 填充 + onPrimary 文字；删除是 `danger` 文字的整行按钮，
   点击后走自绘 `ConfirmDialog`（§6.8）。目标日期用底部滚轮（§6.10 的
   `DateWheelSheet`，多传年份区间与 `allowFuture`）。

**操作提示行（2026-11-26 P2（用户选择））**：列表非空（有可长按删除的横条行）时，
标题栏下方常驻一行 12px `textSecondary` 小字「点一下修改，长按可以删除」
（`list-hint-countdown`）；空列表不显示，只有置顶大卡时也不显示（没有长按目标）。
文案常量在 `src/logic/listHint.ts`，三个列表页共用。

**约束**：

- 只使用既有 token（bg / surface / sunken / border / textPrimary / textSecondary /
  textMuted / primary / primaryText / danger / onPrimary / group.supplement.*），
  **没有新增色值**，`tests/contrast.test.ts` 的配对集合与配对数不变；
- 不加插画 / 阴影 / 渐变 / 动效；
- 卡片只有一层（大卡与横条卡都是 surface + 发丝边框，不套卡）；
- 触控热区：返回键用 `hitSlop` 补偿，保存 / 删除 / 开关行最小高 ≥44dp。

## 6.13 备忘录（2026-11-25，对应 `app/notes/*`）

**备忘页新增一行**：子项目列表第二行「备忘录」沿用 §6.12 的行式样（surface 底 + 发丝边框 +
`radius.xl`，44dp `group.supplement.tint` 圆底 + 24px `group.supplement.deep` 图标 +
名称 16px semibold + 一行 13px 摘要，右侧 `chevron-right` 用 `textMuted`），图标
`note-text-outline`。两行都没有内容时，下方补一行 13px `textMuted` 空态说明。

**列表页**（`notes-screen`）：

1. **头部**：与 §6.12 倒数日页完全一致——左侧「‹ 返回」16px `primaryText`（`hitSlop`
   补偿），中间标题「备忘录」18px bold `textPrimary`，右侧 48dp 占位保持标题居中。
2. **卡片**（`note-row-<id>`）：surface 底 + 发丝边框 + `radius.xl`，最小高 72，
   内边距 16 / 12。第一行显示标题 16px semibold `textPrimary` 单行；第二行预览 13px
   `textSecondary` 单行（没有预览时不渲染）；右下角最后修改时间 12px `textMuted`、
   `tabular-nums`，右对齐（一律完整日期 + 时间 `YYYY-MM-DD HH:mm`，2026-11-26 改
   （用户真机反馈），钟点遵守 12 / 24 小时设置）。
3. **新增按钮**：右下角圆形 FAB 56dp，`group.supplement.tint` 底 + 发丝边框 +
   24px `group.supplement.deep` 的「＋」，离底 `insets.bottom + spacing.xl`（撤销条
   出现时上移一条，避免遮挡），列表内容底部留出空白避免最后一张卡被挡住。
4. **空态**：13px `textMuted`，一行说明「还没有备忘录。点右下角 ＋ 记一条。」。
5. **删除**：长按 → 自绘 `ConfirmDialog`（§6.8，红色「删除」）→ 软删 → `UndoBar`
   （与倒数日 / 记录删除同一份组件与 testID）。
6. **操作提示行（2026-11-26 P2（用户选择））**：列表非空时，标题栏下方常驻一行
   12px `textSecondary` 小字「点一下修改，长按可以删除」（`list-hint-notes`）；
   空列表不显示。文案常量在 `src/logic/listHint.ts`，三个列表页共用。

**新增 / 编辑页**（`note-edit-screen`）：头部同 §6.12 编辑页（返回 + 居中标题 +
48dp 占位）。标题输入框沿用 `radius.md` + 发丝边框 + 最小高 48，16px；
正文多行输入框同样 `radius.md` + 发丝边框，最小高 200、`flexGrow` 撑满剩余空间，
`textAlignVertical: 'top'`。保存按钮 primary 填充 + onPrimary 文字（最小高 48）；
删除是 `danger` 文字的整行按钮（最小高 48），点击后走自绘 `ConfirmDialog`。
键盘弹出时用 `KeyboardAvoidingView`（iOS 与 Android 均为 `padding`），让输入区与
保存按钮保持在可视区内。Android 在本项目的 targetSdk 36 / edge-to-edge 下，键盘弹出
时窗口不会自动缩小，因此不能依赖窗口 resize。条目已被删（id 不存在）时只显示
`danger` 错误文案，不渲染表单。

**约束**：

- 只使用既有 token（bg / surface / border / textPrimary / textSecondary / textMuted /
  primary / primaryText / danger / onPrimary / group.supplement.*），**没有新增色值**，
  `tests/contrast.test.ts` 的配对集合与配对数不变；
- 不加插画 / 阴影 / 渐变 / 动效（FAB 用 tint 底 + 发丝边框区分层次，不加 elevation）；
- 卡片只有一层（surface + 发丝边框，不套卡）；
- 触控热区：返回键 `hitSlop` 补偿，保存 / 删除最小高 ≥48dp，FAB 56dp。

## 6.14 易用性第一批（2026-11-25）

**背景**：目标用户是不熟悉手机操作的年轻宝妈（PRD §2「易用性原则（2026-11-25）」）。
本轮不改配色、不新增 token，只重排入口、改名与补直达按钮；`tests/contrast.test.ts`
的配对集合与配对数不变。

**1. ~~首页备份提醒条~~（`home-backup-reminder`，对应 `app/(tabs)/index.tsx`）—— 2026-11-26 取消（用户真机反馈）**

- 首页不再渲染备份提醒条，数据页（`/data`，标题「备份与恢复」）顶部的 `backup-reminder`
  提醒条也一并去掉；`src/logic/backupReminder.ts` 与 `tests/backupReminder.test.ts` 已删除。
- 导出 / 导入功能不变；导出时照常写 `settings.lastExportAt`（既有数据保留）。

**2. 「我的」页改成列表行**（对应 `app/(tabs)/mine.tsx`）

- 最上面一行「宝宝档案」（`mine-profile-link`）：48dp `BabyAvatar` + 名字（16px `textPrimary`）
  + 副标题（`mine-profile-subtitle`，13px `textSecondary`）：实际生日（`YYYY年M月D日`）·
  男宝/女宝，用「 · 」连接；两项都未填时显示「生日、性别」。右 `chevron-right`（22px `textMuted`），
  进 `/profile`。生日文案走 `src/logic/birthdayWheel.ts` 的 `formatBirthdayDate`（时区口径同
  `app/search.tsx`），冒烟 `[7]` 在模拟器路径断言副标题等于刚设置的生日。
- 其余入口（`mine-data-link` 备份与恢复 / `mine-activity-types-link` 首页显示哪些项目 /
  `mine-vaccines-link` 疫苗计划 / `mine-settings-link` 设置 / `mine-about-link` 关于）统一成
  同一套列表行：左 24px `primaryText` 图标 + 标题（16px `textPrimary`）+ 可选小字
  （13px `textSecondary`）+ 右 `chevron-right`；surface 底 + 发丝边框 + `radius.md`，
  **最小高 56dp**、整行可点。**不再用红色居中文字当入口**（旧版的整页文字链接已删除）。
- testID 全部保持不变（冒烟脚本按 testID 定位）。

**3. 关于页技术信息**（对应 `app/about.tsx`）

- 「数据库状态」卡整块从「我的」页挪到关于页**最底部**（`about-tech-info`）：
  surface 底 + 发丝边框 + `radius.md`，标题「技术信息（排查问题用）」与各行均为
  `textMuted` + `fontSize.xs`，视觉退到最底层。testID（`db-user-version` /
  `db-activity-types` / `db-record-count`）与文字格式原样保留，冒烟 `[7]` / `[11e3]`
  改为从「我的 → 关于」进入后断言同样的数字，并新增 `mine-profile-link` 与关于页
  `db-user-version` 存在性断言。主界面不再出现 schema 版本等数字。

**4. 生长曲线记录按钮**（对应 `app/growth.tsx`）

- 图表卡上方一排三个等宽按钮（`growth-add-height` / `growth-add-weight` /
  `growth-add-head`），文案「记身高 / 记体重 / 记头围」，**最小高 48dp**、`radius.lg`、
  surface 底 + 发丝边框、文字 14px semibold `primaryText`；点击直达 `/record/<typeId>`。
- 对应项目被软删：按钮 `sunken` 底 + `textMuted` 文字并禁用，下方一行 13px
  `textSecondary` 提示（`growth-add-deleted-hint`）「测量项目已在『首页显示哪些项目』中删除，
  可在那里恢复。」；恢复后按钮恢复可点。
- 空态（`growth-empty`）文案改为引导点按钮。

**5. 页面改名（只改用户可见名称，testID / 路由不变）**

| 旧名 | 新名 | 位置 |
|---|---|---|
| 全部活动 | 更多记录项目 | 首页入口行 / 页面标题（`app/all-activities.tsx`）；2026-11-26 P2 按钮文字缩短为「更多项目」，无障碍标签与页标题仍为「更多记录项目」 |
| 全部记录 | 历史记录 | 首页入口行 / 页面标题（`app/timeline.tsx`） |
| 项目管理 | 首页显示哪些项目 | 「我的」入口 / 页面标题（`app/activity-types.tsx`） |
| 数据（导出 / 导入） | 备份与恢复 | 「我的」入口 / 页面标题（`app/data.tsx`） |
| 首页设置 | 首页显示哪些项目 | 各处引用（原 §4.2 表格 / §4.12 页面配置行） |

疫苗页恢复提示同步为「疫苗接种项目已删除，可在『我的 → 首页显示哪些项目』中恢复」。

**约束**：只使用既有 token，没有新增色值；不加插画 / 阴影 / 渐变 / 动效；
触控热区：列表行与记录按钮最小高 56 / 48dp，返回键仍用 `hitSlop` 补偿。

## 6.15 备份与恢复页改版（2026-11-26，用户需求：面向不熟悉手机的用户）

**背景**：原数据页是技术风格（「导出完整备份（JSON）」「按 id 合并：已存在的记录会被备份中的版本覆盖」「当前数据库文件 xx KB」），
目标用户（宝妈、老人）看不懂。**功能逻辑不变**（`buildBackup` / `parseBackup` / `restoreBackup` / CSV 与
「按 id 合并、不删除现有数据」的语义），只改界面与文案。对应 `app/data.tsx`。

**结构**（标题仍「备份与恢复」，页面自绘头部与 §6.9 的顶栏策略不变）：

1. **卡片一「备份全部数据」**（surface 底 + 发丝边框 + `radius.xl`，内边距 16、间距 12）：
   - 卡片标题 18px semibold `textPrimary`；说明 14px `textSecondary`；
     2026-11-26：卡片标题前加 MaterialCommunityIcons 图标（22px `primaryText`，
     与「我的」页列表图标同款；不用 emoji）：备份 `cloud-upload-outline`、
     恢复 `backup-restore`、导出表格 `file-table-outline`；
   - 一行中性信息（`last-backup`）13px `textSecondary`：「上次备份：今天 / N 天前 / 还没有备份过」，
     由 `src/logic/backupStatus.ts` 的 `lastBackupLabel` 计算（本地自然日口径；脏数据 / 未来时间
     按「还没有备份过」）；**不加警告色、不出现催促语**（它不是提醒）；
   - 大按钮「立即备份」（`export-json`，primary 填充 + `onPrimary` 文字，最小高 52，`radius.md`）；
   - 结果（`export-json-result`）只显示「备份好了 ✓」，条数放在 `accessibilityLabel`
     「备份好了，共 N 条记录」（读屏可读）；冒烟 `scripts/smoke-android.sh` 的 [11e] 从
     content-desc 读出 N，仍断言 N == 库中条数（不弱化原来的数量核对）。
2. **卡片二「从备份恢复」**：同款卡片；说明 + 按钮「选择备份文件」（`import-json`）。
   确认框是自绘 `ConfirmDialog`（§6.8，2026-11-26 由系统 `Alert` 换掉：系统按钮是青绿色，
   和 App 配色不一致），`variant='primary'`（恢复不是危险操作，用主色不用红）：
   标题「确认恢复数据？」（`confirm-title`），
   正文（`confirm-message`）列出备份 / 手机两侧的记录、倒数日、备忘录条数 + 「相同的记录会用备份里的版本，
   手机上其他记录都会保留，不会删除任何数据。」，按钮「取消」「确认恢复」（`confirm-cancel` / `confirm-ok`）。
   结果（`import-result`）「恢复好了 ✓ 新加入 N 条，更新 M 条」，跳过 0 条时不提、
   不为 0 时用大白话解释（"它们的记录类型在手机上找不到"）；校验失败（`import-error`）
   先给一句「这个文件不是本 App 的备份，或者已经损坏，无法恢复。」，下面
   `import-error-detail` 用 12px 小字保留逐条错误，方便排查。
3. **底部「更多」**（`data-more-toggle`，默认收起；surface 底 + 发丝边框 + `radius.md`，整行可点）：
   展开后卡片标题「导出表格（用电脑查看）」+ 说明 + 按钮「导出表格」（`export-csv`）+
   结果 `export-csv-result`（大白话，保留文件个数与 KB）。
4. **「当前数据库文件 xx KB」**从本页移除，数字挪到关于页技术信息最底部
   （`db-file-size`，12px `textMuted`，与其余技术行同款），只给排查问题用；
   冒烟未依赖该文本（改版前已核查）。
5. **约束**：只使用既有 token（bg / surface / border / textPrimary / textSecondary /
   textMuted / danger / primary 填充 / onPrimary），**没有新增色值**，
   `tests/contrast.test.ts` 的配对数不变；不加插画 / 阴影 / 渐变 / 动效；卡片只有一层。
6. **冒烟兼容**：`export-json` / `export-csv` / `import-json` / `export-json-result` /
   `export-csv-result` / `import-result` / `import-error` testID 全部保留；新增
   `data-more-toggle`（导出表格前先点开）、`last-backup`；确认按钮文字改为「确认恢复」，
   恢复确认改用自绘 ConfirmDialog：冒烟按 testID `confirm-ok` 点确认，并先断言
   `confirm-title` 含「确认恢复数据」、`confirm-message` 含「不会删除任何数据」与两侧条数；
   结果断言改为「新加入 2 条」（仍核对数字 2）。

## 7. 本次不做

- 不换品牌色（primary #C33F58 与色相不动），不加新色相（danger 是语义色，非品牌调整）。
- 不引入 UI 组件库（RN 原生组件 + 现有 token 体系够用）。
- 第一轮（2026-11-22）只改全站配色 + 首页结构；第二轮（2026-11-22）已补生长曲线 / 疫苗计划 / 更多记录项目（当时叫「全部活动」）三页结构（见 §6.2–§6.4），其余页面仍只随 token 自动换色；第九轮（2026-11-25）见 §6.14。
- 不做动效（现状无自定义动画，维持）；不加插画 / 贴纸 / 渐变按钮 / 阴影 / 霓虹。

## 8. 验收清单（可复核）

1. 正文对比度 ≥4.5:1 —— `npm test`（contrast.test.ts 118 对）。
2. `color: tokens.primary` 在 app/ 与 src/ 为 0 命中 —— `npm test`（themeRoles.test.ts，含 >20 文件防空转与负例验证）。
3. 触控目标 ≥44×44 —— 疫苗「记录」按钮 minHeight 48；返回键 hitSlop 有效高度 ≥47（布局高度不变）；首页卡片按钮 40 + hitSlop 4 = 48；「我的」列表行最小高 56、生长曲线记录按钮最小高 48（§6.14）。
4. 正文 16px —— 疫苗行标题 fontSize.lg=16；首页卡片活动名称 fontSize.lg=16。
5. 浅色 / 深色双主题 —— contrast.test.ts 对两套 scheme 各 59 对全量断言。
6. 今日概览口径 —— `npm test`（tests/overview.test.ts：正常合计 / 跨零点裁剪 / 进行中 / 排除 water·pump / 无记录为 0 / 时间倒置负例 / 睡眠不足 1 分钟显示「<1分」）。
7. 生长曲线百分位措辞 —— `npm test`（tests/growthSummary.test.ts：正常值 / 无测量点 / 百分位 null / 四舍五入边界 <P1·>P99 / 历史倒序与 10 条上限）。
8. 疫苗按月龄分组标题 —— `npm test`（tests/vaccineSchedule.test.ts：0 / 1 / 12 / 18 / 24 / 48 / 72 / 156 与 162）。
9. 单项目列表次要行 —— `npm test`（tests/typeRecords.test.ts 的 `recordSubLineText`：
   瞬时记录不出现「结束」（负例断言 `!includes('结束')`）/ 真实时长显示结束 /
   跨零点「次日 HH:MM」/ 进行中「进行中」/ 备注照常且空白备注不产生分隔符）。
10. 删除确认弹窗「删除」按钮为 `danger` 语义色、无 `color: tokens.primary` ——
    `npm test`（themeRoles.test.ts 扫描 src/components/ConfirmDialog.tsx，纳入 >20 文件防空转）。
11. 首页状态栏遮挡条 —— 模拟器冒烟 `scripts/smoke-android.sh` 各页 status-bar guard +
    截图 `smoke-out/fix-statusbar-scrolled.png`（滚动后分组小标题不再压在状态栏）。
12. 出生日期滚轮规则（年份 10 年窗口 / 闰年 2 月 / 小月 30 / 换月收敛到月末 / 未来禁用 /
    默认定位 / `YYYY-MM-DD` 补零）—— `npm test`（`tests/birthdayWheel.test.ts`，每条都配负例）。
13. 宝宝头像三种形象 —— 颜色集中在 `src/components/babyAvatarShapes.ts`，`tokens.ts` 未改
    （`tests/contrast.test.ts` 配对数不变）；离线预览 `smoke-out/avatar-preview-{boy,girl,none}.png`；
    首页 `hero-avatar` 的无障碍文案为「男宝头像 / 女宝头像 / 宝宝头像」。
14. 备忘 / 倒数日版式与计数 —— `npm test`（`tests/countdown.test.ts`：日期差 / 闰年 / 跨年 /
    今天 / 未来 / 本地自然日 / 标题校验 / 置顶大卡 / 空态摘要，每条校验都配负例；
    2026-11-26 取消内置派生项后，无置顶项不回落到出生项、空列表摘要为 null 各有测试）；
    数据库与备份契约见 `tests/countdownDb.test.ts`（旧备份缺 `countdowns` 仍可导入）与
    `tests/migrations.test.ts`（v1→v2 升级不动旧数据）；模拟器冒烟断言新建前是空状态
    （不出现「出生第」）→ 新增一条 → 备忘摘要显示新条目。
15. ~~备份提醒口径~~ —— **2026-11-26 取消（用户真机反馈）**：首页与数据页的提醒条都已去掉，
    `src/logic/backupReminder.ts` 与 `tests/backupReminder.test.ts` 删除；`settings.lastExportAt`
    仍照常写入（数据保留）。
16. 易用性第一批（§6.14）版式 —— 「我的」列表行最小高 56dp、图标 + 文字 + `chevron-right`，
    不再用红色居中文字当入口；生长曲线记录按钮最小高 48dp、项目被删时置灰并提示；
    技术信息只在关于页最底部；首页入口行名为「更多项目 / 历史记录」。
    机器守卫：`scripts/smoke-android.sh` 的 `[7]` / `[11e3]` 改为经「我的 → 关于」读取
    `db-user-version` / `db-record-count`（断言数值不变），并新增 `mine-profile-link` 与
    关于页 `db-user-version` 的存在性断言。
17. 备份与恢复页文案与「上次备份」口径 —— `npm test`（`tests/backupStatus.test.ts`：
    今天 / 1 天前 / N 天前 / 没备份 / 脏数据 / 未来时间，以及恢复确认与结果文案的负例）；
    模拟器冒烟 [11e] 断言导出结果 content-desc 的条数 == 库中条数、导出后 `last-backup`
    为「今天」、展开「更多」后导出表格文件数 >= 23、恢复结果「新加入 2 条」。
