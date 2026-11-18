/**
 * WHO 2006 生长标准 LMS 计算（纯逻辑，零 React Native / Expo 依赖）。
 *
 * 数据来自 src/data/who-lms.ts —— 由 scripts/build_who_lms.py 从 WHO 官方
 * xlsx 的**官方 L/M/S 列**构建（不是从表值拟合），构建脚本做三重校验
 * （L/M/S 跨表一致性、逐格精度回代、24 月台阶），证据见 who-raw/report.txt。
 * 数据模块用 TS 而不是 JSON + 导入属性：Metro 不支持 import attributes
 * （Node 26 与 tsc 支持），`with { type: 'json' }` 会让 App 打包失败。
 * - weight_for_age / head_circumference_for_age：0..60 月单一序列
 * - height_for_age：两段 —— 0..24 月（躺卧身长 length）、24..60 月（站立身高
 *   height）。两段在 24 月处有官方台阶 ΔM = −0.7 cm（男女一致），这是 WHO 的
 *   正式做法（<24 月测躺卧身长、≥24 月测站立身高），不是数据错误。
 *   因此月龄 24.0 归第二段：<24 用第一段、>=24 用第二段。
 *
 * LMS 模型（Cole）：
 *   X(z) = M·(1 + L·S·z)^(1/L)，L→0 时 X = M·e^(S·z)
 *   z    = ((X/M)^L − 1)/(L·S)，      L→0 时 z = ln(X/M)/S
 * 两式互为严格逆运算（同一 L≈0 阈值保证分支一致）。
 *
 * 范围策略（不外推）：
 *   ageMonths < 0 或 > 60 → 返回 null；value <= 0（含 NaN）→ 返回 null。
 */

import { WHO_LMS, type LmsSegment, type LmsSeries } from '../data/who-lms.ts';

export type Sex = 'boy' | 'girl';
export type Indicator =
  | 'weight_for_age'
  | 'height_for_age'
  | 'head_circumference_for_age';

/** 参考线百分位；curveValues 返回的 5 个值与此顺序一一对应 */
export const PERCENTILE_LINES = [3, 15, 50, 85, 97] as const;

/** 月龄范围（闭区间）；超出返回 null，不做外推 */
const MIN_AGE = 0;
const MAX_AGE = 60;

/** |L| 低于此阈值按 L=0 处理（exp 形式）；X(z) 与 z(X) 用同一阈值保证互逆 */
const L_NEAR_ZERO = 1e-9;

/** 单点 LMS 参数 */
export interface LmsPoint {
  L: number;
  M: number;
  S: number;
}

/**
 * 把数据模块里的单（指标 × 性别）数据（统一为 segments）在加载时校验完整性：
 * - 数组等长、月龄严格升序、M > 0、S > 0、minAge/maxAge 与首尾月龄一致
 * - 段按 minAge 升序、整体覆盖 [0, 60] 无缺口（相邻段允许在 24 重叠）
 * 数据由构建脚本产出并校验过；此处再把关，坏数据直接抛错而不是静默算错。
 */
function asSegments(
  data: { segments: readonly LmsSegment[] },
  indicator: Indicator,
  sex: Sex,
): readonly LmsSegment[] {
  const where = `${indicator}/${sex}`;
  const segs = data.segments;
  if (segs.length < 1) {
    throw new Error(`who-lms: ${where} 没有任何段`);
  }
  for (const seg of segs) {
    const n = seg.ages.length;
    if (n < 2 || seg.L.length !== n || seg.M.length !== n || seg.S.length !== n) {
      throw new Error(`who-lms: ${where} 段 [${seg.minAge},${seg.maxAge}] 数组长度不一致`);
    }
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(seg.ages[i]) || !Number.isFinite(seg.L[i])
        || !Number.isFinite(seg.M[i]) || !Number.isFinite(seg.S[i])) {
        throw new Error(`who-lms: ${where} 月龄 ${seg.ages[i]} 出现非有限数值`);
      }
      if (i > 0 && seg.ages[i] <= seg.ages[i - 1]) {
        throw new Error(`who-lms: ${where} 月龄未严格升序（${seg.ages[i - 1]} → ${seg.ages[i]}）`);
      }
      if (seg.M[i] <= 0 || seg.S[i] <= 0) {
        throw new Error(`who-lms: ${where} 月龄 ${seg.ages[i]} 的 M/S 非正`);
      }
    }
    if (seg.minAge !== seg.ages[0] || seg.maxAge !== seg.ages[n - 1]) {
      throw new Error(`who-lms: ${where} 段 [${seg.minAge},${seg.maxAge}] 与月龄端点不一致`);
    }
  }
  const sorted = [...segs].sort((a, b) => a.minAge - b.minAge);
  if (sorted[0].minAge !== MIN_AGE || sorted[sorted.length - 1].maxAge !== MAX_AGE) {
    throw new Error(`who-lms: ${where} 段未覆盖 [${MIN_AGE}, ${MAX_AGE}]`);
  }
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].minAge > sorted[i - 1].maxAge) {
      throw new Error(`who-lms: ${where} 段之间存在缺口（${sorted[i - 1].maxAge} → ${sorted[i].minAge}）`);
    }
  }
  return sorted;
}

const RAW = WHO_LMS.indicators;

const TABLES: Readonly<Record<Indicator, Readonly<Record<Sex, readonly LmsSegment[]>>>> = {
  weight_for_age: {
    boy: asSegments(RAW.weight_for_age.boy, 'weight_for_age', 'boy'),
    girl: asSegments(RAW.weight_for_age.girl, 'weight_for_age', 'girl'),
  },
  head_circumference_for_age: {
    boy: asSegments(RAW.head_circumference_for_age.boy, 'head_circumference_for_age', 'boy'),
    girl: asSegments(RAW.head_circumference_for_age.girl, 'head_circumference_for_age', 'girl'),
  },
  height_for_age: {
    boy: asSegments(RAW.height_for_age.boy, 'height_for_age', 'boy'),
    girl: asSegments(RAW.height_for_age.girl, 'height_for_age', 'girl'),
  },
};

/** 月龄线性插值：返回 ages[i] <= age <= ages[i+1] 的 L/M/S */
function interpolate(seg: LmsSeries, age: number): LmsPoint {
  const { ages, L, M, S } = seg;
  let i = 0;
  while (i < ages.length - 2 && age >= ages[i + 1]) i++;
  const span = ages[i + 1] - ages[i];
  const t = span > 0 ? (age - ages[i]) / span : 0;
  return {
    L: L[i] + (L[i + 1] - L[i]) * t,
    M: M[i] + (M[i + 1] - M[i]) * t,
    S: S[i] + (S[i + 1] - S[i]) * t,
  };
}

/**
 * 指定（指标 × 性别 × 月龄）的 L/M/S；月龄线性插值；越界返回 null。
 * height_for_age：<24 用第一段（躺卧身长），>=24 用第二段（站立身高），
 * 24 月处是官方台阶（ΔM = −0.7 cm），见文件头注释。
 */
export function lmsAt(indicator: Indicator, sex: Sex, ageMonths: number): LmsPoint | null {
  if (!Number.isFinite(ageMonths) || ageMonths < MIN_AGE || ageMonths > MAX_AGE) {
    return null;
  }
  const segs = TABLES[indicator][sex];
  // 取 minAge <= age 的最后一个段：24.0 → 第二段；覆盖校验保证 age 不越段
  let seg = segs[0];
  for (const s of segs) {
    if (ageMonths >= s.minAge) seg = s;
  }
  return interpolate(seg, ageMonths);
}

/** X(z) = M·(1 + L·S·z)^(1/L)，log1p 形式对小 |L| 数值稳定 */
function xFromZ(p: LmsPoint, z: number): number {
  const { L, M, S } = p;
  if (Math.abs(L) < L_NEAR_ZERO) return M * Math.exp(S * z);
  const t = L * S * z;
  if (t <= -1) return NaN; // LMS 域外；表内参数与 |z| ≤ 3.72 的参考线不会触发
  return M * Math.exp(Math.log1p(t) / L);
}

/** z = ((X/M)^L − 1)/(L·S)，L≈0 时 z = ln(X/M)/S；x 必须 > 0（调用方保证） */
function zFromX(p: LmsPoint, x: number): number {
  const { L, M, S } = p;
  if (Math.abs(L) < L_NEAR_ZERO) return Math.log(x / M) / S;
  return (Math.pow(x / M, L) - 1) / (L * S);
}

/** 给定 z 分数时的指标值；月龄越界返回 null */
export function valueAtZ(
  indicator: Indicator,
  sex: Sex,
  ageMonths: number,
  z: number,
): number | null {
  const p = lmsAt(indicator, sex, ageMonths);
  return p ? xFromZ(p, z) : null;
}

/**
 * 给定测量值时的 z 分数；月龄越界或 value <= 0（含 NaN）返回 null。
 */
export function zScore(
  indicator: Indicator,
  sex: Sex,
  ageMonths: number,
  value: number,
): number | null {
  const p = lmsAt(indicator, sex, ageMonths);
  if (!p || !(value > 0)) return null;
  return zFromX(p, value);
}

/**
 * z → 百分位（0~100）。
 * 正态 CDF 近似：erf 用 Abramowitz & Stegun 7.1.26（|ε| ≤ 1.5e-7），
 * Φ(z) = (1 + erf(z/√2))/2 → 百分位误差 < 7.5e-6 个百分点；结果截断到 [0,100]。
 */
export function percentileFromZ(z: number): number {
  if (!Number.isFinite(z)) return NaN;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t
    - 0.284496736) * t + 0.254829592) * t;
  const erf = 1 - poly * Math.exp(-x * x);
  const cdf = 0.5 * (1 + (z < 0 ? -erf : erf));
  return Math.min(100, Math.max(0, cdf * 100));
}

/**
 * 百分位 p ∈ (0,1) → z（正态分位数）。Peter Acklam 有理逼近，
 * 相对误差 < 1.15e-9；供 curveValues 求参考线的 z（内部实现，不导出）。
 */
function probit(p: number): number {
  const A = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02,
    1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const B = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02,
    6.680131188771972e+01, -1.328068155288572e+01];
  const C = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400757276938218e+00,
    -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const D = [7.784695709041462e-03, 3.224334337865068e-01, 2.445134137142996e+00,
    3.754408661907416e+00];
  const pLow = 0.02425;
  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5])
      / ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1);
  }
  if (p <= 1 - pLow) {
    const q = p - 0.5;
    const r = q * q;
    return (((((A[0] * r + A[1]) * r + A[2]) * r + A[3]) * r + A[4]) * r + A[5]) * q
      / (((((B[0] * r + B[1]) * r + B[2]) * r + B[3]) * r + B[4]) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5])
    / ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1);
}

/**
 * 给定测量值时的百分位（0~100）；月龄越界或 value <= 0 返回 null。
 */
export function percentileOf(
  indicator: Indicator,
  sex: Sex,
  ageMonths: number,
  value: number,
): number | null {
  const z = zScore(indicator, sex, ageMonths, value);
  return z === null ? null : percentileFromZ(z);
}

/**
 * 指定月龄处 5 条参考线（PERCENTILE_LINES 顺序，即 P3/P15/P50/P85/P97）的值；
 * 月龄越界返回 null。
 */
export function curveValues(
  indicator: Indicator,
  sex: Sex,
  ageMonths: number,
): number[] | null {
  const p = lmsAt(indicator, sex, ageMonths);
  if (!p) return null;
  return PERCENTILE_LINES.map((pct) => xFromZ(p, probit(pct / 100)));
}
