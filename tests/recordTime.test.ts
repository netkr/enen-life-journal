/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  FUTURE_TOLERANCE_MS,
  MAX_RECORD_DURATION_MS,
  birthdayStartMs,
  composeLocalTime,
  dayLabel,
  formatEndLabel,
  formatTimeLabel,
  localDayKey,
  localDayStart,
  resolveEndMs,
  validateRecordTime,
  type RecordTimeInput,
} from '../src/logic/recordTime.ts';

/**
 * 记录时间选择 / 校验的纯逻辑（2026-11-23 提交 2）。
 *
 * 时区一律显式传 +08:00（480），单测不受运行环境时区影响。
 * 每条校验都配负例（CLAUDE.md §4 硬规则 3）。
 */

const OFFSET = 480; // +08:00
const MIN = 60_000;
const H = 3_600_000;
const DAY = 86_400_000;

/** 本地墙上时间（+08:00）→ 毫秒时间戳 */
const local = (y: number, m: number, d: number, h = 0, min = 0): number =>
  Date.UTC(y, m - 1, d, h, min) - OFFSET * MIN;

/** 现在 = 2025-03-05 20:00（本地） */
const NOW = local(2025, 3, 5, 20, 0);

const baseInput = (over: Partial<RecordTimeInput> = {}): RecordTimeInput => ({
  metricKind: 'duration',
  startedAt: local(2025, 3, 5, 19, 0),
  endedAt: local(2025, 3, 5, 20, 0),
  nowMs: NOW,
  birthdayDate: null,
  offsetMinutes: OFFSET,
  ongoingExists: false,
  isNew: true,
  ...over,
});

/* ------------------------------ 未来时间 ------------------------------ */

test('未来时间：容差内允许（正好 +1 分钟）', () => {
  const r = validateRecordTime(
    baseInput({ startedAt: NOW + FUTURE_TOLERANCE_MS, endedAt: null, nowMs: NOW }),
  );
  assert.equal(r.ok, true);
});

test('未来时间负例：超过容差 1 毫秒必须拒绝', () => {
  const r = validateRecordTime(
    baseInput({ startedAt: NOW + FUTURE_TOLERANCE_MS + 1, endedAt: null, nowMs: NOW }),
  );
  assert.equal(r.ok, false);
  assert.equal(r.ok === false ? r.code : '', 'future');
});

test('未来时间负例：明显未来的开始时间（+1 小时）必须拒绝', () => {
  const r = validateRecordTime(
    baseInput({ startedAt: NOW + H, endedAt: NOW + 2 * H, nowMs: NOW }),
  );
  assert.equal(r.ok, false);
  assert.equal(r.ok === false ? r.code : '', 'future');
});

/* ------------------------------ 生日边界 ------------------------------ */

test('生日：出生当天零点可以记录', () => {
  const r = validateRecordTime(
    baseInput({
      startedAt: local(2025, 3, 1, 0, 0),
      endedAt: local(2025, 3, 1, 0, 30),
      birthdayDate: '2025-03-01',
    }),
  );
  assert.equal(r.ok, true);
});

test('生日负例：早于生日 1 分钟必须拒绝', () => {
  const r = validateRecordTime(
    baseInput({
      startedAt: local(2025, 2, 28, 23, 59),
      endedAt: local(2025, 3, 1, 0, 30),
      birthdayDate: '2025-03-01',
    }),
  );
  assert.equal(r.ok, false);
  assert.equal(r.ok === false ? r.code : '', 'before_birthday');
});

test('生日：档案没填生日（null）时不校验', () => {
  const r = validateRecordTime(
    baseInput({
      startedAt: local(2024, 1, 1, 12, 0),
      endedAt: local(2024, 1, 1, 13, 0),
      birthdayDate: null,
    }),
  );
  assert.equal(r.ok, true);
});

test('生日：脏数据（2 月 30 日 / 非日期串）按未填处理，不误拦', () => {
  assert.equal(birthdayStartMs('2025-02-30', OFFSET), null);
  assert.equal(birthdayStartMs('not-a-date', OFFSET), null);
  assert.equal(birthdayStartMs(null, OFFSET), null);
  const r = validateRecordTime(
    baseInput({
      startedAt: local(2024, 1, 1, 12, 0),
      endedAt: local(2024, 1, 1, 13, 0),
      birthdayDate: '2025-02-30',
    }),
  );
  assert.equal(r.ok, true);
});

/* ------------------------------ 结束时间关系 ------------------------------ */

test('结束时间负例：早于开始时间必须拒绝', () => {
  const r = validateRecordTime(
    baseInput({
      startedAt: local(2025, 3, 5, 10, 0),
      endedAt: local(2025, 3, 5, 9, 0),
    }),
  );
  assert.equal(r.ok, false);
  assert.equal(r.ok === false ? r.code : '', 'end_before_start');
});

test('结束时间负例：等于开始时间（零时长）必须拒绝', () => {
  const r = validateRecordTime(
    baseInput({ startedAt: local(2025, 3, 5, 10, 0), endedAt: local(2025, 3, 5, 10, 0) }),
  );
  assert.equal(r.ok, false);
  assert.equal(r.ok === false ? r.code : '', 'zero_duration');
});

test('跨零点：昨天 22:30 → 次日 06:10 合法（7 小时 40 分）', () => {
  const startMs = local(2025, 3, 4, 22, 30);
  const endMs = resolveEndMs(startMs, local(2025, 3, 4, 6, 10), OFFSET);
  assert.equal(endMs, local(2025, 3, 5, 6, 10), '同一本地日且早于开始 → 顺延到次日');
  const r = validateRecordTime(baseInput({ startedAt: startMs, endedAt: endMs }));
  assert.equal(r.ok, true);
});

test('跨零点：显式选了别的日期时不改写', () => {
  const startMs = local(2025, 3, 4, 22, 30);
  const picked = local(2025, 3, 5, 6, 10);
  assert.equal(resolveEndMs(startMs, picked, OFFSET), picked);
});

test('跨零点（滚轮路径）：同日选 06:10 相对 22:30 开始 → 次日 06:10', () => {
  const startMs = local(2025, 3, 4, 22, 30);
  // 滚轮把「3 月 4 日 + 06:10」组合成同一本地日的时刻，再走 resolveEndMs 归一
  assert.equal(
    resolveEndMs(startMs, composeLocalTime(localDayStart(startMs, OFFSET), 6, 10), OFFSET),
    local(2025, 3, 5, 6, 10),
  );
});

test('跨零点负例：选的是前一天 06:10 时顺延后仍早于开始 → validateRecordTime 拒绝', () => {
  const startMs = local(2025, 3, 4, 22, 30);
  // 3 月 3 日 06:10 与开始时间不在同一本地日 → resolveEndMs 不改写，仍是过去
  const endMs = resolveEndMs(startMs, local(2025, 3, 3, 6, 10), OFFSET);
  const r = validateRecordTime(baseInput({ startedAt: startMs, endedAt: endMs }));
  assert.equal(r.ok, false);
  assert.equal(r.ok === false ? r.code : '', 'end_before_start');
});

/* ------------------------------ 时长上限 ------------------------------ */

test('时长：正好 24 小时允许（边界）', () => {
  const startMs = local(2025, 3, 4, 6, 0);
  const r = validateRecordTime(
    baseInput({ startedAt: startMs, endedAt: startMs + MAX_RECORD_DURATION_MS }),
  );
  assert.equal(r.ok, true);
});

test('时长负例：超过 24 小时 1 毫秒必须拒绝', () => {
  const startMs = local(2025, 3, 4, 6, 0);
  const r = validateRecordTime(
    baseInput({ startedAt: startMs, endedAt: startMs + MAX_RECORD_DURATION_MS + 1 }),
  );
  assert.equal(r.ok, false);
  assert.equal(r.ok === false ? r.code : '', 'too_long');
});

/* ------------------------------ 进行中唯一性 ------------------------------ */

test('进行中：当天已有进行中记录时，补记一条已结束的历史记录不冲突', () => {
  const r = validateRecordTime(
    baseInput({
      startedAt: local(2025, 3, 5, 2, 0),
      endedAt: local(2025, 3, 5, 4, 0),
      ongoingExists: true,
      isNew: true,
    }),
  );
  assert.equal(r.ok, true, '已结束的补记记录不得触发「已有进行中记录」冲突');
});

test('进行中负例：新建进行中记录且已有进行中 → 冲突', () => {
  const r = validateRecordTime(
    baseInput({ endedAt: null, ongoingExists: true, isNew: true }),
  );
  assert.equal(r.ok, false);
  assert.equal(r.ok === false ? r.code : '', 'ongoing_conflict');
});

test('进行中：编辑既有进行中记录时不再触发唯一性检查', () => {
  const r = validateRecordTime(
    baseInput({ endedAt: null, ongoingExists: true, isNew: false }),
  );
  assert.equal(r.ok, true);
});

test('非 duration 类型（瞬时记录）不做结束时间关系校验', () => {
  const r = validateRecordTime(
    baseInput({
      metricKind: 'volume',
      startedAt: local(2025, 3, 5, 10, 0),
      endedAt: local(2025, 3, 5, 10, 0),
    }),
  );
  assert.equal(r.ok, true);
});

/* ------------------------------ 显示文案 ------------------------------ */

test('日期文案：今天 / 昨天 / M月D日', () => {
  assert.equal(dayLabel(NOW, NOW, OFFSET), '今天');
  assert.equal(dayLabel(local(2025, 3, 4, 23, 59), NOW, OFFSET), '昨天');
  assert.equal(dayLabel(local(2025, 3, 1, 8, 0), NOW, OFFSET), '3月1日');
});

test('时间文案：今天 / 昨天 / M月D日 + HH:MM（24 小时制）', () => {
  assert.equal(formatTimeLabel(local(2025, 3, 5, 22, 30), NOW, OFFSET, '24'), '今天 22:30');
  assert.equal(formatTimeLabel(local(2025, 3, 4, 9, 5), NOW, OFFSET, '24'), '昨天 09:05');
  assert.equal(formatTimeLabel(local(2025, 3, 1, 7, 0), NOW, OFFSET, '24'), '3月1日 07:00');
});

test('结束时间文案：同轮跨零点显示「次日 HH:MM」', () => {
  const startMs = local(2025, 3, 4, 22, 30);
  const endMs = local(2025, 3, 5, 6, 10);
  assert.equal(formatEndLabel(startMs, endMs, NOW, OFFSET, '24'), '次日 06:10');
});

test('结束时间文案：非次日时按相对今天的日期显示', () => {
  const startMs = local(2025, 3, 5, 8, 0);
  const endMs = local(2025, 3, 5, 9, 0);
  assert.equal(formatEndLabel(startMs, endMs, NOW, OFFSET, '24'), '今天 09:00');
});

test('localDayKey：本地日键与 UTC 日键在跨零点时不同（防时区回归）', () => {
  const ms = local(2025, 3, 5, 1, 0); // 本地 03-05 01:00 = UTC 03-04 17:00
  assert.equal(localDayKey(ms, OFFSET), '2025-03-05');
  assert.equal(localDayKey(ms, 0), '2025-03-04');
});

test('resolveEndMs：同日本地日、晚于开始 → 原样返回', () => {
  const startMs = local(2025, 3, 5, 8, 0);
  const picked = local(2025, 3, 5, 9, 0);
  assert.equal(resolveEndMs(startMs, picked, OFFSET), picked);
  assert.equal(resolveEndMs(startMs, picked, OFFSET) - startMs, H);
});

test('resolveEndMs：与开始时刻相同 → 顺延一天（不产生零时长）', () => {
  const startMs = local(2025, 3, 5, 8, 0);
  assert.equal(resolveEndMs(startMs, startMs, OFFSET), startMs + DAY);
});
