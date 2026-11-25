/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { unzipSync } from 'fflate';

import { makeNodeDb } from './dbAdapter.node.ts';
import type { Db } from '../src/db/db.ts';
import { runMigrations } from '../src/db/migrations.ts';
import { BUILTIN_ACTIVITY_TYPES, insertBuiltinActivityTypes } from '../src/db/seed.ts';
import {
  BACKUP_FORMAT,
  BACKUP_SCHEMA_VERSION,
  buildBackup,
  parseBackup,
  restoreBackup,
  summarizeBackup,
  summarizeExport,
  type BackupBaby,
  type BackupFile,
} from '../src/logic/backup.ts';
import { getNote, insertNote, listNotes, softDeleteNote } from '../src/db/queries.ts';
import { buildAllCsvFiles } from '../src/logic/csv.ts';
import { zipFiles } from '../src/logic/zip.ts';

/* ------------------------------ 测试基建 ------------------------------ */

/** 全部 23 个内置类型 id + 3 个自定义类型 id */
const ALL_TYPE_IDS: readonly string[] = [
  ...BUILTIN_ACTIVITY_TYPES.map((t) => t.id),
  'custom_nap',
  'custom_juice',
  'custom_notes',
];
const BUILTIN_IDS: ReadonlySet<string> = new Set(BUILTIN_ACTIVITY_TYPES.map((t) => t.id));

/** 各类型的单位（记录写入与恢复后核对用） */
const UNIT_BY_TYPE: Readonly<Record<string, string | null>> = Object.fromEntries(
  BUILTIN_ACTIVITY_TYPES.map((t) => [t.id, t.unit]),
);

/** 各类型有无 input_schema（决定 detail 是否写入） */
const HAS_SCHEMA = new Set(
  BUILTIN_ACTIVITY_TYPES.filter((t) => t.inputSchema !== null).map((t) => t.id),
);

/** 基准时刻：2026-03-01 00:00（+08:00 本地）的 epoch 毫秒 */
const BASE_MS = Date.UTC(2026, 2, 1, 0, 0, 0) - 480 * 60_000;
const OFFSET = 480; // 测试固定 +08:00，不依赖运行环境时区
const RECORD_COUNT = 1080; // ≥1000，覆盖全部 26 个类型（23 内置 + 3 自定义）

/** 新建空内存库并跑迁移 + 内置种子（模拟「新装 App」的库状态） */
function freshAppDb(): { raw: DatabaseSync; db: Db } {
  const raw = new DatabaseSync(':memory:');
  const db = makeNodeDb(raw);
  runMigrations(db);
  insertBuiltinActivityTypes(db);
  return { raw, db };
}

const CUSTOM_TYPE_INSERT_SQL = `INSERT INTO activity_type (
  id, name, group_key, icon_key, color_key, metric_kind, unit, input_schema,
  sort_order, show_on_home, is_builtin, is_enabled, user_modified, is_deleted,
  created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 0, 0, ?, ?)`;

const RECORD_INSERT_SQL = `INSERT INTO record (
  id, type_id, started_at, ended_at, amount, unit, count, side, detail, note,
  created_at, updated_at, is_deleted
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/**
 * 合成一份完整数据库：宝宝档案 + 3 个自定义类型 + 把内置 water 标记为
 * user_modified + 1080 条记录（覆盖全部类型、含小数数值、含 detail、
 * 含跨夜时长、含软删行、含进行中行）+ 1 条提醒 + 2 条设置。
 */
function seedOriginalDb(): { raw: DatabaseSync; db: Db } {
  const { raw, db } = freshAppDb();

  // 自定义类型（is_builtin = 0）
  db.run(CUSTOM_TYPE_INSERT_SQL, [
    'custom_nap', '自定义小睡', 'sleep', 'sleep', 'violet', 'duration', null, null, 900, 1, 7_000_000, 7_000_000,
  ]);
  db.run(CUSTOM_TYPE_INSERT_SQL, [
    'custom_juice', '自定义果汁', 'feeding', 'bottle', 'orange', 'volume', 'ml', null, 910, 1, 7_000_001, 7_000_001,
  ]);
  db.run(CUSTOM_TYPE_INSERT_SQL, [
    'custom_notes', '自定义备忘', 'care', 'diaper', 'teal', 'text', null, '["topic"]', 920, 0, 7_000_002, 7_000_002,
  ]);
  // 内置类型被用户改过（user_modified = 1）→ 必须进备份
  db.run('UPDATE activity_type SET user_modified = 1, show_on_home = 0 WHERE id = ?', ['water']);

  // 宝宝档案（note 含引号 / 逗号 / 换行，验证 JSON 往返不变形）
  db.run(
    'INSERT INTO baby_profile (id, name, gender, birthday_date, birthday_time, avatar_key, note, created_at, updated_at) VALUES (1, ?, ?, ?, ?, NULL, ?, ?, ?)',
    ['测试宝宝', 'girl', '2025-06-01', '08:30', '档案"备注",带\n换行', 6_000_000, 6_000_001],
  );

  // 1080 条合成记录
  for (let i = 0; i < RECORD_COUNT; i++) {
    const typeId = ALL_TYPE_IDS[i % ALL_TYPE_IDS.length]!;
    const startedAt = BASE_MS + i * 3_700_000;
    // 跨夜时长：每 97 条一条「23:50 开始、跨过午夜」的记录
    const isCrossNight = i % 97 === 5;
    const crossStart = BASE_MS + Math.floor(i / 97) * 86_400_000 - 10 * 60_000;
    const start = isCrossNight ? crossStart : startedAt;
    const isOngoing = i % 53 === 7; // 进行中：ended_at 为 null
    const durationMin = 30 + (i % 240);
    const endedAt = isOngoing ? null : start + durationMin * 60_000;

    const kind = BUILTIN_IDS.has(typeId)
      ? BUILTIN_ACTIVITY_TYPES.find((t) => t.id === typeId)!.metricKind
      : typeId === 'custom_nap'
        ? 'duration'
        : typeId === 'custom_juice'
          ? 'volume'
          : 'text';

    const amount = kind === 'volume' || kind === 'measure' ? (i % 37) + 0.5 : null;
    const unit = kind === 'volume' || kind === 'measure' ? UNIT_BY_TYPE[typeId] ?? 'ml' : null;
    const count = kind === 'count' ? (i % 4) + 1 : null;
    const side = typeId === 'breastfeed' ? (i % 2 === 0 ? 'left' : 'right') : null;

    let detail: string | null = null;
    if (BUILTIN_IDS.has(typeId) && HAS_SCHEMA.has(typeId)) {
      detail = JSON.stringify({
        method: '腋',
        amountRatio: '多',
        consistency: '膏',
        color: '黄',
        leftMinutes: 12,
        rightMinutes: 8,
        startSide: 'left',
        dosage: `剂量${i}`,
        diaperKind: '尿不湿',
        durationMinutes: 15,
        foodName: '米"粉",粥\n燕麦',
        drugName: '布洛芬',
        vaccineName: '乙肝疫苗',
        doseNumber: '第1剂',
        site: '左臂',
        symptom: '发烧',
        severity: '轻',
      });
    } else if (typeId === 'custom_notes') {
      detail = JSON.stringify({ topic: `主题"含"引号\n换行,${i}` });
    }

    const note = i % 41 === 3 ? `备注"引号",逗号\n第${i}行` : i % 3 === 0 ? null : `note-${i}`;
    const isDeleted = i % 29 === 11 ? 1 : 0;

    db.run(RECORD_INSERT_SQL, [
      `rec-${i}`, typeId, start, endedAt, amount, unit, count, side, detail, note,
      BASE_MS - 1000 + i, BASE_MS - 999 + i, isDeleted,
    ]);
  }

  // 提醒 + 设置（备份/恢复应一并保留）
  db.run(
    'INSERT INTO reminder (id, type_id, kind, interval_min, at_time, enabled, last_fired_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['rem-1', 'formula', 'interval', 180, null, 1, null],
  );
  db.run('INSERT INTO settings (key, value) VALUES (?, ?)', ['last_export_at', '2026-03-01T00:00:00+08:00']);
  db.run('INSERT INTO settings (key, value) VALUES (?, ?)', ['theme', null]);

  return { raw, db };
}

interface TypeStat {
  n: number;
  amountSum: number;
  countSum: number;
  durationSum: number;
}

/** 各类型统计（在 JS 里按 (type_id, id) 排序后聚合：两边排序一致，浮点合计可逐位相等） */
function typeStats(db: Db): Map<string, TypeStat> {
  const rows = db.all<{ type_id: string; id: string; amount: number | null; count: number | null; started_at: number; ended_at: number | null }>(
    'SELECT type_id, id, amount, count, started_at, ended_at FROM record ORDER BY type_id, id',
  );
  const map = new Map<string, TypeStat>();
  for (const r of rows) {
    const s = map.get(r.type_id) ?? { n: 0, amountSum: 0, countSum: 0, durationSum: 0 };
    s.n += 1;
    s.amountSum += r.amount ?? 0;
    s.countSum += r.count ?? 0;
    if (r.ended_at !== null) s.durationSum += r.ended_at - r.started_at;
    map.set(r.type_id, s);
  }
  return map;
}

/** 逐字段取一条记录（深比较用） */
function rowById(raw: DatabaseSync, id: string): Record<string, unknown> | undefined {
  return raw.prepare('SELECT * FROM record WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
}

/* ------------------------------ 往返保真 ------------------------------ */

test('备份往返保真：1080 条记录（26 类型）→ JSON → 空库恢复，总数与各类型合计一字不差', () => {
  const original = seedOriginalDb();
  const backup = buildBackup(original.db, '1.0.0-test');

  // 备份结构 sanity：自定义类型（3 自定义 + user_modified 的 water）
  assert.equal(backup.activityTypes.length, 4);
  assert.deepEqual(
    backup.activityTypes.map((t) => t.id).sort(),
    ['custom_juice', 'custom_nap', 'custom_notes', 'water'],
  );
  assert.equal(backup.records.length, RECORD_COUNT);
  assert.ok(backup.baby !== null && backup.baby.name === '测试宝宝');
  assert.equal(backup.format, BACKUP_FORMAT);

  // 写成 JSON 文本（模拟导出文件）
  const text = JSON.stringify(backup);

  // 清空 = 新建一个空内存库（迁移 + 种子），绝不 DELETE
  const restored = freshAppDb();
  const parsed = parseBackup(text);
  assert.ok(parsed.ok, `解析应成功：${parsed.ok ? '' : JSON.stringify(parsed.errors)}`);
  if (!parsed.ok) return;

  const result = restoreBackup(restored.db, parsed.backup);
  assert.deepEqual(result, { inserted: RECORD_COUNT, updated: 0, skipped: 0 });

  // 总条数一字不差
  const totalRow = restored.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM record');
  assert.equal(totalRow?.n, RECORD_COUNT);

  // 各类型的条数、amount/count/时长合计逐项一字不差（含浮点位级一致）
  const before = typeStats(original.db);
  const after = typeStats(restored.db);
  assert.equal(before.size, after.size);
  for (const [typeId, s] of before) {
    const t = after.get(typeId);
    assert.ok(t !== undefined, `类型 ${typeId} 在恢复后缺失`);
    assert.equal(t.n, s.n, `类型 ${typeId} 条数`);
    assert.equal(t.amountSum, s.amountSum, `类型 ${typeId} amount 合计`);
    assert.equal(t.countSum, s.countSum, `类型 ${typeId} count 合计`);
    assert.equal(t.durationSum, s.durationSum, `类型 ${typeId} 时长合计`);
  }

  // 每个类型都有记录（26 个类型全覆盖）
  assert.equal(before.size, ALL_TYPE_IDS.length);

  // 少数几条逐字段深比较：含 detail 的、软删的、进行中的、跨夜的
  const samples = ['rec-1', 'rec-11', 'rec-60', 'rec-102'];
  for (const id of samples) {
    const a = rowById(original.raw, id);
    const b = rowById(restored.raw, id);
    assert.ok(a !== undefined && b !== undefined, `样本 ${id} 应存在于两边`);
    assert.deepEqual(b, a, `记录 ${id} 逐字段一致（含 detail JSON 往返不变形）`);
  }
  // detail 往返后仍是同一 JSON 文本（不重排键；rec-1 = 母乳亲喂，detail 含引号/逗号/换行
  // —— 存储的是 JSON 文本，故断言其转义形态 \" 与 \n 原样保留）
  const detailA = rowById(original.raw, 'rec-1')?.detail;
  const detailB = rowById(restored.raw, 'rec-1')?.detail;
  assert.equal(detailB, detailA);
  assert.ok(typeof detailA === 'string' && detailA.includes('米\\"粉\\"') && detailA.includes('粥\\n燕麦'));

  // 宝宝档案 / 自定义类型 / user_modified 的 water / 提醒 / 设置一并恢复
  assert.deepEqual(
    restored.raw.prepare('SELECT * FROM baby_profile WHERE id = 1').get(),
    original.raw.prepare('SELECT * FROM baby_profile WHERE id = 1').get(),
  );
  assert.deepEqual(
    restored.raw.prepare('SELECT * FROM activity_type WHERE id = ?').get('custom_nap'),
    original.raw.prepare('SELECT * FROM activity_type WHERE id = ?').get('custom_nap'),
  );
  const water = restored.db.get<{ user_modified: number }>(
    'SELECT user_modified FROM activity_type WHERE id = ?',
    ['water'],
  );
  assert.equal(water?.user_modified, 1);
  assert.equal(restored.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM reminder')?.n, 1);
  assert.equal(restored.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM settings')?.n, 2);
  assert.equal(
    restored.db.get<{ value: string | null }>('SELECT value FROM settings WHERE key = ?', ['theme'])
      ?.value,
    null,
  );

  // summarizeBackup：供导入前二次确认的口径
  const summary = summarizeBackup(backup);
  assert.equal(summary.recordCount, RECORD_COUNT);
  assert.equal(summary.activityTypeCount, 4);
  assert.equal(summary.hasBaby, true);
  // byType 与实际库内一致
  for (const [typeId, s] of before) {
    assert.equal(summary.byType[typeId], s.n, `summarize byType[${typeId}]`);
  }
});

test('幂等：同一备份连做两次 restore，第二次 inserted=0 且总数不变', () => {
  const original = seedOriginalDb();
  const backup = buildBackup(original.db, '1.0.0-test');
  const text = JSON.stringify(backup);
  const parsed = parseBackup(text);
  assert.ok(parsed.ok);
  if (!parsed.ok) return;

  const target = freshAppDb();
  const first = restoreBackup(target.db, parsed.backup);
  assert.deepEqual(first, { inserted: RECORD_COUNT, updated: 0, skipped: 0 });

  const second = restoreBackup(target.db, parsed.backup);
  assert.deepEqual(second, { inserted: 0, updated: RECORD_COUNT, skipped: 0 });
  assert.equal(target.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM record')?.n, RECORD_COUNT);
  // 数据未被改坏：抽一条深比较仍一致
  assert.deepEqual(
    rowById(target.raw, 'rec-17'),
    rowById(original.raw, 'rec-17'),
  );
});

test('合并而非替换：备份外的 3 条现有记录在恢复后原样保留', () => {
  const original = seedOriginalDb();
  const backup = buildBackup(original.db, '1.0.0-test');
  const text = JSON.stringify(backup);
  const parsed = parseBackup(text);
  assert.ok(parsed.ok);
  if (!parsed.ok) return;

  const target = freshAppDb();
  // 备份里没有的 3 条现有记录
  const extras = [
    { id: 'extra-1', note: null },
    { id: 'extra-2', note: '备份外记录,别弄丢' },
    { id: 'extra-3', note: null },
  ];
  for (const [i, e] of extras.entries()) {
    target.db.run(RECORD_INSERT_SQL, [
      e.id, 'sleep', BASE_MS + i * 60_000, BASE_MS + (i + 30) * 60_000,
      null, null, null, null, null, e.note, 5_000_000 + i, 5_000_000 + i, 0,
    ]);
  }

  const result = restoreBackup(target.db, parsed.backup);
  assert.deepEqual(result, { inserted: RECORD_COUNT, updated: 0, skipped: 0 });

  // 总数 = 备份记录 + 3 条既有记录；既有记录逐字段原样
  assert.equal(target.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM record')?.n, RECORD_COUNT + 3);
  for (const [i, e] of extras.entries()) {
    // 展开成普通对象再比（node:sqlite 返回 null 原型的行对象）
    assert.deepEqual({ ...rowById(target.raw, e.id) }, {
      id: e.id,
      type_id: 'sleep',
      started_at: BASE_MS + i * 60_000,
      ended_at: BASE_MS + (i + 30) * 60_000,
      amount: null,
      unit: null,
      count: null,
      side: null,
      detail: null,
      note: e.note,
      created_at: 5_000_000 + i,
      updated_at: 5_000_000 + i,
      is_deleted: 0,
    });
  }
});

/* ------------------------------ 严格校验 ------------------------------ */

/** 一份最小合法备份模板（先证明它本身能通过，再逐项破坏） */
function validTemplateJson(): string {
  return JSON.stringify({
    format: BACKUP_FORMAT,
    schemaVersion: 1,
    exportedAt: '2026-03-01T00:00:00.000Z',
    appVersion: '1.0.0',
    baby: {
      name: '宝宝', gender: null, birthdayDate: null, birthdayTime: null,
      avatarKey: null, note: null, createdAt: 1, updatedAt: 1,
    },
    activityTypes: [],
    records: [
      {
        id: 'r1', typeId: 'sleep', startedAt: 1_000, endedAt: null, amount: null,
        unit: null, count: null, side: null, detail: null, note: null,
        createdAt: 1, updatedAt: 1, isDeleted: 0,
      },
    ],
    reminders: [],
    settings: [],
  });
}

function mutate(mutator: (obj: Record<string, unknown>) => void): string {
  const obj = JSON.parse(validTemplateJson()) as Record<string, unknown>;
  mutator(obj);
  return JSON.stringify(obj);
}

function expectRejected(text: string, token: string): void {
  const r = parseBackup(text);
  assert.ok(!r.ok, `应拒绝：含 "${token}" 的非法输入`);
  if (r.ok) return;
  assert.ok(
    r.errors.some((e) => e.includes(token)),
    `errors 应提到 "${token}"，实际：\n${r.errors.join('\n')}`,
  );
}

test('严格校验：模板本身可通过（阳性对照）', () => {
  const r = parseBackup(validTemplateJson());
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.backup.records.length, 1);
    assert.equal(r.backup.baby?.name, '宝宝');
  }
});

test('严格校验：8 种非法输入全部拒绝且错误可读', () => {
  // 1. 不是 JSON
  const r1 = parseBackup('这不是 JSON{{{');
  assert.ok(!r1.ok);
  assert.match(r1.errors[0]!, /JSON/);

  // 2. format 不匹配
  expectRejected(mutate((o) => { o.format = 'some-other-backup'; }), 'format');

  // 3. schemaVersion 不是 1
  expectRejected(mutate((o) => { o.schemaVersion = 2; }), 'schemaVersion');

  // 4. records 不是数组
  expectRejected(mutate((o) => { o.records = 'all my records'; }), 'records 必须是数组');

  // 5. 某条记录缺 id
  expectRejected(
    mutate((o) => { delete (o.records as Array<Record<string, unknown>>)[0]!.id; }),
    '缺少 id',
  );

  // 6. startedAt 是字符串
  expectRejected(
    mutate((o) => { (o.records as Array<Record<string, unknown>>)[0]!.startedAt = '2026-03-01'; }),
    'startedAt 必须是整数',
  );

  // 7. typeId 不在内置类型也不在备份 activityTypes 里
  expectRejected(
    mutate((o) => { (o.records as Array<Record<string, unknown>>)[0]!.typeId = 'mystery-type'; }),
    '未知 typeId "mystery-type"',
  );

  // 8. baby 缺 name
  expectRejected(
    mutate((o) => { delete (o.baby as Record<string, unknown>).name; }),
    'baby 缺少 name',
  );
});

test('严格校验：records[i] 多条错误带下标定位；typeId 必须可归属（含自定义类型放行）', () => {
  // 自定义类型出现在 activityTypes 里 → 记录引用它应放行
  const okText = mutate((o) => {
    (o as unknown as { activityTypes: unknown[] }).activityTypes = [
      {
        id: 'mystery-type', name: '神秘', groupKey: 'custom', iconKey: null, colorKey: null,
        metricKind: 'count', unit: null, inputSchema: null, sortOrder: 999,
        showOnHome: 1, isBuiltin: 0, isEnabled: 1, userModified: 0, isDeleted: 0,
        createdAt: 1, updatedAt: 1,
      },
    ];
  });
  const ok = parseBackup(okText);
  assert.ok(ok.ok, '引用备份内自定义类型的记录应放行');

  // 两条坏记录：错误带下标
  const bad = mutate((o) => {
    o.records = [
      { ...((o.records as Array<Record<string, unknown>>)[0]!), id: '', typeId: '' },
      { ...((o.records as Array<Record<string, unknown>>)[0]!), startedAt: 1.5 },
    ];
  });
  const r = parseBackup(bad);
  assert.ok(!r.ok);
  if (!r.ok) {
    assert.ok(r.errors.some((e) => e.includes('records[0]') && e.includes('id')));
    assert.ok(r.errors.some((e) => e.includes('records[1]') && e.includes('startedAt')));
  }
});

/* ------------------------------ 严格校验：逐条拒绝规则补负例（复盘 B2） ------------------------------ */
/* parseBackup 的每条拒绝分支都必须有负例（防「真空校验」）：上面已覆盖
 * 不是 JSON / format / schemaVersion / records 非数组 / 缺 id / startedAt /
 * 未知 typeId / baby 缺 name，此处补齐其余分支，每条规则至少一个负例。 */

/** 在模板上补一个字段齐全的 activityTypes[0]，再逐字段破坏（activityTypes 各拒绝分支） */
function withType(mutator: (t: Record<string, unknown>) => void): string {
  return mutate((o) => {
    const t: Record<string, unknown> = {
      id: 't1', name: '类型', groupKey: 'custom', iconKey: null, colorKey: null,
      metricKind: 'count', unit: null, inputSchema: null, sortOrder: 1,
      showOnHome: 1, isBuiltin: 0, isEnabled: 1, userModified: 0, isDeleted: 0,
      createdAt: 1, updatedAt: 1,
    };
    mutator(t);
    o.activityTypes = [t];
  });
}

/** 在模板上补一条字段齐全的 reminders[0]，再逐字段破坏 */
function withReminder(mutator: (r: Record<string, unknown>) => void): string {
  return mutate((o) => {
    const r: Record<string, unknown> = {
      id: 'rem1', typeId: 'formula', kind: 'interval', intervalMin: 180,
      atTime: null, enabled: 1, lastFiredAt: null,
    };
    mutator(r);
    o.reminders = [r];
  });
}

test('严格校验：顶层与 baby 的其余拒绝分支（exportedAt/appVersion/baby 逐字段）', () => {
  // 顶层必须是 JSON 对象（数组 / 字符串都拒绝）
  expectRejected('[]', '顶层必须是 JSON 对象');
  expectRejected('"a string"', '顶层必须是 JSON 对象');

  // exportedAt / appVersion 必须是字符串（缺失与类型错两种）
  expectRejected(mutate((o) => { delete o.exportedAt; }), 'exportedAt 必须是字符串');
  expectRejected(mutate((o) => { o.exportedAt = 123; }), 'exportedAt 必须是字符串');
  expectRejected(mutate((o) => { delete o.appVersion; }), 'appVersion 必须是字符串');
  expectRejected(mutate((o) => { o.appVersion = 5; }), 'appVersion 必须是字符串');

  // baby：非对象 / gender / birthdayDate / birthdayTime / avatarKey / note /
  // createdAt / updatedAt
  expectRejected(mutate((o) => { o.baby = '宝宝'; }), 'baby 必须是对象或 null');
  expectRejected(mutate((o) => { (o.baby as Record<string, unknown>).gender = 1; }),
    'baby.gender 必须是字符串或 null');
  expectRejected(mutate((o) => { (o.baby as Record<string, unknown>).birthdayDate = []; }),
    'baby.birthdayDate 必须是字符串或 null');
  expectRejected(mutate((o) => { (o.baby as Record<string, unknown>).birthdayTime = {}; }),
    'baby.birthdayTime 必须是字符串或 null');
  expectRejected(mutate((o) => { (o.baby as Record<string, unknown>).avatarKey = 3; }),
    'baby.avatarKey 必须是字符串或 null');
  expectRejected(mutate((o) => { (o.baby as Record<string, unknown>).note = 7; }),
    'baby.note 必须是字符串或 null');
  expectRejected(mutate((o) => { (o.baby as Record<string, unknown>).createdAt = 'x'; }),
    'baby.createdAt 必须是整数毫秒');
  expectRejected(mutate((o) => { (o.baby as Record<string, unknown>).updatedAt = 1.5; }),
    'baby.updatedAt 必须是整数毫秒');
});

test('严格校验：activityTypes 的逐字段拒绝分支（16 条规则各一负例）', () => {
  expectRejected(mutate((o) => { delete o.activityTypes; }), 'activityTypes 必须是数组');
  expectRejected(mutate((o) => { o.activityTypes = {}; }), 'activityTypes 必须是数组');
  expectRejected(mutate((o) => { o.activityTypes = ['x']; }), 'activityTypes[0]：必须是对象');
  expectRejected(withType((t) => { delete t.id; }), 'activityTypes[0]：缺少 id');
  expectRejected(withType((t) => { t.name = 5; }), 'activityTypes[0]：缺少 name');
  expectRejected(withType((t) => { delete t.groupKey; }), 'activityTypes[0]：缺少 groupKey');
  expectRejected(withType((t) => { t.iconKey = 1; }), 'activityTypes[0]：iconKey 必须是字符串或 null');
  expectRejected(withType((t) => { t.colorKey = true; }), 'activityTypes[0]：colorKey 必须是字符串或 null');
  expectRejected(withType((t) => { t.metricKind = 'mystery'; }), 'metricKind 必须是 duration/volume/count/measure/text 之一');
  expectRejected(withType((t) => { t.unit = 3; }), 'activityTypes[0]：unit 必须是字符串或 null');
  expectRejected(withType((t) => { t.inputSchema = []; }), 'activityTypes[0]：inputSchema 必须是字符串或 null');
  expectRejected(withType((t) => { t.sortOrder = 1.5; }), 'activityTypes[0]：sortOrder 必须是整数');
  expectRejected(withType((t) => { t.showOnHome = 2; }), 'activityTypes[0]：showOnHome 必须是 0 或 1');
  expectRejected(withType((t) => { t.isBuiltin = 'x'; }), 'activityTypes[0]：isBuiltin 必须是 0 或 1');
  expectRejected(withType((t) => { t.isEnabled = null; }), 'activityTypes[0]：isEnabled 必须是 0 或 1');
  expectRejected(withType((t) => { t.userModified = 1.5; }), 'activityTypes[0]：userModified 必须是 0 或 1');
  expectRejected(withType((t) => { t.isDeleted = 2; }), 'activityTypes[0]：isDeleted 必须是 0 或 1');
  expectRejected(withType((t) => { t.createdAt = 'x'; }), 'activityTypes[0]：createdAt 必须是整数毫秒');
  expectRejected(withType((t) => { t.updatedAt = null; }), 'activityTypes[0]：updatedAt 必须是整数毫秒');
});

test('严格校验：records / reminders / settings 的其余拒绝分支', () => {
  // records[i]：非对象 + startedAt 之外的逐字段规则
  expectRejected(mutate((o) => { o.records = ['x']; }), 'records[0]：必须是对象');
  expectRejected(mutate((o) => { (o.records as Array<Record<string, unknown>>)[0]!.endedAt = 'x'; }),
    'endedAt 必须是整数毫秒或 null');
  expectRejected(mutate((o) => { (o.records as Array<Record<string, unknown>>)[0]!.amount = 'x'; }),
    'amount 必须是数字或 null');
  expectRejected(mutate((o) => { (o.records as Array<Record<string, unknown>>)[0]!.unit = 3; }),
    'unit 必须是字符串或 null');
  expectRejected(mutate((o) => { (o.records as Array<Record<string, unknown>>)[0]!.count = 1.5; }),
    'count 必须是整数或 null');
  expectRejected(mutate((o) => { (o.records as Array<Record<string, unknown>>)[0]!.side = 0; }),
    'side 必须是字符串或 null');
  // detail：dict 顶替字符串（「真空校验」缺陷的镜像场景）必须被拒
  expectRejected(mutate((o) => { (o.records as Array<Record<string, unknown>>)[0]!.detail = { a: 1 }; }),
    'detail 必须是字符串或 null');
  expectRejected(mutate((o) => { (o.records as Array<Record<string, unknown>>)[0]!.note = 5; }),
    'note 必须是字符串或 null');
  expectRejected(mutate((o) => { (o.records as Array<Record<string, unknown>>)[0]!.createdAt = 'x'; }),
    'records[0]：createdAt 必须是整数毫秒');
  expectRejected(mutate((o) => { (o.records as Array<Record<string, unknown>>)[0]!.updatedAt = null; }),
    'records[0]：updatedAt 必须是整数毫秒');
  expectRejected(mutate((o) => { (o.records as Array<Record<string, unknown>>)[0]!.isDeleted = 2; }),
    'records[0]：isDeleted 必须是 0 或 1');

  // reminders：数组性 + 逐字段
  expectRejected(mutate((o) => { delete o.reminders; }), 'reminders 必须是数组');
  expectRejected(mutate((o) => { o.reminders = {}; }), 'reminders 必须是数组');
  expectRejected(mutate((o) => { o.reminders = ['x']; }), 'reminders[0]：必须是对象');
  expectRejected(withReminder((r) => { delete r.id; }), 'reminders[0]：缺少 id');
  expectRejected(withReminder((r) => { r.typeId = 5; }), 'reminders[0]：typeId 必须是非空字符串或 null');
  expectRejected(withReminder((r) => { r.kind = ''; }), 'reminders[0]：缺少 kind');
  expectRejected(withReminder((r) => { r.intervalMin = 'x'; }), 'reminders[0]：intervalMin 必须是整数或 null');
  expectRejected(withReminder((r) => { r.atTime = 5; }), 'reminders[0]：atTime 必须是字符串或 null');
  expectRejected(withReminder((r) => { r.enabled = 2; }), 'reminders[0]：enabled 必须是 0 或 1');
  expectRejected(withReminder((r) => { r.lastFiredAt = 'x'; }), 'reminders[0]：lastFiredAt 必须是整数毫秒或 null');

  // settings：数组性 + 逐字段
  expectRejected(mutate((o) => { delete o.settings; }), 'settings 必须是数组');
  expectRejected(mutate((o) => { o.settings = {}; }), 'settings 必须是数组');
  expectRejected(mutate((o) => { o.settings = ['x']; }), 'settings[0]：必须是对象');
  expectRejected(mutate((o) => { o.settings = [{ key: '', value: null }]; }), 'settings[0]：缺少 key');
  expectRejected(mutate((o) => { o.settings = [{ key: 'k', value: 5 }]; }), 'settings[0]：value 必须是字符串或 null');
});

/* ------------------------------ CSV + zip 打包 ------------------------------ */

test('CSV+zip：打包后逐文件解回，内容与直接生成的 CSV 完全一致（含 BOM）', () => {
  const { db } = seedOriginalDb();
  const files = buildAllCsvFiles(db, OFFSET);

  // 固定输出全部类型（23 内置 + 3 自定义，均未软删）
  assert.equal(files.length, ALL_TYPE_IDS.length);
  assert.ok(files.some((f) => f.fileName === 'sleep.csv'));
  assert.ok(files.every((f) => f.fileName === `${f.typeId}.csv`));
  // 表头抽查（时长型）
  const sleep = files.find((f) => f.typeId === 'sleep')!;
  assert.equal(sleep.content.slice(1).split('\r\n')[0], '记录类型,开始时间,结束时间,时长(分钟),备注');

  const zipBytes = zipFiles(files.map((f) => ({ fileName: f.fileName, content: f.content })));
  const unpacked = unzipSync(zipBytes);
  assert.equal(Object.keys(unpacked).length, files.length);
  for (const f of files) {
    const bytes = unpacked[f.fileName]!;
    // BOM 在 zip 内是字节级保留的（EF BB BF）；fflate 的 strFromU8 解码会跳过
    // BOM 字符，故先用字节断言 BOM，再用 Buffer 解码做全文比对
    assert.deepEqual(Array.from(bytes.slice(0, 3)), [0xef, 0xbb, 0xbf], `${f.fileName} 的 BOM 字节必须保留`);
    const text = Buffer.from(bytes).toString('utf8');
    assert.equal(text, f.content, `zip 内 ${f.fileName} 与直接生成的内容不一致`);
    assert.equal(text.charCodeAt(0), 0xfeff, `${f.fileName} 的 BOM 必须保留`);
  }
});

test('备份文件类型兜底：BackupFile 形状（导出文本可再解析）', () => {
  const { db } = seedOriginalDb();
  const backup: BackupFile = buildBackup(db, '1.0.0-test');
  const roundTripped = parseBackup(JSON.stringify(backup));
  assert.ok(roundTripped.ok);
  if (roundTripped.ok) {
    assert.deepEqual(roundTripped.backup, backup);
  }
});

/* ------------------------------ baby 字段级非空合并 ------------------------------ */
/* 迁移产出的备份总是带 baby（gender/birthdayDate 常为 null）。restoreBackup
 * 对 baby 做字段级非空合并：备份的 null/空串绝不覆盖库中已有的非空值，
 * 否则「先填档案再导入」会把刚填的性别与生日清空（违反导入确认对话框
 * 「不会删除任何数据」的承诺）。以下 4 例覆盖两条合并方向与两条边界。 */

/** 本机档案 INSERT（id 恒为 1；created_at/updated_at 用可辨识的固定值） */
const BABY_INSERT_SQL = `INSERT INTO baby_profile (
  id, name, gender, birthday_date, birthday_time, avatar_key, note, created_at, updated_at
) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)`;

/** 备份里一份字段齐全的 baby（各用例按需把字段改成 null / 空串） */
const BACKUP_BABY: BackupBaby = {
  name: '恩恩', gender: 'girl', birthdayDate: '2025-01-01', birthdayTime: '09:30',
  avatarKey: null, note: '备份备注', createdAt: 1_000, updatedAt: 1_001,
};

/** 只带 baby 的最小合法备份 JSON 文本（records 等为空数组即可通过严格解析） */
function babyOnlyBackupJson(baby: BackupBaby | null): string {
  return JSON.stringify({
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: '2026-03-01T00:00:00.000Z',
    appVersion: '1.0.0-test',
    baby,
    activityTypes: [],
    records: [],
    reminders: [],
    settings: [],
    countdowns: [],
    notes: [],
  } satisfies BackupFile);
}

/** 解析 + 恢复一份 baby-only 备份（应始终成功且不产生记录级计数） */
function restoreBabyOnly(db: Db, json: string): void {
  const parsed = parseBackup(json);
  assert.ok(parsed.ok, `备份应通过严格解析：${parsed.ok ? '' : JSON.stringify(parsed.errors)}`);
  if (!parsed.ok) return;
  assert.deepEqual(restoreBackup(db, parsed.backup), { inserted: 0, updated: 0, skipped: 0 });
}

/** baby_profile 里 id=1 那一行的普通对象视图（node:sqlite 行是 null 原型） */
function babyRow(raw: DatabaseSync): Record<string, unknown> {
  const row = raw.prepare('SELECT * FROM baby_profile WHERE id = 1').get();
  assert.ok(row !== undefined, 'baby_profile 里应存在 id=1 的行');
  return { ...(row as Record<string, unknown>) };
}

test('baby 合并：备份的 null 不清掉本机已填的 gender/birthdayDate，name 非空仍覆盖', () => {
  const { raw, db } = freshAppDb();
  db.run(BABY_INSERT_SQL, ['本地名', 'boy', '2025-04-25', '08:00', null, '本地备注', 5_000_000, 5_000_001]);

  restoreBabyOnly(db, babyOnlyBackupJson({
    ...BACKUP_BABY,
    gender: null, birthdayDate: null, birthdayTime: null, avatarKey: null, note: null,
  }));

  const row = babyRow(raw);
  assert.equal(row.name, '恩恩'); // name 非空 → 覆盖
  assert.equal(row.gender, 'boy'); // 备份 null → 保留本机（原缺陷会把它清成 null）
  assert.equal(row.birthday_date, '2025-04-25'); // 同上
  assert.equal(row.birthday_time, '08:00');
  assert.equal(row.avatar_key, null); // 两边都是 null → 仍为 null
  assert.equal(row.note, '本地备注');
  assert.equal(row.created_at, 5_000_000); // 建档时间保持本库（备份的是那个库的时间）
  assert.equal(row.updated_at, 1_001); // updated_at 取备份值
});

test('baby 合并：非空备份值确实覆盖本机值（gender boy -> girl）', () => {
  const { raw, db } = freshAppDb();
  db.run(BABY_INSERT_SQL, ['本地名', 'boy', '2025-04-25', null, null, null, 5_000_000, 5_000_001]);

  restoreBabyOnly(db, babyOnlyBackupJson(BACKUP_BABY));

  const row = babyRow(raw);
  assert.equal(row.name, '恩恩');
  assert.equal(row.gender, 'girl'); // 非空 → 覆盖（合并语义不能退化成「从不覆盖」）
  assert.equal(row.birthday_date, '2025-01-01');
  assert.equal(row.birthday_time, '09:30');
  assert.equal(row.note, '备份备注');
});

test('baby 合并：备份 name 为空串时保留本机 name（空串与 null 同类）', () => {
  const { raw, db } = freshAppDb();
  db.run(BABY_INSERT_SQL, ['恩恩', 'boy', null, null, null, null, 5_000_000, 5_000_001]);

  restoreBabyOnly(db, babyOnlyBackupJson({ ...BACKUP_BABY, name: '' }));

  const row = babyRow(raw);
  assert.equal(row.name, '恩恩'); // 空串不得覆盖非空 name
  assert.equal(row.gender, 'girl'); // 备份非空字段照常覆盖
});

test('baby 合并：本机无档案时带档案的备份正常写入（迁移路径不受影响）', () => {
  const { raw, db } = freshAppDb();

  restoreBabyOnly(db, babyOnlyBackupJson(BACKUP_BABY));

  assert.deepEqual(babyRow(raw), {
    id: 1,
    name: '恩恩',
    gender: 'girl',
    birthday_date: '2025-01-01',
    birthday_time: '09:30',
    avatar_key: null,
    note: '备份备注',
    created_at: 1_000, // 首次插入没有本机值可比 → 全部取备份值
    updated_at: 1_001,
  });
});

/* ------------------------------ 备忘录（2026-11-25 v3） ------------------------------ */

/** 只带 notes 的最小合法备份 JSON 文本（其余数组为空即可通过严格解析） */
function notesOnlyBackupJson(notes: unknown): string {
  return JSON.stringify({
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: '2026-11-25T00:00:00.000Z',
    appVersion: '1.0.0-test',
    baby: null,
    activityTypes: [],
    records: [],
    reminders: [],
    settings: [],
    countdowns: [],
    notes,
  });
}

test('备份：notes 进 JSON（含已软删行），往返恢复后字段一字不差', () => {
  const src = freshAppDb();
  insertNote(src.db, { id: 'n-1', title: '会议记录', body: '第一行\n第二行' });
  insertNote(src.db, { id: 'n-2', title: '', body: '只有正文的备忘' });
  softDeleteNote(src.db, 'n-2');

  const backup = buildBackup(src.db, '1.0.0-test');
  assert.equal(backup.notes.length, 2, '软删行也必须进备份');
  assert.deepEqual(
    // 导出顺序不是备份契约（buildBackup 按 updated_at 倒序），比较前按 id 排序
    [...backup.notes].sort((a, b) => a.id.localeCompare(b.id)).map((n) => [n.id, n.isDeleted]),
    [
      ['n-1', 0],
      ['n-2', 1],
    ],
  );
  assert.deepEqual(backup.notes.find((n) => n.id === 'n-2')!.body, '只有正文的备忘');

  // 导出的文本能原样再解析（与 App 的导入路径同一入口）
  const parsed = parseBackup(JSON.stringify(backup));
  assert.ok(parsed.ok, parsed.ok ? '' : JSON.stringify(parsed.errors));
  if (!parsed.ok) return;

  const dst = freshAppDb();
  restoreBackup(dst.db, parsed.backup);
  const restored = dst.raw
    .prepare('SELECT id, title, body, is_deleted FROM note ORDER BY id ASC')
    .all() as Array<{ id: string; title: string; body: string; is_deleted: number }>;
  assert.deepEqual(
    restored.map((r) => ({ id: r.id, title: r.title, body: r.body, isDeleted: r.is_deleted })),
    [
      { id: 'n-1', title: '会议记录', body: '第一行\n第二行', isDeleted: 0 },
      { id: 'n-2', title: '', body: '只有正文的备忘', isDeleted: 1 },
    ],
  );
});

test('备份兼容：旧备份没有 notes 字段 → 仍解析成功且视为空数组（不报错）', () => {
  const { db } = freshAppDb();
  const json = notesOnlyBackupJson(undefined);
  assert.ok(!json.includes('"notes"'), '这份 JSON 模拟旧备份：确实没有该字段');
  const parsed = parseBackup(json);
  assert.ok(parsed.ok, `旧备份必须仍可导入：${parsed.ok ? '' : JSON.stringify(parsed.errors)}`);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.backup.notes, []);

  // 旧备份恢复不动库里已有的备忘录（合并语义：备份里没有的一律保留）
  insertNote(db, { id: 'n-keep', title: '保留', body: '' });
  restoreBackup(db, parsed.backup);
  assert.deepEqual(listNotes(db).map((r) => r.id), ['n-keep']);
});

test('备份严格解析负例：notes 不是数组 → 拒绝', () => {
  const notArray = parseBackup(notesOnlyBackupJson({}));
  assert.ok(!notArray.ok);
  if (!notArray.ok) assert.match(notArray.errors.join('\n'), /notes 必须是数组/);
});

test('备份严格解析负例：单项字段错误 → 报出 notes[i] 定位', () => {
  const bad = parseBackup(
    notesOnlyBackupJson([
      { id: '', title: 1, body: null, createdAt: 1.5, updatedAt: 'x', isDeleted: 2 },
    ]),
  );
  assert.ok(!bad.ok);
  if (!bad.ok) {
    const text = bad.errors.join('\n');
    assert.match(text, /notes\[0\]：缺少 id/);
    assert.match(text, /notes\[0\]：title 必须是字符串/);
    assert.match(text, /notes\[0\]：body 必须是字符串/);
    assert.match(text, /notes\[0\]：createdAt 必须是整数毫秒/);
    assert.match(text, /notes\[0\]：updatedAt 必须是整数毫秒/);
    assert.match(text, /notes\[0\]：isDeleted 必须是 0 或 1/);
  }
});

test('备份严格解析正例对照：同一模板的合法 notes 必须通过（允许空 title / body）', () => {
  const ok = parseBackup(
    notesOnlyBackupJson([
      { id: 'n-1', title: '', body: '只有正文', createdAt: 1, updatedAt: 2, isDeleted: 0 },
      { id: 'n-2', title: '只有标题', body: '', createdAt: 3, updatedAt: 4, isDeleted: 1 },
    ]),
  );
  assert.ok(ok.ok, ok.ok ? '' : JSON.stringify(ok.errors));
  if (ok.ok) assert.equal(ok.backup.notes.length, 2);
});

test('备份合并：notes 按 id upsert，导入不删除备份外已有的备忘录', () => {
  const { db } = freshAppDb();
  insertNote(db, { id: 'n-keep', title: '本地保留', body: '' });
  insertNote(db, { id: 'n-over', title: '旧标题', body: '旧正文' });

  const parsed = parseBackup(
    notesOnlyBackupJson([
      { id: 'n-over', title: '新标题', body: '新正文', createdAt: 1_000, updatedAt: 2_000, isDeleted: 0 },
      { id: 'n-new', title: '备份新增', body: '正文', createdAt: 1_000, updatedAt: 2_000, isDeleted: 0 },
    ]),
  );
  assert.ok(parsed.ok);
  if (!parsed.ok) return;
  restoreBackup(db, parsed.backup);

  const ids = listNotes(db).map((r) => r.id).sort();
  assert.deepEqual(ids, ['n-keep', 'n-new', 'n-over']);
  assert.equal(getNote(db, 'n-over')!.title, '新标题');
  assert.equal(getNote(db, 'n-over')!.body, '新正文');
});

test('导出摘要：noteCount 统计含已软删行的全部备忘录', () => {
  const { db } = freshAppDb();
  insertNote(db, { id: 'n-1', title: 'A', body: '' });
  insertNote(db, { id: 'n-2', title: 'B', body: '' });
  softDeleteNote(db, 'n-2');
  assert.equal(summarizeExport(buildBackup(db, '1.0.0-test')).noteCount, 2);
});
