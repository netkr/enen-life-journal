/**
 * 设计 token（light / dark 双主题）。
 *
 * ⚠️ 色值约束：下列所有色值均经过 WCAG 2.x 对比度计算——正文文本对比度 ≥ 4.5，
 * 大字 / 图形对比度 ≥ 3。chart 组的 lines（同时是标签文字色）与 point /
 * pointOutOfRange 统一按 ≥ 4.5 守卫（见 ChartTokens 注释）。**不要凭美观直觉
 * 修改任何色值**；需要调整时必须重新算对比度。
 *
 * ⚠️ 三种角色不可混用：
 *  - primary = **填充 / 图形**（按钮底、选中描边、图表线），只按图形 ≥ 3.0 守卫，
 *    **不得用于小字**（对 sunken 等底色不足 4.5）；
 *  - primaryText = **可读强调文字**（链接 / 返回键 / 选中态文字），对 bg / surface /
 *    sunken ≥ 4.5（tests/contrast.test.ts 守卫）；
 *  - danger = **危险语义**（错误 / 删除 / 逾期），对 bg / surface / sunken ≥ 4.5，
 *    与品牌色一对一，不复用 primary。
 * 页面里 `color:` 一律禁止用 tokens.primary（tests/themeRoles.test.ts 机器守卫）。
 *
 * light / dark 两套 token 的 key 完全一致，只有值不同；用 getTokens(colorScheme) 取表。
 */

export interface GroupTokens {
  /** 浅色底（卡片 / 徽标背景） */
  tint: string;
  /** 深色强调（图标 / 强调文字） */
  deep: string;
}

/** 生长曲线图（GrowthChart）专用色 */
export interface ChartTokens {
  /** 5 条参考线（PERCENTILE_LINES 顺序 P3/P15/P50/P85/P97），色相彼此拉开；
   *  同一颜色也用作线尾 P* 标签的文字色，因此对图表背景（surface）≥ 4.5 */
  lines: {
    p3: string;
    p15: string;
    p50: string;
    p85: string;
    p97: string;
  };
  /** 范围内的测量点（实心圆）。图形，按 ≥ 4.5 守卫（高于图形最低线 3.0：
   *  它是图表的视觉焦点、承载「测量值在哪」的关键语义，且可达候选无额外代价） */
  point: string;
  /** 超出 y 范围被夹到边缘的测量点（灰色空心三角，弱化显示） */
  pointOutOfRange: string;
}

export interface ThemeTokens {
  bg: string;
  surface: string;
  sunken: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  /** 可读强调文字（链接 / 按钮文字 / 选中态）：对 bg / surface / sunken ≥ 4.5。
   *  ⚠️ primary 只用于填充与图形（≥3.0），**不得**用于小字——文字一律用本 token。 */
  primaryText: string;
  /** 危险 / 错误 / 删除 / 逾期：对 bg / surface / sunken ≥ 4.5（语义色一对一，不复用品牌色） */
  danger: string;
  onPrimary: string;
  group: {
    feeding: GroupTokens;
    sleep: GroupTokens;
    diaper: GroupTokens;
    care: GroupTokens;
    health: GroupTokens;
    growth: GroupTokens;
    supplement: GroupTokens;
  };
  /** 首页头区（Hero）专用：暖粉橙渐变底 + 深字（PRD「方案 E」） */
  hero: {
    /** 渐变起点色 */
    gradStart: string;
    /** 渐变终点色 */
    gradEnd: string;
    /** 昵称（大字） */
    textPrimary: string;
    /** 年龄行 */
    textSecondary: string;
  };
  /** 生长曲线图专用色（lines 同时是标签文字色，对 surface ≥ 4.5） */
  chart: ChartTokens;
}

export const lightTokens: ThemeTokens = {
  bg: '#FFF8F5',
  surface: '#FFFFFF',
  sunken: '#FBEEEA',
  border: '#EBD9D4',
  textPrimary: '#3B2F2F',
  textSecondary: '#6B5A58',
  textMuted: '#7A6966',
  primary: '#C33F58',
  primaryText: '#B0364C',
  danger: '#B3261E',
  onPrimary: '#FFFFFF',
  group: {
    feeding: { tint: '#FFEADB', deep: '#9A5418' },
    sleep: { tint: '#ECEAFB', deep: '#4E4AB8' },
    diaper: { tint: '#FFF3D3', deep: '#7A5A12' },
    care: { tint: '#E2F3EE', deep: '#1D7468' },
    health: { tint: '#FDE6EA', deep: '#B3263E' },
    growth: { tint: '#E7F2E1', deep: '#3B7333' },
    supplement: { tint: '#F3E8F8', deep: '#7A45A3' },
  },
  hero: {
    gradStart: '#FCE4E8',
    gradEnd: '#FFEBDC',
    textPrimary: '#3B2F2F',
    textSecondary: '#5E4D4B',
  },
  chart: {
    lines: {
      p3: '#7B4EA8',
      p15: '#1E7874',
      p50: '#C33F58',
      p85: '#B45309',
      p97: '#2563EB',
    },
    point: '#8F5200',
    pointOutOfRange: '#6B7280',
  },
};

export const darkTokens: ThemeTokens = {
  bg: '#171314',
  surface: '#221D1E',
  sunken: '#1C1718',
  border: '#3A3033',
  textPrimary: '#F2E9E7',
  textSecondary: '#B8AAA7',
  textMuted: '#9C8E8B',
  primary: '#C33F58',
  primaryText: '#E8899B',
  danger: '#D07874',
  onPrimary: '#FFFFFF',
  group: {
    feeding: { tint: '#3A2C22', deep: '#E0A574' },
    sleep: { tint: '#2A2840', deep: '#A9A4F0' },
    diaper: { tint: '#36301E', deep: '#DCC47A' },
    care: { tint: '#1F3330', deep: '#7CC7B6' },
    health: { tint: '#3A2328', deep: '#EE97A6' },
    growth: { tint: '#24321F', deep: '#9CCB8C' },
    supplement: { tint: '#33283C', deep: '#C9A6E6' },
  },
  hero: {
    gradStart: '#2E1F23',
    gradEnd: '#2F2520',
    textPrimary: '#F2E9E7',
    textSecondary: '#C9BAB7',
  },
  chart: {
    lines: {
      p3: '#A587C4',
      p15: '#62A09E',
      p50: '#D07874',
      p85: '#B78B5C',
      p97: '#848FD7',
    },
    point: '#FFB020',
    pointOutOfRange: '#9CA3AF',
  },
};

/**
 * 按 React Native 的 useColorScheme() 返回值取对应 token 表。
 * 'unspecified' 是 RN ColorSchemeName 的一个可能值（如模拟器未设置深浅色），
 * 与 null/undefined 一样按 light 处理。
 */
export function getTokens(
  colorScheme: 'light' | 'dark' | 'unspecified' | null | undefined,
): ThemeTokens {
  return colorScheme === 'dark' ? darkTokens : lightTokens;
}

/**
 * 按分组键取分组色。groupKey 应是 group 的键（feeding/sleep/diaper/care/health/
 * growth/supplement）；未知 groupKey（将来自定义分组的种子数据可能引入）回退到
 * care 分组，不抛错。
 */
export function groupColor(tokens: ThemeTokens, groupKey: string): GroupTokens {
  const key = groupKey as keyof ThemeTokens['group'];
  return tokens.group[key] ?? tokens.group.care;
}

/** 间距刻度 */
export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

/** 圆角刻度 */
export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999,
} as const;

/** 字号刻度 */
export const fontSize = {
  xs: 12,
  sm: 13,
  md: 14,
  lg: 16,
  xl: 18,
  xxl: 20,
  title: 24,
  display: 32,
  hero: 40,
} as const;

/** 字重刻度 */
export const fontWeight = {
  regular: '400',
  semibold: '600',
  bold: '700',
} as const;
