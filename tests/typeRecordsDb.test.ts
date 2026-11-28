/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import type { Db } from '../src/db/db.ts';
import { runMigrations } from '../src/db/migrations.ts';
import { insertBuiltinActivityTypes } from '../src/db/seed.ts';
import {
  assertPageArgs,
  countRecordsByType,
  insertRecord,
  listRecordsByType,
  softDeleteActivityType,
  softDeleteRecord,
} from '../src/db/queries.ts';
import { makeNodeDb } from './dbAdapter.node.ts';

/**
 * 单项目记录列表的数据层（2026-11-23）：分页 / 排序 / 软删过滤。
 *
 * 每条断言都配一条负例（CLAUDE.md §4 硬规则 3/4）：
 * - 分页 offset 写错 → 两页会重叠（用「第二页不能包含第一页任何一条」断言）；
 * - 漏掉 is_deleted 过滤 → 已删记录会重新出现在列表里；
 * - limit 非法（0 / 负数 / 小数）→ 必须抛错，不能静默变成 SQLite 的「不限」。
 */

const H = 3_600_000;
const NOW = Date.UTC(2026, 10, 23, 12, 0);

/** 内存库 + 迁移 + 内置种子（23 项） */
function freshDb(): Db {
  const raw = new DatabaseSync(':memory:');
  const adapter = makeNodeDb(raw);
  runMigrations(adapter);
  insertBuiltinActivityTypes(adapter);
  return adapter;
}

/** 往指定类型写一条记录（ended_at = started_at，瞬时事件） */
function add(db: Db, id: string, typeId: string, startedAt: number): void {
  insertRecord(db, {
    id,
    typeId,
    startedAt,
    endedAt: startedAt,
    amount: 100,
    unit: 'ml',
    count: null,
    side: null,
    detail: null,
    note: null,
  });
}

test('listRecordsByType：只取本项目、未软删、started_at 倒序', () => {
  const db = freshDb();
  add(db, 'f-old', 'formula', NOW - 3 * H);
  add(db, 'f-new', 'formula', NOW - 1 * H);
  add(db, 'f-mid', 'formula', NOW - 2 * H);
  add(db, 's-1', 'sleep', NOW - 1 * H); // 另一个项目，必须被排除
  add(db, 'f-deleted', 'formula', NOW - 30 * 60_000);
  softDeleteRecord(db, 'f-deleted');

  const rows = listRecordsByType(db, 'formula', 200, 0);
  assert.deepEqual(
    rows.map((r) => r.id),
    ['f-new', 'f-mid', 'f-old'],
  );
  // 负例：已软删的记录不能出现在列表里
  assert.ok(!rows.some((r) => r.id === 'f-deleted'), '软删记录不应出现在单项目列表');
  // 负例：别的项目的记录也不能混进来
  assert.ok(!rows.some((r) => r.id === 's-1'), '其他项目记录不应混入');
});

test('listRecordsByType：offset 正确跳过（第二页与第一页不重叠）', () => {
  const db = freshDb();
  for (let i = 0; i < 5; i++) add(db, `f-${i}`, 'formula', NOW - (10 - i) * H);

  const page1 = listRecordsByType(db, 'formula', 2, 0).map((r) => r.id);
  const page2 = listRecordsByType(db, 'formula', 2, 2).map((r) => r.id);
  const page3 = listRecordsByType(db, 'formula', 2, 4).map((r) => r.id);

  assert.equal(page1.length, 2);
  assert.equal(page2.length, 2);
  assert.equal(page3.length, 1);
  // 负例：offset 若写成 0（或没传），第二页会重复第一页的内容
  assert.deepEqual(
    page1.filter((id) => page2.includes(id)),
    [],
    '第二页不能包含第一页的记录（offset 失效的典型症状）',
  );
  // 三页拼起来恰好是全部 5 条、无重复
  const all = [...page1, ...page2, ...page3];
  assert.equal(new Set(all).size, 5);
});

test('listRecordsByType：项目被软删后历史记录仍可查（编辑入口不丢）', () => {
  const db = freshDb();
  add(db, 'w-1', 'weight', NOW - H);
  softDeleteActivityType(db, 'weight');
  const rows = listRecordsByType(db, 'weight', 200, 0);
  assert.deepEqual(
    rows.map((r) => r.id),
    ['w-1'],
  );
  // 负例：软删记录同样要被过滤
  add(db, 'w-2', 'weight', NOW - 2 * H);
  softDeleteRecord(db, 'w-2');
  assert.deepEqual(
    listRecordsByType(db, 'weight', 200, 0).map((r) => r.id),
    ['w-1'],
  );
});

test('countRecordsByType：只数未软删记录', () => {
  const db = freshDb();
  add(db, 'a', 'formula', NOW - 3 * H);
  add(db, 'b', 'formula', NOW - 2 * H);
  add(db, 'c', 'formula', NOW - 1 * H);
  softDeleteRecord(db, 'c');
  assert.equal(countRecordsByType(db, 'formula'), 2);
  // 负例：软删之后不能还是 3（漏过滤会命中这条）
  assert.notEqual(countRecordsByType(db, 'formula'), 3);
});

test('assertPageArgs：非法 limit / offset 必须抛错（不许静默变成「不限」）', () => {
  assert.doesNotThrow(() => assertPageArgs(200, 0));
  // limit = 0 / 负数：SQLite 会把 0 当「没有行」、负数当「无上限」，都必须拦下
  assert.throws(() => assertPageArgs(0, 0), /limit/);
  assert.throws(() => assertPageArgs(-1, 0), /limit/);
  assert.throws(() => assertPageArgs(1.5, 0), /limit/);
  assert.throws(() => assertPageArgs(Number.NaN, 0), /limit/);
  // offset 负数 / 小数
  assert.throws(() => assertPageArgs(200, -1), /offset/);
  assert.throws(() => assertPageArgs(200, 0.5), /offset/);
});

test('listRecordsByType：非法分页参数直接抛出（不是静默返回全部）', () => {
  const db = freshDb();
  add(db, 'a', 'formula', NOW - H);
  assert.throws(() => listRecordsByType(db, 'formula', -1, 0), /limit/);
  assert.throws(() => listRecordsByType(db, 'formula', 200, -5), /offset/);
});
