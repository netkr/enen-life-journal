/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { amountPresets } from '../src/logic/amountPresets.ts';

/**
 * 数量快捷值（2026-11-26 P2，用户选择）：
 * - formula / breastmilk_bottle / pump：60 / 90 / 120 / 150 / 180（ml）
 * - water：30 / 60 / 90 / 120（ml）
 * - 其他类型（含用户自定义的 volume 类型）：空数组，不显示快捷值
 *
 * 负例（必须先失败）：
 *  - 自定义 volume 类型必须有空数组（不能按 metricKind 一律给奶量档位）；
 *  - 已知 id 但 metricKind / unit 不匹配时同样给空数组（防止脏数据误显示 ml 档位）；
 *  - 未知 id 返回空数组。
 */

const ML_FIVE = [60, 90, 120, 150, 180];
const WATER_FOUR = [30, 60, 90, 120];

test('formula / breastmilk_bottle / pump：五个 ml 快捷值', () => {
  assert.deepEqual(amountPresets('formula', 'volume', 'ml'), ML_FIVE);
  assert.deepEqual(amountPresets('breastmilk_bottle', 'volume', 'ml'), ML_FIVE);
  assert.deepEqual(amountPresets('pump', 'volume', 'ml'), ML_FIVE);
});

test('water：四个 ml 快捷值', () => {
  assert.deepEqual(amountPresets('water', 'volume', 'ml'), WATER_FOUR);
});

test('负例：用户自定义 volume 类型不显示快捷值（即使单位是 ml）', () => {
  assert.deepEqual(amountPresets('my_liquid', 'volume', 'ml'), []);
  assert.deepEqual(amountPresets('custom_feed', 'volume', 'ml'), []);
});

test('负例：已知 id 但 metricKind / unit 不匹配时不显示 ml 快捷值', () => {
  assert.deepEqual(amountPresets('formula', 'measure', 'ml'), []);
  assert.deepEqual(amountPresets('formula', 'volume', 'oz'), []);
  assert.deepEqual(amountPresets('water', 'count', 'ml'), []);
});

test('负例：其他记录方式（duration / count / measure / text）一律空数组', () => {
  for (const kind of ['duration', 'count', 'measure', 'text']) {
    assert.deepEqual(amountPresets('formula', kind, 'ml'), []);
  }
});

test('负例：未知 id / 缺参数返回空数组，不抛错', () => {
  assert.deepEqual(amountPresets('unknown', 'volume', 'ml'), []);
  assert.deepEqual(amountPresets(undefined, 'volume', 'ml'), []);
  assert.deepEqual(amountPresets('formula', undefined, 'ml'), []);
  assert.deepEqual(amountPresets('formula', 'volume', null), []);
});
