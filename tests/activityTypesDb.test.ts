/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import type { Db } from '../src/db/db.ts';
import { runMigrations } from '../src/db/migrations.ts';
import {
  getActivityType,
  getActivityTypeIncludingDeleted,
  insertCustomActivityType,
  insertRecord,
  listActivityTypes,
  listAllActivityTypes,
  listGrowthMeasurements,
  listOverviewRecords,
  restoreActivityType,
  searchRecords,
  setActivityTypeShowOnHome,
  softDeleteActivityType,
  updateRecord,
} from '../src/db/queries.ts';
import { insertBuiltinActivityTypes } from '../src/db/seed.ts';
import { buildBackup, restoreBackup } from '../src/logic/backup.ts';
import { visibleOverviewColumns } from '../src/logic/overview.ts';

/**
 * 项目管理的数据层行为（2026-11-23 提交 3）。
 *
 * 每个断言都配一条「不该发生」的负例或对照（CLAUDE.md §4 硬规则 3/4）：
 * 删除用软删、内置项被删后升级种子不复活、已删除项目的历史记录仍可查可改。
 */

/** 内存库 + 迁移 + 内置种子（23 项） */
function freshDb(): Db {
  const raw = new DatabaseSync(':memory:');
  const adapter = {
    exec: (sql: string) => raw.exec(sql),
    getUserVersion: () =>
      (raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version,
    setUserVersion: (v: number) => raw.exec(`PRAGMA user_version = ${v}`),
    run: (sql: string, params: readonly unknown[] = []) =>
      raw.prepare(sql).run(...(params as never[])),
  };
  runMigrations(adapter);
  insertBuiltinActivityTypes(adapter);
  return {
    exec: (sql, params) => {
      if (params !== undefined && params.length > 0) throw new Error('exec 不接受参数');
      raw.exec(sql);
    },
    all: <T,>(sql: string, params?: readonly unknown[]) =>
      raw.prepare(sql).all(...((params ?? []) as never[])) as T[],
    get: <T,>(sql: string, params?: readonly unknown[]) =>
      raw.prepare(sql).get(...((params ?? []) as never[])) as T | undefined,
    run: (sql, params = []) => {
      raw.prepare(sql).run(...((params as never[]) ?? []));
    },
    getUserVersion: () =>
      (raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version,
    setUserVersion: (v: number) => raw.exec(`PRAGMA user_version = ${v}`),
    transaction: (fn: () => void) => {
      raw.exec('BEGIN');
      try {
        fn();
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

const H = 3_600_000;
const OFFSET = 480;
const NOW = Date.UTC(2025, 2, 5, 12, 0) - OFFSET * 60_000;

/* --------------------- 升级对账：种子不得复活已删除的内置项 --------------------- */

test('升级对账：seed 两次后，被删除的内置项目仍然是删除状态', () => {
  const db = freshDb();
  // 用户删除内置项「喝水」（软删 + user_modified=1）
  softDeleteActivityType(db, 'water');
  const afterDelete = getActivityTypeIncludingDeleted(db, 'water');
  assert.equal(afterDelete?.is_deleted, 1);
  assert.equal(afterDelete?.user_modified, 1);

  // 模拟版本升级：再跑一次种子
  insertBuiltinActivityTypes(db, NOW);

  const afterReseed = getActivityTypeIncludingDeleted(db, 'water');
  assert.equal(afterReseed?.is_deleted, 1, 'seed 不得复活用户删除的内置项');
  assert.equal(afterReseed?.user_modified, 1);
  // 对照：未被删除的内置项数量不受影响
  assert.equal(listAllActivityTypes(db).length, 23);
});

test('升级对账负例：若种子改成整行覆盖，上面的断言就会失败（show_on_home 被改回 1）', () => {
  const db = freshDb();
  setActivityTypeShowOnHome(db, 'water', false); // water 默认 show_on_home=1
  insertBuiltinActivityTypes(db, NOW);
  const row = getActivityTypeIncludingDeleted(db, 'water');
  assert.equal(row?.show_on_home, 0, '用户改过的首页显示不得被种子覆盖');
  assert.equal(row?.user_modified, 1);
});

/* ------------------------------ 软删 / 恢复 ------------------------------ */

test('删除：内置项目软删后 is_deleted=1 且 user_modified=1；行仍然存在（不是 DELETE）', () => {
  const db = freshDb();
  softDeleteActivityType(db, 'water');
  const row = getActivityTypeIncludingDeleted(db, 'water');
  assert.equal(row?.is_deleted, 1);
  assert.equal(row?.user_modified, 1, '内置项被删要标记 user_modified');
  assert.equal(listAllActivityTypes(db).length, 23, '软删不减少行数');
});

test('删除：自定义项目软删不改 user_modified（它本来就是用户建的）', () => {
  const db = freshDb();
  insertCustomActivityType(db, {
    id: 'custom_x',
    name: '自定义项',
    groupKey: 'care',
    iconKey: 'star',
    colorKey: 'care',
    metricKind: 'count',
    unit: null,
    sortOrder: 900,
    showOnHome: 1,
  });
  softDeleteActivityType(db, 'custom_x');
  const row = getActivityTypeIncludingDeleted(db, 'custom_x');
  assert.equal(row?.is_deleted, 1);
  assert.equal(row?.user_modified, 0);
});

test('恢复：is_deleted 置回 0，user_modified 标记保留', () => {
  const db = freshDb();
  softDeleteActivityType(db, 'water');
  restoreActivityType(db, 'water');
  const row = getActivityTypeIncludingDeleted(db, 'water');
  assert.equal(row?.is_deleted, 0);
  assert.equal(row?.user_modified, 1, '恢复后仍是「用户动过」，升级不得覆盖');
});

/* --------------------------- 已删除项目的查询边界 --------------------------- */

test('新增场景拒绝已删除项目：getActivityType 返回 null，编辑场景用带删除的查询拿得到', () => {
  const db = freshDb();
  softDeleteActivityType(db, 'water');
  assert.equal(getActivityType(db, 'water'), null, '新增记录不得使用已删除项目');
  assert.notEqual(getActivityTypeIncludingDeleted(db, 'water'), null);
});

test('首页类型列表不含已删除项（负例：恢复后又出现）', () => {
  const db = freshDb();
  const before = listActivityTypes(db, { homeOnly: true }).map((t) => t.id);
  assert.ok(before.includes('water'));
  softDeleteActivityType(db, 'water');
  const after = listActivityTypes(db, { homeOnly: true }).map((t) => t.id);
  assert.ok(!after.includes('water'), '已删除项目不得出现在首页卡片');
  restoreActivityType(db, 'water');
  assert.ok(listActivityTypes(db, { homeOnly: true }).some((t) => t.id === 'water'));
});

/* --------------------- 已删除项目的历史记录仍可查看 / 编辑 --------------------- */

test('时间轴类型列表含已删除项目（历史记录要能显示名字）', () => {
  const db = freshDb();
  softDeleteActivityType(db, 'water');
  const ids = listAllActivityTypes(db).map((t) => t.id);
  assert.ok(ids.includes('water'), 'listAllActivityTypes 必须含已删除项');
  assert.ok(
    !listActivityTypes(db, { enabledOnly: false }).some((t) => t.id === 'water'),
    '对照：listActivityTypes 仍然过滤已删除项',
  );
});

test('搜索：已删除项目的记录仍能搜到，且类型名可解析', () => {
  const db = freshDb();
  insertRecord(db, {
    id: 'r-water',
    typeId: 'water',
    startedAt: NOW - 2 * H,
    endedAt: NOW - 2 * H,
    amount: 60,
    unit: 'ml',
    count: null,
    side: null,
    detail: null,
    note: '上午那杯',
  });
  softDeleteActivityType(db, 'water');
  const rows = searchRecords(db, { keyword: '上午', fromDate: '', toDate: '' }, OFFSET);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.type_name, '喝水', '类型被删除后搜索仍要显示名称');
});

test('编辑：已删除项目的历史记录仍可更新（updateRecord 不看类型删除标记）', () => {
  const db = freshDb();
  insertRecord(db, {
    id: 'r-water2',
    typeId: 'water',
    startedAt: NOW - 3 * H,
    endedAt: NOW - 3 * H,
    amount: 50,
    unit: 'ml',
    count: null,
    side: null,
    detail: null,
    note: null,
  });
  softDeleteActivityType(db, 'water');
  updateRecord(db, 'r-water2', { amount: 80 });
  const row = db.get<{ amount: number }>('SELECT amount FROM record WHERE id = ?', ['r-water2']);
  assert.equal(row?.amount, 80);
});

/* ------------------------------ 今日概览分栏 ------------------------------ */

test('今日概览：项目全删的栏被隐藏，剩下的栏保留顺序', () => {
  assert.deepEqual(visibleOverviewColumns(['formula', 'breastmilk_bottle', 'sleep', 'diaper']), [
    'milk',
    'sleep',
    'diaper',
  ]);
  assert.deepEqual(visibleOverviewColumns(['sleep']), ['sleep']);
  assert.deepEqual(visibleOverviewColumns([]), [], '全删时整卡隐藏');
});

test('今日概览：奶量栏在 formula 与 breastmilk_bottle 都删除后才隐藏（负例：留一个仍显示）', () => {
  assert.deepEqual(visibleOverviewColumns(['breastmilk_bottle']), ['milk']);
  assert.deepEqual(visibleOverviewColumns(['formula']), ['milk']);
  assert.deepEqual(visibleOverviewColumns(['diaper']), ['diaper']);
});

test('今日概览：记录本身不受项目删除影响（口径计算仍在，仅 UI 隐藏）', () => {
  const db = freshDb();
  insertRecord(db, {
    id: 'r-sleep',
    typeId: 'sleep',
    startedAt: NOW - 2 * H,
    endedAt: NOW - H,
    amount: null,
    unit: null,
    count: null,
    side: null,
    detail: null,
    note: null,
  });
  softDeleteActivityType(db, 'sleep');
  const recs = listOverviewRecords(db, NOW - 6 * H, NOW + 6 * H);
  assert.equal(recs.filter((r) => r.typeId === 'sleep').length, 1);
});

/* ------------------------------ 生长曲线 ------------------------------ */

test('生长曲线：体重项目被删除后，已有的历史测量仍然查得到', () => {
  const db = freshDb();
  insertRecord(db, {
    id: 'r-weight',
    typeId: 'weight',
    startedAt: NOW - 24 * H,
    endedAt: NOW - 24 * H,
    amount: 9.5,
    unit: 'kg',
    count: null,
    side: null,
    detail: null,
    note: null,
  });
  softDeleteActivityType(db, 'weight');
  const rows = listGrowthMeasurements(db);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.type_id, 'weight');
});

/* ------------------------------ 备份语义 ------------------------------ */

test('备份：已删除的内置项目带 isDeleted=1 / userModified=1 导出，导入后仍是删除状态', () => {
  const db = freshDb();
  softDeleteActivityType(db, 'water');
  const backup = buildBackup(db, '1.0.0');
  const water = backup.activityTypes.find((t) => t.id === 'water');
  assert.equal(water?.isDeleted, 1, '备份必须带出被删除的内置项（否则恢复后无法解释其历史记录）');
  assert.equal(water?.userModified, 1);

  // 恢复到另一个空库：语义保持不变
  const target = freshDb();
  restoreBackup(target, backup);
  const restored = getActivityTypeIncludingDeleted(target, 'water');
  assert.equal(restored?.is_deleted, 1);
  assert.equal(restored?.user_modified, 1);
});

/* ------------------------------ 首页显示开关 ------------------------------ */

test('首页显示：内置项目改开关时同时置 user_modified=1', () => {
  const db = freshDb();
  setActivityTypeShowOnHome(db, 'sleep', false);
  const row = getActivityTypeIncludingDeleted(db, 'sleep');
  assert.equal(row?.show_on_home, 0);
  assert.equal(row?.user_modified, 1);
});

/* ------------------------------ 新建自定义项目 ------------------------------ */

test('新建：自定义项目 is_builtin=0、默认显示在首页、排到分组末尾', () => {
  const db = freshDb();
  insertCustomActivityType(db, {
    id: 'custom_pepsin',
    name: '胃蛋白酶',
    groupKey: 'supplement',
    iconKey: 'supplement',
    colorKey: 'supplement',
    metricKind: 'count',
    unit: null,
    sortOrder: 170, // supplement 组最大 sort_order 160 → +10
    showOnHome: 1,
  });
  const row = getActivityTypeIncludingDeleted(db, 'custom_pepsin');
  assert.equal(row?.is_builtin, 0);
  assert.equal(row?.show_on_home, 1);
  assert.equal(row?.is_deleted, 0);
  assert.equal(row?.user_modified, 0);
  assert.equal(row?.group_key, 'supplement');
  assert.equal(listAllActivityTypes(db).length, 24);
  // 组内末尾：supplement 组里没有比它更大的 sort_order
  const supplement = listAllActivityTypes(db).filter((t) => t.group_key === 'supplement');
  assert.equal(Math.max(...supplement.map((t) => t.sort_order)), 170);
});

/* ------------------------------ 无 DELETE 语句 ------------------------------ */

test('数据层不含 DELETE 语句（软删铁律的机器守卫）', async () => {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const root = join(import.meta.dirname, '..');
  const files = ['src/db/queries.ts', 'src/db/seed.ts', 'src/db/schema.ts', 'src/logic/backup.ts'];
  const violations: string[] = [];
  for (const rel of files) {
    const lines = readFileSync(join(root, rel), 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (/DELETE\s+FROM/i.test(lines[i] ?? '')) violations.push(`${rel}:${i + 1}: ${lines[i]?.trim()}`);
    }
  }
  assert.equal(violations.length, 0, `发现 DELETE 语句（本仓库一律软删）：\n${violations.join('\n')}`);
});
