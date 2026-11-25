/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { makeNodeDb } from './dbAdapter.node.ts';
import type { Db } from '../src/db/db.ts';
import { runMigrations } from '../src/db/migrations.ts';
import { insertBuiltinActivityTypes } from '../src/db/seed.ts';
import { buildBackup } from '../src/logic/backup.ts';
import {
  assertShapeMatches,
  describeShape,
  firstShapeDiff,
  type ShapeNode,
} from '../src/logic/backupShape.ts';

/* ----------------------------------------------------------------------------
 * 备份形状金标准（复盘落地 A）：同一数据契约在 TS 与 Python 两侧各自定义曾产生
 * 4 个真实缺陷（缺 appVersion / settings 对象 vs 数组 / detail 对象 vs 字符串）。
 * 金标准 = App 自己的 buildBackup 对下面这份测试库的真实产物经 describeShape
 * 得到的形状，落在 tests/golden/backup-min.shape.json（UPDATE_GOLDEN=1 时写出，
 * 平时只比对）。Python 侧（scripts/test_migrate_babylife_xlsx.py）用迁移脚本
 * 的真实组装路径产出 BackupFile，对着同一份金标准断言。
 * 金标准只含类型名与字段名，不含任何记录值——绝不入库真实宝宝数据。
 * -------------------------------------------------------------------------- */

const GOLDEN_DIR = join(import.meta.dirname, 'golden');
const GOLDEN_PATH = join(GOLDEN_DIR, 'backup-min.shape.json');

/** 基准时刻（任意固定 epoch ms；形状只看类型，不看具体值） */
const T0 = 1_772_000_000_000;

const RECORD_INSERT_SQL = `INSERT INTO record (
  id, type_id, started_at, ended_at, amount, unit, count, side, detail, note,
  created_at, updated_at, is_deleted
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/** 与 scripts/test_migrate_babylife_xlsx.py 金标准用例的自定义类型同形状：
 *  icon/color/unit/inputSchema 全 null、count 型、groupKey='custom'——
 *  两侧的 activityTypes[0] 元素形状才能逐字段对上。 */
const CUSTOM_TYPE_INSERT_SQL = `INSERT INTO activity_type (
  id, name, group_key, icon_key, color_key, metric_kind, unit, input_schema,
  sort_order, show_on_home, is_builtin, is_enabled, user_modified, is_deleted,
  created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 0, 0, ?, ?)`;

/**
 * 测试库：宝宝档案（可空字段全 null、note 非空——与迁移 baby 同形状）+
 * 1 个自定义类型 + 6 条覆盖形状的记录 + 1 条提醒 + 2 条设置。
 * 记录插入顺序即 buildBackup 的 SELECT * 顺序（rowid 序）：第一条是 water
 * 即时型（amount/unit/note 非空、detail/side/count null）——它的形状就是
 * 金标准里 records 的元素形状，Python 侧的 records[0] 必须与之逐字段同形。
 */
function seedShapeDb(): { raw: DatabaseSync; db: Db } {
  const raw = new DatabaseSync(':memory:');
  const db = makeNodeDb(raw);
  runMigrations(db);
  insertBuiltinActivityTypes(db);

  db.run(
    'INSERT INTO baby_profile (id, name, gender, birthday_date, birthday_time, avatar_key, note, created_at, updated_at) VALUES (1, ?, NULL, NULL, NULL, NULL, ?, ?, ?)',
    ['测试宝宝', '测试备注', 6_000_000, 6_000_001],
  );

  db.run(CUSTOM_TYPE_INSERT_SQL, [
    'custom_shape_test', '自定义形状测试', 'custom', null, null, 'count', null, null,
    900, 1, 7_000_000, 7_000_001,
  ]);

  const insert = (
    id: string, typeId: string, startedAt: number, endedAt: number | null,
    amount: number | null, unit: string | null, count: number | null,
    side: string | null, detail: string | null, note: string | null,
  ): void => {
    db.run(RECORD_INSERT_SQL, [
      id, typeId, startedAt, endedAt, amount, unit, count, side, detail, note,
      1_000, 1_001, 0,
    ]);
  };

  // ① 即时型（endedAt === startedAt；amount/unit/note 非空 → 金标准 records 元素形状）
  insert('rec-water', 'water', T0, T0, 30.0, 'ml', null, null, null, '测试备注');
  // ② duration（endedAt > startedAt）
  insert('rec-sleep', 'sleep', T0 + 1, T0 + 1 + 30 * 60_000, null, null, null, null, null, null);
  // ③ detail 为 JSON 字符串
  insert('rec-stool', 'stool', T0 + 2, T0 + 2, null, null, 1, null,
    JSON.stringify({ amountRatio: '少', consistency: '膏', color: '黄' }), null);
  // ④ detail 为 null（①也是 null；本条是 task 要求的独立变体）
  insert('rec-pee', 'pee', T0 + 3, T0 + 3, null, null, 2, null, null, null);
  // ⑤ 有 note
  insert('rec-bath', 'bath', T0 + 4, T0 + 4, null, null, null, null, null, '睡前澡');
  // ⑥ 有 side（duration 型）
  insert('rec-bf', 'breastfeed', T0 + 5, T0 + 5 + 12 * 60_000, null, null, null, 'left', null, null);

  db.run(
    'INSERT INTO reminder (id, type_id, kind, interval_min, at_time, enabled, last_fired_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['rem-shape-1', 'formula', 'interval', 180, null, 1, null],
  );
  // 倒数日（2026-11-24 v2）：金标准里 countdowns 的元素形状由这一行决定——
  // Python 侧迁移不产出倒数日（允许空数组），非空时元素形状仍必须同形。
  db.run(
    'INSERT INTO countdown (id, title, target_date, count_from_one, pinned, sort_order, created_at, updated_at, is_deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ['cd-shape-1', '形状测试', '2027-05-20', 0, 1, 10, 8_000_000, 8_000_001, 0],
  );
  // 备忘录（2026-11-25 v3）：金标准里 notes 的元素形状由这一行决定——
  // Python 侧迁移不产出备忘录（允许空数组），非空时元素形状仍必须同形。
  db.run(
    'INSERT INTO note (id, title, body, created_at, updated_at, is_deleted) VALUES (?, ?, ?, ?, ?, ?)',
    ['note-shape-1', '形状测试备忘', '正文第一行\n正文第二行', 9_000_000, 9_000_001, 0],
  );
  db.run('INSERT INTO settings (key, value) VALUES (?, ?)', ['last_export_at', '2026-03-01T00:00:00+08:00']);
  db.run('INSERT INTO settings (key, value) VALUES (?, ?)', ['theme', null]);

  return { raw, db };
}

/* ------------------------------ describeShape 规则自锁 ------------------------------ */

test('describeShape 规则：null/基本类型/数组/对象，其他类型抛错（两侧实现必须同规则）', () => {
  assert.equal(describeShape(null), 'null');
  assert.equal(describeShape('x'), 'string');
  assert.equal(describeShape(1.5), 'number');
  assert.equal(describeShape(true), 'boolean');

  // 数组 → 首个元素的形状；空数组 → "empty"
  assert.deepEqual(describeShape([]), { array: 'empty' });
  assert.deepEqual(describeShape(['a', 1, null]), { array: 'string' }); // 只取首个

  // 对象 → 键按字典序
  assert.deepEqual(
    describeShape({ b: 1, a: null }),
    { object: { a: 'null', b: 'number' } },
  );

  // 嵌套：BackupFile 形状速查
  assert.deepEqual(
    describeShape({ settings: [], records: [{ detail: null }] }),
    { object: { records: { array: { object: { detail: 'null' } } }, settings: { array: 'empty' } } },
  );

  // undefined / 函数 / bigint：抛错，绝不静默归类
  assert.throws(() => describeShape(undefined), /describeShape/);
  assert.throws(() => describeShape(() => 1), /describeShape/);
  assert.throws(() => describeShape(1n), /describeShape/);
});

/* ------------------------------ 金标准比对 ------------------------------ */

test('金标准：buildBackup 真实产物的形状与 tests/golden/backup-min.shape.json 一致', () => {
  const { db } = seedShapeDb();
  const backup = buildBackup(db, '1.0.0');

  // 金标准的 records 元素形状 = records[0]（describeShape 数组只取首个元素）。
  // 固定第一条是 rec-water：若 SQLite 扫描顺序变了，这里先响亮失败，
  // 而不是悄悄写出一 Contents 变了的金标准。
  assert.equal(backup.records[0]!.id, 'rec-water');

  const shape = describeShape(backup);

  if (process.env.UPDATE_GOLDEN === '1') {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(GOLDEN_PATH, JSON.stringify(shape, null, 2) + '\n', 'utf8');
    // 写出后回读校验：文件内容就是这次产出的形状
    assert.deepEqual(JSON.parse(readFileSync(GOLDEN_PATH, 'utf8')), shape);
    return;
  }

  assert.ok(existsSync(GOLDEN_PATH), `金标准不存在：先运行 UPDATE_GOLDEN=1 npm test 生成 ${GOLDEN_PATH}`);
  const golden = JSON.parse(readFileSync(GOLDEN_PATH, 'utf8')) as ShapeNode;
  // 完全一致 → 不抛；不一致 → 抛错并报出第一处差异的路径
  assertShapeMatches(shape, golden);
});

test('负例：从产物里删掉顶层键 activityTypes，金标准比对必须失败并报出路径', () => {
  const { db } = seedShapeDb();
  const backup = buildBackup(db, '1.0.0');
  const golden = JSON.parse(readFileSync(GOLDEN_PATH, 'utf8')) as ShapeNode;

  const broken = { ...backup } as Record<string, unknown>;
  delete broken.activityTypes;

  const diff = firstShapeDiff(describeShape(broken), golden);
  assert.ok(diff !== null, '删掉顶层键后比对必须报出差异');
  assert.equal(diff.path, 'activityTypes');
  assert.throws(() => assertShapeMatches(describeShape(broken), golden), /activityTypes/);
});

test('负例：records[0].detail 从字符串改成对象，比对报出 records[0].detail 路径', () => {
  // 曾真实发生：迁移把 detail 写成嵌套对象被 App 整包拒绝。金标准必须能抓
  // 住「detail 变成对象」这类形状回退——正是首条记录形状锁定的意义。
  const { db } = seedShapeDb();
  const backup = buildBackup(db, '1.0.0');
  const golden = JSON.parse(readFileSync(GOLDEN_PATH, 'utf8')) as ShapeNode;

  const broken = { ...backup, records: [{ ...backup.records[0]!, detail: { a: 1 } }] };
  const diff = firstShapeDiff(describeShape(broken), golden);
  assert.ok(diff !== null);
  assert.equal(diff.path, 'records[0].detail');
});
