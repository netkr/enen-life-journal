/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { formatClock } from '../src/logic/format.ts';

/**
 * formatClock 单测（M5a）。
 *
 * 全部用例显式传入 UTC offset（分钟数，+08:00 → 480，与 duration.ts 同约定），
 * 不依赖运行环境的本地时区。
 */

/** 2026-01-01T00:00:00Z 的毫秒数 */
const T0 = Date.UTC(2026, 0, 1, 0, 0);

test('formatClock 24 小时制：00:00 补零', () => {
  // UTC+8：UTC 前一天 16:00 → 本地 00:00
  assert.equal(formatClock(T0 + 16 * 3_600_000, '24', 480), '00:00');
});

test('formatClock 12 小时制：00:00 → 上午 12:00（中文习惯不写 0 点）', () => {
  assert.equal(formatClock(T0 + 16 * 3_600_000, '12', 480), '上午 12:00');
});

test('formatClock 12 小时制：00:30 → 上午 12:30', () => {
  assert.equal(formatClock(T0 + 16 * 3_600_000 + 30 * 60_000, '12', 480), '上午 12:30');
});

test('formatClock 24 小时制：11:59', () => {
  assert.equal(formatClock(T0 + 3 * 3_600_000 + 59 * 60_000, '24', 480), '11:59');
});

test('formatClock 12 小时制：11:59 → 上午 11:59（小时不补零）', () => {
  assert.equal(formatClock(T0 + 3 * 3_600_000 + 59 * 60_000, '12', 480), '上午 11:59');
});

test('formatClock 24 小时制：12:00', () => {
  assert.equal(formatClock(T0 + 4 * 3_600_000, '24', 480), '12:00');
});

test('formatClock 12 小时制：12:00 → 下午 12:00（正午归下午）', () => {
  assert.equal(formatClock(T0 + 4 * 3_600_000, '12', 480), '下午 12:00');
});

test('formatClock 12 小时制：12:30 → 下午 12:30', () => {
  assert.equal(formatClock(T0 + 4 * 3_600_000 + 30 * 60_000, '12', 480), '下午 12:30');
});

test('formatClock 24 小时制：23:59', () => {
  assert.equal(formatClock(T0 + 15 * 3_600_000 + 59 * 60_000, '24', 480), '23:59');
});

test('formatClock 12 小时制：23:59 → 下午 11:59', () => {
  assert.equal(formatClock(T0 + 15 * 3_600_000 + 59 * 60_000, '12', 480), '下午 11:59');
});

test('formatClock 带 offset：UTC-5 的 16:01 → 下午 4:01', () => {
  // UTC 21:01 - 5 小时 = 本地 16:01
  assert.equal(formatClock(T0 + 21 * 3_600_000 + 60_000, '24', -300), '16:01');
  assert.equal(formatClock(T0 + 21 * 3_600_000 + 60_000, '12', -300), '下午 4:01');
});

test('formatClock 带 offset：UTC+0 的 12:00 与 04:05', () => {
  assert.equal(formatClock(T0 + 12 * 3_600_000, '24', 0), '12:00');
  assert.equal(formatClock(T0 + 12 * 3_600_000, '12', 0), '下午 12:00');
  assert.equal(formatClock(T0 + 4 * 3_600_000 + 5 * 60_000, '12', 0), '上午 4:05');
});

test("formatClock '24' 全天 24 小时与 '12' 的对照（每个整点前 5 分钟）", () => {
  for (let h = 0; h < 24; h++) {
    // UTC+8 本地日从 00:05 到 23:05：UTC 时刻 = 本地 - 8 小时（允许跨天，Date.UTC 正确回绕）
    const ms = Date.UTC(2026, 0, 1, 16 + h, 5);
    const h12 = h % 12 === 0 ? 12 : h % 12;
    const period = h < 12 ? '上午' : '下午';
    assert.equal(formatClock(ms, '24', 480), `${String(h).padStart(2, '0')}:05`, `h24=${h}`);
    assert.equal(formatClock(ms, '12', 480), `${period} ${h12}:05`, `h24=${h}`);
  }
});
