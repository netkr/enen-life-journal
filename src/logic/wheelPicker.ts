/**
 * 底部滚轮时间面板的纯计算（2026-11-23：用户反馈「内置日期/时间选择器」）。
 *
 * 纯逻辑：不引入任何 React Native / Expo 模块（tests/purity.test.ts 守卫）。
 * 日期边界 / 墙上时间分量一律复用 src/logic/recordTime.ts 与 duration.ts 的口径
 * （localDayStart / localParts / composeLocalTime），不另写一套；
 * 时区用显式 offsetMinutes（相对 UTC 的偏移分钟数，+08:00 → 480），
 * 单测不受运行环境时区影响。
 *
 * 三列滚轮（日期 / 时 / 分）的全部索引 ↔ 时间戳换算都在这里，组件
 * src/components/DateTimeWheelSheet.tsx 只负责渲染与手势。
 */

import { formatClock } from './format.ts';
import {
  FUTURE_TOLERANCE_MS,
  birthdayStartMs,
  composeLocalTime,
  localDayStart,
  localParts,
} from './recordTime.ts';

const DAY_MS = 86_400_000;

/** 日期列最多渲染的天数：生日是脏数据（如 1900-01-01）时的防御上限（约 10 年） */
export const MAX_WHEEL_DAYS = 3_660;

/** 星期文案（getUTCDay 的 0 = 周日） */
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

export interface WheelDay {
  /** 该本地日的零点毫秒时间戳 */
  dayStartMs: number;
  /** 「今天」/「昨天」/「11月21日 周六」/「2025年12月30日 周二」（跨年带年份） */
  label: string;
}

/** 某个本地日零点的星期几（0 = 周日） */
function weekdayOf(dayStartMs: number, offsetMinutes: number): number {
  return new Date(dayStartMs + offsetMinutes * 60_000).getUTCDay();
}

/**
 * 日期列的文案：今天 / 昨天 / M月D日 周X；与「现在」不在同一自然年时带年份
 * （历史记录跨年时不会出现两个「11月21日」的歧义）。
 */
export function wheelDayLabel(dayStartMs: number, nowMs: number, offsetMinutes: number): string {
  const todayStart = localDayStart(nowMs, offsetMinutes);
  if (dayStartMs === todayStart) return '今天';
  if (dayStartMs === todayStart - DAY_MS) return '昨天';
  const p = localParts(dayStartMs, offsetMinutes);
  const weekday = WEEKDAYS[weekdayOf(dayStartMs, offsetMinutes)] ?? '';
  const yearPrefix = p.year === localParts(nowMs, offsetMinutes).year ? '' : `${p.year}年`;
  return `${yearPrefix}${p.month}月${p.day}日 ${weekday}`;
}

/**
 * 日期列的下界：宝宝生日当天零点；档案没填（或生日是脏数据）时取「今天往前 2 年」
 * （同月同日，2 月 29 日按目标年份的月末收敛）。
 */
export function wheelMinDayStart(
  nowMs: number,
  offsetMinutes: number,
  birthdayDate: string | null,
): number {
  const birthday = birthdayStartMs(birthdayDate, offsetMinutes);
  if (birthday !== null) return birthday;
  const p = localParts(nowMs, offsetMinutes);
  const year = p.year - 2;
  // Date.UTC(year, month, 0) = 该年该月的最后一天 → 闰日收敛到 2 月 28 日
  const daysInMonth = new Date(Date.UTC(year, p.month, 0)).getUTCDate();
  const day = Math.min(p.day, daysInMonth);
  return localDayStart(Date.UTC(year, p.month - 1, day) - offsetMinutes * 60_000, offsetMinutes);
}

/**
 * 日期列的全部选项：从下界到「今天」（含两端），升序，最后一项是今天。
 * 下界晚于今天时只给今天；跨度超过 MAX_WHEEL_DAYS 时只保留最近那段。
 */
export function buildWheelDays(params: {
  nowMs: number;
  offsetMinutes: number;
  minDayStartMs: number;
}): WheelDay[] {
  const { nowMs, offsetMinutes } = params;
  const todayStart = localDayStart(nowMs, offsetMinutes);
  const minStart = localDayStart(Math.min(params.minDayStartMs, todayStart), offsetMinutes);
  const spanDays = Math.floor((todayStart - minStart) / DAY_MS) + 1;
  const startMs =
    spanDays > MAX_WHEEL_DAYS ? todayStart - (MAX_WHEEL_DAYS - 1) * DAY_MS : minStart;

  const days: WheelDay[] = [];
  for (let dayStartMs = startMs; dayStartMs <= todayStart; dayStartMs += DAY_MS) {
    days.push({ dayStartMs, label: wheelDayLabel(dayStartMs, nowMs, offsetMinutes) });
  }
  return days;
}

/** 毫秒 → 日期列索引；越界（早于下界 / 晚于今天）夹到两端 */
export function dayIndexForMs(days: WheelDay[], ms: number, offsetMinutes: number): number {
  if (days.length === 0) return 0;
  const last = days.length - 1;
  const target = localDayStart(ms, offsetMinutes);
  if (target <= days[0].dayStartMs) return 0;
  if (target >= days[last].dayStartMs) return last;
  for (let i = last; i >= 0; i -= 1) {
    if (days[i].dayStartMs <= target) return i;
  }
  return 0;
}

/** 三列索引 → 绝对毫秒（本地日零点 + 时:分，口径同 recordTime.composeLocalTime） */
export function composeWheelMs(dayStartMs: number, hour: number, minute: number): number {
  return composeLocalTime(dayStartMs, hour, minute);
}

export interface WheelSelection {
  dayIndex: number;
  hourIndex: number;
  minuteIndex: number;
}

/** 绝对毫秒 → 三列初始索引（打开面板时的定位） */
export function wheelSelectionFor(
  ms: number,
  days: WheelDay[],
  offsetMinutes: number,
): WheelSelection {
  const p = localParts(ms, offsetMinutes);
  return {
    dayIndex: dayIndexForMs(days, ms, offsetMinutes),
    hourIndex: Math.min(Math.max(p.hour, 0), 23),
    minuteIndex: Math.min(Math.max(p.minute, 0), 59),
  };
}

/**
 * 选中时刻是否「未来」——与 recordTime 的校验口径完全一致
 * （容差 FUTURE_TOLERANCE_MS = 1 分钟）。开始时间 / 瞬时记录用它禁用「确定」。
 */
export function isFutureWheelPick(ms: number, nowMs: number): boolean {
  return ms > nowMs + FUTURE_TOLERANCE_MS;
}

/**
 * 结束时间面板的默认定位：已选过就用已选值（见调用方）；否则用「现在」，
 * 但不早于「开始时间 + 1 分钟」——否则刚建的进行中记录（开始 = 现在）一确认
 * 就会得到零时长，`resolveEndMs` 还会把它顺延成 24 小时。
 */
export function defaultEndPickMs(startMs: number, nowMs: number): number {
  const floor = startMs + 60_000;
  return nowMs >= floor ? nowMs : floor;
}

/** 滚轮里的一行文案（时 / 分两列固定 24 小时制，与「时（00–23）」一致） */
export function hourLabel(hour: number): string {
  return String(hour).padStart(2, '0');
}

/** 时:分文案（面板内预览用，跟随设置的 12 / 24 小时制） */
export function wheelClockLabel(
  ms: number,
  clockFormat: '12' | '24',
  offsetMinutes: number,
): string {
  return formatClock(ms, clockFormat, offsetMinutes);
}
