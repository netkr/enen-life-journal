/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  HISTORY_LIMIT,
  ageMonthsText,
  amountWithUnit,
  formatAmount,
  headlineText,
  historyPreview,
  latestMeasurement,
  measurementHistory,
  percentileLabel,
  sublineText,
  type MeasurementLike,
} from '../src/logic/growthSummary.ts';

/**
 * 生长曲线页「最新一次 / 测量历史」文案与取数（2026-11-22 改版第二轮）。
 *
 * 百分位取整约定：四舍五入到整数，舍入后 <1 → 「<P1」，>99 → 「>P99」
 * （P0 / P100 统计上不可达，显示出来会被误读成绝对垫底 / 绝对最高）。
 */

function m(over: Partial<MeasurementLike> & { recordId: string }): MeasurementLike {
  return {
    indicator: 'weight_for_age',
    ageMonths: 18.9,
    amount: 9.5,
    unit: 'kg',
    dateKey: '2026-11-20',
    percentile: 12.4,
    ...over,
  };
}

// ---------------------------------------------------------- 数值 / 单位

test('formatAmount：整数原样，小数最多两位', () => {
  assert.equal(formatAmount(9.5), '9.5');
  assert.equal(formatAmount(10), '10');
  assert.equal(formatAmount(9.456), '9.46');
});

test('amountWithUnit：有单位拼空格，无单位只给数值', () => {
  assert.equal(amountWithUnit({ amount: 9.5, unit: 'kg' }), '9.5 kg');
  assert.equal(amountWithUnit({ amount: 75, unit: null }), '75');
});

// ---------------------------------------------------------- 百分位文案

test('percentileLabel：四舍五入到整数', () => {
  assert.equal(percentileLabel(12.4), 'P12');
  assert.equal(percentileLabel(12.5), 'P13'); // 0.5 进位
  assert.equal(percentileLabel(0.6), 'P1');
  assert.equal(percentileLabel(99.4), 'P99');
});

test('percentileLabel：四舍五入边界——P0 截到 <P1、P100 截到 >P99', () => {
  // 0 与任何 <0.5 的值都舍入到 0 → 显示 <P1（不显示 P0）
  assert.equal(percentileLabel(0), '<P1');
  assert.equal(percentileLabel(0.4), '<P1');
  // 100 与任何 >=99.5 的值都舍入到 100 → 显示 >P99（不显示 P100）
  assert.equal(percentileLabel(100), '>P99');
  assert.equal(percentileLabel(99.5), '>P99');
  // 恰好落在 1 / 99 上仍是正常 P 值
  assert.equal(percentileLabel(0.5), 'P1');
  assert.equal(percentileLabel(98.5), 'P99');
});

test('percentileLabel：null / NaN → null（不显示百分位）', () => {
  assert.equal(percentileLabel(null), null);
  assert.equal(percentileLabel(Number.NaN), null);
  assert.equal(percentileLabel(Number.POSITIVE_INFINITY), null);
});

// ---------------------------------------------------------- 卡片文案

test('headlineText：正常值 → 「9.5 kg · 约 P12」', () => {
  assert.equal(headlineText(m({ recordId: 'r1' })), '9.5 kg · 约 P12');
});

test('headlineText：百分位为 null 时不显示百分位（也不出现「约」）', () => {
  const text = headlineText(m({ recordId: 'r1', percentile: null }));
  assert.equal(text, '9.5 kg');
  assert.ok(!text.includes('约'), '没有百分位时不得出现「约」字');
});

test('sublineText：「日期 · 月龄 月龄」，月龄保留 1 位小数', () => {
  assert.equal(sublineText(m({ recordId: 'r1' })), '2026-11-20 · 18.9 月龄');
  assert.equal(sublineText(m({ recordId: 'r2', ageMonths: 18 })), '2026-11-20 · 18 月龄');
});

test('ageMonthsText：整数不带小数点，小数保留 1 位', () => {
  assert.equal(ageMonthsText(18), '18');
  assert.equal(ageMonthsText(18.94), '18.9');
});

// ---------------------------------------------------------- 历史列表

test('measurementHistory：只列当前指标，按日期倒序', () => {
  const rows = measurementHistory(
    [
      m({ recordId: 'w-old', dateKey: '2026-01-05', ageMonths: 8.5 }),
      m({ recordId: 'w-new', dateKey: '2026-11-20' }),
      m({ recordId: 'h-mid', indicator: 'height_for_age', dateKey: '2026-06-01', amount: 75 }),
    ],
    'weight_for_age',
  );
  assert.deepEqual(
    rows.map((r) => r.recordId),
    ['w-new', 'w-old'],
  );
});

test('measurementHistory：同一天多条按 recordId 升序（结果确定）', () => {
  const rows = measurementHistory(
    [
      m({ recordId: 'b', dateKey: '2026-11-20' }),
      m({ recordId: 'a', dateKey: '2026-11-20' }),
    ],
    'weight_for_age',
  );
  assert.deepEqual(rows.map((r) => r.recordId), ['a', 'b']);
});

test('latestMeasurement：正常值取最近一次；没有测量点返回 null', () => {
  const rows = [
    m({ recordId: 'old', dateKey: '2026-01-05', ageMonths: 8.5 }),
    m({ recordId: 'new', dateKey: '2026-11-20' }),
  ];
  assert.equal(latestMeasurement(rows, 'weight_for_age')?.recordId, 'new');
  // 没有测量点（含「只有别的指标」）
  assert.equal(latestMeasurement([], 'weight_for_age'), null);
  assert.equal(
    latestMeasurement([m({ recordId: 'h1', indicator: 'height_for_age' })], 'weight_for_age'),
    null,
  );
});

test('historyPreview：不超过 10 条时全部显示、hiddenCount 为 0', () => {
  const rows = Array.from({ length: 10 }, (_, i) =>
    m({ recordId: `r${String(i).padStart(2, '0')}`, dateKey: `2026-01-${String(i + 1).padStart(2, '0')}` }),
  );
  const preview = historyPreview(rows, 'weight_for_age');
  assert.equal(preview.rows.length, 10);
  assert.equal(preview.hiddenCount, 0);
  // 首条是最新的（1 月 10 日）
  assert.equal(preview.rows[0].dateKey, '2026-01-10');
});

test('historyPreview：超过 10 条只给前 10 条 + hiddenCount', () => {
  const rows = Array.from({ length: 13 }, (_, i) =>
    m({ recordId: `r${String(i).padStart(2, '0')}`, dateKey: `2026-01-${String(i + 1).padStart(2, '0')}` }),
  );
  const preview = historyPreview(rows, 'weight_for_age');
  assert.equal(preview.rows.length, HISTORY_LIMIT);
  assert.equal(preview.hiddenCount, 3);
  // 前 10 条必须是最近的 10 条（1 月 13 日 … 1 月 4 日）
  assert.equal(preview.rows[0].dateKey, '2026-01-13');
  assert.equal(preview.rows[9].dateKey, '2026-01-04');
});
