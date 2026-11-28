/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { makeNodeDb } from './dbAdapter.node.ts';
import type { Db } from '../src/db/db.ts';
import { runMigrations } from '../src/db/migrations.ts';
import { insertBuiltinActivityTypes } from '../src/db/seed.ts';
import {
  getCountdown,
  insertCountdown,
  listCountdowns,
  nextCountdownSortOrder,
  restoreCountdown,
  softDeleteCountdown,
  updateCountdown,
} from '../src/db/queries.ts';
import {
  resolvePinnedItem,
  type CountdownItem,
} from '../src/logic/countdown.ts';
import {
  BACKUP_FORMAT,
  BACKUP_SCHEMA_VERSION,
  buildBackup,
  parseBackup,
  restoreBackup,
  type BackupFile,
} from '../src/logic/backup.ts';

/**
 * 倒数日的数据库读写与备份契约（2026-11-24）。
 * 覆盖：写入 / 置顶唯一 / 软删与撤销 / 备份往返 / 旧备份缺字段仍能导入 /
 * 严格解析的负例（CLAUDE.md §4 硬规则 3）。
 */

function freshDb(): { raw: DatabaseSync; db: Db } {
  const raw = new DatabaseSync(':memory:');
  const db = makeNodeDb(raw);
  runMigrations(db);
  insertBuiltinActivityTypes(db);
  return { raw, db };
}

/** 一份最小合法备份（可选带 countdowns） */
function backupJson(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: '2026-11-24T00:00:00.000Z',
    appVersion: '1.0.0-test',
    baby: null,
    activityTypes: [],
    records: [],
    reminders: [],
    settings: [],
    ...over,
  });
}

test('倒数日：新建 / 读取 / 列表（只列未软删，按 sort_order）', () => {
  const { db } = freshDb();
  assert.deepEqual(listCountdowns(db), []);
  assert.equal(nextCountdownSortOrder(db), 10);

  insertCountdown(db, {
    id: 'cd-b',
    title: '结婚纪念日',
    targetDate: '2027-05-20',
    countFromOne: false,
    pinned: false,
    sortOrder: 20,
  });
  insertCountdown(db, {
    id: 'cd-a',
    title: '戒烟',
    targetDate: '2025-04-25',
    countFromOne: true,
    pinned: false,
    sortOrder: 10,
  });
  assert.deepEqual(listCountdowns(db).map((r) => r.id), ['cd-a', 'cd-b']);
  assert.equal(nextCountdownSortOrder(db), 30);

  const row = getCountdown(db, 'cd-a');
  assert.ok(row !== null);
  assert.equal(row!.title, '戒烟');
  assert.equal(row!.target_date, '2025-04-25');
  assert.equal(row!.count_from_one, 1);
  assert.equal(getCountdown(db, 'nope'), null);
});

test('倒数日：置顶唯一——新建置顶项 / 改成置顶都会清掉其他置顶', () => {
  const { db } = freshDb();
  insertCountdown(db, {
    id: 'cd-1', title: 'A', targetDate: '2027-01-01', countFromOne: false, pinned: true, sortOrder: 10,
  });
  insertCountdown(db, {
    id: 'cd-2', title: 'B', targetDate: '2027-01-02', countFromOne: false, pinned: true, sortOrder: 20,
  });
  assert.deepEqual(
    listCountdowns(db).filter((r) => r.pinned === 1).map((r) => r.id),
    ['cd-2'],
  );

  updateCountdown(db, 'cd-1', { pinned: true });
  assert.deepEqual(
    listCountdowns(db).filter((r) => r.pinned === 1).map((r) => r.id),
    ['cd-1'],
  );

  // 取消置顶后没有置顶项（不自动落到别人身上）
  updateCountdown(db, 'cd-1', { pinned: false });
  assert.equal(listCountdowns(db).filter((r) => r.pinned === 1).length, 0);
});

test('倒数日：按补丁更新字段（title / targetDate / countFromOne / sortOrder）', () => {
  const { db } = freshDb();
  insertCountdown(db, {
    id: 'cd-1', title: 'A', targetDate: '2027-01-01', countFromOne: false, pinned: false, sortOrder: 10,
  });
  updateCountdown(db, 'cd-1', {
    title: '改名',
    targetDate: '2028-02-29',
    countFromOne: true,
    sortOrder: 50,
  });
  const row = getCountdown(db, 'cd-1')!;
  assert.equal(row.title, '改名');
  assert.equal(row.target_date, '2028-02-29');
  assert.equal(row.count_from_one, 1);
  assert.equal(row.sort_order, 50);
});

test('倒数日：软删后列表看不到、pinned 原样保留；撤销后恢复（绝不 DELETE）', () => {
  const { db, raw } = freshDb();
  insertCountdown(db, {
    id: 'cd-1', title: 'A', targetDate: '2027-01-01', countFromOne: false, pinned: true, sortOrder: 10,
  });
  softDeleteCountdown(db, 'cd-1');
  assert.deepEqual(listCountdowns(db), []);
  assert.equal(getCountdown(db, 'cd-1'), null);

  const rawRow = raw.prepare('SELECT is_deleted, pinned FROM countdown WHERE id = ?').get('cd-1') as {
    is_deleted: number;
    pinned: number;
  };
  assert.equal(rawRow.is_deleted, 1, '软删必须是 is_deleted = 1（行仍在）');
  assert.equal(rawRow.pinned, 1, '软删不清 pinned：撤销后要回到原置顶状态（已删除行不会被当作置顶显示）');

  restoreCountdown(db, 'cd-1');
  assert.deepEqual(listCountdowns(db).map((r) => r.id), ['cd-1']);
  assert.equal(
    (raw.prepare('SELECT is_deleted FROM countdown WHERE id = ?').get('cd-1') as { is_deleted: number })
      .is_deleted,
    0,
  );
});

test('倒数日：对已软删的行 updateCountdown → 抛错且不写库（title / updated_at 不变）', () => {
  const { db, raw } = freshDb();
  insertCountdown(db, {
    id: 'cd-1', title: 'A', targetDate: '2027-01-01', countFromOne: false, pinned: false, sortOrder: 10,
  });
  softDeleteCountdown(db, 'cd-1');
  const before = raw
    .prepare('SELECT title, updated_at FROM countdown WHERE id = ?')
    .get('cd-1') as { title: string; updated_at: number };

  assert.throws(
    () => updateCountdown(db, 'cd-1', { title: '偷偷改名' }),
    /已不存在/,
    '对已软删的行必须拒绝更新',
  );

  const after = raw
    .prepare('SELECT title, updated_at FROM countdown WHERE id = ?')
    .get('cd-1') as { title: string; updated_at: number };
  assert.equal(after.title, before.title, '被拒绝的更新不能改到 title');
  assert.equal(after.updated_at, before.updated_at, '被拒绝的更新不能刷新 updated_at');
});

test('倒数日：对已软删的行 updateCountdown({ pinned: true }) → 抛错且不清理别人的置顶', () => {
  const { db, raw } = freshDb();
  insertCountdown(db, {
    id: 'cd-1', title: 'A', targetDate: '2027-01-01', countFromOne: false, pinned: false, sortOrder: 10,
  });
  insertCountdown(db, {
    id: 'cd-2', title: 'B', targetDate: '2027-01-02', countFromOne: false, pinned: true, sortOrder: 20,
  });
  softDeleteCountdown(db, 'cd-1');

  assert.throws(
    () => updateCountdown(db, 'cd-1', { pinned: true }),
    /已不存在/,
    '对已软删的行设置顶必须拒绝',
  );

  const cd2 = raw.prepare('SELECT pinned FROM countdown WHERE id = ?').get('cd-2') as { pinned: number };
  assert.equal(cd2.pinned, 1, '校验必须在清理置顶之前，cd-2 的置顶不能被清掉');
});

test('倒数日：对不存在的 id updateCountdown → 抛错', () => {
  const { db } = freshDb();
  insertCountdown(db, {
    id: 'cd-2', title: 'B', targetDate: '2027-01-02', countFromOne: false, pinned: true, sortOrder: 20,
  });

  assert.throws(
    () => updateCountdown(db, 'nope', { title: 'X' }),
    /已不存在/,
    '不存在的 id 必须报错而不是静默无效果',
  );
  assert.throws(
    () => updateCountdown(db, 'nope', { pinned: true }),
    /已不存在/,
    '不存在的 id 设置顶也必须报错，不能顺带清掉别人的置顶',
  );
  assert.throws(
    () => updateCountdown(db, 'nope', {}),
    /已不存在/,
    '空补丁也要先校验 id 是否存在',
  );
});

test('备份：countdowns 进 JSON（含已软删行），往返恢复后字段一字不差', () => {
  const src = freshDb();
  insertCountdown(src.db, {
    id: 'cd-1', title: '结婚纪念日', targetDate: '2027-05-20', countFromOne: true, pinned: true, sortOrder: 10,
  });
  insertCountdown(src.db, {
    id: 'cd-2', title: '戒烟', targetDate: '2025-04-25', countFromOne: false, pinned: false, sortOrder: 20,
  });
  softDeleteCountdown(src.db, 'cd-2');

  const backup = buildBackup(src.db, '1.0.0-test');
  assert.equal(backup.countdowns.length, 2, '软删行也必须进备份');
  assert.deepEqual(
    backup.countdowns.map((c) => [c.id, c.isDeleted]),
    [
      ['cd-1', 0],
      ['cd-2', 1],
    ],
  );

  // 导出的文本能原样再解析（与 App 的导入路径同一入口）
  const parsed = parseBackup(JSON.stringify(backup));
  assert.ok(parsed.ok);

  // 空库恢复
  const dst = freshDb();
  restoreBackup(dst.db, backup);
  const restored = dst.db.all<{
    id: string;
    title: string;
    target_date: string;
    count_from_one: number;
    pinned: number;
    sort_order: number;
    is_deleted: number;
  }>('SELECT * FROM countdown ORDER BY id ASC');
  assert.deepEqual(
    restored.map((r) => ({
      id: r.id,
      title: r.title,
      targetDate: r.target_date,
      countFromOne: r.count_from_one,
      pinned: r.pinned,
      sortOrder: r.sort_order,
      isDeleted: r.is_deleted,
    })),
    [
      {
        id: 'cd-1', title: '结婚纪念日', targetDate: '2027-05-20',
        countFromOne: 1, pinned: 1, sortOrder: 10, isDeleted: 0,
      },
      {
        id: 'cd-2', title: '戒烟', targetDate: '2025-04-25',
        countFromOne: 0, pinned: 0, sortOrder: 20, isDeleted: 1,
      },
    ],
  );
});

test('备份兼容：旧备份没有 countdowns 字段 → 仍解析成功且视为空数组（不报错）', () => {
  const { db } = freshDb();
  const json = backupJson();
  assert.ok(!json.includes('countdowns'), '这份 JSON 模拟旧备份：确实没有该字段');
  const parsed = parseBackup(json);
  assert.ok(parsed.ok, `旧备份必须仍可导入：${parsed.ok ? '' : JSON.stringify(parsed.errors)}`);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.backup.countdowns, []);
  // 旧备份恢复不动库里已有的倒数日（合并语义：备份里没有的一律保留）
  insertCountdown(db, {
    id: 'cd-keep', title: '保留', targetDate: '2027-01-01', countFromOne: false, pinned: false, sortOrder: 10,
  });
  restoreBackup(db, parsed.backup);
  assert.deepEqual(listCountdowns(db).map((r) => r.id), ['cd-keep']);
});

test('备份合并：按 id upsert，备份里没有的倒数日保留、绝不删除', () => {
  const { db } = freshDb();
  insertCountdown(db, {
    id: 'cd-keep', title: '本地保留', targetDate: '2027-01-01', countFromOne: false, pinned: false, sortOrder: 10,
  });
  insertCountdown(db, {
    id: 'cd-over', title: '旧标题', targetDate: '2027-02-02', countFromOne: false, pinned: false, sortOrder: 20,
  });

  const backup = parseBackup(
    backupJson({
      countdowns: [
        {
          id: 'cd-over',
          title: '新标题',
          targetDate: '2027-03-03',
          countFromOne: 1,
          pinned: 0,
          sortOrder: 20,
          createdAt: 1_000,
          updatedAt: 2_000,
          isDeleted: 0,
        },
        {
          id: 'cd-new',
          title: '备份新增',
          targetDate: '2027-04-04',
          countFromOne: 0,
          pinned: 0,
          sortOrder: 30,
          createdAt: 1_000,
          updatedAt: 2_000,
          isDeleted: 0,
        },
      ],
    }),
  );
  assert.ok(backup.ok);
  if (!backup.ok) return;
  restoreBackup(db, backup.backup);
  const rows = listCountdowns(db);
  assert.deepEqual(rows.map((r) => r.id), ['cd-keep', 'cd-over', 'cd-new']);
  assert.equal(rows.find((r) => r.id === 'cd-over')!.title, '新标题');
  assert.equal(rows.find((r) => r.id === 'cd-over')!.count_from_one, 1);
});

test('备份严格解析负例：countdowns 不是数组 / 目标日期非法 / 缺 id → 逐条拒绝', () => {
  const notArray = parseBackup(backupJson({ countdowns: {} }));
  assert.ok(!notArray.ok);
  if (!notArray.ok) assert.match(notArray.errors.join('\n'), /countdowns 必须是数组/);

  const badDate = parseBackup(
    backupJson({
      countdowns: [
        {
          id: 'cd-1', title: 'A', targetDate: '2027-02-30', countFromOne: 0,
          pinned: 0, sortOrder: 10, createdAt: 1, updatedAt: 1, isDeleted: 0,
        },
      ],
    }),
  );
  assert.ok(!badDate.ok);
  if (!badDate.ok) {
    assert.match(badDate.errors.join('\n'), /countdowns\[0\]：targetDate/);
    assert.match(badDate.errors.join('\n'), /不存在的日历日期|真实存在的 YYYY-MM-DD/);
  }

  const noId = parseBackup(
    backupJson({
      countdowns: [
        {
          title: 'A', targetDate: '2027-01-01', countFromOne: 0,
          pinned: 0, sortOrder: 10, createdAt: 1, updatedAt: 1, isDeleted: 0,
        },
      ],
    }),
  );
  assert.ok(!noId.ok);
  if (!noId.ok) assert.match(noId.errors.join('\n'), /countdowns\[0\]：缺少 id/);

  const emptyTitle = parseBackup(
    backupJson({
      countdowns: [
        {
          id: 'cd-1', title: '', targetDate: '2027-01-01', countFromOne: 0,
          pinned: 0, sortOrder: 10, createdAt: 1, updatedAt: 1, isDeleted: 0,
        },
      ],
    }),
  );
  assert.ok(!emptyTitle.ok);
  if (!emptyTitle.ok) assert.match(emptyTitle.errors.join('\n'), /countdowns\[0\]：缺少 title/);
});

test('备份负例对照：同一份模板（带合法 countdowns）必须通过——证明上面的失败来自坏字段', () => {
  const ok = parseBackup(
    backupJson({
      countdowns: [
        {
          id: 'cd-1', title: 'A', targetDate: '2027-01-01', countFromOne: 0,
          pinned: 0, sortOrder: 10, createdAt: 1, updatedAt: 1, isDeleted: 0,
        },
      ],
    }),
  );
  assert.ok(ok.ok, ok.ok ? '' : JSON.stringify(ok.errors));
  if (ok.ok) {
    const file: BackupFile = ok.backup;
    assert.equal(file.countdowns.length, 1);
    assert.equal(file.countdowns[0]!.targetDate, '2027-01-01');
  }
});

/** DB 行 → logic 层条目（与 app/countdown/index.tsx 的 toItem 同口径） */
function toItems(rows: ReturnType<typeof listCountdowns>): CountdownItem[] {
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    targetDate: row.target_date,
    countFromOne: row.count_from_one === 1,
    pinned: row.pinned === 1,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    isDeleted: row.is_deleted === 1 ? 1 : 0,
  }));
}

test('倒数日：置顶项删除再撤销 → 仍然置顶（软删不清 pinned）', () => {
  const { db, raw } = freshDb();
  insertCountdown(db, {
    id: 'cd-1', title: 'A', targetDate: '2027-01-01', countFromOne: false, pinned: true, sortOrder: 10,
  });
  const before = raw.prepare('SELECT updated_at FROM countdown WHERE id = ?').get('cd-1') as {
    updated_at: number;
  };

  softDeleteCountdown(db, 'cd-1');
  restoreCountdown(db, 'cd-1');

  assert.deepEqual(listCountdowns(db).map((r) => r.id), ['cd-1']);
  assert.equal(getCountdown(db, 'cd-1')!.pinned, 1, '撤销后必须恢复置顶');
  assert.equal(resolvePinnedItem(toItems(listCountdowns(db)))!.id, 'cd-1');
  assert.equal(
    (raw.prepare('SELECT updated_at FROM countdown WHERE id = ?').get('cd-1') as { updated_at: number })
      .updated_at,
    before.updated_at,
    '软删 / 恢复不得改写 updated_at',
  );
});

test('倒数日：删除期间置顶了别的条目 → 撤销旧条目后不会出现两个置顶', () => {
  const { db } = freshDb();
  insertCountdown(db, {
    id: 'cd-1', title: 'A', targetDate: '2027-01-01', countFromOne: false, pinned: true, sortOrder: 10,
  });
  insertCountdown(db, {
    id: 'cd-2', title: 'B', targetDate: '2027-01-02', countFromOne: false, pinned: false, sortOrder: 20,
  });
  softDeleteCountdown(db, 'cd-1');
  updateCountdown(db, 'cd-2', { pinned: true });
  restoreCountdown(db, 'cd-1');

  const rows = listCountdowns(db);
  assert.deepEqual(rows.filter((r) => r.pinned === 1).map((r) => r.id), ['cd-2']);
  assert.equal(resolvePinnedItem(toItems(rows))!.id, 'cd-2');
});

test('倒数日：软删期间 pinned=1 的已删除行不会被当作置顶显示', () => {
  const { db } = freshDb();
  insertCountdown(db, {
    id: 'cd-1', title: 'A', targetDate: '2027-01-01', countFromOne: false, pinned: true, sortOrder: 10,
  });
  softDeleteCountdown(db, 'cd-1');

  // 软删不再清 pinned，行仍是 pinned=1 + is_deleted=1
  assert.deepEqual(listCountdowns(db), []);
  const allRows = db.all<ReturnType<typeof listCountdowns>[number]>('SELECT * FROM countdown');
  assert.equal(allRows[0]!.pinned, 1, '前提：这一行在库里确实是 pinned=1');
  assert.equal(resolvePinnedItem(toItems(allRows)), null, '已删除的置顶行不得显示为置顶');
});
