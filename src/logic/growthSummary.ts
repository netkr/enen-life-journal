/**
 * 生长曲线页的「最新一次测量」与「测量历史」文案 / 取数逻辑（2026-11-22 改版第二轮）。
 *
 * 纯逻辑：不引入 RN / Expo（tests/purity.test.ts 守卫），百分位一律复用
 * src/logic/who.ts 的 percentileOf 结果（本模块只负责取整与文案，
 * 不重写 WHO 计算；调用方传进来的 percentile 就是 percentileOf 的返回值）。
 *
 * 百分位取整约定（与 tests/growthSummary.test.ts 一起锁死）：
 *  - 四舍五入到整数（Math.round，0.5 进位），与图表点详情 pointDetailText 一致；
 *  - 舍入后 <1 显示「<P1」，>99 显示「>P99」——P0 / P100 在统计上不可达
 *    （正态 CDF 只有极限），显示成 P0 / P100 会让家长误读成「绝对垫底 / 绝对最高」；
 *  - percentile 为 null（WHO 月龄越界等）时不显示百分位，也不显示「约」字。
 * 文案一律带「约」字（「约 P12」），并在页面上配「仅供参考，不作诊断」小字。
 */

import type { Indicator } from './who.ts';

/**
 * 测量记录的最小形状（GrowthPoint 结构上可赋值给它）。
 * percentile 允许 null：WHO 表覆盖范围外算不出百分位时只显示数值与日期。
 */
export interface MeasurementLike {
  recordId: string;
  indicator: Indicator;
  /** 测量时的月龄（含月内小数） */
  ageMonths: number;
  /** 测量值 */
  amount: number;
  unit: string | null;
  /** 测量日期本地 YYYY-MM-DD */
  dateKey: string;
  percentile: number | null;
}

/** 测量历史列表默认只显示前 10 条（超出时页面给「查看全部」跳时间轴） */
export const HISTORY_LIMIT = 10;

/** 数值文案：整数原样，小数最多两位（与 src/logic/format.ts 的 fmtNum 同规则） */
export function formatAmount(amount: number): string {
  return Number.isInteger(amount) ? String(amount) : String(Math.round(amount * 100) / 100);
}

/** 数值 + 单位（「9.5 kg」）；单位缺失只返回数值 */
export function amountWithUnit(m: Pick<MeasurementLike, 'amount' | 'unit'>): string {
  const num = formatAmount(m.amount);
  return m.unit === null ? num : `${num} ${m.unit}`;
}

/**
 * 百分位文案：「P12」/「<P1」/「>P99」；null 或非有限值 → null（不显示）。
 * 取整约定见文件头。
 */
export function percentileLabel(percentile: number | null): string | null {
  if (percentile === null || !Number.isFinite(percentile)) return null;
  const rounded = Math.round(percentile);
  if (rounded < 1) return '<P1';
  if (rounded > 99) return '>P99';
  return `P${rounded}`;
}

/** 月龄文案：保留 1 位小数（18.9），整数不带小数点（18） */
export function ageMonthsText(ageMonths: number): string {
  return String(Math.round(ageMonths * 10) / 10);
}

/** 最新一次卡片主行：「9.5 kg · 约 P12」；没有百分位时只有「9.5 kg」 */
export function headlineText(m: MeasurementLike): string {
  const pct = percentileLabel(m.percentile);
  return pct === null ? amountWithUnit(m) : `${amountWithUnit(m)} · 约 ${pct}`;
}

/** 最新一次卡片副行：「2026-11-20 · 18.9 月龄」 */
export function sublineText(m: MeasurementLike): string {
  return `${m.dateKey} · ${ageMonthsText(m.ageMonths)} 月龄`;
}

/**
 * 当前指标的测量历史，按测量日期倒序（最近的在最前）。
 * 排序键：dateKey 降序 → ageMonths 降序 → recordId 升序（同一天多条时结果确定）。
 */
export function measurementHistory(
  measurements: readonly MeasurementLike[],
  indicator: Indicator,
): MeasurementLike[] {
  const rows = measurements.filter((m) => m.indicator === indicator);
  rows.sort((a, b) => {
    if (a.dateKey !== b.dateKey) return a.dateKey < b.dateKey ? 1 : -1;
    if (a.ageMonths !== b.ageMonths) return b.ageMonths - a.ageMonths;
    return a.recordId < b.recordId ? -1 : a.recordId > b.recordId ? 1 : 0;
  });
  return rows;
}

/** 最近一次测量（历史列表的第一条）；没有测量点时返回 null */
export function latestMeasurement(
  measurements: readonly MeasurementLike[],
  indicator: Indicator,
): MeasurementLike | null {
  const rows = measurementHistory(measurements, indicator);
  return rows.length === 0 ? null : rows[0];
}

/**
 * 历史列表的首屏切片：前 HISTORY_LIMIT 条 + 被折叠的条数
 * （hiddenCount > 0 时页面显示「查看全部」跳时间轴）。
 */
export function historyPreview(
  measurements: readonly MeasurementLike[],
  indicator: Indicator,
): { rows: MeasurementLike[]; hiddenCount: number } {
  const all = measurementHistory(measurements, indicator);
  return {
    rows: all.slice(0, HISTORY_LIMIT),
    hiddenCount: Math.max(0, all.length - HISTORY_LIMIT),
  };
}
