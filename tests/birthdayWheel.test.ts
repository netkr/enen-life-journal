/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  BIRTHDAY_YEARS_BACK,
  birthdayLabel,
  birthdayMonthLabel,
  birthdaySelectionFor,
  birthdayYearRange,
  buildBirthdayDays,
  buildBirthdayYears,
  clampBirthdayDay,
  composeBirthday,
  daysInMonth,
  formatBirthdayDate,
  isFutureBirthday,
  isLeapYear,
} from '../src/logic/birthdayWheel.ts';

/**
 * 出生日期滚轮（年 / 月 / 日）的纯计算（2026-11-24）。
 *
 * 时区一律显式传 +08:00（480），单测不受运行环境时区影响。
 * 每条规则都配负例（CLAUDE.md §4 硬规则 3）：年份范围 / 闰年 2 月 / 小月 30 天 /
 * 换月收敛到月末 / 未来日期 / 默认定位 / 存储格式补零。
 */

const OFFSET = 480; // +08:00
const MIN = 60_000;

/** 本地墙上时间（+08:00）→ 毫秒时间戳 */
const local = (y: number, m: number, d: number, h = 0, min = 0): number =>
  Date.UTC(y, m - 1, d, h, min) - OFFSET * MIN;

/* ------------------------------ 年份范围 ------------------------------ */

test('年份范围：今年往前 10 年到今年（11 个选项，升序，最后一项是今年）', () => {
  const now = local(2026, 11, 24, 10, 0);
  assert.deepEqual(birthdayYearRange(now, OFFSET), { minYear: 2016, maxYear: 2026 });
  const years = buildBirthdayYears(now, OFFSET);
  assert.equal(years.length, BIRTHDAY_YEARS_BACK + 1);
  assert.equal(years[0], 2016);
  assert.equal(years[years.length - 1], 2026);
  assert.deepEqual(years, [...years].sort((a, b) => a - b), '年份列必须升序');
});

test('年份范围负例：不能出现「今年 + 1」或「今年 - 11」', () => {
  const now = local(2026, 11, 24, 10, 0);
  const years = buildBirthdayYears(now, OFFSET);
  assert.ok(!years.includes(2027), '未来年份不能出现在年份列里');
  assert.ok(!years.includes(2015), '范围只有 10 年，第 11 年前不能出现');
  assert.notEqual(years[0], 2015);
  assert.notEqual(years[years.length - 1], 2027);
});

test('年份范围负例：跨年边界按本地日历年取（12 月 31 日 ≠ 次年）', () => {
  // 本地 2026-12-31 23:59（+08:00）——UTC 已经是 2026-12-31 15:59，仍是 2026
  const now = local(2026, 12, 31, 23, 59);
  assert.equal(birthdayYearRange(now, OFFSET).maxYear, 2026);
  // 本地 2027-01-01 00:01 才跳到 2027
  assert.equal(birthdayYearRange(local(2027, 1, 1, 0, 1), OFFSET).maxYear, 2027);
});

/* ------------------------------ 每月天数 ------------------------------ */

test('每月天数：闰年 2 月 29、平年 2 月 28、小月 30、大月 31', () => {
  assert.equal(daysInMonth(2024, 1), 31);
  assert.equal(daysInMonth(2024, 2), 29, '2024 是闰年');
  assert.equal(daysInMonth(2025, 2), 28, '2025 是平年');
  assert.equal(daysInMonth(2024, 3), 31);
  assert.equal(daysInMonth(2024, 4), 30, '4 月是小月');
  assert.equal(daysInMonth(2024, 6), 30, '6 月是小月');
  assert.equal(daysInMonth(2024, 9), 30, '9 月是小月');
  assert.equal(daysInMonth(2024, 11), 30, '11 月是小月');
  assert.equal(daysInMonth(2024, 12), 31);
});

test('每月天数负例：平年 2 月不能给出 29 天', () => {
  assert.notEqual(daysInMonth(2025, 2), 29);
  assert.ok(!buildBirthdayDays(2025, 2).includes(29), '平年 2 月的日列不能有 29 日');
  assert.ok(buildBirthdayDays(2024, 2).includes(29), '闰年 2 月的日列必须有 29 日');
});

test('每月天数负例：世纪闰年规则（1900 平年 / 2000 闰年）', () => {
  assert.equal(isLeapYear(1900), false, '1900 能被 4 整除但不是闰年（百年不闰）');
  assert.equal(daysInMonth(1900, 2), 28);
  assert.equal(isLeapYear(2000), true, '2000 能被 400 整除（四百年再闰）');
  assert.equal(daysInMonth(2000, 2), 29);
});

test('每月天数负例：月份越界必须抛错，不能静默给出 31 天', () => {
  assert.throws(() => daysInMonth(2024, 0), RangeError);
  assert.throws(() => daysInMonth(2024, 13), RangeError);
});

/* ------------------------------ 换月收敛 ------------------------------ */

test('换月收敛：3 月 31 日切到 2 月 → 2 月 28 日（闰年 29 日）', () => {
  assert.equal(clampBirthdayDay(2025, 2, 31), 28, '平年 2 月收敛到 28');
  assert.equal(clampBirthdayDay(2024, 2, 31), 29, '闰年 2 月收敛到 29');
  assert.equal(clampBirthdayDay(2025, 4, 31), 30, '4 月收敛到 30');
});

test('换月收敛负例：未越界的日不能被拉到月末', () => {
  assert.equal(clampBirthdayDay(2025, 3, 28), 28, '3 月 28 日保持 28，不能变成 31');
  assert.equal(clampBirthdayDay(2025, 2, 15), 15);
  assert.notEqual(clampBirthdayDay(2025, 3, 28), 31);
});

/* ------------------------------ 默认定位 ------------------------------ */

test('默认定位：已有生日 → 定位到生日', () => {
  const now = local(2026, 11, 24, 10, 0);
  assert.deepEqual(birthdaySelectionFor('2024-06-25', now, OFFSET), {
    year: 2024,
    month: 6,
    day: 25,
  });
});

test('默认定位：没有生日 → 定位到今天', () => {
  const now = local(2026, 11, 24, 10, 0);
  assert.deepEqual(birthdaySelectionFor(null, now, OFFSET), { year: 2026, month: 11, day: 24 });
  // 今天恰好是 2 月 29 日（闰日）也不能被收敛掉
  assert.deepEqual(birthdaySelectionFor(null, local(2024, 2, 29, 9, 0), OFFSET), {
    year: 2024,
    month: 2,
    day: 29,
  });
});

test('默认定位负例：空串 / 非法格式 / 不存在的日历日 → 回退到今天（不抛错）', () => {
  const now = local(2026, 11, 24, 10, 0);
  const today = { year: 2026, month: 11, day: 24 };
  assert.deepEqual(birthdaySelectionFor('', now, OFFSET), today);
  assert.deepEqual(birthdaySelectionFor('2025/06/25', now, OFFSET), today);
  assert.deepEqual(birthdaySelectionFor('2025-02-30', now, OFFSET), today, '2 月 30 日不存在');
});

test('默认定位负例：生日早于 10 年窗口 → 收敛到最早可选年，日随该月收敛', () => {
  const now = local(2026, 11, 24, 10, 0);
  const sel = birthdaySelectionFor('2010-01-31', now, OFFSET);
  assert.equal(sel.year, 2016, '最早可选年 = 今年 - 10');
  assert.equal(sel.month, 1);
  assert.equal(sel.day, 31);
  assert.ok(sel.year >= 2016);
});

/* ------------------------------ 未来日期 ------------------------------ */

test('未来判定：今天不是未来，明天是未来', () => {
  const now = local(2026, 11, 24, 10, 0);
  assert.equal(isFutureBirthday({ year: 2026, month: 11, day: 24 }, now, OFFSET), false);
  assert.equal(isFutureBirthday({ year: 2026, month: 11, day: 25 }, now, OFFSET), true);
});

test('未来判定负例：过去日期 / 今年年初都不能被判成未来', () => {
  const now = local(2026, 11, 24, 10, 0);
  assert.equal(isFutureBirthday({ year: 2026, month: 11, day: 23 }, now, OFFSET), false);
  assert.equal(isFutureBirthday({ year: 2026, month: 1, day: 1 }, now, OFFSET), false);
  assert.equal(isFutureBirthday({ year: 2024, month: 6, day: 25 }, now, OFFSET), false);
});

test('未来判定负例：今天 00:01 选明天 → 未来（零点比较，不是「今天 + 1 分钟」）', () => {
  const now = local(2026, 11, 24, 0, 1);
  assert.equal(isFutureBirthday({ year: 2026, month: 11, day: 25 }, now, OFFSET), true);
  // 同一天 23:59 选今天仍然合法
  assert.equal(isFutureBirthday({ year: 2026, month: 11, day: 24 }, local(2026, 11, 24, 23, 59), OFFSET), false);
});

/* ------------------------------ 存储格式 ------------------------------ */

test('存储格式：三列 → YYYY-MM-DD（月 / 日补零）', () => {
  assert.equal(composeBirthday({ year: 2024, month: 6, day: 25 }), '2024-06-25');
  assert.equal(composeBirthday({ year: 2025, month: 1, day: 5 }), '2025-01-05');
  assert.equal(composeBirthday({ year: 2016, month: 12, day: 31 }), '2016-12-31');
});

test('存储格式负例：不能输出未补零的月 / 日（数据层与备份契约要求两位）', () => {
  const out = composeBirthday({ year: 2025, month: 3, day: 7 });
  assert.equal(out, '2025-03-07');
  assert.notEqual(out, '2025-3-7');
  assert.match(out, /^\d{4}-\d{2}-\d{2}$/);
});

/* ------------------------------ 显示文案 ------------------------------ */

test('显示文案：「2026年11月24日」/「2024年6月25日」', () => {
  assert.equal(birthdayLabel({ year: 2026, month: 11, day: 24 }), '2026年11月24日');
  assert.equal(birthdayLabel({ year: 2024, month: 6, day: 25 }), '2024年6月25日');
  assert.equal(birthdayMonthLabel(6), '6月');
});

test('显示文案负例：非法 / 不存在的日期返回 null（回退占位文案，不抛错）', () => {
  assert.equal(formatBirthdayDate('', OFFSET), null);
  assert.equal(formatBirthdayDate(null, OFFSET), null);
  assert.equal(formatBirthdayDate('2025-02-30', OFFSET), null);
  assert.equal(formatBirthdayDate('2024-06-25', OFFSET), '2024年6月25日');
});
