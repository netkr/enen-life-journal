/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_WHEEL_DAYS,
  buildWheelDays,
  composeWheelMs,
  dayIndexForMs,
  defaultEndPickMs,
  isFutureWheelPick,
  wheelDayLabel,
  wheelMinDayStart,
  wheelSelectionFor,
} from '../src/logic/wheelPicker.ts';
import { FUTURE_TOLERANCE_MS, localDayStart } from '../src/logic/recordTime.ts';

/**
 * 底部滚轮时间面板的纯计算（2026-11-23）。
 *
 * 时区一律显式传 +08:00（480），单测不受运行环境时区影响。
 * 每条边界都配负例（CLAUDE.md §4 硬规则 3）：月末 / 跨年 / 生日下界 / 未来时刻。
 */

const OFFSET = 480; // +08:00
const MIN = 60_000;
const DAY = 86_400_000;

/** 本地墙上时间（+08:00）→ 毫秒时间戳 */
const local = (y: number, m: number, d: number, h = 0, min = 0): number =>
  Date.UTC(y, m - 1, d, h, min) - OFFSET * MIN;

/* ------------------------------ 日期列文案 ------------------------------ */

test('日期文案：今天 / 昨天 / 同日历年带星期 / 跨年带年份', () => {
  const now = local(2025, 11, 23, 20, 0);
  assert.equal(wheelDayLabel(localDayStart(now, OFFSET), now, OFFSET), '今天');
  assert.equal(wheelDayLabel(localDayStart(now, OFFSET) - DAY, now, OFFSET), '昨天');
  assert.equal(wheelDayLabel(local(2025, 11, 21), now, OFFSET), '11月21日 周五');
  assert.equal(wheelDayLabel(local(2025, 12, 30), now, OFFSET), '12月30日 周二');
});

test('日期文案负例：跨年必须带年份（不能只写「12月30日 周二」）', () => {
  const now = local(2026, 1, 2, 10, 0);
  const label = wheelDayLabel(local(2025, 12, 30), now, OFFSET);
  assert.equal(label, '2025年12月30日 周二');
  assert.ok(label.startsWith('2025年'), '跨年日期必须带年份前缀');
});

test('日期文案负例：昨天不是「今天」（跨本地零点仍按自然日判）', () => {
  const now = local(2025, 11, 23, 0, 5); // 刚过零点
  assert.equal(wheelDayLabel(local(2025, 11, 23), now, OFFSET), '今天');
  assert.equal(wheelDayLabel(local(2025, 11, 22), now, OFFSET), '昨天');
});

/* ------------------------------ 日期列下界 ------------------------------ */

test('下界：有生日时 = 生日当天本地零点（含生日当天）', () => {
  const now = local(2025, 3, 5, 20, 0);
  assert.equal(wheelMinDayStart(now, OFFSET, '2025-03-01'), local(2025, 3, 1));
});

test('下界：没填生日 = 今天往前 2 年（同月同日）', () => {
  const now = local(2025, 3, 5, 20, 0);
  assert.equal(wheelMinDayStart(now, OFFSET, null), local(2023, 3, 5));
});

test('下界负例：2 月 29 日往前 2 年收敛到 2 月 28 日（不溢出到 3 月 1 日）', () => {
  const now = local(2024, 2, 29, 9, 0);
  assert.equal(wheelMinDayStart(now, OFFSET, null), local(2022, 2, 28));
});

test('下界负例：月末 31 日往前 2 年落在 31 日（3 月有 31 天，不被夹到 30 日）', () => {
  const now = local(2025, 3, 31, 9, 0);
  assert.equal(wheelMinDayStart(now, OFFSET, null), local(2023, 3, 31));
});

test('下界负例：生日是脏数据（2 月 30 日）时退回「往前 2 年」', () => {
  const now = local(2025, 3, 5, 20, 0);
  assert.equal(wheelMinDayStart(now, OFFSET, '2025-02-30'), local(2023, 3, 5));
});

/* ------------------------------ 日期列生成 ------------------------------ */

test('日期列：生日当天到今天，升序，最后一项是今天', () => {
  const now = local(2025, 3, 5, 20, 0);
  const days = buildWheelDays({
    nowMs: now,
    offsetMinutes: OFFSET,
    minDayStartMs: wheelMinDayStart(now, OFFSET, '2025-03-01'),
  });
  assert.equal(days.length, 5, '3 月 1 日到 3 月 5 日共 5 天');
  assert.equal(days[0].dayStartMs, local(2025, 3, 1));
  assert.equal(days[4].dayStartMs, local(2025, 3, 5));
  assert.equal(days[4].label, '今天');
  for (let i = 1; i < days.length; i += 1) {
    assert.equal(days[i].dayStartMs - days[i - 1].dayStartMs, DAY, '相邻两天必须恰好差 24 小时');
  }
});

test('日期列负例：生日下界晚于今天时只给今天（不生成空列表）', () => {
  const now = local(2025, 3, 5, 20, 0);
  const days = buildWheelDays({
    nowMs: now,
    offsetMinutes: OFFSET,
    minDayStartMs: local(2025, 4, 1), // 生日在「未来」（脏档案）
  });
  assert.equal(days.length, 1);
  assert.equal(days[0].dayStartMs, localDayStart(now, OFFSET));
  assert.equal(days[0].label, '今天');
});

test('日期列负例：跨度超过上限时截到最近 MAX_WHEEL_DAYS 天（脏生日不撑爆滚轮）', () => {
  const now = local(2025, 3, 5, 20, 0);
  const days = buildWheelDays({
    nowMs: now,
    offsetMinutes: OFFSET,
    minDayStartMs: local(1900, 1, 1),
  });
  assert.equal(days.length, MAX_WHEEL_DAYS);
  assert.equal(days[days.length - 1].dayStartMs, localDayStart(now, OFFSET));
  assert.equal(
    days[0].dayStartMs,
    localDayStart(now, OFFSET) - (MAX_WHEEL_DAYS - 1) * DAY,
    '截断后第一项必须是「今天 - (上限-1) 天」',
  );
});

test('日期列负例：跨月边界不跳天（2 月 28 日 → 3 月 1 日）', () => {
  const now = local(2025, 3, 1, 10, 0);
  const days = buildWheelDays({
    nowMs: now,
    offsetMinutes: OFFSET,
    minDayStartMs: local(2025, 2, 28),
  });
  assert.deepEqual(
    days.map((d) => d.dayStartMs),
    [local(2025, 2, 28), local(2025, 3, 1)],
  );
  assert.equal(days[1].label, '今天');
  assert.equal(days[0].label, '昨天');
});

/* ------------------------------ 索引 ↔ 时间戳 ------------------------------ */

test('索引定位：当天时刻 → 日期列最后一项 + 对应时 / 分', () => {
  const now = local(2025, 3, 5, 20, 0);
  const days = buildWheelDays({
    nowMs: now,
    offsetMinutes: OFFSET,
    minDayStartMs: wheelMinDayStart(now, OFFSET, '2025-03-01'),
  });
  const sel = wheelSelectionFor(local(2025, 3, 4, 22, 30), days, OFFSET);
  assert.equal(sel.dayIndex, 3, '3 月 4 日 = 第 4 项（索引 3）');
  assert.equal(sel.hourIndex, 22);
  assert.equal(sel.minuteIndex, 30);
});

test('索引负例：早于下界的时刻夹到第一项（不会负索引）', () => {
  const now = local(2025, 3, 5, 20, 0);
  const days = buildWheelDays({
    nowMs: now,
    offsetMinutes: OFFSET,
    minDayStartMs: local(2025, 3, 1),
  });
  assert.equal(dayIndexForMs(days, local(2024, 12, 31, 8, 0), OFFSET), 0);
});

test('索引负例：晚于今天的时刻夹到最后一项（未来时刻不越界）', () => {
  const now = local(2025, 3, 5, 20, 0);
  const days = buildWheelDays({
    nowMs: now,
    offsetMinutes: OFFSET,
    minDayStartMs: local(2025, 3, 1),
  });
  assert.equal(dayIndexForMs(days, local(2025, 3, 9, 8, 0), OFFSET), days.length - 1);
});

test('组合：日期项 + 时 + 分 → 绝对毫秒（本地零点口径）', () => {
  const now = local(2025, 3, 5, 20, 0);
  const dayStartMs = localDayStart(local(2025, 3, 4), OFFSET);
  assert.equal(composeWheelMs(dayStartMs, 22, 30), local(2025, 3, 4, 22, 30));
  // 负例：零点组合必须落在本地日零点，不是 UTC 零点
  assert.equal(composeWheelMs(dayStartMs, 0, 0), dayStartMs);
  assert.notEqual(composeWheelMs(dayStartMs, 0, 0), Date.UTC(2025, 2, 4));
});

test('组合往返：选中值 → 索引 → 时间戳 与原值一致（逐分钟不丢）', () => {
  const now = local(2025, 3, 5, 20, 0);
  const days = buildWheelDays({
    nowMs: now,
    offsetMinutes: OFFSET,
    minDayStartMs: local(2025, 3, 1),
  });
  for (const [h, m] of [
    [0, 0],
    [6, 10],
    [23, 59],
    [12, 1],
  ] as const) {
    const ms = local(2025, 3, 3, h, m);
    const sel = wheelSelectionFor(ms, days, OFFSET);
    assert.equal(
      composeWheelMs(days[sel.dayIndex].dayStartMs, sel.hourIndex, sel.minuteIndex),
      ms,
      `${h}:${m} 往返后必须相等`,
    );
  }
});

/* ------------------------------ 未来时刻 ------------------------------ */

test('未来判定：与 recordTime 同一口径（容差 1 分钟）', () => {
  const now = local(2025, 3, 5, 20, 0);
  assert.equal(isFutureWheelPick(now, now), false);
  assert.equal(isFutureWheelPick(now + FUTURE_TOLERANCE_MS, now), false);
});

test('未来判定负例：超过容差 1 毫秒必须判为未来', () => {
  const now = local(2025, 3, 5, 20, 0);
  assert.equal(isFutureWheelPick(now + FUTURE_TOLERANCE_MS + 1, now), true);
  assert.equal(isFutureWheelPick(now + 3_600_000, now), true);
});

test('未来判定负例：昨天同一钟点不是未来', () => {
  const now = local(2025, 3, 5, 0, 0);
  assert.equal(isFutureWheelPick(local(2025, 3, 4, 23, 59), now), false);
});

/* ------------------------------ 结束时间默认值 ------------------------------ */

test('结束时间默认定位：现在晚于开始 → 用现在', () => {
  const now = local(2025, 3, 5, 20, 0);
  assert.equal(defaultEndPickMs(local(2025, 3, 5, 19, 0), now), now);
});

test('结束时间默认定位负例：开始时刻就是现在 → 至少后 1 分钟（不产生零时长 / 24 小时）', () => {
  const now = local(2025, 3, 5, 20, 0);
  assert.equal(defaultEndPickMs(now, now), now + MIN);
});

test('结束时间默认定位负例：开始时间晚于现在 → 用「开始 + 1 分钟」（不把面板定到更早）', () => {
  const now = local(2025, 3, 5, 20, 0);
  const startMs = now + 5 * MIN;
  assert.equal(defaultEndPickMs(startMs, now), startMs + MIN);
});
