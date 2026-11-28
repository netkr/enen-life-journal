/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  COUNTDOWN_TITLE_MAX,
  countdownDateLabel,
  countdownDays,
  countdownParts,
  countdownRows,
  countdownToday,
  isValidCountdownDate,
  memoCountdownSummary,
  normalizeCountdownTitle,
  resolveCountdownHero,
  resolvePinnedItem,
  sortCountdowns,
  validateCountdownTitle,
  type CountdownItem,
} from '../src/logic/countdown.ts';

/**
 * 倒数日纯逻辑单测（2026-11-24；2026-11-26 取消内置派生项）。
 * 每组「正常 / 边界」都配至少一条负例（CLAUDE.md §4 硬规则 3）。
 */

/* ------------------------------ 日期差 ------------------------------ */

test('countdownDays：过去 / 今天 / 未来', () => {
  assert.equal(countdownDays('2026-03-01', '2026-03-11'), 10);
  assert.equal(countdownDays('2026-03-11', '2026-03-11'), 0);
  assert.equal(countdownDays('2026-03-21', '2026-03-11'), -10);
});

test('countdownDays：跨年 / 跨月（自然日，不受时分影响）', () => {
  assert.equal(countdownDays('2025-12-31', '2026-01-01'), 1);
  assert.equal(countdownDays('2025-12-25', '2026-01-05'), 11);
  assert.equal(countdownDays('2025-01-01', '2026-01-01'), 365); // 2025 不是闰年
});

test('countdownDays：闰年 2 月（含 2 月 29 日）', () => {
  // 2024 是闰年：2/28 → 3/1 相差 2 天（中间夹着 2/29）
  assert.equal(countdownDays('2024-02-28', '2024-03-01'), 2);
  assert.equal(countdownDays('2024-02-29', '2024-03-01'), 1);
  // 2025 不是闰年，同样的 2/28 → 3/1 只有 1 天
  assert.equal(countdownDays('2025-02-28', '2025-03-01'), 1);
  // 跨整年含闰日：2024-01-01 → 2025-01-01 = 366
  assert.equal(countdownDays('2024-01-01', '2025-01-01'), 366);
});

test('countdownDays 负例：日期格式非法 / 不存在的日历日直接抛错（绝不静默进位）', () => {
  assert.throws(() => countdownDays('2025-2-1', '2026-03-01'), /日期格式/);
  assert.throws(() => countdownDays('2025-02-01/01', '2026-03-01'), /日期格式/);
  assert.throws(() => countdownDays('2025-02-30', '2026-03-01'), /不存在的日历日期/);
  assert.throws(() => countdownDays('2025-13-01', '2026-03-01'), /不存在的日历日期/);
  // 今天那天也不能是脏数据
  assert.throws(() => countdownDays('2025-02-01', '2026-02-30'), /不存在的日历日期/);
});

/* ------------------------------ 日期校验 ------------------------------ */

test('isValidCountdownDate：合法日期为 true', () => {
  assert.equal(isValidCountdownDate('2026-11-24'), true);
  assert.equal(isValidCountdownDate('2024-02-29'), true); // 闰日
  assert.equal(isValidCountdownDate('2036-12-31'), true); // 未来日期也是合法目标日
});

test('isValidCountdownDate 负例：格式错 / 不存在的日期为 false', () => {
  assert.equal(isValidCountdownDate(''), false);
  assert.equal(isValidCountdownDate('2026/11/24'), false);
  assert.equal(isValidCountdownDate('2026-1-1'), false); // 必须补零
  assert.equal(isValidCountdownDate('2025-02-29'), false); // 2025 不是闰年
  assert.equal(isValidCountdownDate('2025-02-30'), false);
  assert.equal(isValidCountdownDate('abcd-ef-gh'), false);
});

/* ------------------------------ 标题校验 ------------------------------ */

test('validateCountdownTitle：合法标题返回 null（含首尾空白 / 恰好达到上限）', () => {
  assert.equal(validateCountdownTitle('结婚纪念日'), null);
  assert.equal(validateCountdownTitle('  戒烟  '), null);
  assert.equal(validateCountdownTitle('a'.repeat(COUNTDOWN_TITLE_MAX)), null);
});

test('validateCountdownTitle 负例：空 / 纯空白 / 超长都返回错误文案', () => {
  assert.equal(validateCountdownTitle(''), '请填写标题');
  assert.equal(validateCountdownTitle('   '), '请填写标题');
  assert.equal(validateCountdownTitle('\n\t '), '请填写标题');
  assert.match(
    String(validateCountdownTitle('a'.repeat(COUNTDOWN_TITLE_MAX + 1))),
    /最多 30 个字/,
  );
});

test('validateCountdownTitle：按码点计数，emoji 不被拆成两半判定超长', () => {
  // 30 个 emoji = 30 个码点（UTF-16 长度是 60）——必须判为合法
  assert.equal(validateCountdownTitle('🎂'.repeat(COUNTDOWN_TITLE_MAX)), null);
  assert.notEqual(validateCountdownTitle('🎂'.repeat(COUNTDOWN_TITLE_MAX + 1)), null);
});

test('normalizeCountdownTitle：只去首尾空白，不改中间内容', () => {
  assert.equal(normalizeCountdownTitle('  结婚 纪念日  '), '结婚 纪念日');
  assert.equal(normalizeCountdownTitle(''), '');
});

/* ------------------------------ 日期说明行 ------------------------------ */

test('countdownDateLabel：「2025-4-25 星期五」（不补零，星期正确）', () => {
  assert.equal(countdownDateLabel('2025-04-25'), '2025-4-25 星期五');
  assert.equal(countdownDateLabel('2026-01-01'), '2026-1-1 星期四');
  // 闰日：2024-02-29 是星期四
  assert.equal(countdownDateLabel('2024-02-29'), '2024-2-29 星期四');
});

test('countdownDateLabel 负例：非法日期抛错', () => {
  assert.throws(() => countdownDateLabel('2025-02-30'), /不存在的日历日期/);
});

/* ------------------------------ 展示分段 ------------------------------ */

test('countdownParts：已过去默认「<标题>已经 N 天」，说明行是起始日', () => {
  const parts = countdownParts(
    { title: '戒烟', targetDate: '2025-04-25', countFromOne: false },
    '2026-11-24',
  );
  assert.equal(parts.direction, 'past');
  assert.equal(parts.days, 578);
  assert.equal(parts.unit, '天');
  assert.equal(parts.label, '戒烟已经');
  assert.equal(parts.text, '戒烟已经 578 天');
  assert.equal(parts.dateNote, '起始日: 2025-4-25 星期五');
});

test('countdownParts：已过去且「算第 1 天」→「<标题>第 N+1 天」', () => {
  const parts = countdownParts(
    { title: '戒烟', targetDate: '2025-04-25', countFromOne: true },
    '2026-11-24',
  );
  assert.equal(parts.days, 579);
  assert.equal(parts.label, '戒烟第');
  assert.equal(parts.text, '戒烟第 579 天');
});

test('countdownParts：未来 →「距<标题>还有 N 天」，说明行是目标日', () => {
  const parts = countdownParts(
    { title: '结婚纪念日', targetDate: '2026-12-04', countFromOne: false },
    '2026-11-24',
  );
  assert.equal(parts.direction, 'future');
  assert.equal(parts.days, 10);
  assert.equal(parts.label, '距结婚纪念日还有');
  assert.equal(parts.text, '距结婚纪念日还有 10 天');
  assert.equal(parts.dateNote, '目标日: 2026-12-4 星期五');
});

test('countdownParts：未来 + 算第 1 天不改变未来文案（第 1 天只对已过去的日子生效）', () => {
  const parts = countdownParts(
    { title: '纪念日', targetDate: '2026-12-04', countFromOne: true },
    '2026-11-24',
  );
  assert.equal(parts.direction, 'future');
  assert.equal(parts.days, 10);
  assert.equal(parts.text, '距纪念日还有 10 天');
});

test('countdownParts：就是今天 →「<标题>就是今天」，不显示数字', () => {
  const parts = countdownParts(
    { title: '结婚纪念日', targetDate: '2026-11-24', countFromOne: false },
    '2026-11-24',
  );
  assert.equal(parts.direction, 'today');
  assert.equal(parts.days, null);
  assert.equal(parts.unit, '今天');
  assert.equal(parts.text, '结婚纪念日就是今天');
  assert.equal(parts.dateNote, '起始日: 2026-11-24 星期二');
});

test('countdownParts 边界：昨天 / 明天各差 1 天', () => {
  assert.equal(
    countdownParts({ title: 'T', targetDate: '2026-11-23', countFromOne: false }, '2026-11-24').days,
    1,
  );
  assert.equal(
    countdownParts({ title: 'T', targetDate: '2026-11-25', countFromOne: false }, '2026-11-24').days,
    1,
  );
});

test('countdownParts 负例：目标日期非法时抛错（不渲染错误数字）', () => {
  assert.throws(
    () => countdownParts({ title: 'T', targetDate: '2026-02-30', countFromOne: false }, '2026-11-24'),
    /不存在的日历日期/,
  );
});

/* ------------------------------ 今天的本地日期 ------------------------------ */

test('countdownToday：按本地时区自然日（+08:00 下 UTC 16:00 已是次日）', () => {
  // 2026-11-24T16:30Z = 2026-11-25 00:30 (+08:00)
  const ms = Date.UTC(2026, 10, 24, 16, 30);
  assert.equal(countdownToday(ms, 480), '2026-11-25');
  assert.equal(countdownToday(ms, 0), '2026-11-24');
});

/* ------------------------------ 排序 / 置顶 ------------------------------ */

function item(over: Partial<CountdownItem> & { id: string }): CountdownItem {
  return {
    title: over.id,
    targetDate: '2026-01-01',
    countFromOne: false,
    pinned: false,
    sortOrder: 10,
    createdAt: 1_000,
    updatedAt: 1_000,
    isDeleted: 0,
    ...over,
  };
}

test('sortCountdowns：sort_order 升序，同序按 created_at 升序（同序同时间按 id 稳定）', () => {
  const sorted = sortCountdowns([
    item({ id: 'c', sortOrder: 30 }),
    item({ id: 'a', sortOrder: 10 }),
    item({ id: 'b', sortOrder: 20, createdAt: 2_000 }),
    item({ id: 'b2', sortOrder: 20, createdAt: 1_000 }),
  ]);
  assert.deepEqual(sorted.map((i) => i.id), ['a', 'b2', 'b', 'c']);
});

test('resolvePinnedItem：只认未软删的 pinned；脏数据多条置顶时取排序最靠前的一条', () => {
  assert.equal(resolvePinnedItem([item({ id: 'a' })]), null);
  assert.equal(resolvePinnedItem([item({ id: 'a', pinned: true }), item({ id: 'b' })])!.id, 'a');
  // 已软删的不算置顶
  assert.equal(resolvePinnedItem([item({ id: 'a', pinned: true, isDeleted: 1 })]), null);
  // 两条置顶（脏数据）→ 不抛错，取 sort_order 小的一条
  assert.equal(
    resolvePinnedItem([
      item({ id: 'a', pinned: true, sortOrder: 20 }),
      item({ id: 'b', pinned: true, sortOrder: 10 }),
    ])!.id,
    'b',
  );
});

test('resolveCountdownHero：只认用户置顶项；没有置顶项时 → null（不回落到出生项）', () => {
  const pinned = item({ id: 'a', pinned: true, title: '结婚纪念日', targetDate: '2026-11-04' });
  const hero = resolveCountdownHero({ items: [pinned], today: '2026-11-24' });
  assert.equal(hero!.kind, 'item');
  assert.equal(hero!.id, 'a');
  assert.equal(hero!.text, '结婚纪念日已经 20 天');

  // 2026-11-26 取消派生项：有条目但都没有置顶 → 不显示大卡（不再回落到内置出生项）
  assert.equal(resolveCountdownHero({ items: [item({ id: 'a' })], today: '2026-11-24' }), null);
  // 空列表同样 → null
  assert.equal(resolveCountdownHero({ items: [], today: '2026-11-24' }), null);
});

test('resolveCountdownHero 负例：置顶项已软删 → null（不显示已删除项）', () => {
  assert.equal(
    resolveCountdownHero({ items: [item({ id: 'a', pinned: true, isDeleted: 1 })], today: '2026-11-24' }),
    null,
  );
});

test('countdownRows：置顶项不再出现在横条列表；无置顶项时全部条目都在列表里', () => {
  const a = item({ id: 'a', pinned: true, sortOrder: 10 });
  const b = item({ id: 'b', sortOrder: 20 });
  const heroItem = resolveCountdownHero({ items: [a, b], today: '2026-11-24' });
  assert.deepEqual(countdownRows([a, b], heroItem).map((i) => i.id), ['b']);

  // 没有置顶项 → 没有大卡，所有未删条目都进列表
  assert.equal(countdownRows([b], null).map((i) => i.id).length, 1);

  // 已软删的条目不进列表
  assert.deepEqual(
    countdownRows([b, item({ id: 'gone', isDeleted: 1 })], null).map((i) => i.id),
    ['b'],
  );
});

test('memoCountdownSummary：有置顶显示置顶文案；无置顶但有条目显示第一条；全空 → null', () => {
  assert.equal(
    memoCountdownSummary({ items: [], today: '2026-11-24' }),
    null,
  );
  assert.equal(
    memoCountdownSummary({
      items: [item({ id: 'a', title: '戒烟', targetDate: '2025-04-25' })],
      today: '2026-11-24',
    }),
    '戒烟已经 578 天',
  );
  // 有置顶项时优先显示置顶项文案
  assert.equal(
    memoCountdownSummary({
      items: [
        item({ id: 'a', title: '戒烟', targetDate: '2025-04-25', sortOrder: 10 }),
        item({ id: 'b', title: '结婚纪念日', targetDate: '2026-11-04', pinned: true, sortOrder: 20 }),
      ],
      today: '2026-11-24',
    }),
    '结婚纪念日已经 20 天',
  );
});

test('memoCountdownSummary 负例：只有已软删的条目 → null（空态文案）', () => {
  assert.equal(
    memoCountdownSummary({
      items: [item({ id: 'gone', title: '戒烟', targetDate: '2025-04-25', isDeleted: 1 })],
      today: '2026-11-24',
    }),
    null,
  );
});
