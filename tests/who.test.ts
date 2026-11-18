/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
// M3a-2：数据模块由 who-lms.json（import attributes）改为 who-lms.ts（普通导入，
// Metro 不支持导入属性）；此文件是唯一按形状直读数据的测试，同步改导入与
// 取值路径（统一 segments 后单段指标也经 .segments[0]），断言语义不变。
import { WHO_LMS as whoLms } from '../src/data/who-lms.ts';
import {
  PERCENTILE_LINES,
  curveValues,
  lmsAt,
  percentileFromZ,
  percentileOf,
  valueAtZ,
  zScore,
} from '../src/logic/who.ts';
import type { Indicator, Sex } from '../src/logic/who.ts';

/**
 * 判据（与 scripts/build_who_lms.py 一致）：用官方 L/M/S 算出的值，
 * 四舍五入到官方表单元格的实际小数位数 d 后必须与表值相同，即
 * |计算值 − 表值| ≤ 0.5·10^-d + 1e-9。
 */
const boundOf = (d: number): number => 0.5 * 10 ** -d + 1e-9;

// ------------------------------------------------------------- 官方值回代

interface OfficialCase {
  name: string;
  indicator: Indicator;
  sex: Sex;
  ageMonths: number;
  z: number;
  /** 官方表单元格值（z-score 表 SD* 列，抄自 WHO xlsx） */
  official: number;
  /** 该单元格的实际小数位数 */
  d: number;
}

// 官方值抄自 who-raw/ 下的 WHO xlsx（z-score 表；d 按单元格字符串）
const officialCases: readonly OfficialCase[] = [
  { name: 'wfa 男孩 0 月 SD3neg', indicator: 'weight_for_age', sex: 'boy', ageMonths: 0, z: -3, official: 2.1, d: 1 },
  { name: 'wfa 男孩 0 月 SD0（中位数）', indicator: 'weight_for_age', sex: 'boy', ageMonths: 0, z: 0, official: 3.3, d: 1 },
  { name: 'wfa 男孩 0 月 SD3', indicator: 'weight_for_age', sex: 'boy', ageMonths: 0, z: 3, official: 5.0, d: 1 },
  { name: 'wfa 男孩 12 月 SD2neg', indicator: 'weight_for_age', sex: 'boy', ageMonths: 12, z: -2, official: 7.7, d: 1 },
  { name: 'wfa 男孩 12 月 SD1', indicator: 'weight_for_age', sex: 'boy', ageMonths: 12, z: 1, official: 10.8, d: 1 },
  { name: 'wfa 男孩 12 月 SD2（整数字面 12 → d=0）', indicator: 'weight_for_age', sex: 'boy', ageMonths: 12, z: 2, official: 12, d: 0 },
  { name: 'wfa 男孩 60 月 SD1neg（整数字面 16 → d=0）', indicator: 'weight_for_age', sex: 'boy', ageMonths: 60, z: -1, official: 16, d: 0 },
  { name: 'wfa 男孩 60 月 SD1（整数字面 21 → d=0）', indicator: 'weight_for_age', sex: 'boy', ageMonths: 60, z: 1, official: 21, d: 0 },
  { name: 'wfa 女孩 0 月 SD2neg', indicator: 'weight_for_age', sex: 'girl', ageMonths: 0, z: -2, official: 2.4, d: 1 },
  { name: 'wfa 女孩 0 月 SD1', indicator: 'weight_for_age', sex: 'girl', ageMonths: 0, z: 1, official: 3.7, d: 1 },
  { name: 'hcfa 女孩 0 月 SD3neg', indicator: 'head_circumference_for_age', sex: 'girl', ageMonths: 0, z: -3, official: 30.3, d: 1 },
  { name: 'hcfa 女孩 0 月 SD0', indicator: 'head_circumference_for_age', sex: 'girl', ageMonths: 0, z: 0, official: 33.9, d: 1 },
  { name: 'hcfa 女孩 0 月 SD3', indicator: 'head_circumference_for_age', sex: 'girl', ageMonths: 0, z: 3, official: 37.4, d: 1 },
  { name: 'lhfa 男孩 23 月 SD0（第一段：躺卧身长）', indicator: 'height_for_age', sex: 'boy', ageMonths: 23, z: 0, official: 86.9, d: 1 },
  { name: 'lhfa 男孩 24 月 SD1neg（第二段：站立身高）', indicator: 'height_for_age', sex: 'boy', ageMonths: 24, z: -1, official: 84.1, d: 1 },
  { name: 'lhfa 男孩 24 月 SD3', indicator: 'height_for_age', sex: 'boy', ageMonths: 24, z: 3, official: 96.3, d: 1 },
  { name: 'lhfa 女孩 24 月 SD0', indicator: 'height_for_age', sex: 'girl', ageMonths: 24, z: 0, official: 85.7, d: 1 },
  { name: 'lhfa 女孩 24 月 SD2', indicator: 'height_for_age', sex: 'girl', ageMonths: 24, z: 2, official: 92.2, d: 1 },
];

for (const c of officialCases) {
  test(`官方值回代（逐格精度判据）：${c.name}`, () => {
    const v = valueAtZ(c.indicator, c.sex, c.ageMonths, c.z);
    assert.ok(v !== null, 'valueAtZ 不应为 null');
    assert.ok(
      Math.abs(v - c.official) <= boundOf(c.d),
      `计算值 ${v} 与官方值 ${c.official} 的误差超出 0.5·10^-${c.d}`,
    );
  });
}

// ------------------------------------------- 参考线 vs 官方百分位表（交叉验证 probit）

interface CurveCase {
  name: string;
  indicator: Indicator;
  sex: Sex;
  ageMonths: number;
  /** 官方百分位表 P3/P15/P50/P85/P97（抄自 WHO xlsx） */
  official: readonly [number, number, number, number, number];
}

const curveCases: readonly CurveCase[] = [
  { name: 'wfa 男孩 0 月', indicator: 'weight_for_age', sex: 'boy', ageMonths: 0, official: [2.5, 2.9, 3.3, 3.9, 4.3] },
  { name: 'wfa 女孩 0 月', indicator: 'weight_for_age', sex: 'girl', ageMonths: 0, official: [2.4, 2.8, 3.2, 3.7, 4.2] },
  { name: 'wfa 男孩 12 月', indicator: 'weight_for_age', sex: 'boy', ageMonths: 12, official: [7.8, 8.6, 9.6, 10.8, 11.8] },
  { name: 'hcfa 女孩 0 月', indicator: 'head_circumference_for_age', sex: 'girl', ageMonths: 0, official: [31.7, 32.7, 33.9, 35.1, 36.1] },
  { name: 'lhfa 男孩 24 月（第二段）', indicator: 'height_for_age', sex: 'boy', ageMonths: 24, official: [81.4, 83.9, 87.1, 90.3, 92.9] },
];

for (const c of curveCases) {
  test(`curveValues 复现官方百分位表：${c.name}`, () => {
    const curves = curveValues(c.indicator, c.sex, c.ageMonths);
    assert.ok(curves !== null, 'curveValues 不应为 null');
    assert.equal(curves.length, PERCENTILE_LINES.length);
    curves.forEach((v, i) => {
      assert.ok(
        Math.abs(v - c.official[i]) <= boundOf(1),
        `P${PERCENTILE_LINES[i]} 计算值 ${v} 与官方值 ${c.official[i]} 的误差超出 0.05`,
      );
    });
  });
}

// ------------------------------------------------------------ z 与 X 互为逆

const inverseCases: readonly {
  indicator: Indicator; sex: Sex; ageMonths: number; z: number;
}[] = [
  { indicator: 'weight_for_age', sex: 'boy', ageMonths: 13.5, z: -2.5 },
  { indicator: 'weight_for_age', sex: 'girl', ageMonths: 0, z: 0 },
  { indicator: 'head_circumference_for_age', sex: 'girl', ageMonths: 40, z: 1.7 },
  { indicator: 'height_for_age', sex: 'boy', ageMonths: 23.5, z: 0.3 },
  { indicator: 'height_for_age', sex: 'girl', ageMonths: 30, z: -1.9 },
  { indicator: 'weight_for_age', sex: 'boy', ageMonths: 59.5, z: 2.9 },
];

for (const c of inverseCases) {
  test(`zScore 与 valueAtZ 互为逆：${c.indicator}/${c.sex}/月${c.ageMonths}/z=${c.z}`, () => {
    const v = valueAtZ(c.indicator, c.sex, c.ageMonths, c.z);
    assert.ok(v !== null && v > 0, 'valueAtZ 应为正数');
    const zBack = zScore(c.indicator, c.sex, c.ageMonths, v);
    assert.ok(zBack !== null, 'zScore 不应为 null');
    assert.ok(
      Math.abs(zBack - c.z) < 1e-9,
      `往返误差 |${zBack} − ${c.z}| 应 < 1e-9`,
    );
  });
}

// ------------------------------------------------------------ 正态 CDF 近似

test('percentileFromZ(0) ≈ 50（容差 0.001）', () => {
  assert.ok(Math.abs(percentileFromZ(0) - 50) <= 0.001);
});

test('percentileFromZ(1.8808) ≈ 97（容差 0.01；1.8808 = Φ⁻¹(0.97)）', () => {
  assert.ok(Math.abs(percentileFromZ(1.8808) - 97) <= 0.01);
});

test('percentileFromZ(-1.0364) ≈ 15（容差 0.01；-1.0364 = Φ⁻¹(0.15)）', () => {
  assert.ok(Math.abs(percentileFromZ(-1.0364) - 15) <= 0.01);
});

test('z=0 的值（中位数）的百分位 ≈ 50', () => {
  const v = valueAtZ('weight_for_age', 'boy', 7, 0);
  assert.ok(v !== null);
  const p = percentileOf('weight_for_age', 'boy', 7, v);
  assert.ok(p !== null);
  assert.ok(Math.abs(p - 50) <= 1e-6);
});

// ------------------------------------------------------------ 单调性与插值

test('valueAtZ 对 z 严格单调递增（wfa 男孩 20 月，z=-3..3）', () => {
  let prev: number | null = null;
  for (let z = -3; z <= 3.0001; z += 0.5) {
    const v = valueAtZ('weight_for_age', 'boy', 20, z);
    assert.ok(v !== null);
    if (prev !== null) assert.ok(v > prev, `z=${z} 时值 ${v} 应大于前值 ${prev}`);
    prev = v;
  }
});

test('valueAtZ 对 z 严格单调递增（hcfa 女孩 33 月，z=-3..3）', () => {
  let prev: number | null = null;
  for (let z = -3; z <= 3.0001; z += 0.5) {
    const v = valueAtZ('head_circumference_for_age', 'girl', 33, z);
    assert.ok(v !== null);
    if (prev !== null) assert.ok(v > prev, `z=${z} 时值 ${v} 应大于前值 ${prev}`);
    prev = v;
  }
});

test('月龄 5.5 的 M 是 5 月与 6 月的线性中点', () => {
  const series = whoLms.indicators.weight_for_age.boy;
  assert.equal(series.segments.length, 1); // 单段指标统一为只有一段（0..60 月）
  const seg = series.segments[0];
  const expected = seg.M[5] + (seg.M[6] - seg.M[5]) * 0.5;
  const p = lmsAt('weight_for_age', 'boy', 5.5);
  assert.ok(p !== null);
  assert.ok(Math.abs(p.M - expected) <= 1e-12);
  assert.ok(p.M > seg.M[5] && p.M < seg.M[6], '插值应落在相邻整数月之间');
});

test('月龄 0.5（lhfa 男孩，第一段）落在 0 月与 1 月之间', () => {
  const seg1 = whoLms.indicators.height_for_age.boy.segments[0];
  const p = lmsAt('height_for_age', 'boy', 0.5);
  assert.ok(p !== null);
  const expected = seg1.M[0] + (seg1.M[1] - seg1.M[0]) * 0.5;
  assert.ok(Math.abs(p.M - expected) <= 1e-12);
  assert.ok(p.M > seg1.M[0] && p.M < seg1.M[1]);
});

test('整数月处 z=0 的值等于官方 M 列', () => {
  const v = valueAtZ('weight_for_age', 'girl', 30, 0);
  assert.ok(v !== null);
  assert.equal(v, whoLms.indicators.weight_for_age.girl.segments[0].M[30]);
});

// ------------------------------------------------------------ 边界与 null 策略

test('月龄 -0.1 → 全部返回 null（不外推）', () => {
  assert.equal(lmsAt('weight_for_age', 'boy', -0.1), null);
  assert.equal(valueAtZ('weight_for_age', 'boy', -0.1, 0), null);
  assert.equal(zScore('weight_for_age', 'boy', -0.1, 5), null);
  assert.equal(percentileOf('weight_for_age', 'boy', -0.1, 5), null);
  assert.equal(curveValues('weight_for_age', 'boy', -0.1), null);
});

test('月龄 60.0 → 有值', () => {
  assert.ok(lmsAt('weight_for_age', 'girl', 60.0) !== null);
  assert.ok(valueAtZ('head_circumference_for_age', 'boy', 60.0, 0) !== null);
  const curves = curveValues('weight_for_age', 'girl', 60.0);
  assert.ok(curves !== null && curves.length === 5);
});

test('月龄 60.1 → 全部返回 null（不外推）', () => {
  assert.equal(lmsAt('weight_for_age', 'girl', 60.1), null);
  assert.equal(valueAtZ('weight_for_age', 'girl', 60.1, 0), null);
  assert.equal(zScore('weight_for_age', 'girl', 60.1, 8), null);
  assert.equal(percentileOf('weight_for_age', 'girl', 60.1, 8), null);
  assert.equal(curveValues('weight_for_age', 'girl', 60.1), null);
});

test('value <= 0 → zScore / percentileOf 返回 null', () => {
  assert.equal(zScore('weight_for_age', 'boy', 10, 0), null);
  assert.equal(zScore('weight_for_age', 'boy', 10, -3.2), null);
  assert.equal(percentileOf('weight_for_age', 'boy', 10, 0), null);
  assert.equal(percentileOf('height_for_age', 'girl', 10, 0), null);
});

// ------------------------------------------------------------ 24 月台阶

test('身高-年龄 23.9 → 24.1 月有台阶（男孩，Δ ∈ -1.2..-0.3 cm）', () => {
  const before = valueAtZ('height_for_age', 'boy', 23.9, 0);
  const after = valueAtZ('height_for_age', 'boy', 24.1, 0);
  assert.ok(before !== null && after !== null);
  const step = after - before;
  assert.ok(step < 0, `24 月台阶方向应为负（躺卧身长 > 站立身高），实际 ${step}`);
  assert.ok(
    step >= -1.2 && step <= -0.3,
    `台阶 ${step} cm 应落在 -1.2 ~ -0.3 cm`,
  );
});

test('身高-年龄 23.9 → 24.1 月有台阶（女孩，Δ ∈ -1.2..-0.3 cm）', () => {
  const before = valueAtZ('height_for_age', 'girl', 23.9, 0);
  const after = valueAtZ('height_for_age', 'girl', 24.1, 0);
  assert.ok(before !== null && after !== null);
  const step = after - before;
  assert.ok(step < 0, `24 月台阶方向应为负，实际 ${step}`);
  assert.ok(
    step >= -1.2 && step <= -0.3,
    `台阶 ${step} cm 应落在 -1.2 ~ -0.3 cm`,
  );
});

test('24.0 月整归第二段（站立身高 M=87.1161），23.9 月仍用第一段', () => {
  const at24 = lmsAt('height_for_age', 'boy', 24.0);
  const at239 = lmsAt('height_for_age', 'boy', 23.9);
  assert.ok(at24 !== null && at239 !== null);
  assert.ok(Math.abs(at24.M - 87.1161) <= 1e-12);
  assert.ok(at239.M > at24.M, '躺卧身长段在 24 月附近应高于站立身高段');
});

// ------------------------------------------------------------ 数据本身

test('数据：wfa 男孩官方 L/M/S 列（月 0）= 0.3487 / 3.3464 / 0.14602', () => {
  const seg = whoLms.indicators.weight_for_age.boy.segments[0];
  assert.equal(seg.L[0], 0.3487);
  assert.equal(seg.M[0], 3.3464);
  assert.equal(seg.S[0], 0.14602);
});

test('数据：wfa 月龄覆盖 0..60 共 61 个整数月', () => {
  for (const key of ['weight_for_age', 'head_circumference_for_age'] as const) {
    const seg = whoLms.indicators[key].boy.segments[0];
    assert.equal(seg.ages.length, 61);
    assert.equal(seg.ages[0], 0);
    assert.equal(seg.ages[60], 60);
  }
});

test('数据：来源声明与 16 个输入文件的 sha256 齐全', () => {
  assert.equal(whoLms.source.standard, 'WHO Child Growth Standards (2006)');
  assert.equal(whoLms.source.inputs.length, 16);
  for (const input of whoLms.source.inputs) {
    assert.match(input.sha256, /^[0-9a-f]{64}$/);
    assert.equal(input.lmsSource, 'official L/M/S columns of the WHO table');
  }
});
