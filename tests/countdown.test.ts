/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  COUNTDOWN_TITLE_MAX,
  DERIVED_BIRTHDAY_ID,
  countdownDateLabel,
  countdownDerivedRow,
  countdownDays,
  countdownParts,
  countdownRows,
  countdownToday,
  derivedBirthdayCountdown,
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
 * 倒数日纯逻辑单测（2026-11-24）。每组「正常 / 边界」都配至少一条负例
 * （AGENTS.md 硬规则 3：每个校验函数必须有负例）。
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

/* ------------------------------ 派生项 ------------------------------ */

test('派生项：出生当天算第 1 天，之后每天 +1', () => {
  const today0 = derivedBirthdayCountdown({
    babyName: '恩恩',
    birthdayDate: '2025-04-25',
    today: '2025-04-25',
  });
  assert.ok(today0 !== null);
  assert.equal(today0!.id, DERIVED_BIRTHDAY_ID);
  assert.equal(today0!.days, 1);
  assert.equal(today0!.title, '恩恩出生第');
  assert.equal(today0!.text, '恩恩出生第 1 天');
  assert.equal(today0!.dateNote, '起始日: 2025-4-25 星期五');

  const later = derivedBirthdayCountdown({
    babyName: '恩恩',
    birthdayDate: '2025-04-25',
    today: '2026-11-24',
  });
  assert.equal(later!.days, 579); // 578 + 1
  assert.equal(later!.text, '恩恩出生第 579 天');
});

test('派生项：名字为空 / null 时回退「宝宝」', () => {
  const d = derivedBirthdayCountdown({ babyName: '   ', birthdayDate: '2026-11-24', today: '2026-11-24' });
  assert.equal(d!.title, '宝宝出生第');
  assert.equal(derivedBirthdayCountdown({ babyName: null, birthdayDate: '2026-11-24', today: '2026-11-24' })!.days, 1);
});

test('派生项负例：生日未填 / 空串 / 脏数据 / 晚于今天 → null（不显示也不入库）', () => {
  assert.equal(derivedBirthdayCountdown({ babyName: 'X', birthdayDate: null, today: '2026-11-24' }), null);
  assert.equal(derivedBirthdayCountdown({ babyName: 'X', birthdayDate: '', today: '2026-11-24' }), null);
  assert.equal(derivedBirthdayCountdown({ babyName: 'X', birthdayDate: '2025-02-30', today: '2026-11-24' }), null);
  assert.equal(derivedBirthdayCountdown({ babyName: 'X', birthdayDate: '2026-11-25', today: '2026-11-24' }), null);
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

test('resolveCountdownHero：用户置顶优先；无置顶时用派生项；都没有 → null', () => {
  const pinned = item({ id: 'a', pinned: true, title: '结婚纪念日', targetDate: '2026-11-04' });
  const hero1 = resolveCountdownHero({
    items: [pinned],
    babyName: '恩恩',
    birthdayDate: '2025-04-25',
    today: '2026-11-24',
  });
  assert.equal(hero1!.kind, 'item');
  assert.equal(hero1!.id, 'a');
  assert.equal(hero1!.text, '结婚纪念日已经 20 天');

  const hero2 = resolveCountdownHero({
    items: [item({ id: 'a' })],
    babyName: '恩恩',
    birthdayDate: '2025-04-25',
    today: '2026-11-24',
  });
  assert.equal(hero2!.kind, 'derived');
  assert.equal(hero2!.days, 579);

  const hero3 = resolveCountdownHero({
    items: [],
    babyName: 'X',
    birthdayDate: null,
    today: '2026-11-24',
  });
  assert.equal(hero3, null);
});

test('countdownRows：置顶项不再出现在横条列表；派生项置顶时全部条目都在列表里', () => {
  const a = item({ id: 'a', pinned: true, sortOrder: 10 });
  const b = item({ id: 'b', sortOrder: 20 });
  const heroItem = resolveCountdownHero({ items: [a, b], babyName: 'X', birthdayDate: null, today: '2026-11-24' });
  assert.deepEqual(countdownRows([a, b], heroItem).map((i) => i.id), ['b']);

  const heroDerived = resolveCountdownHero({
    items: [b],
    babyName: 'X',
    birthdayDate: '2025-04-25',
    today: '2026-11-24',
  });
  assert.deepEqual(countdownRows([b], heroDerived).map((i) => i.id), ['b']);

  // 已软删的条目不进列表
  assert.deepEqual(
    countdownRows([b, item({ id: 'gone', isDeleted: 1 })], heroDerived).map((i) => i.id),
    ['b'],
  );
});

test('memoCountdownSummary：有置顶显示置顶文案；无置顶但有条目显示第一条；全空 → null', () => {  assert.equal(
    memoCountdownSummary({
      items: [],
      babyName: '恩恩',
      birthdayDate: '2025-04-25',
      today: '2026-11-24',
    }),
    '恩恩出生第 579 天',
  );
  assert.equal(
    memoCountdownSummary({
      items: [item({ id: 'a', title: '戒烟', targetDate: '2025-04-25' })],
      babyName: 'X',
      birthdayDate: null,
      today: '2026-11-24',
    }),
    '戒烟已经 578 天',
  );
  assert.equal(
    memoCountdownSummary({ items: [], babyName: 'X', birthdayDate: null, today: '2026-11-24' }),
    null,
  );
});

test('countdownDerivedRow：用户置顶时派生项以普通行补在列表；派生项已置顶 / 无生日 → null', () => {
  const pinned = item({ id: 'a', pinned: true, title: '结婚纪念日', targetDate: '2026-11-04' });
  const withUserPin = countdownDerivedRow({
    items: [pinned],
    babyName: '恩恩',
    birthdayDate: '2025-04-25',
    today: '2026-11-24',
  });
  assert.ok(withUserPin !== null);
  assert.equal(withUserPin!.days, 579);

  // 派生项自己就是大卡时不再重复出现在列表里
  assert.equal(
    countdownDerivedRow({
      items: [],
      babyName: '恩恩',
      birthdayDate: '2025-04-25',
      today: '2026-11-24',
    }),
    null,
  );

  // 没有生日：派生项不存在
  assert.equal(
    countdownDerivedRow({
      items: [pinned],
      babyName: 'X',
      birthdayDate: null,
      today: '2026-11-24',
    }),
    null,
  );
});
