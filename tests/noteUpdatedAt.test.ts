/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { noteUpdatedAtLabel } from '../src/logic/note.ts';

/**
 * 备忘录列表「最后修改时间」的展示文案（2026-11-26，用户真机反馈）。
 *
 * 规则：一律完整日期 + 时间「YYYY-MM-DD HH:mm」，不再按「今天 / 其他日期」分叉；
 * 日期与时间都按本地墙钟（显式 offsetMinutes），钟点复用 formatClock。
 */

/** 本地墙钟 → 毫秒（offsetMinutes 相对 UTC，+08:00 → 480） */
function localMs(
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  offsetMinutes: number,
): number {
  return Date.UTC(y, mo - 1, d, h, mi) - offsetMinutes * 60_000;
}

test('noteUpdatedAtLabel：今天的时间也带完整日期（旧逻辑只显示时:分，这是 bug 核心）', () => {
  // 2026-11-26 14:30（UTC+8）
  const ms = localMs(2026, 11, 26, 14, 30, 480);
  assert.equal(noteUpdatedAtLabel(ms, 480, '24'), '2026-11-26 14:30');
});

test('noteUpdatedAtLabel：跨年（2025-12-31 23:59）显示年份', () => {
  const ms = localMs(2025, 12, 31, 23, 59, 480);
  assert.equal(noteUpdatedAtLabel(ms, 480, '24'), '2025-12-31 23:59');
});

test('noteUpdatedAtLabel：月和日补零（2026-03-05 09:07）', () => {
  const ms = localMs(2026, 3, 5, 9, 7, 480);
  assert.equal(noteUpdatedAtLabel(ms, 480, '24'), '2026-03-05 09:07');
});

test('noteUpdatedAtLabel：12 小时制带上午 / 下午（复用 formatClock）', () => {
  assert.equal(
    noteUpdatedAtLabel(localMs(2026, 11, 26, 14, 30, 480), 480, '12'),
    '2026-11-26 下午 2:30',
  );
  assert.equal(
    noteUpdatedAtLabel(localMs(2026, 11, 26, 9, 5, 480), 480, '12'),
    '2026-11-26 上午 9:05',
  );
});

test('noteUpdatedAtLabel：按 offsetMinutes 算本地日期（零点附近不串日）', () => {
  // UTC 2026-11-26 16:00：UTC+8 → 本地 2026-11-27 00:00
  const ms = Date.UTC(2026, 10, 26, 16, 0);
  assert.equal(noteUpdatedAtLabel(ms, 480, '24'), '2026-11-27 00:00');
  // 同一时刻在 UTC 仍是 11-26
  assert.equal(noteUpdatedAtLabel(ms, 0, '24'), '2026-11-26 16:00');
  // UTC-5 → 本地 2026-11-26 11:00
  assert.equal(noteUpdatedAtLabel(ms, -300, '24'), '2026-11-26 11:00');
});
