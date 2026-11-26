/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { makeNodeDb } from './dbAdapter.node.ts';
import type { Db } from '../src/db/db.ts';
import { runMigrations } from '../src/db/migrations.ts';
import { insertBuiltinActivityTypes } from '../src/db/seed.ts';
import {
  getNote,
  insertNote,
  listNotes,
  restoreNote,
  softDeleteNote,
  updateNote,
} from '../src/db/queries.ts';

/**
 * 备忘录的数据库读写（2026-11-25 v3）。
 * 覆盖：增改查 / 排序 / 软删与撤销 / 空补丁不刷新 updated_at。
 */

function freshDb(): { raw: DatabaseSync; db: Db } {
  const raw = new DatabaseSync(':memory:');
  const db = makeNodeDb(raw);
  runMigrations(db);
  insertBuiltinActivityTypes(db);
  return { raw, db };
}

/** 直接改写 updated_at（updateNote 总是刷新它，排序用例需要可控时间戳） */
function setUpdatedAt(raw: DatabaseSync, id: string, updatedAt: number): void {
  raw.prepare('UPDATE note SET updated_at = ? WHERE id = ?').run(updatedAt, id);
}

test('备忘录：新建 / 读取 / 列表为空起点', () => {
  const { db } = freshDb();
  assert.deepEqual(listNotes(db), []);
  assert.equal(getNote(db, 'nope'), null);

  insertNote(db, { id: 'n-1', title: '标题', body: '正文' });
  const row = getNote(db, 'n-1');
  assert.ok(row !== null);
  assert.equal(row!.id, 'n-1');
  assert.equal(row!.title, '标题');
  assert.equal(row!.body, '正文');
  assert.equal(row!.is_deleted, 0);
  assert.equal(typeof row!.created_at, 'number');
  assert.equal(row!.created_at, row!.updated_at, '新建时 created_at 与 updated_at 同值');
});

test('备忘录：列表按 updated_at DESC, created_at DESC, id ASC 排序', () => {
  const { raw, db } = freshDb();
  insertNote(db, { id: 'n-a', title: 'A', body: '' });
  insertNote(db, { id: 'n-b', title: 'B', body: '' });
  insertNote(db, { id: 'n-c', title: 'C', body: '' });
  setUpdatedAt(raw, 'n-a', 300);
  setUpdatedAt(raw, 'n-b', 100);
  setUpdatedAt(raw, 'n-c', 200);
  assert.deepEqual(listNotes(db).map((r) => r.id), ['n-a', 'n-c', 'n-b']);

  // 同一 updated_at → created_at 倒序；再同 → id 升序
  setUpdatedAt(raw, 'n-a', 500);
  setUpdatedAt(raw, 'n-b', 500);
  setUpdatedAt(raw, 'n-c', 500);
  raw.prepare('UPDATE note SET created_at = ? WHERE id = ?').run(10, 'n-a');
  raw.prepare('UPDATE note SET created_at = ? WHERE id = ?').run(20, 'n-b');
  raw.prepare('UPDATE note SET created_at = ? WHERE id = ?').run(20, 'n-c');
  assert.deepEqual(listNotes(db).map((r) => r.id), ['n-b', 'n-c', 'n-a']);
});

test('备忘录：按补丁更新 title / body，且总是刷新 updated_at', () => {
  const { raw, db } = freshDb();
  insertNote(db, { id: 'n-1', title: '旧标题', body: '旧正文' });
  raw.prepare('UPDATE note SET updated_at = ? WHERE id = ?').run(1_000, 'n-1');

  updateNote(db, 'n-1', { title: '新标题' });
  let row = getNote(db, 'n-1')!;
  assert.equal(row.title, '新标题');
  assert.equal(row.body, '旧正文');
  assert.ok(row.updated_at > 1_000, 'updated_at 必须被刷新');

  updateNote(db, 'n-1', { body: '新正文' });
  row = getNote(db, 'n-1')!;
  assert.equal(row.title, '新标题');
  assert.equal(row.body, '新正文');
});

test('备忘录：updateNote 空补丁不写库——updated_at 保持不变', () => {
  const { raw, db } = freshDb();
  insertNote(db, { id: 'n-1', title: '标题', body: '正文' });
  raw.prepare('UPDATE note SET updated_at = ? WHERE id = ?').run(1_234, 'n-1');

  updateNote(db, 'n-1', {});
  const row = getNote(db, 'n-1')!;
  assert.equal(row.updated_at, 1_234, '空补丁不得刷新 updated_at');
  assert.equal(row.title, '标题');
  assert.equal(row.body, '正文');
});

test('备忘录：软删后列表与单条读取都看不到（行仍在）；撤销后恢复', () => {
  const { raw, db } = freshDb();
  insertNote(db, { id: 'n-1', title: 'A', body: '' });
  insertNote(db, { id: 'n-2', title: 'B', body: '' });

  softDeleteNote(db, 'n-1');
  assert.deepEqual(listNotes(db).map((r) => r.id), ['n-2']);
  assert.equal(getNote(db, 'n-1'), null);

  const rawRow = raw.prepare('SELECT is_deleted FROM note WHERE id = ?').get('n-1') as {
    is_deleted: number;
  };
  assert.equal(rawRow.is_deleted, 1, '软删必须是 is_deleted = 1（行仍在）');
  assert.equal(
    (raw.prepare('SELECT COUNT(*) AS n FROM note').get() as { n: number }).n,
    2,
    '绝不 DELETE：两行都还在',
  );

  restoreNote(db, 'n-1');
  assert.deepEqual(listNotes(db).map((r) => r.id).sort(), ['n-1', 'n-2']);
  assert.equal(
    (raw.prepare('SELECT is_deleted FROM note WHERE id = ?').get('n-1') as { is_deleted: number })
      .is_deleted,
    0,
  );
});

test('备忘录：正文内部换行原样往返', () => {
  const { db } = freshDb();
  const body = '第一行\n第二行\n\n第四行';
  insertNote(db, { id: 'n-1', title: '', body });
  assert.equal(getNote(db, 'n-1')!.body, body);
});

test('备忘录：对已软删的行 updateNote → 抛错且不写库（title / body / updated_at 不变）', () => {
  const { raw, db } = freshDb();
  insertNote(db, { id: 'n-1', title: '旧标题', body: '旧正文' });
  softDeleteNote(db, 'n-1');
  const before = raw
    .prepare('SELECT title, body, updated_at FROM note WHERE id = ?')
    .get('n-1') as { title: string; body: string; updated_at: number };

  assert.throws(
    () => updateNote(db, 'n-1', { title: '偷偷改名' }),
    /已不存在/,
    '对已软删的行必须拒绝更新',
  );

  const after = raw
    .prepare('SELECT title, body, updated_at FROM note WHERE id = ?')
    .get('n-1') as { title: string; body: string; updated_at: number };
  assert.equal(after.title, before.title, '被拒绝的更新不能改到 title');
  assert.equal(after.body, before.body, '被拒绝的更新不能改到 body');
  assert.equal(after.updated_at, before.updated_at, '被拒绝的更新不能刷新 updated_at');
});

test('备忘录：对不存在的 id updateNote → 抛错（含空补丁）', () => {
  const { db } = freshDb();
  insertNote(db, { id: 'n-1', title: 'A', body: '' });

  assert.throws(
    () => updateNote(db, 'nope', { title: 'X' }),
    /已不存在/,
    '不存在的 id 必须报错而不是静默无效果',
  );
  assert.throws(
    () => updateNote(db, 'nope', {}),
    /已不存在/,
    '空补丁也要先校验 id 是否存在',
  );
});

test('备忘录：删除再撤销后保持原位置（软删 / 恢复都不刷新 updated_at）', () => {
  const { raw, db } = freshDb();
  insertNote(db, { id: 'n-a', title: 'A', body: '' });
  insertNote(db, { id: 'n-b', title: 'B', body: '' });
  insertNote(db, { id: 'n-c', title: 'C', body: '' });
  setUpdatedAt(raw, 'n-a', 300);
  setUpdatedAt(raw, 'n-b', 200);
  setUpdatedAt(raw, 'n-c', 100);
  assert.deepEqual(listNotes(db).map((r) => r.id), ['n-a', 'n-b', 'n-c']);

  softDeleteNote(db, 'n-b');
  assert.deepEqual(listNotes(db).map((r) => r.id), ['n-a', 'n-c']);

  restoreNote(db, 'n-b');
  assert.deepEqual(
    listNotes(db).map((r) => r.id),
    ['n-a', 'n-b', 'n-c'],
    '撤销删除后必须回到原位置，不能跳到最前面',
  );
  assert.equal(getNote(db, 'n-b')!.updated_at, 200, '软删 / 恢复不得改写 updated_at');
});
