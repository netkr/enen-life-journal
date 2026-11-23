/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  GROUP_KEYS,
  METRIC_KIND_OPTIONS,
  PRESET_ICON_KEYS,
  PRESET_ICON_LABELS,
  SORT_ORDER_STEP,
  canDeleteType,
  makeCustomTypeId,
  nextSortOrderForGroup,
  normalizeTypeName,
  validateNewTypeDraft,
} from '../src/logic/activityTypes.ts';
import { GROUP_LABELS } from '../src/logic/groups.ts';

/**
 * 项目管理的纯逻辑（2026-11-23 提交 3）。每条校验都配负例。
 */

const draft = (over: Partial<Parameters<typeof validateNewTypeDraft>[0]> = {}) => ({
  name: '胃蛋白酶',
  metricKind: 'count' as const,
  groupKey: 'supplement',
  unit: '',
  iconKey: 'supplement',
  ...over,
});

const live = [{ name: '喝水' }, { name: '睡眠' }];

/* ------------------------------ 名称 ------------------------------ */

test('名称：去掉首尾空格', () => {
  assert.equal(normalizeTypeName('  胃蛋白酶  '), '胃蛋白酶');
  const r = validateNewTypeDraft(draft({ name: '  胃蛋白酶  ' }), live);
  assert.equal(r.ok, true);
  assert.equal(r.ok === true ? r.name : '', '胃蛋白酶');
});

test('名称负例：空 / 只有空格必须拒绝', () => {
  assert.equal(validateNewTypeDraft(draft({ name: '' }), live).ok, false);
  assert.equal(validateNewTypeDraft(draft({ name: '   ' }), live).ok, false);
});

test('名称负例：与未删除项目重名必须拒绝（含首尾空格差异）', () => {
  const r = validateNewTypeDraft(draft({ name: ' 喝水 ' }), live);
  assert.equal(r.ok, false);
  assert.equal(r.ok === false ? r.message : '', '已有同名项目，请换一个名称');
});

test('名称：已删除项目不占名字（重名判定只看未删除项）', () => {
  // live 列表只含未删除项，所以「喝水」不在其中时允许新建同名
  const r = validateNewTypeDraft(draft({ name: '喝水' }), [{ name: '睡眠' }]);
  assert.equal(r.ok, true);
});

/* ------------------------------ 记录方式 / 单位 ------------------------------ */

test('记录方式：四种可选（次数 / 时长 / 数值 / 文字）', () => {
  assert.deepEqual(
    METRIC_KIND_OPTIONS.map((o) => o.kind),
    ['count', 'duration', 'volume', 'text'],
  );
  assert.equal(METRIC_KIND_OPTIONS.find((o) => o.kind === 'volume')?.needsUnit, true);
});

test('单位：数值型必须填单位，返回去空格后的单位', () => {
  const ok = validateNewTypeDraft(draft({ metricKind: 'volume', unit: ' ml ' }), live);
  assert.equal(ok.ok, true);
  assert.equal(ok.ok === true ? ok.unit : 'x', 'ml');
});

test('单位负例：数值型单位为空必须拒绝', () => {
  const r = validateNewTypeDraft(draft({ metricKind: 'volume', unit: '   ' }), live);
  assert.equal(r.ok, false);
});

test('单位：非数值型一律存 null（负例：填了也不落库）', () => {
  const r = validateNewTypeDraft(draft({ metricKind: 'count', unit: 'ml' }), live);
  assert.equal(r.ok, true);
  assert.equal(r.ok === true ? r.unit : 'x', null);
});

test('记录方式负例：非法 metricKind 必须拒绝', () => {
  const r = validateNewTypeDraft(draft({ metricKind: 'measure' as never }), live);
  assert.equal(r.ok, false);
});

/* ------------------------------ 分组 / 图标 ------------------------------ */

test('分组：就是 groups.ts 的 7 个内置分组（同源，不另写一份）', () => {
  assert.deepEqual([...GROUP_KEYS], Object.keys(GROUP_LABELS));
  assert.equal(GROUP_KEYS.length, 7);
  for (const key of GROUP_KEYS) assert.ok(key in GROUP_LABELS);
});

test('分组负例：未知分组必须拒绝', () => {
  const r = validateNewTypeDraft(draft({ groupKey: 'unknown' }), live);
  assert.equal(r.ok, false);
});

test('图标：预设 8–12 个，且每个都有中文名', () => {
  assert.ok(PRESET_ICON_KEYS.length >= 8 && PRESET_ICON_KEYS.length <= 12);
  for (const key of PRESET_ICON_KEYS) {
    assert.ok(typeof PRESET_ICON_LABELS[key] === 'string' && PRESET_ICON_LABELS[key] !== '', `缺少 ${key} 的中文名`);
  }
});

test('图标负例：不在预设表里的图标必须拒绝', () => {
  const r = validateNewTypeDraft(draft({ iconKey: 'not-an-icon' }), live);
  assert.equal(r.ok, false);
});

/* ------------------------------ 排序 / id ------------------------------ */

test('排序：新项目排到所在分组末尾（组内最大 + STEP）', () => {
  const types = [
    { group_key: 'feeding', sort_order: 30 },
    { group_key: 'feeding', sort_order: 60 },
    { group_key: 'supplement', sort_order: 100 },
    { group_key: 'supplement', sort_order: 160 },
  ];
  assert.equal(nextSortOrderForGroup(types, 'supplement'), 160 + SORT_ORDER_STEP);
  assert.equal(nextSortOrderForGroup(types, 'feeding'), 60 + SORT_ORDER_STEP);
});

test('排序：分组还没有项目时，用全体最大值 + STEP（负例：不会变成 0 而抢到最前）', () => {
  const types = [
    { group_key: 'feeding', sort_order: 30 },
    { group_key: 'sleep', sort_order: 10 },
  ];
  assert.equal(nextSortOrderForGroup(types, 'growth'), 30 + SORT_ORDER_STEP);
});

test('排序：空表从 STEP 开始', () => {
  assert.equal(nextSortOrderForGroup([], 'feeding'), SORT_ORDER_STEP);
});

test('id：custom_ 前缀 + 时间戳 + 随机段；与现有 id 冲突时追加序号', () => {
  const id = makeCustomTypeId(['sleep'], 1_700_000_000_000, 'abcd12');
  assert.ok(id.startsWith('custom_'));
  assert.equal(makeCustomTypeId(['sleep'], 1_700_000_000_000, 'abcd12'), id, '同参数结果稳定');
  const collision = makeCustomTypeId([id], 1_700_000_000_000, 'abcd12');
  assert.notEqual(collision, id);
  assert.ok(collision.startsWith(id));
});

/* ------------------------------ 删除判定 ------------------------------ */

test('可删除判定：内置项也可删除（只排除已删除的重复操作）', () => {
  assert.equal(canDeleteType({ is_deleted: 0 }), true);
  assert.equal(canDeleteType({ is_deleted: 1 }), false);
});
