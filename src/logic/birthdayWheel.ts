/**
 * 宝宝档案「出生日期」滚轮（年 / 月 / 日）的纯计算（2026-11-24）。
 *
 * 纯逻辑：不引入任何 React Native / Expo 模块（tests/purity.test.ts 守卫）。
 * 日期口径全部复用既有实现，不另写一套：
 *  - 日历日真实性 → src/logic/recordTime.ts 的 birthdayStartMs（非法 / 2 月 30 日返回 null）；
 *  - 本地日分量 / 本地日零点 → localParts / localDayStart；
 *  - 未来判定 → src/logic/wheelPicker.ts 的 isFutureWheelPick（与记录表单同一口径：
 *    容差 FUTURE_TOLERANCE_MS = 1 分钟）。
 *
 * 存储格式仍是 'YYYY-MM-DD' 字符串——数据层与备份契约不因选择器改动而变化
 * （composeBirthday 是唯一的写出入口）。
 *
 * 组件 src/components/DateWheelSheet.tsx 只负责渲染与手势。
 */

import { birthdayStartMs, localParts } from './recordTime.ts';
import { isFutureWheelPick } from './wheelPicker.ts';

/** 年份范围：今年往前 10 年 到 今年（含两端，共 11 个年份选项） */
export const BIRTHDAY_YEARS_BACK = 10;

/** 倒数日编辑器向后可选的年数（未来日期，如结婚纪念日、预产期） */
export const COUNTDOWN_YEARS_FORWARD = 10;

export interface BirthdayYearRange {
  minYear: number;
  maxYear: number;
}

/** 可选年份范围：minYear = 今年 - 10，maxYear = 今年（「今年」取本地日历年） */
export function birthdayYearRange(nowMs: number, offsetMinutes: number): BirthdayYearRange {
  const maxYear = localParts(nowMs, offsetMinutes).year;
  return { minYear: maxYear - BIRTHDAY_YEARS_BACK, maxYear };
}

/** 年份列的全部选项（升序，最后一项是今年） */
export function buildBirthdayYears(nowMs: number, offsetMinutes: number): number[] {
  const { minYear, maxYear } = birthdayYearRange(nowMs, offsetMinutes);
  return buildYearsInRange(minYear, maxYear);
}

/**
 * 任意年份区间（含两端，升序）。倒数日编辑器要允许未来日期，年份范围是
 * 「今年往前 10 年 → 今年往后 10 年」；出生日期仍用上面的 10 年回溯窗口。
 * 区间非法（非整数 / 起点晚于终点）直接抛错，绝不静默画出错误年份列。
 */
export function buildYearsInRange(minYear: number, maxYear: number): number[] {
  if (!Number.isInteger(minYear) || !Number.isInteger(maxYear) || maxYear < minYear) {
    throw new RangeError(`年份区间非法：${String(minYear)}–${String(maxYear)}`);
  }
  const years: number[] = [];
  for (let year = minYear; year <= maxYear; year += 1) years.push(year);
  return years;
}

/** 闰年：4 年一闰，百年不闰，四百年再闰 */
export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * 某年某月的天数（month = 1–12）。2 月按闰年取 29 或 28，小月 30，大月 31。
 * 月份越界属于调用方 bug：抛错而不是静默返回 0/31（否则会画出错误的日列表）。
 */
export function daysInMonth(year: number, month: number): number {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`月份越界：${month}（应为 1–12）`);
  }
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
}

/**
 * 把「日」收进目标年月的天数范围：3 月 31 日切到 2 月 → 2 月 28（闰年 29）日，
 * 切到 4 月 → 30 日。未越界时原样返回（不把 28 硬拉成月末之外的值）。
 */
export function clampBirthdayDay(year: number, month: number, day: number): number {
  const max = daysInMonth(year, month);
  if (day < 1) return 1;
  return day > max ? max : day;
}

/** 日列的全部选项（1 … 该年该月的天数） */
export function buildBirthdayDays(year: number, month: number): number[] {
  const max = daysInMonth(year, month);
  const days: number[] = [];
  for (let day = 1; day <= max; day += 1) days.push(day);
  return days;
}

export interface BirthdaySelection {
  year: number;
  month: number;
  day: number;
}

/**
 * 打开面板时的默认定位：已有生日 → 定位到生日；没有（或脏数据）→ 定位到今天。
 * 生日年份早于可选范围（宝宝超过 10 岁）时收敛到最早可选年，日按该年该月收敛，
 * 保证三列索引一定落在选项内。
 *
 * range 可选：不传 = 出生日期的「今年往回 10 年 → 今年」窗口；倒数日编辑器
 * 传入含未来年份的区间（见 src/logic/countdown.ts 的编辑器）。
 */
export function birthdaySelectionFor(
  date: string | null,
  nowMs: number,
  offsetMinutes: number,
  range?: BirthdayYearRange,
): BirthdaySelection {
  const today = localParts(nowMs, offsetMinutes);
  const birthdayMs = birthdayStartMs(date, offsetMinutes);
  const parts = birthdayMs === null ? today : localParts(birthdayMs, offsetMinutes);
  const { minYear, maxYear } = range ?? birthdayYearRange(nowMs, offsetMinutes);
  const year = Math.min(Math.max(parts.year, minYear), maxYear);
  const month = parts.month;
  return { year, month, day: clampBirthdayDay(year, month, parts.day) };
}

/** 三列选择 → 存储格式 'YYYY-MM-DD'（数据层与备份契约的唯一写出入口） */
export function composeBirthday(selection: BirthdaySelection): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${String(selection.year).padStart(4, '0')}-${pad(selection.month)}-${pad(selection.day)}`;
}

/** 面板预览 / 档案页字段显示的文案：「2024年6月25日」 */
export function birthdayLabel(selection: BirthdaySelection): string {
  return `${selection.year}年${selection.month}月${selection.day}日`;
}

/**
 * 'YYYY-MM-DD' → 「2024年6月25日」；空串 / 非法日期 / 不存在的日历日返回 null
 * （档案页据此回退到「点此选择出生日期」占位文案）。
 */
export function formatBirthdayDate(date: string | null, offsetMinutes: number): string | null {
  const ms = birthdayStartMs(date, offsetMinutes);
  if (ms === null) return null;
  return birthdayLabel(localParts(ms, offsetMinutes));
}

/**
 * 选中日期是否为未来（未来 = 不得晚于今天）。
 * 口径与记录表单完全一致：复用 isFutureWheelPick（1 分钟容差），比较的是该本地日
 * 的零点——所以「今天」永远不算未来。保存前仍有 validateBirthday 兜底
 * （app/profile.tsx，diffCalendar 拒绝晚于今天的日期）。
 */
export function isFutureBirthday(
  selection: BirthdaySelection,
  nowMs: number,
  offsetMinutes: number,
): boolean {
  const ms = birthdayStartMs(composeBirthday(selection), offsetMinutes);
  if (ms === null) return false;
  return isFutureWheelPick(ms, nowMs);
}

/* ------------------------------ 滚轮文案 ------------------------------ */

export function birthdayYearLabel(year: number): string {
  return `${year}年`;
}

export function birthdayMonthLabel(month: number): string {
  return `${month}月`;
}

export function birthdayDayLabel(day: number): string {
  return `${day}日`;
}
