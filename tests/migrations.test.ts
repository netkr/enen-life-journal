/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  MIGRATIONS,
  runMigrations,
  type Migration,
  type MigrationDb,
} from '../src/db/migrations.ts';
import { BUILTIN_ACTIVITY_TYPES, insertBuiltinActivityTypes, type SeedDb } from '../src/db/seed.ts';

/** 测试适配器：同时满足迁移 runner 与种子插入两个最小接口 */
type TestAdapter = MigrationDb & SeedDb;

/** node:sqlite 可接受的绑定参数形状 */
type SqlParam = null | number | bigint | string | Uint8Array;

/** 把 node:sqlite 的 DatabaseSync 适配成 runMigrations 需要的 MigrationDb */
function adapt(db: DatabaseSync): TestAdapter {
  return {
    exec: (sql) => {
      db.exec(sql);
    },
    getUserVersion: () => {
      const row = db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
      if (row === undefined) throw new Error('读取 PRAGMA user_version 失败');
      return row.user_version;
    },
    setUserVersion: (v) => {
      if (!Number.isInteger(v) || v < 0) throw new Error(`非法 user_version：${v}`);
      db.exec(`PRAGMA user_version = ${v}`);
    },
    run: (sql, params = []) => {
      db.prepare(sql).run(...(params as SqlParam[]));
    },
  };
}

function freshDb(): { db: DatabaseSync; adapter: TestAdapter } {
  const db = new DatabaseSync(':memory:');
  return { db, adapter: adapt(db) };
}

function tableNames(db: DatabaseSync): string[] {
  return (
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{
      name: string;
    }>
  ).map((r) => r.name);
}

function explicitIndexNames(db: DatabaseSync): string[] {
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%' ORDER BY name")
    .all() as Array<{ name: string }>;
  return rows.map((r) => r.name);
}

test('迁移：空库跑完 → user_version=3，7 张表 + 8 个 idx_ 索引', () => {
  const { db, adapter } = freshDb();
  assert.equal(runMigrations(adapter), 3);
  assert.equal(adapter.getUserVersion(), 3);
  assert.deepEqual(tableNames(db), [
    'activity_type',
    'baby_profile',
    'countdown',
    'note',
    'record',
    'reminder',
    'settings',
  ]);
  assert.deepEqual(explicitIndexNames(db), [
    'idx_activity_sort',
    'idx_countdown_deleted',
    'idx_countdown_sort',
    'idx_note_deleted',
    'idx_note_updated',
    'idx_record_deleted',
    'idx_record_started',
    'idx_record_type_started',
  ]);
});

test('迁移 v1→最新：只跑到 v1 的已有库，再跑全量 → 建出 countdown / note 表，v1 数据一字不差', () => {
  const { db, adapter } = freshDb();
  // 模拟「升级前」的 App：只有 v1 的数据库
  const v1Only: Migration[] = [{ version: 1, statements: MIGRATIONS[0].statements }];
  assert.equal(runMigrations(adapter, { migrations: v1Only }), 1);
  assert.ok(!tableNames(db).includes('countdown'), 'v1 库里不应有 countdown 表');

  // v1 数据：一条宝宝档案 + 一条记录（升级不能动它们）
  db.prepare(
    'INSERT INTO baby_profile (id, name, gender, birthday_date, birthday_time, avatar_key, note, created_at, updated_at) VALUES (1, ?, NULL, NULL, NULL, NULL, NULL, ?, ?)',
  ).run('升级前宝宝', 1_000, 1_001);
  insertBuiltinActivityTypes(adapter, 2_000);
  db.prepare(
    'INSERT INTO record (id, type_id, started_at, created_at, updated_at, is_deleted) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('r-keep', 'sleep', 100, 1_000, 1_000, 0);

  const before = {
    baby: db.prepare('SELECT COUNT(*) AS n FROM baby_profile').get() as { n: number },
    types: db.prepare('SELECT COUNT(*) AS n FROM activity_type').get() as { n: number },
    records: db.prepare('SELECT COUNT(*) AS n FROM record').get() as { n: number },
  };

  // 升级：同一份 runner，全量迁移
  assert.equal(runMigrations(adapter), 3);
  assert.equal(adapter.getUserVersion(), 3);
  assert.ok(tableNames(db).includes('countdown'), '升级后必须建出 countdown 表');
  assert.ok(tableNames(db).includes('note'), '升级后必须建出 note 表');
  assert.deepEqual(
    {
      baby: db.prepare('SELECT COUNT(*) AS n FROM baby_profile').get() as { n: number },
      types: db.prepare('SELECT COUNT(*) AS n FROM activity_type').get() as { n: number },
      records: db.prepare('SELECT COUNT(*) AS n FROM record').get() as { n: number },
    },
    before,
  );
  const row = db.prepare('SELECT id FROM record WHERE id = ?').get('r-keep') as
    | { id: string }
    | undefined;
  assert.equal(row?.id, 'r-keep');

  // 升级后的库可正常写 countdown（列齐全、默认值正确）
  db.prepare(
    'INSERT INTO countdown (id, title, target_date, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('cd-1', '结婚纪念日', '2027-05-20', 10, 3_000, 3_001);
  const cd = db.prepare('SELECT * FROM countdown WHERE id = ?').get('cd-1') as {
    count_from_one: number;
    pinned: number;
    is_deleted: number;
  };
  assert.equal(cd.count_from_one, 0);
  assert.equal(cd.pinned, 0);
  assert.equal(cd.is_deleted, 0);

  // 幂等：再跑一次什么都不变
  assert.equal(runMigrations(adapter), 3);
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM countdown').get() as { n: number }).n,
    1,
  );
});

test('迁移 v2→v3：已有 v2 库（含一行 countdown）升级 → countdown 行仍在、note 表建出', () => {
  const { db, adapter } = freshDb();
  // 模拟「升级前」的 App：只跑到 v2
  const upToV2: Migration[] = MIGRATIONS.slice(0, 2).map((m) => ({
    version: m.version,
    statements: m.statements,
  }));
  assert.equal(runMigrations(adapter, { migrations: upToV2 }), 2);
  assert.ok(!tableNames(db).includes('note'), 'v2 库里不应有 note 表');

  db.prepare(
    'INSERT INTO countdown (id, title, target_date, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('cd-keep', '升级前倒数日', '2027-05-20', 10, 1_000, 1_001);

  // 升级：同一份 runner，全量迁移
  assert.equal(runMigrations(adapter), 3);
  assert.equal(adapter.getUserVersion(), 3);
  assert.ok(tableNames(db).includes('note'), '升级后必须建出 note 表');
  const cd = db.prepare('SELECT title, target_date, is_deleted FROM countdown WHERE id = ?').get('cd-keep') as
    | { title: string; target_date: string; is_deleted: number }
    | undefined;
  assert.deepEqual({ ...cd }, { title: '升级前倒数日', target_date: '2027-05-20', is_deleted: 0 });

  // 升级后的库可正常写 note（列齐全、默认值正确）
  db.prepare(
    'INSERT INTO note (id, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run('n-1', '标题', '正文', 2_000, 2_001);
  const note = db.prepare('SELECT * FROM note WHERE id = ?').get('n-1') as {
    title: string;
    body: string;
    is_deleted: number;
  };
  assert.equal(note.title, '标题');
  assert.equal(note.body, '正文');
  assert.equal(note.is_deleted, 0);

  // 幂等：再跑一次什么都不变
  assert.equal(runMigrations(adapter), 3);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM note').get() as { n: number }).n, 1);
});

test('迁移：幂等——再跑一次不执行任何语句、版本不变、结构不变', () => {
  const { db, adapter } = freshDb();
  runMigrations(adapter);
  const before = db.prepare('SELECT type, name FROM sqlite_master ORDER BY type, name').all();
  let execCalls = 0;
  let setCalls = 0;
  const counting: MigrationDb = {
    exec: (sql) => {
      execCalls += 1;
      adapter.exec(sql);
    },
    getUserVersion: () => adapter.getUserVersion(),
    setUserVersion: (v) => {
      setCalls += 1;
      adapter.setUserVersion(v);
    },
  };
  assert.equal(runMigrations(counting), 3);
  assert.equal(execCalls, 0);
  assert.equal(setCalls, 0);
  assert.equal(adapter.getUserVersion(), 3);
  assert.deepEqual(
    db.prepare('SELECT type, name FROM sqlite_master ORDER BY type, name').all(),
    before,
  );
});

test('迁移：逐个执行，每完成一个就推进 user_version', () => {
  const execLog: string[] = [];
  const setLog: number[] = [];
  const fake: MigrationDb = {
    exec: (sql) => {
      execLog.push(sql);
    },
    getUserVersion: () => 0,
    setUserVersion: (v) => {
      setLog.push(v);
    },
  };
  const migrations: Migration[] = [
    { version: 1, statements: ['s1a', 's1b'] },
    { version: 2, statements: ['s2a'] },
    { version: 3, statements: ['s3a'] },
  ];
  assert.equal(runMigrations(fake, { migrations }), 3);
  assert.deepEqual(execLog, ['s1a', 's1b', 's2a', 's3a']);
  assert.deepEqual(setLog, [1, 2, 3]);
});

test('迁移：current=1 时跳过 v1，只执行后续', () => {
  const execLog: string[] = [];
  const setLog: number[] = [];
  const fake: MigrationDb = {
    exec: (sql) => {
      execLog.push(sql);
    },
    getUserVersion: () => 1,
    setUserVersion: (v) => {
      setLog.push(v);
    },
  };
  const migrations: Migration[] = [
    { version: 1, statements: ['s1a'] },
    { version: 2, statements: ['s2a'] },
  ];
  assert.equal(runMigrations(fake, { migrations }), 2);
  assert.deepEqual(execLog, ['s2a']);
  assert.deepEqual(setLog, [2]);
});

test('迁移：版本非严格递增 → 抛错且不执行任何语句', () => {
  const execLog: string[] = [];
  const fake: MigrationDb = {
    exec: (sql) => {
      execLog.push(sql);
    },
    getUserVersion: () => 0,
    setUserVersion: () => undefined,
  };
  const bad: Migration[] = [
    { version: 2, statements: ['a'] },
    { version: 1, statements: ['b'] },
  ];
  assert.throws(() => runMigrations(fake, { migrations: bad }), /严格递增/);
  assert.equal(execLog.length, 0);
});

test('迁移：MIGRATIONS 的 version 1 = 全部 schema 语句、version 2 = countdown 表、version 3 = note 表，且都不含 DELETE', () => {
  assert.equal(BUILTIN_ACTIVITY_TYPES.length, 23);
  assert.deepEqual(MIGRATIONS.map((m) => m.version), [1, 2, 3]);
  assert.ok(MIGRATIONS[0].statements.length >= 9); // 5 张表 + 4 个索引
  // v2 只有 countdown 表 + 2 个索引；全部 IF NOT EXISTS（对已有库幂等升级）
  assert.equal(MIGRATIONS[1].statements.length, 3);
  assert.ok(
    MIGRATIONS[1].statements.every((s) => /CREATE (TABLE|INDEX) IF NOT EXISTS/.test(s)),
    'v2 的每条语句都必须带 IF NOT EXISTS，否则已有 v1 库升级会报错',
  );
  // 负例自检：v2 确实建了 countdown 表（不是空数组蒙混过关）
  assert.ok(MIGRATIONS[1].statements.some((s) => /CREATE TABLE IF NOT EXISTS countdown/.test(s)));
  // v3 只有 note 表 + 2 个索引；全部 IF NOT EXISTS（对已有库幂等升级）
  assert.equal(MIGRATIONS[2].statements.length, 3);
  assert.ok(
    MIGRATIONS[2].statements.every((s) => /CREATE (TABLE|INDEX) IF NOT EXISTS/.test(s)),
    'v3 的每条语句都必须带 IF NOT EXISTS，否则已有 v1/v2 库升级会报错',
  );
  assert.ok(MIGRATIONS[2].statements.some((s) => /CREATE TABLE IF NOT EXISTS note/.test(s)));
  assert.ok(
    MIGRATIONS.flatMap((m) => m.statements).every((s) => !/\bDELETE\b/i.test(s)),
    '本仓库绝不使用 DELETE 语句（只软删）',
  );
});

test('种子：23 项全部插入；SUM(show_on_home)=12；时间戳来自运行时参数', () => {
  const { db, adapter } = freshDb();
  runMigrations(adapter);
  insertBuiltinActivityTypes(adapter, 1_700_000_000_000);
  const count = db.prepare('SELECT COUNT(*) AS n FROM activity_type').get() as { n: number };
  assert.equal(count.n, 23);
  const sum = db.prepare('SELECT SUM(show_on_home) AS s FROM activity_type').get() as { s: number };
  assert.equal(sum.s, 12);
  const sleep = db.prepare("SELECT * FROM activity_type WHERE id = 'sleep'").get() as {
    name: string;
    group_key: string;
    metric_kind: string;
    unit: string | null;
    sort_order: number;
    show_on_home: number;
    is_builtin: number;
    input_schema: string | null;
    created_at: number;
    updated_at: number;
  };
  assert.equal(sleep.name, '睡眠');
  assert.equal(sleep.group_key, 'sleep');
  assert.equal(sleep.metric_kind, 'duration');
  assert.equal(sleep.unit, null);
  assert.equal(sleep.sort_order, 10);
  assert.equal(sleep.show_on_home, 1);
  assert.equal(sleep.is_builtin, 1);
  assert.equal(sleep.input_schema, null);
  assert.equal(sleep.created_at, 1_700_000_000_000);
  assert.equal(sleep.updated_at, 1_700_000_000_000);
  const temp = db
    .prepare("SELECT metric_kind, unit, sort_order, input_schema FROM activity_type WHERE id = 'temperature'")
    .get() as {
    metric_kind: string;
    unit: string | null;
    sort_order: number;
    input_schema: string | null;
  };
  assert.equal(temp.metric_kind, 'measure');
  assert.equal(temp.unit, '℃');
  assert.equal(temp.sort_order, 170);
  assert.deepEqual(JSON.parse(temp.input_schema ?? 'null'), ['method']);
});

test('record：detail（JSON 字符串）原样往返', () => {
  const { db, adapter } = freshDb();
  runMigrations(adapter);
  insertBuiltinActivityTypes(adapter, 1_000);
  const detail = '{"amountRatio":"多","consistency":"糊状","color":"黄色"}';
  db.prepare(
    'INSERT INTO record (id, type_id, started_at, ended_at, amount, unit, count, side, detail, note, created_at, updated_at, is_deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run('r1', 'stool', 1_700_000_000_000, 1_700_000_600_000, null, null, null, null, detail, null, 1_000, 1_000, 0);
  const row = db.prepare('SELECT * FROM record WHERE id = ?').get('r1') as {
    type_id: string;
    started_at: number;
    ended_at: number;
    detail: string;
    is_deleted: number;
  };
  assert.equal(row.type_id, 'stool');
  assert.equal(row.started_at, 1_700_000_000_000);
  assert.equal(row.ended_at, 1_700_000_600_000);
  assert.equal(row.detail, detail);
  assert.equal(row.is_deleted, 0);
});

test('软删：is_deleted=1 后按 is_deleted=0 过滤查不到，不带过滤仍查得到', () => {
  const { db, adapter } = freshDb();
  runMigrations(adapter);
  insertBuiltinActivityTypes(adapter, 1_000);
  const insert = db.prepare(
    'INSERT INTO record (id, type_id, started_at, created_at, updated_at, is_deleted) VALUES (?, ?, ?, ?, ?, ?)',
  );
  insert.run('r1', 'sleep', 100, 1_000, 1_000, 0);
  insert.run('r2', 'sleep', 200, 1_000, 1_000, 0);
  db.prepare('UPDATE record SET is_deleted = 1 WHERE id = ?').run('r1');
  const live = db.prepare('SELECT COUNT(*) AS n FROM record WHERE is_deleted = 0').get() as { n: number };
  assert.equal(live.n, 1);
  const all = db.prepare('SELECT COUNT(*) AS n FROM record').get() as { n: number };
  assert.equal(all.n, 2);
  const deleted = db.prepare('SELECT COUNT(*) AS n FROM record WHERE is_deleted = 1').get() as { n: number };
  assert.equal(deleted.n, 1);
  const kept = db.prepare('SELECT id FROM record WHERE is_deleted = 0').get() as { id: string };
  assert.equal(kept.id, 'r2');
});

/**
 * PRD §4.2 的可执行形式：每个内置类型 record.detail 的额外录入键。
 * 数组顺序即期望的录入表单字段顺序；无额外字段的类型为 null。
 * 任何对 inputSchema 的改动都必须同步改这张表，测试会立刻暴露差异。
 */
const EXPECTED_DETAIL_KEYS: Readonly<Record<string, readonly string[] | null>> = {
  sleep: null,
  breastfeed: ['leftMinutes', 'rightMinutes', 'startSide'],
  formula: null,
  breastmilk_bottle: null,
  solid: ['foodName', 'amountRatio'],
  water: null,
  pee: ['amountRatio'],
  diaper: ['diaperKind'],
  stool: ['amountRatio', 'consistency', 'color'],
  vitamin_ad: ['dosage'],
  iron: ['dosage'],
  bath: null,
  pump: ['durationMinutes'],
  puree: ['dosage'],
  calcium: ['dosage'],
  dha: ['dosage'],
  temperature: ['method'],
  medication: ['drugName', 'dosage', 'route'],
  vaccine: ['vaccineName', 'doseNumber', 'site'],
  symptom: ['symptom', 'severity'],
  height: null,
  weight: null,
  head_circumference: null,
};

test('种子：inputSchema 与期望表（PRD §4.2）逐项相等——键集合与顺序一致，无字段为 null', () => {
  // 期望表必须恰好覆盖全部内置类型：id 集合与顺序都一致，不多不少
  assert.deepEqual(Object.keys(EXPECTED_DETAIL_KEYS), BUILTIN_ACTIVITY_TYPES.map((t) => t.id));
  for (const t of BUILTIN_ACTIVITY_TYPES) {
    const expected = EXPECTED_DETAIL_KEYS[t.id] ?? null;
    if (expected === null) {
      assert.equal(t.inputSchema, null, `${t.id} 的 inputSchema 应为 null`);
      continue;
    }
    let parsed: readonly string[] | null = null;
    assert.doesNotThrow(
      () => {
        parsed = JSON.parse(t.inputSchema as string) as readonly string[];
      },
      `${t.id} 的 inputSchema 不是合法 JSON`,
    );
    // deepEqual 对数组按顺序比较：键集合与顺序都必须与期望表一致
    assert.deepEqual(parsed, expected, `${t.id} 的 detail 键与期望表不一致`);
  }
});
