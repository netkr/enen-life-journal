/**
 * 生长曲线的纯数据模型（M3a）：把 record 表的测量记录变成可绘制的点，
 * 以及图表坐标轴的定标 / 夹取策略。零 React Native / Expo 依赖，
 * 可用 node:test 直接单测（tests/growth.test.ts）。
 *
 * 纵轴定标策略（PRD §8.3 的教训：不要用「测量点最小值~最大值」直接定标——
 * 一个离群点会把其余点压扁）：
 *   y 范围 = [min(P3 曲线), max(P97 曲线)]（在横轴范围内逐月采样），
 *   再上下各加 8% 边距。落在范围外的测量点**夹到 y 范围边缘**绘制，
 *   用不同形状/颜色（灰色三角 vs 琥珀色圆点）标注「超出范围」，
 *   点详情里仍如实显示真实数值与真实百分位。
 *
 * 横轴：月龄 0..xMax；xMax 按当前指标的测量点范围裁剪（无点时默认 12 月），
 *   上限 60（WHO 表的覆盖范围）。
 *
 * 测量时的月龄：整数月部分来自日历（diffCalendar 的年/月分段，日对齐加月），
 *   小数部分 = 当月已过天数 / 30.4375（平均月长 365.25/12——月内小数只用于
 *   绘图定位，日历月的天数本身 28~31 不等，取平均值是已声明的近似）。
 */

import { diffCalendar } from '../logic/age.ts';
import { curveValues, percentileOf, type Indicator, type Sex } from '../logic/who.ts';
import type { RecordRow } from '../db/types.ts';

/** WHO 表覆盖的闭区间月龄（与 src/logic/who.ts 的 MIN/MAX 一致） */
const MIN_AGE = 0;
const MAX_AGE = 60;

/** 平均月长（365.25 / 12）：月内小数部分的分母 */
const AVG_MONTH_DAYS = 30.4375;

/** 生长记录 typeId → WHO 指标 key（与 seed.ts 的 growth 组一致） */
const INDICATOR_BY_TYPE: Readonly<Record<string, Indicator>> = {
  weight: 'weight_for_age',
  height: 'height_for_age',
  head_circumference: 'head_circumference_for_age',
};

/** 档案 gender 字符串 → WHO 性别；只认 boy/girl，其余（含 null）视为未设置 */
export function sexOfGender(gender: string | null | undefined): Sex | null {
  return gender === 'boy' || gender === 'girl' ? gender : null;
}

/** 指标 → 中文标签（选项卡、图表无障碍标签共用） */
export const INDICATOR_LABEL: Readonly<Record<Indicator, string>> = {
  weight_for_age: '体重-年龄',
  height_for_age: '身高-年龄',
  head_circumference_for_age: '头围-年龄',
};

/** 指标 → 短名（点详情一行文案用，不带「-年龄」后缀） */
export const INDICATOR_SHORT: Readonly<Record<Indicator, string>> = {
  weight_for_age: '体重',
  height_for_age: '身高',
  head_circumference_for_age: '头围',
};

/** 测量时刻的月龄与本地日期键；生日晚于测量时刻等脏数据返回 null */
export function measurementAge(birthday: string, atMs: number): {
  ageMonths: number;
  dateKey: string;
} | null {
  const d = new Date(atMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateKey = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  try {
    const parts = diffCalendar(birthday, dateKey);
    return {
      ageMonths: parts.years * 12 + parts.months + parts.days / AVG_MONTH_DAYS,
      dateKey,
    };
  } catch {
    return null;
  }
}

/** 曲线上的一个测量点 */
export interface GrowthPoint {
  recordId: string;
  indicator: Indicator;
  /** 测量时的月龄（见文件头的月龄定义） */
  ageMonths: number;
  /** 测量值（record.amount，恒 > 0） */
  value: number;
  /** 记录上的单位（kg / cm） */
  unit: string | null;
  /** 测量日期本地 YYYY-MM-DD（点详情的月龄文案用） */
  dateKey: string;
  /** 该点在 WHO 标准下的百分位（0~100）；月龄越界时为 null（不会出现：见过滤） */
  percentile: number;
}

/**
 * 把三类生长测量的未软删记录变成测量点（按月龄升序）。
 * 过滤规则：类型不在生长三类里、amount 缺失 / 非正 / 非有限、生日缺失、
 * 月龄无法计算（测量早于生日）或超出 WHO 表覆盖 [0, 60] 月的记录一律跳过——
 * 超出 60 月的点没有任何官方对照可画，留下只会画出无参照的孤点。
 */
export function buildGrowthPoints(
  records: readonly RecordRow[],
  birthday: string | null,
  sex: Sex,
): GrowthPoint[] {
  if (birthday === null) return [];
  const out: GrowthPoint[] = [];
  for (const rec of records) {
    const indicator = INDICATOR_BY_TYPE[rec.type_id];
    if (indicator === undefined) continue;
    if (rec.amount === null || !Number.isFinite(rec.amount) || rec.amount <= 0) continue;
    const age = measurementAge(birthday, rec.started_at);
    if (age === null || age.ageMonths < MIN_AGE || age.ageMonths > MAX_AGE) continue;
    const percentile = percentileOf(indicator, sex, age.ageMonths, rec.amount);
    if (percentile === null) continue;
    out.push({
      recordId: rec.id,
      indicator,
      ageMonths: age.ageMonths,
      value: rec.amount,
      unit: rec.unit,
      dateKey: age.dateKey,
      percentile,
    });
  }
  out.sort((a, b) => a.ageMonths - b.ageMonths);
  return out;
}

/** 横轴上限：按当前指标的测量点范围裁剪；无点默认 12 月；上限 60 */
export function xMaxFor(points: readonly GrowthPoint[], indicator: Indicator): number {
  let max = -1;
  for (const p of points) {
    if (p.indicator === indicator && p.ageMonths > max) max = p.ageMonths;
  }
  if (max < 0) return 12;
  return Math.min(MAX_AGE, Math.max(6, Math.ceil(max)));
}

/** 纵轴范围：P3~P97 包络 + 上下各 8% 边距（非法输入不产生倒置区间） */
export function yDomainFor(p3Min: number, p97Max: number): { min: number; max: number } {
  if (!Number.isFinite(p3Min) || !Number.isFinite(p97Max) || p97Max <= p3Min) {
    throw new Error(`yDomainFor: 非法包络 [${p3Min}, ${p97Max}]`);
  }
  const pad = (p97Max - p3Min) * 0.08;
  return { min: p3Min - pad, max: p97Max + pad };
}

/** 测量点相对 y 范围的位置：范围内 / 高于上限（夹到顶）/ 低于下限（夹到底） */
export type ClampState = 'in' | 'above' | 'below';

/** 把测量值夹到 y 范围内并标注夹取方向（详情仍显示真实数值） */
export function clampToY(
  value: number,
  min: number,
  max: number,
): { y: number; state: ClampState } {
  if (value > max) return { y: max, state: 'above' };
  if (value < min) return { y: min, state: 'below' };
  return { y: value, state: 'in' };
}

/**
 * 纵轴刻度：在 [min, max] 内取「整齐步长」的等距刻度（同时是网格线位置）。
 *
 * 步长从 1/2/2.5/5×10ⁿ 里选「刻度数最接近 5」的一档；同距取更粗的一档。
 * 纯 1/2/5×10ⁿ 档位在部分跨度上会在「过密 / 过疏」间跳变（如体重-年龄
 * 0~19 月的跨度 13.0：步长 2 → 7 条、步长 5 → 2 条），2.5 半档补上这个空隙
 * （2.5/5/7.5/… 对 1 位小数的体重 / 头围数据仍是整齐值）。
 * 刻度只落在范围内（域边缘不硬凑成刻度）；标签按数据精度保留 1 位小数。
 */
export function yTicksFor(min: number, max: number): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    throw new Error(`yTicksFor: 非法范围 [${min}, ${max}]`);
  }
  const hiExp = Math.floor(Math.log10(max - min));
  let best: number[] = [];
  let bestDist = Number.POSITIVE_INFINITY;
  // 从粗到细遍历：配合严格小于的比较，同距时保留更粗（刻度更少）的一档
  for (let exp = hiExp + 1; exp >= hiExp - 3; exp--) {
    for (const mant of [5, 2.5, 2, 1]) {
      const step = mant * 10 ** exp;
      const first = Math.ceil(min / step - 1e-9);
      const last = Math.floor(max / step + 1e-9);
      if (last < first) continue;
      const count = last - first + 1;
      if (count < 2) continue;
      const dist = Math.abs(count - 5);
      if (dist < bestDist) {
        bestDist = dist;
        best = [];
        for (let i = first; i <= last; i++) best.push(Math.round(i * step * 1e6) / 1e6);
      }
    }
  }
  return best;
}

/**
 * 横轴刻度：整齐步长（1/2/3/6/12 月）从 0 起等距铺开、覆盖到 xMax 附近。
 * 不把 xMax 硬凑成末刻度——那会让最后一格间距与前面不等（实测截图里
 * 0/4/8/12/16/19 的 19 就是这么来的）；末刻度取 ≤ xMax 的最大整步倍数。
 */
export function xTicksFor(xMax: number): number[] {
  if (!Number.isInteger(xMax) || xMax < 1) {
    throw new Error(`xTicksFor: 非法横轴上限 ${xMax}`);
  }
  let step = 12;
  for (const s of [1, 2, 3, 6, 12]) {
    if (Math.floor(xMax / s) <= 6) {
      step = s;
      break;
    }
  }
  const ticks: number[] = [];
  for (let m = 0; m <= xMax; m += step) ticks.push(m);
  return ticks;
}

/** 图表几何（纯数据，页面与图表组件共享，避免两处各算一套） */
export interface ChartGeometry {
  /** 横轴上限（月） */
  xMax: number;
  /** 纵轴范围（P3~P97 包络 + 8% 边距） */
  yDomain: { min: number; max: number };
  /** 5 条参考线逐月采样：samples[月][线] = 值（线序 = PERCENTILE_LINES） */
  samples: ReadonlyArray<ReadonlyArray<number>>;
}

/** 采样 5 条参考线并求出坐标轴范围（curveValues 在 [0,60] 内恒有值） */
export function computeChartGeometry(
  indicator: Indicator,
  sex: Sex,
  points: readonly GrowthPoint[],
): ChartGeometry {
  const xMax = xMaxFor(points, indicator);
  const samples: number[][] = [];
  for (let m = 0; m <= xMax; m++) {
    const v = curveValues(indicator, sex, m);
    if (v === null) throw new Error(`curveValues 在月龄 ${m} 返回 null（不应发生）`);
    samples.push(v);
  }
  let p3Min = Number.POSITIVE_INFINITY;
  let p97Max = Number.NEGATIVE_INFINITY;
  for (const row of samples) {
    if (row[0] < p3Min) p3Min = row[0];
    if (row[4] > p97Max) p97Max = row[4];
  }
  return { xMax, yDomain: yDomainFor(p3Min, p97Max), samples };
}

/** 点详情一行文案：数值（最多两位小数）+ 单位 + 百分位 + 月龄 */
export function pointDetailText(
  point: GrowthPoint,
  indicatorName: string,
  ageText: string,
  clamped: ClampState,
): string {
  const unit = point.unit === null ? '' : ` ${point.unit}`;
  const value = Number.isInteger(point.value)
    ? String(point.value)
    : String(Math.round(point.value * 100) / 100);
  const pct = Math.round(point.percentile);
  const suffix = clamped === 'in' ? '' : '（超出参考范围）';
  return `${indicatorName} ${value}${unit} · P${pct} · ${ageText}${suffix}`;
}
