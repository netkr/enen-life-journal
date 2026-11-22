/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  MILK_TYPE_IDS,
  computeOverview,
  formatSleepText,
  localDayRange,
  type OverviewRecord,
} from '../src/logic/overview.ts';

/**
 * 今日概览纯逻辑（2026-11-22 首页改版）。
 *
 * 口径：奶量 = formula + breastmilk_bottle（不含 water / pump / 亲喂）；
 * 睡眠 = 今天那一段（跨零点裁剪，进行中算到 now）；换尿布 = diaper 条数。
 * 时区一律显式传 +08:00（480），单测不受运行环境时区影响。
 */

const OFFSET = 480; // +08:00
const MIN = 60_000;
const H = 3_600_000;

/** 本地墙上时间（+08:00）→ 毫秒时间戳 */
const local = (y: number, m: number, d: number, h = 0, min = 0): number =>
  Date.UTC(y, m - 1, d, h, min) - OFFSET * MIN;

const rec = (
  typeId: string,
  startedAt: number,
  endedAt: number | null,
  amount: number | null = null,
): OverviewRecord => ({ typeId, startedAt, endedAt, amount });

/** 今天 = 2025-03-05（本地），now = 当天 20:00 */
const NOW = local(2025, 3, 5, 20, 0);

test('奶量：formula + breastmilk_bottle 合计（ml）', () => {
  const r = computeOverview(
    [
      rec('formula', local(2025, 3, 5, 7, 0), local(2025, 3, 5, 7, 0), 120),
      rec('formula', local(2025, 3, 5, 12, 0), local(2025, 3, 5, 12, 0), 80),
      rec('breastmilk_bottle', local(2025, 3, 5, 16, 0), local(2025, 3, 5, 16, 0), 60),
    ],
    NOW,
    OFFSET,
  );
  assert.equal(r.milkMl, 260);
});

test('奶量排除 water / pump / 亲喂（负例：把它们加进去也不会被计入）', () => {
  const r = computeOverview(
    [
      rec('formula', local(2025, 3, 5, 7, 0), local(2025, 3, 5, 7, 0), 100),
      rec('water', local(2025, 3, 5, 9, 0), local(2025, 3, 5, 9, 0), 50),
      rec('pump', local(2025, 3, 5, 10, 0), local(2025, 3, 5, 10, 0), 90),
      rec('breastfeed', local(2025, 3, 5, 11, 0), local(2025, 3, 5, 11, 20), null),
    ],
    NOW,
    OFFSET,
  );
  assert.equal(r.milkMl, 100, 'water / pump / 亲喂 的 amount 不得计入奶量');
  assert.deepEqual([...MILK_TYPE_IDS], ['formula', 'breastmilk_bottle']);
});

test('奶量：昨天的记录不计入今天', () => {
  const r = computeOverview(
    [rec('formula', local(2025, 3, 4, 23, 0), local(2025, 3, 4, 23, 0), 200)],
    NOW,
    OFFSET,
  );
  assert.equal(r.milkMl, 0);
});

test('奶量：amount 为 null 按 0 计（不抛错）', () => {
  const r = computeOverview(
    [rec('formula', local(2025, 3, 5, 7, 0), local(2025, 3, 5, 7, 0), null)],
    NOW,
    OFFSET,
  );
  assert.equal(r.milkMl, 0);
});

test('换尿布：只数 diaper 的条数，pee / stool 不计', () => {
  const r = computeOverview(
    [
      rec('diaper', local(2025, 3, 5, 8, 0), local(2025, 3, 5, 8, 0), null),
      rec('diaper', local(2025, 3, 5, 13, 0), local(2025, 3, 5, 13, 0), null),
      rec('pee', local(2025, 3, 5, 9, 0), local(2025, 3, 5, 9, 0), null),
      rec('stool', local(2025, 3, 5, 10, 0), local(2025, 3, 5, 10, 0), null),
      rec('diaper', local(2025, 3, 4, 22, 0), local(2025, 3, 4, 22, 0), null),
    ],
    NOW,
    OFFSET,
  );
  assert.equal(r.diaperCount, 2);
});

test('睡眠：今天的多段睡眠合计', () => {
  const r = computeOverview(
    [
      rec('sleep', local(2025, 3, 5, 1, 0), local(2025, 3, 5, 3, 30), null), // 2h30
      rec('sleep', local(2025, 3, 5, 13, 0), local(2025, 3, 5, 14, 0), null), // 1h
    ],
    NOW,
    OFFSET,
  );
  assert.equal(r.sleepMs, 3 * H + 30 * MIN);
});

test('睡眠跨零点：只算今天那一段（23:00 → 次日 07:00 记 7h）', () => {
  const r = computeOverview(
    [rec('sleep', local(2025, 3, 4, 23, 0), local(2025, 3, 5, 7, 0), null)],
    NOW,
    OFFSET,
  );
  assert.equal(r.sleepMs, 7 * H);
});

test('睡眠跨多天：只算今天这一段', () => {
  const r = computeOverview(
    [rec('sleep', local(2025, 3, 3, 22, 0), local(2025, 3, 6, 2, 0), null)],
    NOW,
    OFFSET,
  );
  assert.equal(r.sleepMs, 24 * H, '整天的今天段 = 24h');
});

test('睡眠进行中：算到当前时刻', () => {
  const r = computeOverview(
    [rec('sleep', local(2025, 3, 5, 19, 0), null, null)],
    NOW,
    OFFSET,
  );
  assert.equal(r.sleepMs, 1 * H);
});

test('睡眠进行中且跨零点开始：只算今天那一段（昨天 23:30 开始，now 01:00）', () => {
  const now = local(2025, 3, 5, 1, 0);
  const r = computeOverview([rec('sleep', local(2025, 3, 4, 23, 30), null, null)], now, OFFSET);
  assert.equal(r.sleepMs, 1 * H);
});

test('睡眠负例：时间倒置的记录算出 0（不得出现负时长）', () => {
  const r = computeOverview(
    [
      rec('sleep', local(2025, 3, 5, 10, 0), local(2025, 3, 5, 9, 0), null), // 倒置
      rec('sleep', local(2025, 3, 5, 12, 0), local(2025, 3, 5, 12, 0), null), // 零长度
      rec('sleep', local(2025, 3, 5, 15, 0), local(2025, 3, 5, 16, 0), null), // 正常 1h
    ],
    NOW,
    OFFSET,
  );
  assert.ok(r.sleepMs >= 0, `睡眠时长不得为负，实际 ${r.sleepMs}`);
  assert.equal(r.sleepMs, 1 * H);
});

test('无记录：三项全部为 0', () => {
  const r = computeOverview([], NOW, OFFSET);
  assert.deepEqual(r, { milkMl: 0, sleepMs: 0, diaperCount: 0 });
});

test('localDayRange：本地自然日边界 [今天零点, 明天零点)', () => {
  assert.deepEqual(localDayRange(NOW, OFFSET), {
    fromMs: local(2025, 3, 5, 0, 0),
    toMs: local(2025, 3, 6, 0, 0),
  });
  // 恰好在午夜：仍属于当天
  assert.deepEqual(localDayRange(local(2025, 3, 5, 0, 0), OFFSET), {
    fromMs: local(2025, 3, 5, 0, 0),
    toMs: local(2025, 3, 6, 0, 0),
  });
});

test('formatSleepText：X小时Y分 / 不足 1 小时只显示 Y分', () => {
  assert.equal(formatSleepText(0), '0分');
  assert.equal(formatSleepText(45 * MIN), '45分');
  assert.equal(formatSleepText(59 * MIN), '59分');
  assert.equal(formatSleepText(1 * H), '1小时');
  assert.equal(formatSleepText(1 * H + 25 * MIN), '1小时25分');
  assert.equal(formatSleepText(11 * H + 45 * MIN), '11小时45分');
  // 秒级余数向下取整（不四舍五入到下一分钟）
  assert.equal(formatSleepText(59 * MIN + 59_000), '59分');
  // 负值按 0 处理（防御）
  assert.equal(formatSleepText(-1), '0分');
});

test('formatSleepText：不足 1 分钟但大于 0 显示「<1分」（2026-11-22 第二轮）', () => {
  // 0 秒：真的没记 → 「0分」
  assert.equal(formatSleepText(0), '0分');
  // 10 秒：记了但不足 1 分钟 → 「<1分」（原来显示「0分」，让人以为没记上）
  assert.equal(formatSleepText(10_000), '<1分');
  // 60 秒：正好 1 分钟 → 「1分」
  assert.equal(formatSleepText(60_000), '1分');
});
