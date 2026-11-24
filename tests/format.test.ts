/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  formatSince,
  formatDurationText,
  formatElapsed,
  fmtNum,
  lastValueText,
  showStatsRow,
  statTexts,
} from '../src/logic/format.ts';
import type { ActivityTypeRow, MetricKind, RecordRow } from '../src/db/types.ts';
import type { TypeSummary } from '../src/db/queries.ts';

/* ------------------------------ fixtures ------------------------------ */

/** 最小合法 ActivityTypeRow（未用到的字段给中性默认值） */
function mkType(metricKind: MetricKind, unit: string | null = null): ActivityTypeRow {
  return {
    id: 't1',
    name: '测试',
    group_key: 'feeding',
    icon_key: null,
    color_key: null,
    metric_kind: metricKind,
    unit,
    input_schema: null,
    sort_order: 0,
    show_on_home: 1,
    is_builtin: 1,
    is_enabled: 1,
    user_modified: 0,
    is_deleted: 0,
    created_at: 0,
    updated_at: 0,
  };
}

/** 最小合法 RecordRow（started_at 固定 0，便于推算时长） */
function mkRecord(fields: Partial<RecordRow> = {}): RecordRow {
  return {
    id: 'r1',
    type_id: 't1',
    started_at: 0,
    ended_at: null,
    amount: null,
    unit: null,
    count: null,
    side: null,
    detail: null,
    note: null,
    created_at: 0,
    updated_at: 0,
    is_deleted: 0,
    ...fields,
  };
}

function mkSummary(fields: Partial<TypeSummary> = {}): TypeSummary {
  return {
    typeId: 't1',
    lastRecord: null,
    todayCount: 0,
    todayAmount: 0,
    last24hCount: 0,
    last24hAmount: 0,
    ...fields,
  };
}

/* ----------------------------- formatSince ----------------------------- */

const NOW = 1_000_000_000_000;

test('formatSince：差值 0 → 刚刚', () => {
  assert.equal(formatSince(NOW, NOW), '刚刚');
});

test('formatSince：59_999ms（<1 分钟上边界）→ 刚刚', () => {
  assert.equal(formatSince(NOW - 59_999, NOW), '刚刚');
});

test('formatSince：恰好 60_000ms → 1分钟前', () => {
  assert.equal(formatSince(NOW - 60_000, NOW), '1分钟前');
});

test('formatSince：59 分钟（<1 小时上边界）→ 59分钟前', () => {
  assert.equal(formatSince(NOW - 59 * 60_000, NOW), '59分钟前');
});

test('formatSince：恰好 60 分钟 → 1小时前', () => {
  assert.equal(formatSince(NOW - 3_600_000, NOW), '1小时前');
});

test('formatSince：23 小时 59 分（<1 天上边界）→ 23小时前', () => {
  assert.equal(formatSince(NOW - (23 * 3_600_000 + 59 * 60_000), NOW), '23小时前');
});

test('formatSince：恰好 24 小时 → 1天前', () => {
  assert.equal(formatSince(NOW - 86_400_000, NOW), '1天前');
});

test('formatSince：跨多天 → 3天前', () => {
  assert.equal(formatSince(NOW - 3 * 86_400_000, NOW), '3天前');
});

test('formatSince：负差值（时钟回拨）按刚发生处理', () => {
  assert.equal(formatSince(NOW + 5_000, NOW), '刚刚');
});

/* -------------------------- formatDurationText -------------------------- */

test('formatDurationText：秒档（0 / 1s / 59s）', () => {
  assert.equal(formatDurationText(0), '0秒');
  assert.equal(formatDurationText(1_000), '1秒');
  assert.equal(formatDurationText(59_000), '59秒');
});

test('formatDurationText：60s 边界与 61s 仍归 1分钟', () => {
  assert.equal(formatDurationText(60_000), '1分钟');
  assert.equal(formatDurationText(61_000), '1分钟');
});

test('formatDurationText：59 分钟（<1 小时上边界）', () => {
  assert.equal(formatDurationText(59 * 60_000), '59分钟');
});

test('formatDurationText：恰好 60 分钟 → 1小时（不带「0分钟」）', () => {
  assert.equal(formatDurationText(60 * 60_000), '1小时');
  assert.equal(formatDurationText(2 * 3_600_000), '2小时');
});

test('formatDurationText：61 分钟 → 1小时1分钟', () => {
  assert.equal(formatDurationText(61 * 60_000), '1小时1分钟');
});

test('formatDurationText：2 小时 25 分 → 2小时25分钟', () => {
  assert.equal(formatDurationText(2 * 3_600_000 + 25 * 60_000), '2小时25分钟');
});

test('formatDurationText：59.5s 四舍五入到 60s；负时长钳到 0', () => {
  assert.equal(formatDurationText(59_500), '1分钟');
  assert.equal(formatDurationText(-5_000), '0秒');
});

/* ----------------------------- formatElapsed ----------------------------- */

test('formatElapsed：0ms → 00:00:00', () => {
  assert.equal(formatElapsed(0), '00:00:00');
});

test('formatElapsed：999ms 不足 1 秒 → 00:00:00', () => {
  assert.equal(formatElapsed(999), '00:00:00');
});

test('formatElapsed：恰好 1000ms → 00:00:01', () => {
  assert.equal(formatElapsed(1_000), '00:00:01');
});

test('formatElapsed：59_000ms → 00:00:59（秒位上边界）', () => {
  assert.equal(formatElapsed(59_000), '00:00:59');
});

test('formatElapsed：60_000ms → 00:01:00', () => {
  assert.equal(formatElapsed(60_000), '00:01:00');
});

test('formatElapsed：61_000ms → 00:01:01', () => {
  assert.equal(formatElapsed(61_000), '00:01:01');
});

test('formatElapsed：3_599_000ms → 00:59:59（分位上边界）', () => {
  assert.equal(formatElapsed(3_599_000), '00:59:59');
});

test('formatElapsed：3_600_000ms → 01:00:00', () => {
  assert.equal(formatElapsed(3_600_000), '01:00:00');
});

test('formatElapsed：3_661_000ms → 01:01:01', () => {
  assert.equal(formatElapsed(3_661_000), '01:01:01');
});

test('formatElapsed：86_399_000ms → 23:59:59（时位上边界）', () => {
  assert.equal(formatElapsed(86_399_000), '23:59:59');
});

test('formatElapsed：86_400_000ms（≥24 小时）小时不封顶不回绕 → 24:00:00', () => {
  assert.equal(formatElapsed(86_400_000), '24:00:00');
});

test('formatElapsed：负数（时钟回拨）钳到 0 → 00:00:00', () => {
  assert.equal(formatElapsed(-1), '00:00:00');
  assert.equal(formatElapsed(-3_600_000), '00:00:00');
});

test('formatElapsed：非整秒 1500ms → 00:00:01（按 Math.floor 向下取整，不四舍五入）', () => {
  // 实现取整方式是 Math.floor(ms / 1000)：1_499 与 1_500 都落 1 秒，
  // 不像 formatDurationText 那样四舍五入（59_500 → 1分钟）。断言按实际行为写。
  assert.equal(formatElapsed(1_499), '00:00:01');
  assert.equal(formatElapsed(1_500), '00:00:01');
});

/* -------------------------------- fmtNum -------------------------------- */

test('fmtNum：整数原样（含整数值的浮点数）', () => {
  assert.equal(fmtNum(80), '80');
  assert.equal(fmtNum(100.0), '100');
});

test('fmtNum：一位小数原样', () => {
  assert.equal(fmtNum(80.5), '80.5');
});

test('fmtNum：两位以上小数四舍五入到两位', () => {
  assert.equal(fmtNum(1 / 3), '0.33');
  assert.equal(fmtNum(80.125), '80.13'); // 恰好 .xx5 向上取整
});

/* ----------------------------- lastValueText ----------------------------- */

test('lastValueText：duration 已完成 → 短时长文案', () => {
  assert.equal(lastValueText(mkType('duration'), mkRecord({ ended_at: 45_000 })), '45秒');
});

test('lastValueText：duration 进行中（ended_at 为 NULL）→ 进行中', () => {
  assert.equal(lastValueText(mkType('duration'), mkRecord({ ended_at: null })), '进行中');
});

test('lastValueText：volume 带单位（80.5 ml）、measure 整数（80 ml）', () => {
  assert.equal(lastValueText(mkType('volume', 'ml'), mkRecord({ amount: 80.5, unit: 'ml' })), '80.5 ml');
  assert.equal(lastValueText(mkType('measure', 'ml'), mkRecord({ amount: 80, unit: 'ml' })), '80 ml');
});

test('lastValueText：数值缺失 → 空串', () => {
  assert.equal(lastValueText(mkType('volume', 'ml'), mkRecord({ amount: null, unit: 'ml' })), '');
});

test('lastValueText：count → N 次', () => {
  assert.equal(lastValueText(mkType('count'), mkRecord({ count: 3 })), '3 次');
});

test('lastValueText：text 取 detail JSON 第一个键值；脏 JSON 按空处理', () => {
  assert.equal(lastValueText(mkType('text'), mkRecord({ detail: '{"food_name":"米粉"}' })), '米粉');
  assert.equal(lastValueText(mkType('text'), mkRecord({ detail: 'not-json' })), '');
});

test('lastValueText：没有上次记录 → 空串', () => {
  assert.equal(lastValueText(mkType('duration'), null), '');
});

/* ------------------------------- statTexts ------------------------------- */

test('statTexts：volume 数值口径 + 单位后缀', () => {
  const summary = mkSummary({ todayAmount: 100.5, last24hAmount: 250 });
  assert.deepEqual(statTexts(mkType('volume', 'ml'), summary), {
    today: '今天 100.5 ml',
    last24h: '最近24小时 250 ml',
  });
});

test('statTexts：count 条数口径 + 「次」', () => {
  const summary = mkSummary({ todayCount: 2, last24hCount: 5 });
  assert.deepEqual(statTexts(mkType('count'), summary), {
    today: '今天 2 次',
    last24h: '最近24小时 5 次',
  });
});

test('statTexts：摘要缺失（null）→ 双口径都显示 0', () => {
  assert.deepEqual(statTexts(mkType('volume', 'ml'), null), {
    today: '今天 0 ml',
    last24h: '最近24小时 0 ml',
  });
  assert.deepEqual(statTexts(mkType('count'), null), {
    today: '今天 0 次',
    last24h: '最近24小时 0 次',
  });
});

/* ----------------------------- showStatsRow ----------------------------- */
// 首页卡片第三行（今天 / 最近24小时）只在「有记录」时渲染：
// 空卡片的第二行已经是「还没有记录，点 + 开始」，再显示两个 0 是重复信息。

test('showStatsRow：从来没有记录（last === null）→ 不渲染 statsRow', () => {
  assert.equal(showStatsRow(null), false);
});

test('showStatsRow：有记录 → 渲染 statsRow（负例：不得因为数值为 0 而隐藏）', () => {
  // 负例 1：摘要对象存在但 lastRecord 为 null（典型首启形状）→ 仍不渲染
  assert.equal(showStatsRow(mkSummary().lastRecord), false);
  // 负例 2：有记录但今天的合计恰好是 0（例如昨天记的）→ 必须渲染，
  // 否则「今天 0 ml · 最近24小时 0 ml」这个有效信息会被吞掉
  const yesterdayOnly = mkSummary({
    lastRecord: mkRecord({ started_at: NOW - 86_400_000 * 2, ended_at: NOW - 86_400_000 * 2 }),
    todayAmount: 0,
    last24hAmount: 0,
  });
  assert.equal(showStatsRow(yesterdayOnly.lastRecord), true);
  assert.deepEqual(statTexts(mkType('volume', 'ml'), yesterdayOnly), {
    today: '今天 0 ml',
    last24h: '最近24小时 0 ml',
  });
});
