/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeIntervals, overlapMs, splitByLocalDay, totalMergedMs } from '../src/logic/duration.ts';

const OFFSET = 480; // +08:00
const H = 3_600_000;
const DAY = 86_400_000;

/** 把本地墙上时间（+08:00）换算成毫秒时间戳 */
const local = (y: number, m: number, d: number, h = 0, min = 0): number =>
  Date.UTC(y, m - 1, d, h, min) - OFFSET * 60_000;

test('跨夜睡眠 23:00 → 次日 07:00（+08:00）：切分为 1h + 7h', () => {
  const start = local(2025, 1, 1, 23, 0);
  const end = local(2025, 1, 2, 7, 0);
  const slices = splitByLocalDay(start, end, OFFSET);
  assert.deepEqual(slices, [
    { dayStartMs: local(2025, 1, 1, 0, 0), ms: 1 * H },
    { dayStartMs: local(2025, 1, 2, 0, 0), ms: 7 * H },
  ]);
  assert.equal(slices.reduce((s, x) => s + x.ms, 0), end - start);
});

test('恰好午夜起止：整一天一个切片', () => {
  const start = local(2025, 3, 5, 0, 0);
  const end = local(2025, 3, 6, 0, 0);
  assert.deepEqual(splitByLocalDay(start, end, OFFSET), [
    { dayStartMs: start, ms: DAY },
  ]);
});

test('恰好从午夜开始到当天 08:00：单切片 8h', () => {
  const start = local(2025, 3, 5, 0, 0);
  const end = local(2025, 3, 5, 8, 0);
  assert.deepEqual(splitByLocalDay(start, end, OFFSET), [
    { dayStartMs: start, ms: 8 * H },
  ]);
});

test('跨多天：14h + 24h + 10h', () => {
  const slices = splitByLocalDay(local(2025, 1, 1, 10, 0), local(2025, 1, 3, 10, 0), OFFSET);
  assert.deepEqual(slices, [
    { dayStartMs: local(2025, 1, 1), ms: 14 * H },
    { dayStartMs: local(2025, 1, 2), ms: 24 * H },
    { dayStartMs: local(2025, 1, 3), ms: 10 * H },
  ]);
});

test('跨多天且恰好在午夜结束：14h + 24h，共 2 个切片', () => {
  const slices = splitByLocalDay(local(2025, 1, 1, 10, 0), local(2025, 1, 3, 0, 0), OFFSET);
  assert.deepEqual(slices, [
    { dayStartMs: local(2025, 1, 1), ms: 14 * H },
    { dayStartMs: local(2025, 1, 2), ms: 24 * H },
  ]);
});

test('零长度区间：返回空数组', () => {
  assert.deepEqual(splitByLocalDay(local(2025, 3, 5, 12, 0), local(2025, 3, 5, 12, 0), OFFSET), []);
});

test('endMs < startMs：抛错', () => {
  assert.throws(() => splitByLocalDay(local(2025, 3, 6), local(2025, 3, 5), OFFSET), /早于/);
});

test('overlapMs：交集长度', () => {
  assert.equal(overlapMs([0, 10], [5, 15]), 5);
  assert.equal(overlapMs([0, 10], [10, 20]), 0); // 相接不算重叠
  assert.equal(overlapMs([0, 10], [11, 20]), 0);
  assert.equal(overlapMs([0, 100], [10, 20]), 10); // 包含
  assert.equal(overlapMs([0, 10], [0, 10]), 10);
  assert.equal(overlapMs([5, 15], [0, 6]), 1);
});

test('mergeIntervals：相接合并 [0,10]+[10,20] → [0,20]', () => {
  assert.deepEqual(mergeIntervals([[0, 10], [10, 20]]), [[0, 20]]);
});

test('mergeIntervals：重叠合并 [0,10]+[5,15] → [0,15]', () => {
  assert.deepEqual(mergeIntervals([[0, 10], [5, 15]]), [[0, 15]]);
});

test('mergeIntervals：包含收敛 [0,100]+[10,20] → [0,100]', () => {
  assert.deepEqual(mergeIntervals([[0, 100], [10, 20]]), [[0, 100]]);
});

test('mergeIntervals：完全分离保持不变', () => {
  assert.deepEqual(mergeIntervals([[0, 10], [20, 30]]), [[0, 10], [20, 30]]);
});

test('mergeIntervals：空数组', () => {
  assert.deepEqual(mergeIntervals([]), []);
});

test('mergeIntervals：乱序输入 + 多段相接链', () => {
  assert.deepEqual(mergeIntervals([[20, 30], [0, 5], [5, 10], [10, 20]]), [[0, 30]]);
});

test('totalMergedMs：去重生效（逐个求和 20，实际 15）', () => {
  assert.equal(totalMergedMs([[0, 10], [5, 15]]), 15);
});

test('totalMergedMs：相接 / 分离 / 空数组', () => {
  assert.equal(totalMergedMs([[0, 10], [10, 20]]), 20);
  assert.equal(totalMergedMs([[0, 10], [20, 30]]), 20);
  assert.equal(totalMergedMs([[0, 100], [10, 20], [200, 300]]), 200);
  assert.equal(totalMergedMs([]), 0);
});
