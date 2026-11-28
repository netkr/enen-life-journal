/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { ActivityTypeRow, MetricKind, RecordRow } from '../src/db/types.ts';
import {
  dayHeading,
  groupRecordsByDay,
  hasMore,
  recordSubLineText,
  recordValueText,
  TYPE_RECORDS_PAGE_SIZE,
  weekdayLabel,
} from '../src/logic/typeRecords.ts';

/**
 * 单项目记录列表的纯逻辑（2026-11-23）：日期分组 / 每天小标题 / 行关键值 / 分页判断。
 *
 * 每条断言都配一条「故意写错就会失败」的负例（CLAUDE.md §4 硬规则 3/4）：
 * 例如「日期倒序」的负例是「用升序输入断言第一组不是最早那天」被拒；
 * 「按本地日分组」的负例是「跨零点两条不能落进同一天」。
 */

const OFFSET = 480; // +08:00

/** 最小合法 ActivityTypeRow */
function mkType(metricKind: MetricKind, unit: string | null = null): ActivityTypeRow {
  return {
    id: 'type-1',
    name: '配方奶',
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

/** 本地时间（offset）→ 毫秒 */
function localMs(y: number, m: number, d: number, h: number, min: number): number {
  return Date.UTC(y, m - 1, d, h, min) - OFFSET * 60_000;
}

/** 最小合法 RecordRow */
function mkRecord(id: string, startedAt: number, extra: Partial<RecordRow> = {}): RecordRow {
  return {
    id,
    type_id: 'type-1',
    started_at: startedAt,
    ended_at: startedAt,
    amount: null,
    unit: null,
    count: null,
    side: null,
    detail: null,
    note: null,
    created_at: startedAt,
    updated_at: startedAt,
    is_deleted: 0,
    ...extra,
  };
}

/* ------------------------------ 周几 / 小标题 ------------------------------ */

test('weekdayLabel：已知日期的周几正确（2025-03-05 是周三）', () => {
  assert.equal(weekdayLabel('2025-03-05'), '周三');
  assert.equal(weekdayLabel('2025-03-02'), '周日');
  // 负例：2025-03-04 不是周三（写错偏移会命中这条）
  assert.notEqual(weekdayLabel('2025-03-04'), '周三');
});

test('weekdayLabel：格式非法 / 不存在的日期返回 null（不显示 NaN）', () => {
  assert.equal(weekdayLabel('2025-3-5'), null);
  assert.equal(weekdayLabel('not-a-date'), null);
  assert.equal(weekdayLabel('2025-02-30'), null); // 2 月没有 30 日
  assert.equal(weekdayLabel('2025-13-01'), null); // 月份越界
});

test('dayHeading：今天 / 昨天 / M月D日 周X', () => {
  assert.equal(dayHeading('2026-11-23', '2026-11-23', '2026-11-22'), '今天');
  assert.equal(dayHeading('2026-11-22', '2026-11-23', '2026-11-22'), '昨天');
  // 2026-11-20 是周五
  assert.equal(dayHeading('2026-11-20', '2026-11-23', '2026-11-22'), '11月20日 周五');
  // 负例：前天不能写「昨天」（否则三天的记录会共用同一标题）
  assert.notEqual(dayHeading('2026-11-21', '2026-11-23', '2026-11-22'), '昨天');
});

test('dayHeading：非法 dateKey 原样返回（不崩、不吐 NaN 月）', () => {
  assert.equal(dayHeading('dirty-key', '2026-11-23', '2026-11-22'), 'dirty-key');
  assert.equal(dayHeading('2026-02-30', '2026-11-23', '2026-11-22'), '2026-02-30');
});

/* ------------------------------ 按日分组 ------------------------------ */

test('groupRecordsByDay：日期倒序，日内也倒序', () => {
  const t1 = localMs(2026, 11, 20, 8, 0);
  const t2 = localMs(2026, 11, 21, 9, 0);
  const t3 = localMs(2026, 11, 21, 10, 0);
  const t4 = localMs(2026, 11, 23, 7, 0);
  const days = groupRecordsByDay(
    [mkRecord('a', t1), mkRecord('b', t3), mkRecord('c', t2), mkRecord('d', t4)],
    OFFSET,
  );
  assert.deepEqual(
    days.map((d) => d.dateKey),
    ['2026-11-23', '2026-11-21', '2026-11-20'],
  );
  // 同一天内倒序：10:00 在 09:00 之前
  assert.deepEqual(
    days[1]?.records.map((r) => r.id),
    ['b', 'c'],
  );
  // 负例：分组不能退化成「按输入顺序」——输入里 t1 在最前，但第一组必须是最新那天
  assert.notEqual(days[0]?.dateKey, '2026-11-20');
});

test('groupRecordsByDay：跨本地零点的两条落进相邻两天（不是同一天）', () => {
  const beforeMidnight = localMs(2026, 11, 22, 23, 59);
  const afterMidnight = localMs(2026, 11, 23, 0, 1);
  const days = groupRecordsByDay(
    [mkRecord('x', beforeMidnight), mkRecord('y', afterMidnight)],
    OFFSET,
  );
  assert.equal(days.length, 2, '跨零点必须分成两天');
  assert.deepEqual(
    days.map((d) => d.dateKey),
    ['2026-11-23', '2026-11-22'],
  );
  // 负例：如果按 UTC 日切分（忽略时区偏移），00:01(+08) 会落到前一天
  const utcDays = groupRecordsByDay([mkRecord('y', afterMidnight)], 0);
  assert.notEqual(utcDays[0]?.dateKey, '2026-11-23');
});

test('groupRecordsByDay：空输入返回空数组（空状态分支）', () => {
  assert.deepEqual(groupRecordsByDay([], OFFSET), []);
});

test('groupRecordsByDay：同毫秒按 created_at 倒序（分页边界稳定）', () => {
  const t = localMs(2026, 11, 23, 7, 0);
  const days = groupRecordsByDay(
    [
      mkRecord('old', t, { created_at: t - 1000 }),
      mkRecord('new', t, { created_at: t }),
    ],
    OFFSET,
  );
  assert.deepEqual(
    days[0]?.records.map((r) => r.id),
    ['new', 'old'],
  );
});

/* ------------------------------ 行关键值 ------------------------------ */

test('recordValueText：复用 format.ts 的关键值口径（容量 / 次数 / 时长 / 文本）', () => {
  const t = localMs(2026, 11, 23, 7, 0);
  assert.equal(
    recordValueText(mkType('volume', 'ml'), mkRecord('a', t, { amount: 80, unit: 'ml' })),
    '80 ml',
  );
  assert.equal(recordValueText(mkType('count'), mkRecord('b', t, { count: 3 })), '3 次');
  assert.equal(
    recordValueText(mkType('duration'), mkRecord('c', t, { ended_at: t + 5 * 60_000 })),
    '5分钟',
  );
  assert.equal(
    recordValueText(mkType('text'), mkRecord('d', t, { detail: '{"name":"维D"}' })),
    '维D',
  );
  // 负例：进行中的时长记录写「进行中」，不是空串
  assert.notEqual(recordValueText(mkType('duration'), mkRecord('e', t, { ended_at: null })), '');
});

/* ------------------------------ 次要行（结束 / 进行中 / 备注） ------------------------------ */

test('recordSubLineText：瞬时记录（ended_at === started_at）不显示结束时间', () => {
  const t = localMs(2026, 11, 23, 14, 11);
  // 配方奶：amount 80ml，ended_at 与 started_at 相同
  assert.equal(
    recordSubLineText(mkType('volume', 'ml'), mkRecord('a', t, { amount: 80 }), '24', OFFSET),
    '',
  );
  // 负例：修前实现会吐「结束 14:11」——瞬时记录绝不能出现结束文案
  assert.ok(
    !recordSubLineText(mkType('volume', 'ml'), mkRecord('a', t, { amount: 80 }), '24', OFFSET).includes('结束'),
    '瞬时记录出现了「结束」文案',
  );
  // 换尿布（count）同样是瞬时记录
  assert.equal(recordSubLineText(mkType('count'), mkRecord('b', t, { count: 1 }), '24', OFFSET), '');
});

test('recordSubLineText：真实时长记录显示结束时间（同一天）', () => {
  const start = localMs(2026, 11, 23, 7, 0);
  const end = localMs(2026, 11, 23, 8, 30);
  assert.equal(
    recordSubLineText(mkType('duration'), mkRecord('c', start, { ended_at: end }), '24', OFFSET),
    '结束 08:30',
  );
  // 12 小时制跟随 formatClock
  assert.equal(
    recordSubLineText(mkType('duration'), mkRecord('c', start, { ended_at: end }), '12', OFFSET),
    '结束 上午 8:30',
  );
  // 负例：把瞬时判断去掉（只判 ended_at !== null）就会给同刻记录也写结束
  const instant = mkRecord('d', start, { ended_at: start });
  assert.notEqual(recordSubLineText(mkType('duration'), instant, '24', OFFSET), '结束 07:00');
});

test('recordSubLineText：跨本地零点的时长记录写「次日 HH:MM」', () => {
  const start = localMs(2026, 11, 22, 22, 30);
  const end = localMs(2026, 11, 23, 6, 10);
  assert.equal(
    recordSubLineText(mkType('duration'), mkRecord('e', start, { ended_at: end }), '24', OFFSET),
    '次日 06:10',
  );
  // 负例：同一时刻不能同时写「结束」前缀
  assert.ok(
    !recordSubLineText(mkType('duration'), mkRecord('e', start, { ended_at: end }), '24', OFFSET).startsWith('结束'),
  );
});

test('recordSubLineText：进行中的时长记录写「进行中」', () => {
  const start = localMs(2026, 11, 23, 9, 0);
  assert.equal(
    recordSubLineText(mkType('duration'), mkRecord('f', start, { ended_at: null }), '24', OFFSET),
    '进行中',
  );
  // 负例：进行中不能写「结束」
  assert.ok(
    !recordSubLineText(mkType('duration'), mkRecord('f', start, { ended_at: null }), '24', OFFSET).includes('结束'),
  );
});

test('recordSubLineText：备注照常显示（瞬时记录也显示备注）', () => {
  const t = localMs(2026, 11, 23, 14, 11);
  assert.equal(
    recordSubLineText(mkType('volume', 'ml'), mkRecord('g', t, { amount: 80, note: '喝得很香' }), '24', OFFSET),
    '喝得很香',
  );
  // 时长 + 备注：两段用「 · 」连接
  const start = localMs(2026, 11, 23, 7, 0);
  const end = localMs(2026, 11, 23, 8, 30);
  assert.equal(
    recordSubLineText(mkType('duration'), mkRecord('h', start, { ended_at: end, note: '夜里醒了两次' }), '24', OFFSET),
    '结束 08:30 · 夜里醒了两次',
  );
  // 负例：纯空白备注不产生多余分隔符
  assert.equal(
    recordSubLineText(mkType('volume', 'ml'), mkRecord('i', t, { amount: 80, note: '   ' }), '24', OFFSET),
    '',
  );
});

/* ------------------------------ 分页 ------------------------------ */

test('hasMore：已加载少于总数才有下一页', () => {
  assert.equal(hasMore(600, 601), true);
  assert.equal(hasMore(601, 601), false);
  // 负例：已加载超过总数（数据被并发软删）不能还说「有更多」
  assert.equal(hasMore(602, 601), false);
});

test('TYPE_RECORDS_PAGE_SIZE：首屏 200 条（睡眠 600+ 条不能一次性渲染）', () => {
  assert.equal(TYPE_RECORDS_PAGE_SIZE, 200);
  // 负例：把它写成「全部」（例如 0 = 不限）会让大列表卡住，这里锁死为正数
  assert.ok(TYPE_RECORDS_PAGE_SIZE > 0);
});
