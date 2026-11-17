/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ageTextFor, diffCalendar } from '../src/logic/age.ts';

interface AgeCase {
  name: string;
  birthday: string;
  on: string;
  years: number;
  months: number;
  days: number;
  totalDays?: number;
  text: string;
}

const cases: readonly AgeCase[] = [
  { name: '当天出生（0 天）', birthday: '2025-06-15', on: '2025-06-15', years: 0, months: 0, days: 0, totalDays: 0, text: '0天' },
  { name: '1/31 → 2/28（月末收敛）', birthday: '2025-01-31', on: '2025-02-28', years: 0, months: 1, days: 0, totalDays: 28, text: '1个月' },
  { name: '1/31 → 3/1（跨月借用）', birthday: '2025-01-31', on: '2025-03-01', years: 0, months: 1, days: 1, totalDays: 29, text: '1个月零1天' },
  { name: '闰年出生 2024-02-29 → 2024-03-01', birthday: '2024-02-29', on: '2024-03-01', years: 0, months: 0, days: 1, totalDays: 1, text: '1天' },
  { name: '闰年出生满 1 个月 2024-02-29 → 2024-03-29', birthday: '2024-02-29', on: '2024-03-29', years: 0, months: 1, days: 0, totalDays: 29, text: '1个月' },
  { name: '闰年出生满 1 岁（2025 无 2/29，收敛到 2/28）', birthday: '2024-02-29', on: '2025-02-28', years: 1, months: 0, days: 0, totalDays: 365, text: '1岁' },
  { name: '闰年出生满 1 岁次日', birthday: '2024-02-29', on: '2025-03-01', years: 1, months: 0, days: 1, totalDays: 366, text: '1岁零1天' },
  { name: '闰年出生满 4 岁（2028 有 2/29）', birthday: '2024-02-29', on: '2028-02-29', years: 4, months: 0, days: 0, totalDays: 1461, text: '4岁' },
  { name: '8/31 出生在 9 月（无 31 日）', birthday: '2025-08-31', on: '2025-09-30', years: 0, months: 1, days: 0, totalDays: 30, text: '1个月' },
  { name: '8/31 → 9/29（锚点 9/30 晚于比较日，回退为 0 个月）', birthday: '2025-08-31', on: '2025-09-29', years: 0, months: 0, days: 29, totalDays: 29, text: '29天' },
  { name: '8/31 出生到 10/1（1个月零1天）', birthday: '2025-08-31', on: '2025-10-01', years: 0, months: 1, days: 1, totalDays: 31, text: '1个月零1天' },
  { name: '满 1 岁当天（Y=0 且 Z=0 → X岁）', birthday: '2024-01-15', on: '2025-01-15', years: 1, months: 0, days: 0, totalDays: 366, text: '1岁' },
  { name: '满 1 岁又整 1 个月（Z=0 → X岁Y个月）', birthday: '2024-01-15', on: '2025-02-15', years: 1, months: 1, days: 0, totalDays: 397, text: '1岁1个月' },
  { name: '满 1 岁零 N 天（Y=0 → X岁零Z天）', birthday: '2024-01-15', on: '2025-01-20', years: 1, months: 0, days: 5, totalDays: 371, text: '1岁零5天' },
  { name: '常规 1岁2个月零10天', birthday: '2024-03-10', on: '2025-05-20', years: 1, months: 2, days: 10, totalDays: 436, text: '1岁2个月零10天' },
  { name: '跨两年 2岁2个月零25天', birthday: '2023-05-20', on: '2025-08-14', years: 2, months: 2, days: 25, totalDays: 817, text: '2岁2个月零25天' },
  { name: '回归：1岁5个月零23天（依据：对标 App 显示 1岁6个月零23天）', birthday: '2024-05-10', on: '2025-11-02', years: 1, months: 5, days: 23, totalDays: 541, text: '1岁5个月零23天' },
  { name: '满 1 个月当天', birthday: '2025-01-15', on: '2025-02-15', years: 0, months: 1, days: 0, totalDays: 31, text: '1个月' },
  { name: '未满 1 个月（X天）', birthday: '2025-01-15', on: '2025-02-05', years: 0, months: 0, days: 21, totalDays: 21, text: '21天' },
];

for (const c of cases) {
  test(`年龄：${c.name}`, () => {
    const parts = diffCalendar(c.birthday, c.on);
    assert.deepEqual(
      { years: parts.years, months: parts.months, days: parts.days },
      { years: c.years, months: c.months, days: c.days },
    );
    if (c.totalDays !== undefined) assert.equal(parts.totalDays, c.totalDays);
    assert.equal(ageTextFor(c.birthday, c.on), c.text);
  });
}

test('年龄：生日晚于比较日 → 抛错', () => {
  assert.throws(() => diffCalendar('2025-06-01', '2025-05-31'), /早于/);
});

test('年龄：非法日期 → 抛错（格式错误 / 不存在的日历日）', () => {
  assert.throws(() => diffCalendar('2025-6-1', '2025-06-02'), /YYYY-MM-DD/);
  assert.throws(() => diffCalendar('2025-02-30', '2025-06-02'), /不存在/);
});
