/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { runMigrations } from '../src/db/migrations.ts';
import { insertRecord, searchRecords, softDeleteRecord } from '../src/db/queries.ts';
import type { Db } from '../src/db/db.ts';
import { insertBuiltinActivityTypes } from '../src/db/seed.ts';
import {
  buildSearchWhere,
  dateRangeToMs,
  escapeLike,
  likePatternFor,
  localDayStartMs,
  normalizeDateText,
  resultDateTimeText,
  resultValueSummary,
} from '../src/logic/search.ts';

/** 中国大陆固定偏移（与迁移 / duration.ts 同一约定，无 DST） */
const OFFSET_MIN = 480;

/** 内存库：跑迁移 + 播种 23 个内置类型，返回统一 Db 接口（raw 仅供测试构造脏数据） */
function freshDb(): { db: Db; raw: DatabaseSync } {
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
  const nodeDb: Db = {
    exec: (sql, params) => {
      if (params !== undefined && params.length > 0) throw new Error('exec 不接受参数');
      raw.exec(sql);
    },
    all: <T,>(sql: string, params?: readonly unknown[]) => raw.prepare(sql).all(...(params ?? []) as never[]) as T[],
    get: <T,>(sql: string, params?: readonly unknown[]) => raw.prepare(sql).get(...(params ?? []) as never[]) as T | undefined,
    run: (sql, params = []) => raw.prepare(sql).run(...(params as never[])),
    getUserVersion: () => (raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version,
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
  return { db: nodeDb, raw };
}

let seq = 0;
function rec(db: Db, overrides: Partial<Parameters<typeof insertRecord>[1]> = {}): void {
  seq += 1;
  insertRecord(db, {
    id: `r${seq}`,
    typeId: 'formula',
    startedAt: Date.UTC(2026, 6, 14, 2, 0), // 2026-07-14 10:00 本地（+08:00）
    endedAt: null,
    amount: 80,
    unit: 'ml',
    count: null,
    side: null,
    detail: null,
    note: null,
    ...overrides,
  });
}

function search(db: Db, keyword: string, fromDate = '', toDate = '') {
  return searchRecords(db, { keyword, fromDate, toDate }, OFFSET_MIN);
}

/* --------------------------- 转义与日期纯函数 --------------------------- */

test('escapeLike：\\ % _ 前加反斜杠，其余字符原样', () => {
  assert.equal(escapeLike('a%b_c\\d'), 'a\\%b\\_c\\\\d');
  assert.equal(escapeLike('南瓜米粉'), '南瓜米粉');
  assert.equal(escapeLike(''), '');
});

test('likePatternFor：空白 → null（不限）；非空 → %kw% 包裹', () => {
  assert.equal(likePatternFor('  '), null);
  assert.equal(likePatternFor('奶'), '%奶%');
  assert.equal(likePatternFor('50%'), '%50\\%%');
});

test('normalizeDateText：空 → null；合法 → 原样；非法格式 / 不存在的日历日 → 抛错', () => {
  assert.equal(normalizeDateText('  ', '起始日期'), null);
  assert.equal(normalizeDateText('2026-07-14', '起始日期'), '2026-07-14');
  assert.throws(() => normalizeDateText('2026/07/14', '起始日期'), /YYYY-MM-DD/);
  assert.throws(() => normalizeDateText('2026-02-30', '结束日期'), /不是有效日期/);
  assert.doesNotThrow(() => normalizeDateText('2028-02-29', '结束日期')); // 闰年
  assert.throws(() => normalizeDateText('2026-13-01', '结束日期'), /不是有效日期/);
});

test('localDayStartMs / dateRangeToMs：半开区间 [起始日零点, 结束日次日零点)', () => {
  const dayStart = localDayStartMs('2026-07-14', OFFSET_MIN);
  assert.equal(dayStart, Date.UTC(2026, 6, 14) - OFFSET_MIN * 60_000);
  assert.deepEqual(dateRangeToMs('', '', OFFSET_MIN), { fromMs: null, toMsExclusive: null });
  // 只给起始日 → [起始日零点, ∞)（结束不限）
  assert.deepEqual(dateRangeToMs('2026-07-14', '', OFFSET_MIN), {
    fromMs: dayStart,
    toMsExclusive: null,
  });
  // 只给结束日：(-∞, 次日零点)
  assert.deepEqual(dateRangeToMs('', '2026-07-14', OFFSET_MIN), {
    fromMs: null,
    toMsExclusive: dayStart + 86_400_000,
  });
  // 起始晚于结束：原样返回（查询语义为空结果，不交换两端）
  const swapped = dateRangeToMs('2026-07-15', '2026-07-14', OFFSET_MIN);
  assert.ok(swapped.fromMs! >= swapped.toMsExclusive!);
});

test('buildSearchWhere：全空 → 空 where；关键词 → 3 个转义后的 LIKE 参数', () => {
  assert.deepEqual(buildSearchWhere({ keyword: '', fromDate: '', toDate: '' }, OFFSET_MIN), {
    where: '',
    params: [],
  });
  const built = buildSearchWhere({ keyword: '50%', fromDate: '', toDate: '' }, OFFSET_MIN);
  assert.match(built.where, /ESCAPE '\\'/);
  assert.deepEqual(built.params, ['%50\\%%', '%50\\%%', '%50\\%%']);
  // 起始晚于结束 → 半开区间条件天然恒假：两条界都传（空结果）
  const impossible = buildSearchWhere(
    { keyword: '', fromDate: '2026-07-16', toDate: '2026-07-14' },
    OFFSET_MIN,
  );
  assert.equal(
    impossible.where,
    ' AND r.started_at >= ? AND r.started_at < ?',
  );
  assert.equal(impossible.params.length, 2);
  assert.ok((impossible.params[0] as number) >= (impossible.params[1] as number));
});

/* --------------------------- searchRecords（真实 SQL） --------------------------- */

test('搜索：关键词匹配 note', () => {
  const { db } = freshDb();
  rec(db, { note: '第一次吃苹果泥', typeId: 'solid', detail: JSON.stringify({ foodName: '苹果泥' }) });
  rec(db, { note: '喝水多了' });
  assert.equal(search(db, '苹果').length, 1);
  assert.equal(search(db, '苹果')[0].note, '第一次吃苹果泥');
  assert.equal(search(db, '梨').length, 0);
});

test('搜索：关键词匹配 detail JSON 串（foodName / dosage 等任意键值）', () => {
  const { db } = freshDb();
  rec(db, { typeId: 'vaccine', detail: JSON.stringify({ vaccineName: '乙肝疫苗', doseNumber: '第2剂' }) });
  rec(db, { typeId: 'medication', detail: JSON.stringify({ drugName: '对乙酰氨基酚', dosage: '2.5ml' }) });
  rec(db, { note: '无关记录' });
  assert.equal(search(db, '乙肝').length, 1);
  assert.equal(search(db, '乙酰氨基')[0].type_id, 'medication');
  assert.equal(search(db, '2.5ml').length, 1);
});

test('搜索：关键词匹配活动类型中文名（note/detail 为空也命中）', () => {
  const { db } = freshDb();
  rec(db, { typeId: 'breastfeed', amount: null, unit: null }); // 母乳亲喂
  rec(db, { typeId: 'sleep', amount: null, unit: null }); // 睡眠
  assert.equal(search(db, '母乳').length, 1);
  assert.equal(search(db, '母乳')[0].type_id, 'breastfeed');
  assert.equal(search(db, '睡眠').length, 1);
});

test('搜索：日期范围——只给起始 / 只给结束 / 都不给', () => {
  const { db } = freshDb();
  const day = localDayStartMs('2026-07-14', OFFSET_MIN);
  rec(db, { startedAt: day + 3_600_000 }); // 07-14 09:00
  rec(db, { startedAt: day + 86_400_000 + 3_600_000 }); // 07-15 09:00
  rec(db, { startedAt: day - 3_600_000 }); // 07-13 09:00
  assert.equal(search(db, '').length, 3); // 都不给 → 不限
  assert.equal(search(db, '', '2026-07-14', '').length, 2); // 只给起始：07-14 起至今
  assert.equal(search(db, '', '', '2026-07-14').length, 2); // 只给结束：含 07-14 全天
  assert.equal(search(db, '', '2026-07-14', '2026-07-14').length, 1); // 单日
  // 边界：结束日 23:59:59.999 含；次日零点不含（半开区间）
  rec(db, { startedAt: day + 86_400_000 - 1 }); // 07-14 23:59:59.999
  assert.equal(search(db, '', '2026-07-14', '2026-07-14').length, 2);
  rec(db, { startedAt: day + 86_400_000 }); // 07-15 00:00:00.000
  assert.equal(search(db, '', '2026-07-14', '2026-07-14').length, 2);
});

test('搜索：起始晚于结束 → 空结果（明确语义，不交换两端）', () => {
  const { db } = freshDb();
  rec(db, {});
  assert.equal(search(db, '', '2026-07-15', '2026-07-14').length, 0);
});

test('搜索：LIKE 通配符按字面——% 与 _ 不匹配全部', () => {
  const { db } = freshDb();
  rec(db, { note: '纸尿裤100%全棉' });
  rec(db, { note: '普通备注abc' });
  rec(db, { note: 'a_b文件名' });
  // '%' 只命中含字面 % 的那条，绝不等于"匹配全部"
  const pct = search(db, '%');
  assert.equal(pct.length, 1);
  assert.equal(pct[0].note, '纸尿裤100%全棉');
  // '_' 同理
  const under = search(db, '_');
  assert.equal(under.length, 1);
  assert.equal(under[0].note, 'a_b文件名');
  // 反斜杠也按字面
  assert.equal(search(db, '100\\').length, 0);
});

test('搜索：软删记录不出现在结果中', () => {
  const { db } = freshDb();
  rec(db, { id: 'del-me', note: '要删的记录' });
  rec(db, { note: '留下的记录' });
  assert.equal(search(db, '的记录').length, 2);
  softDeleteRecord(db, 'del-me');
  assert.equal(search(db, '的记录').length, 1);
  assert.equal(search(db, '留下的').length, 1);
});

test('搜索：结果按 started_at 倒序；只搜未软删（is_deleted=0 由 SQL 保证）', () => {
  const { db } = freshDb();
  const day = localDayStartMs('2026-07-14', OFFSET_MIN);
  rec(db, { id: 'early', startedAt: day });
  rec(db, { id: 'late', startedAt: day + 86_400_000 });
  rec(db, { id: 'mid', startedAt: day + 3_600_000 });
  const rows = search(db, '');
  assert.deepEqual(rows.map((r) => r.id), ['late', 'mid', 'early']);
});

/* --------------------------- 结果行文案 --------------------------- */

test('resultDateTimeText：本地时区 YYYY-MM-DD HH:mm', () => {
  const day = localDayStartMs('2026-07-14', OFFSET_MIN);
  assert.equal(resultDateTimeText(day + (9 * 60 + 5) * 60_000, OFFSET_MIN), '2026-07-14 09:05');
  // 缺省 offset 用设备本地时区——只验证格式形状
  assert.match(resultDateTimeText(day), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});

test('resultValueSummary：复用 lastValueText 的格式化（volume / duration / text / count）', () => {
  const { db } = freshDb();
  rec(db, { id: 'v', amount: 80, unit: 'ml' }); // formula: volume / ml
  rec(db, { id: 's', typeId: 'sleep', startedAt: 0, endedAt: 90 * 60_000 }); // duration
  rec(db, { id: 't', typeId: 'solid', detail: JSON.stringify({ foodName: '南瓜米粉' }) }); // text
  rec(db, { id: 'c', typeId: 'pee', amount: null, unit: null, count: 2 }); // count
  const byId = new Map(search(db, '').map((r) => [r.id, r]));
  assert.equal(resultValueSummary(byId.get('v')!), '80 ml');
  assert.equal(resultValueSummary(byId.get('s')!), '1小时30分钟');
  assert.equal(resultValueSummary(byId.get('t')!), '南瓜米粉');
  assert.equal(resultValueSummary(byId.get('c')!), '2 次');
});

test('searchRecords：LEFT JOIN——类型不存在（脏数据）时记录仍可按 note 搜到，摘要为空不崩', () => {
  const { db, raw } = freshDb();
  // 测试构造脏数据：绕过外键约束插入指向不存在类型的记录（App 代码路径不含 DELETE）
  raw.exec('PRAGMA foreign_keys = OFF');
  rec(db, { note: '特殊备注xyz', typeId: 'ghost_type' });
  const rows = search(db, 'xyz');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type_name, null);
  assert.equal(resultValueSummary(rows[0]), '');
});
