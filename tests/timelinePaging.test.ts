/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import type { Db } from '../src/db/db.ts';
import { runMigrations } from '../src/db/migrations.ts';
import { insertBuiltinActivityTypes } from '../src/db/seed.ts';
import {
  insertRecord,
  listRecordsBetween,
  listRecordsStartedBefore,
  restoreRecord,
  softDeleteRecord,
  updateRecord,
} from '../src/db/queries.ts';
import {
  TIMELINE_PAGE_PROBE_LIMIT,
  groupTimelineDays,
  loadTimelinePage,
  localDateKey,
  localMidnightMs,
  refreshStartMs,
  reloadTimelineRange,
} from '../src/logic/timelinePaging.ts';
import { makeNodeDb } from './dbAdapter.node.ts';

/**
 * 时间轴按「整天」分页（2026-11-25）。
 *
 * 核心断言：逐页拼接必须与旧的全量 listRecordsBetween(0, MAX) 逐条相同；
 * 页边界那天必须完整落在同一页；软删不出现；空库收敛；原地刷新只回 >= 游标的记录。
 * 每条都配一条能失败的负例（硬规则 3/4、§5）。
 */

const HOUR = 3_600_000;
const DAY = 86_400_000;
const MAX = Number.MAX_SAFE_INTEGER;

function freshDb(): { raw: DatabaseSync; db: Db } {
  const raw = new DatabaseSync(':memory:');
  const db = makeNodeDb(raw);
  runMigrations(db);
  insertBuiltinActivityTypes(db);
  return { raw, db };
}

/**
 * 插入一条记录，并把 created_at 显式设为给定值（默认 = startedAt）。
 * 显式设置让「started_at DESC, created_at DESC」的排序完全确定、可复现。
 */
function add(
  raw: DatabaseSync,
  db: Db,
  id: string,
  startedAt: number,
  createdAt: number = startedAt,
): void {
  insertRecord(db, {
    id,
    typeId: 'formula',
    startedAt,
    endedAt: startedAt,
    amount: 100,
    unit: 'ml',
    count: null,
    side: null,
    detail: null,
    note: null,
  });
  raw.prepare('UPDATE record SET created_at = ? WHERE id = ?').run(createdAt, id);
}

/** 逐页拼接直到 hasMore=false；返回拼接后的 id 顺序与每页 id */
function collectAllPages(db: Db, probeLimit: number): { ids: string[]; pages: string[][] } {
  const ids: string[] = [];
  const pages: string[][] = [];
  let cursor = MAX;
  for (let guard = 0; guard < 1000; guard++) {
    const page = loadTimelinePage(db, cursor, probeLimit);
    const pageIds = page.records.map((r) => r.id);
    pages.push(pageIds);
    ids.push(...pageIds);
    cursor = page.nextCursor;
    if (!page.hasMore) return { ids, pages };
  }
  throw new Error('分页未收敛（疑似死循环）');
}

test('时间轴分页：probeLimit 常量是 200', () => {
  assert.equal(TIMELINE_PAGE_PROBE_LIMIT, 200);
});

test('时间轴分页：多天数据逐页拼接 === 全量 listRecordsBetween（id 顺序一致）', () => {
  const { raw, db } = freshDb();
  const base = new Date(2026, 5, 1, 12, 0, 0).getTime();
  let n = 0;
  for (let d = 0; d < 6; d++) {
    for (let i = 0; i < 3; i++) {
      add(raw, db, `r-${d}-${i}`, base - d * DAY + i * HOUR);
      n++;
    }
  }
  const expected = listRecordsBetween(db, 0, MAX).map((r) => r.id);
  assert.equal(expected.length, n);

  const { ids, pages } = collectAllPages(db, 5);
  assert.equal(ids.length, n);
  assert.deepEqual(ids, expected, '拼接结果必须与全量查询逐条一致');
  assert.ok(pages.length > 1, '数据量大于一页，必须真的拆成多页');
  // 无重复：id 集合大小等于条数
  assert.equal(new Set(ids).size, n, '分页不得重复返回同一条记录');
});

test('时间轴分页：未来时间的记录也被首页包含（cursor 从 MAX_SAFE_INTEGER 起）', () => {
  const { raw, db } = freshDb();
  const now = Date.now();
  add(raw, db, 'past', now - 3 * DAY);
  add(raw, db, 'future', now + 30 * DAY);

  const page1 = loadTimelinePage(db, MAX, 5);
  assert.deepEqual(page1.records.map((r) => r.id), ['future', 'past']);
  assert.equal(page1.hasMore, false);
});

test('时间轴分页：页边界落在某天中间时，那天完整出现在同一页', () => {
  const { raw, db } = freshDb();
  const day0 = localMidnightMs(new Date(2026, 5, 10, 9, 0, 0).getTime());
  // day0: 3 条；day0-1: 5 条；day0-2: 2 条
  for (let i = 0; i < 3; i++) add(raw, db, `a-${i}`, day0 + 9 * HOUR + i * HOUR);
  for (let i = 0; i < 5; i++) add(raw, db, `b-${i}`, day0 - DAY + 8 * HOUR + i * HOUR);
  for (let i = 0; i < 2; i++) add(raw, db, `c-${i}`, day0 - 2 * DAY + 10 * HOUR + i * HOUR);

  const page1 = loadTimelinePage(db, MAX, 5);
  const bIds = page1.records.filter((r) => r.id.startsWith('b-')).map((r) => r.id);
  assert.equal(bIds.length, 5, '探测边界所在那天的 5 条必须全部同页（不得拆到下一页）');
  assert.deepEqual(
    page1.records.map((r) => r.id).sort(),
    [...['a-0', 'a-1', 'a-2'], ...['b-0', 'b-1', 'b-2', 'b-3', 'b-4']].sort(),
    '第一页应恰好是 day0 + day0-1 两整天',
  );
  // 游标 = 该天（day0-1）的本地零点
  assert.equal(page1.nextCursor, localMidnightMs(day0 - DAY + 8 * HOUR));
  assert.equal(page1.hasMore, true);

  const page2 = loadTimelinePage(db, page1.nextCursor, 5);
  assert.deepEqual(page2.records.map((r) => r.id).sort(), ['c-0', 'c-1']);
  assert.equal(page2.hasMore, false);
});

test('时间轴分页：单日记录数超过 probeLimit 时一次取整天，不死循环', () => {
  const { raw, db } = freshDb();
  const day0 = localMidnightMs(new Date(2026, 5, 12, 9, 0, 0).getTime());
  for (let i = 0; i < 12; i++) add(raw, db, `x-${i}`, day0 + 6 * HOUR + i * 10 * 60_000);

  const page1 = loadTimelinePage(db, MAX, 5);
  assert.equal(page1.records.length, 12, '整天补齐：12 条超过 probeLimit 也必须全取');
  assert.equal(page1.hasMore, true, '探测满页 → 仍标记 hasMore（下一页为空时再收敛）');

  const page2 = loadTimelinePage(db, page1.nextCursor, 5);
  assert.deepEqual(page2.records, [], '下一页必须为空');
  assert.equal(page2.hasMore, false, '空探测必须收敛为 hasMore=false');

  const { ids } = collectAllPages(db, 5);
  assert.equal(ids.length, 12);
});

test('时间轴分页：已软删的记录不出现（探测与补齐两条查询都过滤）', () => {
  const { raw, db } = freshDb();
  const day0 = localMidnightMs(new Date(2026, 5, 15, 9, 0, 0).getTime());
  for (let i = 0; i < 4; i++) add(raw, db, `k-${i}`, day0 + 9 * HOUR + i * HOUR);
  add(raw, db, 'gone', day0 + 13 * HOUR);
  softDeleteRecord(db, 'gone');

  const page1 = loadTimelinePage(db, MAX, 3);
  assert.ok(!page1.records.some((r) => r.id === 'gone'), '软删记录不得出现在分页结果');
  const { ids } = collectAllPages(db, 3);
  assert.deepEqual(ids.sort(), ['k-0', 'k-1', 'k-2', 'k-3']);
});

test('时间轴分页：逐页分组后拼接 === 一次性分组（store 的追加方式正确）', () => {
  const { raw, db } = freshDb();
  const base = new Date(2026, 5, 2, 12, 0, 0).getTime();
  for (let d = 0; d < 8; d++) {
    const perDay = d % 3 === 0 ? 4 : 2;
    for (let i = 0; i < perDay; i++) add(raw, db, `g-${d}-${i}`, base - d * DAY + i * HOUR);
  }
  // 每页 probeLimit=3：边界会落在某天中间，store 依赖「同一天不被拆开」
  const whole = groupTimelineDays(listRecordsBetween(db, 0, MAX));
  const paged: { dateKey: string; records: string[] }[] = [];
  let cursor = MAX;
  for (let guard = 0; guard < 100; guard++) {
    const page = loadTimelinePage(db, cursor, 3);
    for (const day of groupTimelineDays(page.records)) {
      paged.push({ dateKey: day.dateKey, records: day.records.map((r) => r.id) });
    }
    cursor = page.nextCursor;
    if (!page.hasMore) break;
  }
  assert.deepEqual(
    paged,
    whole.map((d) => ({ dateKey: d.dateKey, records: d.records.map((r) => r.id) })),
    '逐页分组拼接必须等于一次性分组；若某天被拆到两页，这里会出现两个同名 dateKey',
  );
  assert.equal(new Set(paged.map((d) => d.dateKey)).size, paged.length, '不得出现重复的日期分组');
  // 日期键与游标口径一致：每页 nextCursor 就是该页最旧一天（本地零点）的日期
  assert.equal(localDateKey(localMidnightMs(base - 7 * DAY)), localDateKey(base - 7 * DAY));
});

test('时间轴分页：空库返回空数组、hasMore=false、游标不变', () => {
  const { db } = freshDb();
  const page = loadTimelinePage(db, MAX, 10);
  assert.deepEqual(page.records, []);
  assert.equal(page.hasMore, false);
  assert.equal(page.nextCursor, MAX);

  const page2 = loadTimelinePage(db, 12345, 10);
  assert.deepEqual(page2.records, []);
  assert.equal(page2.nextCursor, 12345);
});

test('reloadTimelineRange：只返回 >= cursor 的未删记录，包含刚恢复的那条', () => {
  const { raw, db } = freshDb();
  const day0 = localMidnightMs(new Date(2026, 5, 20, 9, 0, 0).getTime());
  add(raw, db, 'new', day0 + 10 * HOUR);
  add(raw, db, 'edge', day0 + 5 * HOUR);
  add(raw, db, 'old', day0 - 2 * DAY + 10 * HOUR);

  // 软删一条已加载区间内的记录，再恢复：刷新结果必须重新包含它
  softDeleteRecord(db, 'new');
  let rows = reloadTimelineRange(db, day0);
  assert.deepEqual(rows.map((r) => r.id), ['edge'], '软删期间不得出现，且早于游标的不出现');

  restoreRecord(db, 'new');
  rows = reloadTimelineRange(db, day0);
  assert.deepEqual(rows.map((r) => r.id), ['new', 'edge'], '恢复后原地刷新必须包含该条');
  assert.ok(!rows.some((r) => r.id === 'old'), '游标之前的记录不读（不缩回第一页）');
});

test('刷新口径：hasMore=false 时从 0 全量重读，包含被改到更早的记录', () => {
  const { raw, db } = freshDb();
  const day0 = localMidnightMs(new Date(2026, 5, 30, 9, 0, 0).getTime());
  for (let i = 0; i < 3; i++) add(raw, db, `h-${i}`, day0 + 10 * HOUR + i * HOUR);

  // 逐页加载到 hasMore=false，记下最终游标
  let cursor = MAX;
  let hasMore = true;
  for (let guard = 0; guard < 100 && hasMore; guard++) {
    const page = loadTimelinePage(db, cursor, 2);
    cursor = page.nextCursor;
    hasMore = page.hasMore;
  }
  assert.equal(hasMore, false, '数据量小于探测条数时必须全部加载完');

  // 已加载完后，把一条记录改到比 cursor 更早（模拟编辑改时间 / 导入更早数据）
  updateRecord(db, 'h-2', { startedAt: cursor - 3 * DAY });

  // 负例：只读 [cursor, +∞) 的旧口径确实会漏掉它——证明下面的断言不是真空通过
  assert.ok(
    !reloadTimelineRange(db, cursor).some((r) => r.id === 'h-2'),
    '只刷新已加载区间会漏掉改到更早的记录（这正是要修的 bug）',
  );

  // 新口径：hasMore=false → 从 0 全量重读
  const refreshed = reloadTimelineRange(db, refreshStartMs(cursor, false));
  assert.equal(refreshed.length, 3);
  assert.ok(refreshed.some((r) => r.id === 'h-2'), '全部加载后的刷新必须包含被改到更早的记录');
});

test('刷新口径：hasMore=true 时只读 [cursor, +∞)，不一次读出未加载的旧记录', () => {
  const { raw, db } = freshDb();
  const day0 = localMidnightMs(new Date(2026, 6, 1, 9, 0, 0).getTime());
  // day0 两条、day0-1 两条；probeLimit=2 → 第一页恰好是 day0，hasMore=true
  for (let i = 0; i < 2; i++) add(raw, db, `n-${i}`, day0 + 10 * HOUR + i * HOUR);
  for (let i = 0; i < 2; i++) add(raw, db, `o-${i}`, day0 - DAY + 10 * HOUR + i * HOUR);

  const page1 = loadTimelinePage(db, MAX, 2);
  assert.equal(page1.hasMore, true);
  assert.deepEqual(page1.records.map((r) => r.id), ['n-1', 'n-0']);

  const start = refreshStartMs(page1.nextCursor, true);
  assert.equal(start, page1.nextCursor, 'hasMore=true 时刷新起点就是游标');
  const refreshed = reloadTimelineRange(db, start);
  assert.deepEqual(refreshed.map((r) => r.id), ['n-1', 'n-0']);
  assert.ok(!refreshed.some((r) => r.id.startsWith('o-')), '未加载的旧记录不得一次读出');
});

test('listRecordsStartedBefore：limit 非法值必须抛错（负例）', () => {
  const { db } = freshDb();
  for (const bad of [0, -1, -200, 1.5, NaN]) {
    assert.throws(
      () => listRecordsStartedBefore(db, MAX, bad),
      /limit/,
      `limit=${String(bad)} 必须抛错，不能静默变成「不限」`,
    );
  }
});

test('listRecordsStartedBefore：严格早于 beforeMs，按 started_at DESC 取前 limit 条', () => {
  const { raw, db } = freshDb();
  const base = new Date(2026, 5, 25, 12, 0, 0).getTime();
  add(raw, db, 'a', base);
  add(raw, db, 'b', base - HOUR);
  add(raw, db, 'c', base - 2 * HOUR);

  assert.deepEqual(listRecordsStartedBefore(db, base, 10).map((r) => r.id), ['b', 'c']);
  assert.deepEqual(listRecordsStartedBefore(db, base + 1, 10).map((r) => r.id), ['a', 'b', 'c']);
  assert.deepEqual(listRecordsStartedBefore(db, base, 1).map((r) => r.id), ['b']);
});
