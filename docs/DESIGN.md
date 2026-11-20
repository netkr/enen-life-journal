# DESIGN.md — 设计规范（frontend-aesthetics 评审产出）

> 本文按 `frontend-aesthetics` 技能第 4 步输出（token 提案表 + 验收清单），内容与代码一致、可复核。
> 权威实现：`src/theme/tokens.ts`；对比度守卫：`tests/contrast.test.ts`；色彩角色守卫：`tests/themeRoles.test.ts`。
> 最后核对：2026-11-20（提交「色彩角色分层」）。

## 1. 风格定位

**1 主风格：暖色极简**——低饱和暖粉橙（primary #C33F58 及 hero 渐变）+ 中性灰阶（bg/surface/sunken/border 四级）+ 发丝边框（`StyleSheet.hairlineWidth`）。
**1 辅助风格：Material 3 状态模型**——填充（primary）/ 描边（border / primary）/ 文字（primaryText / danger / onPrimary）三态分离，只影响组件状态表达，不改整体观感。

排除项及理由（门禁：医疗健康记录 + 高频录入）：

- **霓虹 / 高饱和**：医疗场景要求信息可信、扫读优先，高饱和色干扰状态辨识，且深色模式靠表面明度阶梯分层而非发光（硬规则 6）。
- **玻璃拟态（blur/translucent）**：高频录入页每帧模糊开销大、低端机掉帧，且半透明层破坏对比度可计算性（守卫按不透明色复算）。
- **实验排印（超大标题 / 混排字重）**：记录表单与疫苗表是信息密集页，排印实验牺牲扫读效率，与「装饰 ≤3 类」冲突。

## 2. 色彩角色表

权威实现 `src/theme/tokens.ts`（light/dark 同 key 异值），守卫 `tests/contrast.test.ts`（90 对配对）。

| token | light | dark | 角色 | 使用限制 | 对比度阈值 | 实测（浅/深） |
|---|---|---|---|---|---|---|
| `bg` | #F6F6F8 | #121316 | 页面底色 | 不做大面积纯黑/纯白 | — | — |
| `surface` | #FFFFFF | #1E2024 | 卡片 / 输入框底 | 长篇正文不用纯白（浅色 surface 即近白，深色为阶梯面） | — | — |
| `sunken` | #EFEFF2 | #17181B | 凹陷区 / 次级底 | 只作底，不做文字色 | — | — |
| `border` | #E2E3E7 | #2C2E33 | 发丝边框 | 1px 发丝线，低对比 | ≥3.0（图形） | — |
| `textPrimary` | #1F2328 | #ECEDEF | 正文 / 行标题 | 正文一律用它 | ≥4.5 | on bg 14.6；on surface 13.9 |
| `textSecondary` | #5C6470 | #A9B0BA | 次级说明 | 辅助信息 | ≥4.5 | on bg 5.5；on surface 7.5 |
| `textMuted` | #656D77 | #8A919C | 弱化注脚 | 仅 ≥12px 注脚 | ≥4.5 | on bg 4.9；on surface 5.1 |
| `primary` | #C33F58 | #C33F58 | **填充 / 图形**：按钮底、选中描边、图表 P50 线 | ⚠️ 只按图形守卫（对 sunken 不足 4.5）；`color:` 一律禁用（themeRoles 守卫） | ≥3.0（图形） | onPrimary 白字 5.03 / 5.03 |
| `primaryText` | #B0364C | #E8899B | **可读强调文字**：链接、返回键、选中胶囊文字、计时数字 | 品牌色相的「文字版」；文字一律用它，不用 primary | ≥4.5 | bg 5.59 / 7.50；surface 6.04 / 6.59；sunken 5.26 / 7.17 |
| `danger` | #B3261E | #D07874 | **危险语义**：错误文案、删除、逾期徽标 | 语义色一对一，不复用品牌色 | ≥4.5 | bg 6.06 / 5.86；surface 6.54 / 5.14；sunken 5.70 / 5.60 |
| `onPrimary` | #FFFFFF | #FFFFFF | primary 填充上的文字 | 只压在 primary 填充上 | ≥4.5 | 5.03 / 5.03 |
| `group.*` | — | — | 8 个记录分组 tint（卡片底）+ deep（图标 / 强调文字） | deep 只压在自家 tint 与第二底色上 | deep ≥4.5 | 见 contrast.test.ts 逐对 |
| `hero.*` | — | — | 首页头区渐变两端 + 两级文字 | 文字压渐变两端与中点 | ≥4.5 | 见 contrast.test.ts 逐对 |
| `chart.*` | — | — | 生长曲线 5 参考线 / 测量点 / 越界点 | lines 兼作线尾 P* 标签文字，故按 4.5；point 是焦点也按 4.5 | ≥4.5 | 见 contrast.test.ts 逐对 |

> 注：textPrimary/textSecondary/textMuted 与 onPrimary 的实测值摘自 tests/contrast.test.ts 的公式（同 WCAG 2.x 复算），
> group/hero/chart 逐对数值由守卫全量断言，此处不逐项抄数（避免两处数字漂移）。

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
- 圆角阶梯 `radius`：sm 8 / md 12 / lg 16 / xl 20 / pill 999。
- **触控热区：最小 44×44；Android 推荐 48×48。**
  - 疫苗页「记录」按钮：实测曾为 38×21dp，现为 `minWidth: 64` + `minHeight: 48` 的幽灵按钮（surface 底 + 发丝描边 + textPrimary 文字），≥48dp。
  - **返回键用 hitSlop 补偿**（9 处）：`hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}`——字高约 19–21dp，上下各扩 14 → 有效触控高度 ≥47dp（≥44）。**hitSlop 是触控扩展，不是视觉尺寸**：不改 `minHeight`，头部高度不变，既有冒烟坐标不受影响。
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
| E. 装饰效果 >3 类 | **≤3 类** | 全站装饰仅：发丝边框、hero 渐变、按压态变底色，共 3 类 |
| F. 字重 / 中性色 / 语义色 | **字重 3 种**（fontWeight regular/semibold/bold）；**中性色 4 级**（bg/surface/sunken/border）；**语义色一对一**（danger 独立色相，不复用品牌色） | tokens.ts |

## 7. 本次不做

- 不换品牌色（primary #C33F58 与色相不动），不加新色相（danger 是语义色，非品牌调整）。
- 不引入 UI 组件库（RN 原生组件 + 现有 token 体系够用）。
- 不做全站布局重排（只按语义替换文字色 + 疫苗页热区/字号 + 返回键 hitSlop）。
- 不做动效（现状无自定义动画，维持）。

## 8. 验收清单（可复核）

1. 正文对比度 ≥4.5:1 —— `npm test`（contrast.test.ts 90 对）。
2. `color: tokens.primary` 在 app/ 与 src/ 为 0 命中 —— `npm test`（themeRoles.test.ts，含 >20 文件防空转与负例验证）。
3. 触控目标 ≥44×44 —— 疫苗「记录」按钮 minHeight 48；返回键 hitSlop 有效高度 ≥47（布局高度不变）。
4. 正文 16px —— 疫苗行标题 fontSize.lg=16。
5. 浅色 / 深色双主题 —— contrast.test.ts 对两套 scheme 各 45 对全量断言。
