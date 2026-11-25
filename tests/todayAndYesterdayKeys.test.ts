/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { todayAndYesterdayKeys } from '../src/logic/typeRecords.ts';

/**
 * 「今天 / 昨天」日期键（2026-11-25：修单项目记录页跨零点后标题不刷新）。
 *
 * 背景：页面原来用空依赖 useMemo 只在挂载时算一次 todayKey / yesterdayKey，
 * 页面一直开着跨过零点、或 App 在后台过夜后回到这页，昨天的记录仍标「今天」。
 * 现在改为由 nowMs 驱动的纯函数，本文件锁住它的日期口径。
 *
 * 口径：
 * - 本地时区，YYYY-MM-DD；
 * - 昨天用日历减一天（setDate），不是减 24 小时——夏令时切换日一天只有 23 / 25 小时，
 *   减 24 小时会跳过或重复某一天（见文末 America/New_York 两条）。
 *
 * 时间一律用 new Date(y, m-1, d, h, min, sec) 构造，跟随测试进程的本地时区，
 * 因此同一套断言在任何 TZ 下都成立（DST 两条除外，它们显式切到 America/New_York）。
 */

/** 本地墙上时间 → 毫秒 */
function localMs(y: number, m: number, d: number, h: number, min: number, sec = 0): number {
  return new Date(y, m - 1, d, h, min, sec).getTime();
}

test('普通日：某天 15:00 的今天 / 昨天正确', () => {
  const { todayKey, yesterdayKey } = todayAndYesterdayKeys(localMs(2026, 11, 25, 15, 0));
  assert.equal(todayKey, '2026-11-25');
  assert.equal(yesterdayKey, '2026-11-24');
  // 负例：今天不能等于昨天（否则「今天 / 昨天」两行会共用同一个键）
  assert.notEqual(todayKey, yesterdayKey);
});

test('跨零点：23:59:59 与次日 00:00:00 的今天不同，后者的昨天是前者的今天', () => {
  const before = todayAndYesterdayKeys(localMs(2026, 11, 25, 23, 59, 59));
  const after = todayAndYesterdayKeys(localMs(2026, 11, 26, 0, 0, 0));
  assert.equal(before.todayKey, '2026-11-25');
  assert.equal(after.todayKey, '2026-11-26');
  // bug 核心：跨过零点后今天必须变
  assert.notEqual(after.todayKey, before.todayKey);
  // 昨天要跟着滚到前一格，不能停在旧值
  assert.equal(after.yesterdayKey, before.todayKey);
  // 负例：跨零点后昨天不能仍等于旧的昨天（否则前一天会显示成「昨天」）
  assert.notEqual(after.yesterdayKey, before.yesterdayKey);
});

test('月初：12 月 1 日的昨天是 11 月 30 日；11 月 1 日的昨天是 10 月 31 日', () => {
  assert.deepEqual(todayAndYesterdayKeys(localMs(2026, 12, 1, 0, 0)), {
    todayKey: '2026-12-01',
    yesterdayKey: '2026-11-30',
  });
  assert.deepEqual(todayAndYesterdayKeys(localMs(2026, 11, 1, 0, 0)), {
    todayKey: '2026-11-01',
    yesterdayKey: '2026-10-31',
  });
  // 负例：月初不能把昨天算成「上个月 1 日」
  assert.notEqual(todayAndYesterdayKeys(localMs(2026, 12, 1, 0, 0)).yesterdayKey, '2026-12-01');
});

test('年初：1 月 1 日的昨天是上一年 12 月 31 日', () => {
  assert.deepEqual(todayAndYesterdayKeys(localMs(2026, 1, 1, 0, 0)), {
    todayKey: '2026-01-01',
    yesterdayKey: '2025-12-31',
  });
  // 负例：年份必须跟着退，不能写成 2026-12-31
  assert.notEqual(todayAndYesterdayKeys(localMs(2026, 1, 1, 0, 0)).yesterdayKey, '2026-12-31');
});

test('3 月 1 日：闰年 2028 的昨天是 2 月 29 日', () => {
  assert.deepEqual(todayAndYesterdayKeys(localMs(2028, 3, 1, 8, 0)), {
    todayKey: '2028-03-01',
    yesterdayKey: '2028-02-29',
  });
  // 负例：闰年不能写成 2 月 28 日
  assert.notEqual(todayAndYesterdayKeys(localMs(2028, 3, 1, 8, 0)).yesterdayKey, '2028-02-28');
});

test('3 月 1 日：平年 2027 的昨天是 2 月 28 日', () => {
  assert.deepEqual(todayAndYesterdayKeys(localMs(2027, 3, 1, 8, 0)), {
    todayKey: '2027-03-01',
    yesterdayKey: '2027-02-28',
  });
  // 负例：平年不能凭空造出 2 月 29 日
  assert.notEqual(todayAndYesterdayKeys(localMs(2027, 3, 1, 8, 0)).yesterdayKey, '2027-02-29');
});

/* ------------------------------ 夏令时（America/New_York） ------------------------------ */

/**
 * 在指定时区下跑 fn，结束后还原 TZ。
 * Node 允许运行时改 process.env.TZ（已在本机验证：改完 new Date 立即跟随）。
 */
function withTimeZone<T>(tz: string, fn: () => T): T {
  const prev = process.env.TZ;
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env.TZ;
    else process.env.TZ = prev;
  }
}

test('夏令时开始（America/New_York 2026-03-08）：昨天按日历退一天，不跳过 3 月 8 日', () => {
  withTimeZone('America/New_York', () => {
    // 3 月 8 日 02:00 本地跳到 03:00（这一天只有 23 小时）
    assert.deepEqual(todayAndYesterdayKeys(localMs(2026, 3, 8, 12, 0)), {
      todayKey: '2026-03-08',
      yesterdayKey: '2026-03-07',
    });
    // 3 月 9 日 00:30：正确昨天是 3 月 8 日；
    // 用 nowMs - 86400000 会落到 3 月 7 日 23:30（DST 少了一小时），直接跳过 3 月 8 日
    const afterDst = todayAndYesterdayKeys(localMs(2026, 3, 9, 0, 30));
    assert.equal(afterDst.todayKey, '2026-03-09');
    assert.equal(afterDst.yesterdayKey, '2026-03-08');
    assert.notEqual(afterDst.yesterdayKey, '2026-03-07');
  });
});

test('夏令时结束（America/New_York 2026-11-01）：昨天按日历退一天，不重复 11 月 1 日', () => {
  withTimeZone('America/New_York', () => {
    // 11 月 1 日 02:00 本地退回 01:00（这一天有 25 小时）
    assert.deepEqual(todayAndYesterdayKeys(localMs(2026, 11, 1, 12, 0)), {
      todayKey: '2026-11-01',
      yesterdayKey: '2026-10-31',
    });
    assert.deepEqual(todayAndYesterdayKeys(localMs(2026, 11, 2, 0, 30)), {
      todayKey: '2026-11-02',
      yesterdayKey: '2026-11-01',
    });
    // 负例：昨天的键不能等于今天（多出一小时也不能让两天粘在一起）
    const { todayKey, yesterdayKey } = todayAndYesterdayKeys(localMs(2026, 11, 2, 0, 30));
    assert.notEqual(yesterdayKey, todayKey);
  });
});
