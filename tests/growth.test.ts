/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildGrowthPoints,
  clampToY,
  computeChartGeometry,
  pointDetailText,
  sexOfGender,
  xMaxFor,
  xTicksFor,
  yDomainFor,
  yTicksFor,
  measurementAge,
  type GrowthPoint,
} from '../src/components/growthModel.ts';
import type { RecordRow } from '../src/db/types.ts';

const DAY_MS = 86_400_000;

/** 造一条测量记录（只填本模型关心的字段） */
function rec(
  id: string,
  typeId: string,
  ageDays: number,
  amount: number | null,
  unit: string | null = 'kg',
): RecordRow {
  return {
    id,
    type_id: typeId,
    // 固定纪元起算，避免依赖今天（birthday 1970-01-01 + ageDays 天）
    started_at: Date.UTC(1970, 0, 1) + ageDays * DAY_MS + 12 * 3_600_000,
    ended_at: null,
    amount,
    unit,
    count: null,
    side: null,
    detail: null,
    note: null,
    created_at: 0,
    updated_at: 0,
    is_deleted: 0,
  };
}

// ------------------------------------------------------------ 性别映射

test('sexOfGender：boy/girl 原样，其余（含 null / 未知值）为未设置', () => {
  assert.equal(sexOfGender('boy'), 'boy');
  assert.equal(sexOfGender('girl'), 'girl');
  assert.equal(sexOfGender(null), null);
  assert.equal(sexOfGender(undefined), null);
  assert.equal(sexOfGender(''), null);
  assert.equal(sexOfGender('male'), null);
});

// ------------------------------------------------------------ 月龄计算

test('measurementAge：整月按日历计，月内小数 = 天数/30.4375', () => {
  const at = (ageDays: number) => Date.UTC(1970, 0, 1) + ageDays * DAY_MS + 12 * 3_600_000;
  const zero = measurementAge('1970-01-01', at(0));
  assert.ok(zero !== null);
  assert.equal(zero.ageMonths, 0);
  assert.equal(zero.dateKey, '1970-01-01');

  const one = measurementAge('1970-01-01', at(31)); // 1970-02-01 = 满 1 个月
  assert.ok(one !== null);
  assert.ok(Math.abs(one.ageMonths - 1) < 1e-9);

  const mid = measurementAge('1970-01-01', at(31 + 15)); // 1 个月零 15 天
  assert.ok(mid !== null);
  assert.ok(Math.abs(mid.ageMonths - (1 + 15 / 30.4375)) < 1e-9);
});

test('measurementAge：月末收敛（1/31 + 1 个月 = 2/28 = 满 1 个月）', () => {
  const at = Date.UTC(1970, 0, 31) + 12 * 3_600_000; // 1970-01-31
  const birthday = '1969-12-31';
  const age = measurementAge(birthday, at);
  assert.ok(age !== null);
  assert.ok(Math.abs(age.ageMonths - 1) < 1e-9);
});

test('measurementAge：测量早于生日 → null（不画负月龄点）', () => {
  assert.equal(measurementAge('1970-01-01', Date.UTC(1969, 11, 1)), null);
});

// ------------------------------------------------------------ 点构建

test('buildGrowthPoints：过滤非生长类型 / 缺失与非正数值，按月龄升序', () => {
  const records = [
    rec('r-sleep', 'sleep', 10, null), // 非生长类型
    rec('r-a', 'weight', 10, 3.4),
    rec('r-b', 'weight', 5, 0), // 非正 → 过滤
    rec('r-c', 'weight', 7, null), // 缺 amount → 过滤
    rec('r-d', 'height', 12, 55.2, 'cm'),
    rec('r-e', 'weight', 2, NaN), // 非有限 → 过滤
  ];
  const points = buildGrowthPoints(records, '1970-01-01', 'boy');
  assert.deepEqual(
    points.map((p) => p.recordId),
    ['r-a', 'r-d'],
  );
  assert.ok(points[0].ageMonths < points[1].ageMonths);
  assert.equal(points[0].indicator, 'weight_for_age');
  assert.equal(points[1].indicator, 'height_for_age');
});

test('buildGrowthPoints：超出 WHO 覆盖（>60 月）的点被丢弃（无对照可画）', () => {
  const points = buildGrowthPoints([rec('r-old', 'weight', 61 * 31, 15)], '1970-01-01', 'boy');
  assert.equal(points.length, 0);
});

test('buildGrowthPoints：百分位由 percentileOf 计算（男宝 0 月 3.3kg ≈ P50）', () => {
  const points = buildGrowthPoints([rec('r', 'weight', 0, 3.3)], '1970-01-01', 'boy');
  assert.equal(points.length, 1);
  assert.ok(Math.abs(points[0].percentile - 50) < 10, `百分位应接近 50，实际 ${points[0].percentile}`);
});

// ------------------------------------------------------------ 横轴裁剪

test('xMaxFor：无点默认 12 月；有点按 ceil(max) 且夹在 [6, 60]', () => {
  assert.equal(xMaxFor([], 'weight_for_age'), 12);
  const p = (indicator: 'weight_for_age' | 'height_for_age', ageMonths: number): GrowthPoint => ({
    recordId: 'x',
    indicator,
    ageMonths,
    value: 1,
    unit: 'kg',
    dateKey: '1970-01-01',
    percentile: 50,
  });
  assert.equal(xMaxFor([p('weight_for_age', 18.2)], 'weight_for_age'), 19);
  assert.equal(xMaxFor([p('weight_for_age', 2)], 'weight_for_age'), 6);
  assert.equal(xMaxFor([p('weight_for_age', 59.5)], 'weight_for_age'), 60);
  // 只看当前指标的点
  assert.equal(xMaxFor([p('height_for_age', 40)], 'weight_for_age'), 12);
});

// ------------------------------------------------------------ 纵轴定标与夹取

test('yDomainFor：P3~P97 包络 + 上下各 8% 边距；倒置区间抛错', () => {
  const d = yDomainFor(3.0, 11.8);
  const pad = (11.8 - 3.0) * 0.08;
  assert.ok(Math.abs(d.min - (3.0 - pad)) < 1e-9);
  assert.ok(Math.abs(d.max - (11.8 + pad)) < 1e-9);
  assert.throws(() => yDomainFor(5, 5));
  assert.throws(() => yDomainFor(6, 5));
});

test('clampToY：范围内原值；高于上限/低于下限夹到边缘并标注方向', () => {
  assert.deepEqual(clampToY(5, 3, 10), { y: 5, state: 'in' });
  assert.deepEqual(clampToY(12, 3, 10), { y: 10, state: 'above' });
  assert.deepEqual(clampToY(1, 3, 10), { y: 3, state: 'below' });
});

test('computeChartGeometry：samples 为 5 条线 × (xMax+1) 个月，包络单调覆盖', () => {
  const geom = computeChartGeometry('weight_for_age', 'boy', []);
  assert.equal(geom.xMax, 12);
  assert.equal(geom.samples.length, 13);
  for (const row of geom.samples) {
    assert.equal(row.length, 5);
    assert.ok(row[0] < row[2] && row[2] < row[4], 'P3 < P50 < P97');
  }
  // 纵轴范围必须包住全部采样值（含边距）
  const all = geom.samples.flat();
  assert.ok(geom.yDomain.min <= Math.min(...all));
  assert.ok(geom.yDomain.max >= Math.max(...all));
});

// ------------------------------------------------------------ 详情文案

test('pointDetailText：数值 + 单位 + 百分位 + 月龄；越界标注「超出参考范围」', () => {
  const base: GrowthPoint = {
    recordId: 'r',
    indicator: 'weight_for_age',
    ageMonths: 18.8,
    value: 9.5,
    unit: 'kg',
    dateKey: '1970-01-01',
    percentile: 25.4,
  };
  const inText = pointDetailText(base, '体重', '1岁6个月零24天', 'in');
  assert.equal(inText, '体重 9.5 kg · P25 · 1岁6个月零24天');
  const outText = pointDetailText({ ...base, value: 30 }, '体重', '1岁6个月零24天', 'above');
  assert.ok(outText.includes('30 kg') && outText.includes('超出参考范围'));
  const noUnit = pointDetailText({ ...base, unit: null }, '体重', '5个月', 'in');
  assert.ok(!noUnit.includes('undefined') && noUnit.startsWith('体重 9.5 ·'));
});

// ------------------------------------------------------------ 坐标轴刻度

test('yTicksFor：体重 0~19 月实测域 → 步长 2.5 的 5 条等距刻度，全部落在范围内', () => {
  // 域来自 computeChartGeometry（weight_for_age/boy，xMax=19）：
  // P3~P97 包络 + 8% 边距 = [1.608, 14.641]
  const ticks = yTicksFor(1.608, 14.641);
  assert.deepEqual(ticks, [2.5, 5, 7.5, 10, 12.5]);
  const step = ticks[1] - ticks[0];
  for (let i = 1; i < ticks.length; i++) {
    assert.ok(Math.abs(ticks[i] - ticks[i - 1] - step) < 1e-9, '刻度必须等距');
  }
  assert.ok(ticks[0] >= 1.608 && ticks[ticks.length - 1] <= 14.641);
});

test('yTicksFor：身高 0~19 月实测域 → 步长 10；头围 0~12 月同距取更粗档', () => {
  // 身高（xMax=19，域 [42.956, 91.792]）：步长 10 → 5 条
  assert.deepEqual(yTicksFor(42.956, 91.792), [50, 60, 70, 80, 90]);
  // 头围（xMax=12，域 [30.760, 49.795]）：步长 5 → 3 条与步长 2.5 → 7 条
  // 距目标 5 等距，取更粗的一档（3 条，避免 7 条网格线过密）
  assert.deepEqual(yTicksFor(30.76, 49.795), [35, 40, 45]);
});

test('yTicksFor：非法范围抛错（与 yDomainFor 一致的防御）', () => {
  assert.throws(() => yTicksFor(5, 5));
  assert.throws(() => yTicksFor(6, 5));
  assert.throws(() => yTicksFor(NaN, 10));
});

test('xTicksFor：整齐步长等距铺开，不拿 xMax 硬凑末刻度', () => {
  // 19 月（冒烟场景）：步长 3 → 0..18，最后一格不再出现 16→19 的窄格
  assert.deepEqual(xTicksFor(19), [0, 3, 6, 9, 12, 15, 18]);
  // 12 月（默认域）：步长 2 → 全覆盖到末刻度
  assert.deepEqual(xTicksFor(12), [0, 2, 4, 6, 8, 10, 12]);
  assert.deepEqual(xTicksFor(6), [0, 1, 2, 3, 4, 5, 6]);
  // 60 月：步长 12
  assert.deepEqual(xTicksFor(60), [0, 12, 24, 36, 48, 60]);
  // 7 月：末刻度取 ≤ xMax 的最大整步倍数（不硬凑出 0/2/4/6/7 的窄格）
  assert.deepEqual(xTicksFor(7), [0, 2, 4, 6]);
  for (const xMax of [6, 7, 9, 12, 19, 24, 60]) {
    const ticks = xTicksFor(xMax);
    const step = ticks[1] - ticks[0];
    for (let i = 1; i < ticks.length; i++) {
      assert.equal(ticks[i] - ticks[i - 1], step, '横轴刻度必须等距');
    }
    assert.ok(ticks[0] === 0, '横轴从 0 起');
    assert.ok(ticks[ticks.length - 1] <= xMax, '末刻度不越界');
    assert.ok(xMax - ticks[ticks.length - 1] < step, '刻度覆盖到数据范围末尾（不足一个步长）');
  }
  assert.throws(() => xTicksFor(0));
  assert.throws(() => xTicksFor(12.5));
});
