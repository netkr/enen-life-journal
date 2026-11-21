/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  FALLBACK_GROUP_LABEL,
  GROUP_LABELS,
  groupHomeTypes,
  groupLabelFor,
} from '../src/logic/groups.ts';
import type { ActivityTypeRow } from '../src/db/types.ts';

/**
 * 首页卡片分组（2026-11-22 首页改版）：按 group_key 分组，
 * 组顺序 = 组内最小 sort_order，组内保持传入顺序，未知分组排最后。
 */

/** 只填分组逻辑用得到的字段；其余字段给安全的默认值 */
function type(id: string, groupKey: string, sortOrder: number): ActivityTypeRow {
  return {
    id,
    name: id,
    group_key: groupKey,
    icon_key: null,
    color_key: null,
    metric_kind: 'count',
    unit: null,
    input_schema: null,
    sort_order: sortOrder,
    show_on_home: 1,
    is_builtin: 1,
    is_enabled: 1,
    user_modified: 0,
    is_deleted: 0,
    created_at: 0,
    updated_at: 0,
  };
}

test('分组标题映射：七个内置分组 + 未知键兜底', () => {
  assert.deepEqual({ ...GROUP_LABELS }, {
    feeding: '喂养',
    sleep: '睡眠',
    diaper: '排便',
    supplement: '补充剂',
    care: '护理',
    health: '健康',
    growth: '生长',
  });
  assert.equal(groupLabelFor('feeding'), '喂养');
  // 负例：未知分组键不得返回 undefined / 空串
  assert.equal(groupLabelFor('custom_group'), FALLBACK_GROUP_LABEL);
  assert.equal(groupLabelFor(''), FALLBACK_GROUP_LABEL);
});

test('分组：组顺序按组内最小 sort_order（真实首页 12 项顺序）', () => {
  // 与 seed.ts 的首页 12 项一致（sort_order 10..120）
  const types = [
    type('sleep', 'sleep', 10),
    type('breastfeed', 'feeding', 20),
    type('formula', 'feeding', 30),
    type('breastmilk_bottle', 'feeding', 40),
    type('solid', 'feeding', 50),
    type('water', 'feeding', 60),
    type('pee', 'diaper', 70),
    type('diaper', 'diaper', 80),
    type('stool', 'diaper', 90),
    type('vitamin_ad', 'supplement', 100),
    type('iron', 'supplement', 110),
    type('bath', 'care', 120),
  ];
  const groups = groupHomeTypes(types);
  assert.deepEqual(
    groups.map((g) => [g.groupKey, g.label, g.types.map((t) => t.id)]),
    [
      ['sleep', '睡眠', ['sleep']],
      ['feeding', '喂养', ['breastfeed', 'formula', 'breastmilk_bottle', 'solid', 'water']],
      ['diaper', '排便', ['pee', 'diaper', 'stool']],
      ['supplement', '补充剂', ['vitamin_ad', 'iron']],
      ['care', '护理', ['bath']],
    ],
  );
  // 12 张卡一张都不能丢
  assert.equal(groups.reduce((n, g) => n + g.types.length, 0), 12);
});

test('分组：乱序输入也按最小 sort_order 排组，组内保持传入顺序', () => {
  const groups = groupHomeTypes([
    type('bath', 'care', 120),
    type('formula', 'feeding', 30),
    type('sleep', 'sleep', 10),
  ]);
  assert.deepEqual(groups.map((g) => g.groupKey), ['sleep', 'feeding', 'care']);
});

test('分组：未知分组排最后，且卡片不丢（负例：不会被静默丢弃）', () => {
  const groups = groupHomeTypes([
    type('custom_a', 'custom_group', 5), // 最小 sort_order，但未知分组 → 仍排最后
    type('sleep', 'sleep', 10),
  ]);
  assert.deepEqual(groups.map((g) => g.groupKey), ['sleep', 'custom_group']);
  assert.equal(groups[1].label, FALLBACK_GROUP_LABEL);
  assert.deepEqual(groups[1].types.map((t) => t.id), ['custom_a']);
});

test('分组：空输入返回空数组', () => {
  assert.deepEqual(groupHomeTypes([]), []);
});
